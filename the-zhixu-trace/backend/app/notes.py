from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, File, Response, UploadFile
from pydantic import Field, model_validator

from . import contracts as out
from .auth import Input, Name, User, member, resource
from .core import Db, PageSize, Problem, as_json, many, missing, one, page, run
from .evidence import Anchor, read_citation, save_citation
from .organization import scope_ids
from .parsing import terms

router = APIRouter(tags=["笔记与批注"])
NoteKind = Literal["想法", "疑问", "假设", "待验证观点", "总结", "批注"]
NoteTags = Annotated[list[Name], Field(max_length=50)]
note_fields = "id,workspace_id,collection_id,title,body,kind,tags,revision,created_at,updated_at"
attachment_limit = 8 * 1024 * 1024


class NoteInput(Input):
    tags: NoteTags = Field(default_factory=list)
    title: Name
    body: str = Field(default="", max_length=100000)
    kind: NoteKind = "想法"
    collection_id: str | None = None
    citation_ids: list[str] = Field(default_factory=list, max_length=100)


class NoteEdit(Input):
    tags: NoteTags | None = None
    revision: int = Field(ge=1)
    title: Name | None = None
    body: str | None = Field(default=None, max_length=100000)
    kind: NoteKind | None = None
    collection_id: str | None = None


class LinkInput(Input):
    target_note_id: str | None = None
    citation_id: str | None = None
    anchor: Anchor | None = None

    @model_validator(mode="after")
    def one_target(self):
        if sum(x is not None for x in (self.target_note_id, self.citation_id, self.anchor)) != 1:
            raise ValueError("请选择一个关联目标")
        return self


class AnnotationInput(Input):
    anchor: Anchor
    note_id: str | None = None
    title: Name = "阅读批注"
    body: str = Field(default="", max_length=100000)


def revision_snapshot(db, note):
    snapshot = {k: note[k] for k in ("title", "body", "kind", "collection_id", "tags")}
    run(
        db,
        "INSERT INTO note_revisions(note_id,revision,snapshot) VALUES (:id,:r,CAST(:s AS jsonb))",
        id=note["id"],
        r=note["revision"],
        s=as_json(snapshot),
    )


def attach(db, note, key, annotation=False):
    return one(
        db,
        """INSERT INTO note_links(note_id,citation_id,is_annotation) VALUES (:n,:c,:a)
        ON CONFLICT(note_id,citation_id) DO UPDATE SET is_annotation=note_links.is_annotation OR excluded.is_annotation
        RETURNING *""",
        n=note,
        c=key,
        a=annotation,
    )


def insert_note(db, w, body):
    if body.collection_id:
        scope_ids(db, "collections", [body.collection_id], w)
    note = one(
        db,
        f"""INSERT INTO notes(workspace_id,title,body,kind,tags,collection_id,tokens)
        VALUES (:w,:title,:body,:kind,:tags,:collection_id,:tokens) RETURNING {note_fields}""",
        w=w,
        tokens=" ".join(terms(" ".join([body.title, body.body, *body.tags]))),
        **body.model_dump(exclude={"citation_ids"}),
    )
    revision_snapshot(db, note)
    for key in dict.fromkeys(body.citation_ids):
        read_citation(db, w, key)
        attach(db, note["id"], key)
    return note


def details(db, w, key):
    note = one(db, f"SELECT {note_fields} FROM notes WHERE id=:n AND workspace_id=:w", n=key, w=w)
    if not note:
        raise missing()
    links = many(db, "SELECT * FROM note_links WHERE note_id=:n ORDER BY id", n=key)
    for link in links:
        if link["citation_id"]:
            link["citation"] = read_citation(db, w, link["citation_id"])
    attachments = many(db, "SELECT id,filename,size FROM note_attachments WHERE note_id=:n ORDER BY created_at,id", n=key)
    return {**note, "attachments": attachments, "links": links, "citation_count": sum(link["citation_id"] is not None for link in links)}


