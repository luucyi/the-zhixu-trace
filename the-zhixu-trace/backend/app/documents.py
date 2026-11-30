from datetime import date
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, File, Form, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import Field, HttpUrl, TypeAdapter, ValidationError

from . import contracts as out
from .auth import Input, Name, User, member, resource
from .core import (
    Db,
    PageSize,
    Problem,
    RequestKey,
    lock_space,
    many,
    missing,
    one,
    page,
    run,
    settings,
    uid,
)
from .jobs import audit, enqueue_job, replay, save_request
from .organization import set_relations
from .storage import directory, media_types, staged_upload

router = APIRouter(tags=["资料"])
upload_body_limit = (settings.upload_mb + 1) * 1024 * 1024
document_query = """SELECT d.id,d.workspace_id,d.title,d.author,d.document_date,d.kind,d.favorite,d.archived,d.created_at,
    d.updated_at,d.current_version_id,d.published_extraction_id,d.requested_extraction_id,
    published.version_id AS published_version_id,
    v.filename,v.file_type,v.size,v.number AS version_number,e.status,e.warning,
    ARRAY(SELECT collection_id FROM document_collections WHERE document_id=d.id ORDER BY collection_id) AS collection_ids,
    ARRAY(SELECT tag_id FROM document_tags WHERE document_id=d.id ORDER BY tag_id) AS tag_ids
    FROM documents d JOIN document_versions v ON v.id=d.current_version_id
    JOIN extractions e ON e.id=d.requested_extraction_id
    LEFT JOIN extractions published ON published.id=d.published_extraction_id WHERE d.deleted_at IS NULL"""


class DocumentEdit(Input):
    document_date: date | None = None
    title: Name | None = None
    author: str | None = Field(default=None, max_length=240)
    kind: Literal["文献", "课程", "资料"] | None = None
    favorite: bool | None = None
    archived: bool | None = None
    collection_ids: list[str] | None = Field(default=None, max_length=100)
    tag_ids: list[str] | None = Field(default=None, max_length=100)


def version_access(db, key, user, write=False):
    row = one(
        db,
        """SELECT v.*,d.workspace_id FROM document_versions v JOIN documents d ON d.id=v.document_id
        WHERE v.id=:v AND d.deleted_at IS NULL""",
        v=key,
    )
    if not row:
        raise missing()
    member(db, user, row["workspace_id"], write)
    return row


def ingestion_receipt(db, job, duplicate=False):
    row = one(
        db,
        """SELECT e.id AS extraction_id,e.version_id,v.document_id FROM extractions e
        JOIN document_versions v ON v.id=e.version_id JOIN documents d ON d.id=v.document_id
        WHERE e.id=:e AND d.deleted_at IS NULL""",
        e=job["target_id"],
    )
    if not row:
        raise missing()
    return {**row, "job_id": job["id"], "status": job["status"], "duplicate": duplicate}


def new_extraction(db, w, user, doc, version):
    row = one(db, "INSERT INTO extractions(version_id) VALUES (:v) RETURNING id", v=version)
    run(
        db,
        """UPDATE documents SET requested_extraction_id=:e,updated_at=now()
        WHERE id=:d AND current_version_id=:v""",
        e=row["id"],
        d=doc,
        v=version,
    )
    return enqueue_job(db, w, user, "ingest", row["id"])


