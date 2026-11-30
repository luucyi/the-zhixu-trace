import json
from datetime import datetime, timezone
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import APIRouter
from fastapi.responses import FileResponse

from . import contracts as out
from .auth import User, member, resource
from .core import Db, Problem, RequestKey, lock_space, many, one, run
from .documents import document_query
from .evidence import read_citation
from .jobs import audit, enqueue_job, replay
from .notes import details
from .qa import render_message
from .storage import directory

router = APIRouter(tags=["导出"])


@router.post("/workspaces/{w}/exports", status_code=202, response_model=out.ExportReceipt)
def request_export(w: str, user: User, db: Db, key: RequestKey = None):
    member(db, user, w, True)
    lock_space(db, w)
    job, sig = replay(db, w, user, "export", key, [])
    if not job:
        row = one(
            db,
            """INSERT INTO exports(workspace_id,epoch) SELECT id,export_epoch FROM workspaces
            WHERE id=:w RETURNING id""",
            w=w,
        )
        job = enqueue_job(db, w, user, "export", row["id"], key, sig)
        audit(db, w, user, "export", row["id"])
    return {"job_id": job["id"], "export_id": job["target_id"]}


def check_export(db, key, user, require_ready=False):
    row = resource(db, "exports", key, user)
    current = one(db, "SELECT export_epoch FROM workspaces WHERE id=:w", w=row["workspace_id"])
    if row["epoch"] != current["export_epoch"] or row["expires_at"] <= datetime.now(timezone.utc):
        raise Problem(410, "export_expired", "导出已过期或资料已删除，请重新导出。")
    if require_ready and not row["ready"]:
        raise Problem(409, "export_pending", "导出文件仍在生成。")
    return row


@router.get(
    "/exports/{key}/download",
    response_class=FileResponse,
    responses={200: {"description": "私有导出文件", "content": {"application/zip": {}}}},
)
def download_export(key: str, user: User, db: Db):
    check_export(db, key, user, True)
    path = directory("exports") / key
    if not path.is_file():
        raise Problem(410, "export_unavailable", "导出文件已不可用。")
    return FileResponse(path, filename="trace-workspace.zip", media_type="application/zip")


def write_archive(db, job, path):
    w = job["workspace_id"]
    check_export(db, job["target_id"], job["user_id"])

    def write_json(archive, name, content):
        archive.writestr(
            name, json.dumps(content, ensure_ascii=False, indent=2, default=lambda dt: dt.isoformat())
        )

    with ZipFile(path, "w", ZIP_DEFLATED, compresslevel=4) as archive:
        documents = many(db, document_query + " AND d.workspace_id=:w ORDER BY d.id", w=w)
        for doc in documents:
            versions = many(
                db, "SELECT * FROM document_versions WHERE document_id=:d ORDER BY number", d=doc["id"]
            )
            for version in versions:
                source = directory("files") / version.pop("storage_key")
                version["path"] = f"originals/{version['id']}.{version['file_type'].lower()}"
                archive.write(source, version["path"])
                version["extractions"] = many(
                    db, "SELECT * FROM extractions WHERE version_id=:v ORDER BY created_at", v=version["id"]
                )
                for ext in version["extractions"]:
                    blocks = many(
                        db,
                        "SELECT id,ordinal,page_index,body FROM source_blocks WHERE extraction_id=:e ORDER BY ordinal",
                        e=ext["id"],
                    )
                    ext["blocks_path"] = f"extractions/{ext['id']}.json"
                    write_json(archive, ext["blocks_path"], blocks)
            doc["versions"] = versions
        write_json(archive, "documents.json", documents)
        notes = []
        for item in many(db, "SELECT id FROM notes WHERE workspace_id=:w ORDER BY id", w=w):
            note = details(db, w, item["id"])
            for attachment in note["attachments"]:
                attachment["path"] = f"attachments/{attachment['id']}"
                row = one(db, "SELECT content FROM note_attachments WHERE id=:a", a=attachment["id"])
                archive.writestr(attachment["path"], bytes(row["content"]))
            note["path"] = f"notes/{note['id']}.md"
            archive.writestr(note["path"], f"# {note['title']}\n\n{note['body']}\n")
            notes.append(note)
        write_json(archive, "notes.json", notes)
        write_json(
            archive,
            "citations.json",
            [
                read_citation(db, w, r["id"])
                for r in many(db, "SELECT id FROM citations WHERE workspace_id=:w", w=w)
            ],
        )
        write_json(
            archive,
            "questions.json",
            [render_message(db, r) for r in many(db, "SELECT * FROM messages WHERE workspace_id=:w", w=w)],
        )
        for table in ("collections", "tags"):
            write_json(
                archive, f"{table}.json", many(db, f"SELECT * FROM {table} WHERE workspace_id=:w", w=w)
            )
        write_json(
            archive,
            "manifest.json",
            {
                "format_version": 1,
                "workspace": one(db, "SELECT id,name FROM workspaces WHERE id=:w", w=w),
                "exported_at": datetime.now(timezone.utc),
                "document_count": len(documents),
                "note_count": len(notes),
            },
        )


def purge_document(db, job):
    doc, w = job["target_id"], job["workspace_id"]
    deleted = one(
        db, "SELECT id FROM documents WHERE workspace_id=:w AND id=:d AND deleted_at IS NOT NULL", w=w, d=doc
    )
    if not deleted:
        return
    run(
        db,
        """UPDATE answer_claims SET body=NULL WHERE id IN (SELECT cs.claim_id FROM claim_sources cs
        JOIN citations c ON c.id=cs.citation_id WHERE c.document_id=:d)""",
        d=doc,
    )
    for item in many(db, "SELECT storage_key FROM document_versions WHERE document_id=:d", d=doc):
        (directory("files") / item["storage_key"]).unlink(missing_ok=True)
    run(db, "DELETE FROM document_versions WHERE document_id=:d", d=doc)
    run(db, "DELETE FROM document_tags WHERE document_id=:d", d=doc)
    run(db, "DELETE FROM document_collections WHERE document_id=:d", d=doc)
    run(db, "UPDATE documents SET title='',author='',favorite=false WHERE id=:d", d=doc)
    clear_invalid_exports(db, w)


def clear_invalid_exports(db, workspace=None):
    invalid = many(
        db,
        """SELECT x.id FROM exports x JOIN workspaces w ON w.id=x.workspace_id
        WHERE x.ready AND (x.epoch<>w.export_epoch OR x.expires_at<=now())
        AND (CAST(:w AS text) IS NULL OR x.workspace_id=:w) FOR UPDATE OF x SKIP LOCKED""",
        w=workspace,
    )
    for row in invalid:
        (directory("exports") / row["id"]).unlink(missing_ok=True)
        run(db, "UPDATE exports SET ready=false WHERE id=:id", id=row["id"])