@router.get("/workspaces/{w}/notes", response_model=out.Page[out.Note])
def list_notes(
    w: str,
    user: User,
    db: Db,
    limit: PageSize = 30,
    cursor: str | None = None,
    collection_id: str | None = None,
    kind: NoteKind | None = None,
    document_id: str | None = None,
    version_id: str | None = None,
):
    member(db, user, w)
    return page(
        db,
        f"""SELECT {note_fields}, (SELECT count(*) FROM note_links l WHERE l.note_id=notes.id
            AND l.citation_id IS NOT NULL) AS citation_count FROM notes WHERE workspace_id=:w
        AND (CAST(:c AS text) IS NULL OR collection_id=:c) AND (CAST(:k AS text) IS NULL OR kind=:k)
        AND ((CAST(:d AS text) IS NULL AND CAST(:v AS text) IS NULL) OR EXISTS (
            SELECT 1 FROM note_links l JOIN citations c ON c.id=l.citation_id
            JOIN documents d ON d.id=c.document_id WHERE l.note_id=notes.id AND d.workspace_id=:w AND d.deleted_at IS NULL
            AND (CAST(:d AS text) IS NULL OR d.id=:d) AND (CAST(:v AS text) IS NULL OR c.version_id=:v)))""",
        {"w": w, "c": collection_id, "k": kind, "d": document_id, "v": version_id},
        limit,
        cursor,
    )


@router.post("/workspaces/{w}/notes", status_code=201, response_model=out.NoteDetail)
def create_note(w: str, body: NoteInput, user: User, db: Db):
    member(db, user, w, True)
    note = insert_note(db, w, body)
    return details(db, w, note["id"])


@router.get("/notes/{key}", response_model=out.NoteDetail)
def get_note(key: str, user: User, db: Db):
    note = resource(db, "notes", key, user)
    return details(db, note["workspace_id"], key)


@router.patch("/notes/{key}", response_model=out.NoteDetail)
def update_note(key: str, body: NoteEdit, user: User, db: Db):
    note = resource(db, "notes", key, user, True)
    fields = body.model_dump(exclude_unset=True, exclude={"revision"})
    if any(value is None for field, value in fields.items() if field != "collection_id"):
        raise Problem(422, "invalid_note", "标题、类型或正文不能为空值。")
    note.update(fields)
    w = note["workspace_id"]
    if note["collection_id"]:
        scope_ids(db, "collections", [note["collection_id"]], w)
    changed = one(
        db,
        f"""UPDATE notes SET title=:title,body=:body,kind=:kind,tags=:tags,collection_id=:collection_id,
        tokens=:tokens,revision=revision+1,updated_at=now() WHERE id=:id AND revision=:expected
        RETURNING {note_fields}""",
        expected=body.revision,
        **{k: note[k] for k in ("title", "body", "kind", "tags", "collection_id", "id")},
        tokens=" ".join(terms(" ".join([note["title"], note["body"], *note["tags"]]))),
    )
    if not changed:
        raise Problem(409, "revision_conflict", "笔记已被其他操作更新，请保留草稿并重新读取。")
    revision_snapshot(db, changed)
    return details(db, w, key)


@router.post("/notes/{key}/attachments", status_code=201, response_model=out.Attachment, max_body_size=attachment_limit + 65536)
def add_attachment(key: str, user: User, db: Db, file: Annotated[UploadFile, File()]):
    resource(db, "notes", key, user, True)
    filename = (file.filename or "").replace("\\", "/").split("/")[-1].strip()
    if not filename or len(filename) > 240 or any(ord(ch) < 32 for ch in filename):
        raise Problem(422, "invalid_filename", "请提供有效文件名。")
    content = file.file.read(attachment_limit + 1)
    if len(content) > attachment_limit:
        raise Problem(413, "attachment_size", "笔记附件不能超过 8 MiB。")
    return one(db, """INSERT INTO note_attachments(note_id,filename,content,size) VALUES (:n,:f,:data,:size)
        RETURNING id,filename,size""", n=key, f=filename, data=content, size=len(content))


@router.get("/notes/{key}/attachments/{attachment}")
def download_attachment(key: str, attachment: str, user: User, db: Db):
    resource(db, "notes", key, user)
    row = one(db, "SELECT filename,content FROM note_attachments WHERE id=:a AND note_id=:n", a=attachment, n=key)
    if not row:
        raise missing()
    return Response(bytes(row["content"]), media_type="application/octet-stream",
                    headers={"Content-Disposition": "attachment; filename*=UTF-8''" + quote(row["filename"], safe="")})