def upload(db, user, w, file, doc, title, source_url, collections, tags, key):
    member(db, user, w, True)
    if source_url:
        try:
            source_url = str(TypeAdapter(HttpUrl).validate_python(source_url))
        except ValidationError:
            raise Problem(422, "invalid_source_url", "来源网址须为 HTTP 或 HTTPS 地址。") from None
    with staged_upload(file) as (temp, info):
        lock_space(db, w)
        operation = f"versions/{doc}" if doc else "upload"
        previous, fingerprint = replay(
            db,
            w,
            user,
            operation,
            key,
            ["upload", doc, info, title, source_url, sorted(collections), sorted(tags)],
        )
        if previous:
            return ingestion_receipt(db, previous, True)
        if doc:
            resource(db, "documents", doc, user, True)
        existing = one(
            db,
            """SELECT j.*,v.id AS version_id,v.document_id,v.storage_key FROM document_versions v JOIN documents d ON d.id=v.document_id
            JOIN extractions e ON e.version_id=v.id JOIN jobs j ON j.target_id=e.id AND j.kind='ingest'
            WHERE d.workspace_id=:w AND d.deleted_at IS NULL AND v.sha256=:hash
            AND (CAST(:d AS text) IS NULL OR d.id=:d) ORDER BY e.created_at DESC LIMIT 1""",
            w=w,
            hash=info["sha256"],
            d=doc,
        )
        if existing:
            job = existing
            if job["status"] in {"failed", "cancelled"}:
                original = directory("files") / existing["storage_key"]
                if not original.is_file():
                    temp.replace(original)
                job = new_extraction(db, w, user, existing["document_id"], existing["version_id"])
            save_request(db, w, user, operation, key, fingerprint, job["id"])
            return ingestion_receipt(db, job, True)
        if not doc:
            doc = one(
                db,
                "INSERT INTO documents(workspace_id,title,manual_fields) VALUES (:w,:t,:manual) RETURNING id",
                manual=["title"] if title else [],
                w=w,
                t=title or Path(info["filename"]).stem or info["filename"],
            )["id"]
            set_relations(db, doc, w, "collections", collections)
            set_relations(db, doc, w, "tags", tags)
        storage_key = uid()
        version = one(
            db,
            """INSERT INTO document_versions(document_id,number,filename,file_type,size,sha256,storage_key,source_url)
            SELECT :d,coalesce(max(number),0)+1,:filename,:file_type,:size,:sha256,:storage,:url FROM document_versions
            WHERE document_id=:d RETURNING id""",
            d=doc,
            storage=storage_key,
            url=source_url,
            **info,
        )["id"]
        run(db, "UPDATE documents SET current_version_id=:v WHERE id=:d", v=version, d=doc)
        job = new_extraction(db, w, user, doc, version)
        save_request(db, w, user, operation, key, fingerprint, job["id"])
        receipt = ingestion_receipt(db, job)
        destination = directory("files") / storage_key
        temp.replace(destination)
        # A lost commit acknowledgement is ambiguous. The reconciler checks the database
        # before removing an orphan, so a committed version cannot lose its original.
        db.commit()
        return receipt


@router.post(
    "/workspaces/{w}/documents",
    status_code=202,
    response_model=out.IngestReceipt,
    max_body_size=upload_body_limit,
)
def create_document(
    w: str,
    user: User,
    db: Db,
    file: Annotated[UploadFile, File()],
    title: Annotated[str | None, Form(min_length=1, max_length=240)] = None,
    source_url: Annotated[str | None, Form(max_length=2048)] = None,
    collection_ids: Annotated[list[str] | None, Form(max_length=100)] = None,
    tag_ids: Annotated[list[str] | None, Form(max_length=100)] = None,
    key: RequestKey = None,
):
    return upload(db, user, w, file, None, title, source_url, collection_ids or [], tag_ids or [], key)


@router.get("/workspaces/{w}/documents", response_model=out.Page[out.Document])
def documents(
    w: str,
    user: User,
    db: Db,
    limit: PageSize = 30,
    cursor: str | None = None,
    collection_id: str | None = None,
    tag_id: str | None = None,
    archived: bool | None = None,
    favorite: bool | None = None,
    file_type: Literal["PDF", "MD", "TXT"] | None = None,
    title: str | None = None,
    author: str | None = None,
):
    member(db, user, w)
    conditions = ["d.workspace_id=:w"]
    params = {"w": w}
    for key, value, clause in [
        (
            "collection",
            collection_id,
            "EXISTS(SELECT 1 FROM document_collections WHERE document_id=d.id AND collection_id=:collection)",
        ),
        ("tag", tag_id, "EXISTS(SELECT 1 FROM document_tags WHERE document_id=d.id AND tag_id=:tag)"),
        ("archived", archived, "d.archived=:archived"),
        ("favorite", favorite, "d.favorite=:favorite"),
        ("type", file_type, "v.file_type=:type"),
        ("title", title, "strpos(lower(d.title),lower(:title))>0"),
        ("author", author, "strpos(lower(d.author),lower(:author))>0"),
    ]:
        if value is not None:
            conditions.append(clause)
            params[key] = value
    return page(db, document_query + " AND " + " AND ".join(conditions), params, limit, cursor)


@router.get("/documents/{doc}", response_model=out.Document)
def get_document(doc: str, user: User, db: Db):
    resource(db, "documents", doc, user)
    return one(db, document_query + " AND d.id=:d", d=doc)


@router.patch("/documents/{doc}", response_model=out.Document)
def edit_document(doc: str, body: DocumentEdit, user: User, db: Db):
    w = resource(db, "documents", doc, user, True)["workspace_id"]
    lock_space(db, w)
    resource(db, "documents", doc, user, True)
    run(
        db,
        """UPDATE documents SET title=coalesce(:title,title),author=coalesce(:author,author),
        document_date=CASE WHEN 'document_date'=ANY(CAST(:manual AS text[])) THEN :document_date ELSE document_date END,
        manual_fields=ARRAY(SELECT DISTINCT unnest(manual_fields || CAST(:manual AS text[]))),
        kind=coalesce(:kind,kind),favorite=coalesce(:favorite,favorite),archived=coalesce(:archived,archived),
        updated_at=now() WHERE id=:d""",
        d=doc,
        manual=list(body.model_fields_set.intersection({"title", "author", "document_date"})),
        **body.model_dump(exclude={"collection_ids", "tag_ids"}),
    )
    set_relations(db, doc, w, "collections", body.collection_ids)
    set_relations(db, doc, w, "tags", body.tag_ids)
    return one(db, document_query + " AND d.id=:d", d=doc)