@router.delete("/notes/{key}/attachments/{attachment}", status_code=204)
def remove_attachment(key: str, attachment: str, user: User, db: Db):
    note = resource(db, "notes", key, user, True)
    if not one(db, "DELETE FROM note_attachments WHERE id=:a AND note_id=:n RETURNING id", a=attachment, n=key):
        raise missing()
    run(db, "UPDATE workspaces SET export_epoch=export_epoch+1 WHERE id=:w", w=note["workspace_id"])
    return Response(status_code=204)


@router.get("/notes/{key}/revisions", response_model=out.Revisions)
def history(key: str, user: User, db: Db, limit: PageSize = 30, before: int | None = None):
    resource(db, "notes", key, user)
    rows = many(
        db,
        """SELECT revision,snapshot,created_at FROM note_revisions WHERE note_id=:n
        AND (CAST(:before AS int) IS NULL OR revision<:before) ORDER BY revision DESC LIMIT :l""",
        n=key,
        before=before,
        l=limit + 1,
    )
    return {"items": rows[:limit], "next_before": rows[limit - 1]["revision"] if len(rows) > limit else None}


@router.delete("/notes/{key}", status_code=204)
def delete_note(key: str, user: User, db: Db):
    note = resource(db, "notes", key, user, True)
    run(db, "UPDATE workspaces SET export_epoch=export_epoch+1 WHERE id=:w", w=note["workspace_id"])
    run(db, "DELETE FROM notes WHERE id=:id", id=key)
    return Response(status_code=204)


@router.post("/notes/{key}/links", status_code=201, response_model=out.Link)
def add_link(key: str, body: LinkInput, user: User, db: Db):
    w = resource(db, "notes", key, user, True)["workspace_id"]
    if body.target_note_id:
        scope_ids(db, "notes", [body.target_note_id], w)
        if key == body.target_note_id:
            raise Problem(422, "self_link", "请选择另一条笔记。")
        return one(
            db,
            """INSERT INTO note_links(note_id,target_note_id) VALUES (:n,:t)
            ON CONFLICT(note_id,target_note_id) DO UPDATE SET target_note_id=excluded.target_note_id RETURNING *""",
            n=key,
            t=body.target_note_id,
        )
    citation = body.citation_id or save_citation(db, w, body.anchor)
    read_citation(db, w, citation)
    return attach(db, key, citation)


def remove_link(db, user, key, annotation=False):
    link = one(db, "SELECT * FROM note_links WHERE id=:id", id=key)
    if not link or (annotation and not link["is_annotation"]):
        raise missing()
    resource(db, "notes", link["note_id"], user, True)
    run(db, "DELETE FROM note_links WHERE id=:id", id=key)
    return Response(status_code=204)


@router.delete("/note-links/{key}", status_code=204)
def delete_link(key: str, user: User, db: Db):
    return remove_link(db, user, key)


@router.post("/documents/{doc}/annotations", status_code=201, response_model=out.Link)
def annotate(doc: str, body: AnnotationInput, user: User, db: Db):
    w = resource(db, "documents", doc, user, True)["workspace_id"]
    cid = save_citation(db, w, body.anchor, doc)
    if body.note_id:
        scope_ids(db, "notes", [body.note_id], w)
        note_id = body.note_id
    else:
        note_id = insert_note(db, w, NoteInput(title=body.title, body=body.body, kind="批注"))["id"]
    return attach(db, note_id, cid, True)


@router.get("/documents/{doc}/annotations", response_model=out.Items[out.Annotation])
def annotations(doc: str, user: User, db: Db):
    w = resource(db, "documents", doc, user)["workspace_id"]
    return {
        "items": many(
            db,
            """SELECT l.id,l.note_id,l.citation_id FROM note_links l JOIN citations c ON c.id=l.citation_id
        WHERE c.document_id=:d AND c.workspace_id=:w AND l.is_annotation ORDER BY l.id""",
            d=doc,
            w=w,
        )
    }


@router.delete("/annotations/{key}", status_code=204)
def delete_annotation(key: str, user: User, db: Db):
    return remove_link(db, user, key, True)