@router.delete("/documents/{doc}", status_code=202, response_model=out.JobReceipt)
def delete_document(doc: str, user: User, db: Db):
    row = one(db, "SELECT workspace_id FROM documents WHERE id=:d", d=doc)
    if not row:
        raise missing()
    w = row["workspace_id"]
    member(db, user, w, True)
    lock_space(db, w)
    existing = one(
        db, "SELECT id FROM jobs WHERE workspace_id=:w AND kind='delete' AND target_id=:d", w=w, d=doc
    )
    if existing:
        return {"job_id": existing["id"]}
    run(db, "UPDATE documents SET deleted_at=now() WHERE id=:d", d=doc)
    run(db, "UPDATE workspaces SET export_epoch=export_epoch+1 WHERE id=:w", w=w)
    audit(db, w, user, "delete_document", doc)
    return {"job_id": enqueue_job(db, w, user, "delete", doc)["id"]}


@router.get("/documents/{doc}/versions", response_model=out.Page[out.Version])
def versions(doc: str, user: User, db: Db, limit: PageSize = 50, cursor: str | None = None):
    resource(db, "documents", doc, user)
    return page(
        db,
        """SELECT id,number,filename,file_type,size,sha256,source_url,created_at
        FROM document_versions WHERE document_id=:d""",
        {"d": doc},
        limit,
        cursor,
    )


@router.post(
    "/documents/{doc}/versions",
    status_code=202,
    response_model=out.IngestReceipt,
    max_body_size=upload_body_limit,
)
def new_version(
    doc: str,
    user: User,
    db: Db,
    file: Annotated[UploadFile, File()],
    source_url: Annotated[str | None, Form(max_length=2048)] = None,
    key: RequestKey = None,
):
    w = resource(db, "documents", doc, user, True)["workspace_id"]
    return upload(db, user, w, file, doc, None, source_url, [], [], key)


@router.post("/document-versions/{version}/reprocess", status_code=202, response_model=out.IngestReceipt)
def reprocess(version: str, user: User, db: Db, key: RequestKey = None):
    row = version_access(db, version, user, True)
    w = row["workspace_id"]
    lock_space(db, w)
    version_access(db, version, user, True)
    operation = f"reprocess/{version}"
    previous, fingerprint = replay(db, w, user, operation, key, version)
    if previous:
        return ingestion_receipt(db, previous, True)
    job = new_extraction(db, w, user, row["document_id"], version)
    save_request(db, w, user, operation, key, fingerprint, job["id"])
    return ingestion_receipt(db, job)


@router.get(
    "/document-versions/{version}/content",
    response_class=FileResponse,
    responses={
        200: {"description": "原文件", "content": {kind: {} for kind in media_types.values()}},
        206: {"description": "请求的字节区间"},
    },
)
def original(version: str, user: User, db: Db):
    row = version_access(db, version, user)
    path = directory("files") / row["storage_key"]
    if not path.is_file():
        raise Problem(410, "file_unavailable", "原文件已不可用。")
    return FileResponse(
        path,
        media_type=media_types[row["file_type"]],
        filename=row["filename"],
        content_disposition_type="inline" if row["file_type"] == "PDF" else "attachment",
        headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"},
    )


@router.get("/document-versions/{version}/blocks", response_model=out.Blocks)
def blocks(
    version: str,
    user: User,
    db: Db,
    extraction_id: str | None = None,
    after: Annotated[int, Query(ge=-1)] = -1,
    limit: PageSize = 50,
):
    version_access(db, version, user)
    extraction = one(
        db,
        """SELECT id,status,warning FROM extractions WHERE version_id=:v
        AND (CAST(:e AS text) IS NULL OR id=:e) ORDER BY
        (status IN ('ready','partial','needs_ocr')) DESC,created_at DESC LIMIT 1""",
        v=version,
        e=extraction_id,
    )
    if not extraction:
        raise missing()
    rows = many(
        db,
        """SELECT id,ordinal,page_index,body FROM source_blocks WHERE extraction_id=:e
        AND ordinal>:n ORDER BY ordinal LIMIT :limit""",
        e=extraction["id"],
        n=after,
        limit=limit + 1,
    )
    return {
        "extraction": extraction,
        "total": one(db, "SELECT count(*) AS n FROM source_blocks WHERE extraction_id=:e", e=extraction["id"])["n"],
        "items": rows[:limit],
        "next_after": rows[limit - 1]["ordinal"] if len(rows) > limit else None,
    }
