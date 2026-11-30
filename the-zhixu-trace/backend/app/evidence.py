from fastapi import APIRouter
from pydantic import Field

from . import contracts as out
from .auth import Input, User, member, resource
from .core import Db, Problem, missing, one

router = APIRouter(tags=["证据"])
source_query = """SELECT b.id AS block_id,b.body,b.page_index,b.ordinal,b.extraction_id,
    e.version_id,d.id AS document_id,d.workspace_id,d.title,v.file_type FROM source_blocks b
    JOIN extractions e ON e.id=b.extraction_id JOIN document_versions v ON v.id=e.version_id
    JOIN documents d ON d.id=v.document_id WHERE b.id=:b AND d.deleted_at IS NULL"""


class Anchor(Input):
    block_id: str
    start_offset: int = Field(ge=0)
    end_offset: int = Field(gt=0)
    quote: str | None = Field(default=None, max_length=10000)


def save_citation(db, w, anchor, document_id=None):
    block = one(db, source_query + " AND d.workspace_id=:w FOR SHARE OF d", b=anchor.block_id, w=w)
    if not block or (document_id and block["document_id"] != document_id):
        raise missing()
    start, end = anchor.start_offset, anchor.end_offset
    if not start < end <= len(block["body"]) or end - start > 10000:
        raise Problem(422, "invalid_offsets", "引用位置超出了原文范围。")
    if anchor.quote is not None and block["body"][start:end] != anchor.quote:
        raise Problem(422, "quote_mismatch", "摘录与指定位置的原文不一致。")
    return one(
        db,
        """INSERT INTO citations(workspace_id,document_id,version_id,extraction_id,block_id,start_offset,end_offset)
        VALUES (:w,:d,:v,:e,:b,:s,:end) RETURNING id""",
        w=w,
        d=block["document_id"],
        v=block["version_id"],
        e=block["extraction_id"],
        b=anchor.block_id,
        s=start,
        end=end,
    )["id"]


def read_citation(db, w, key):
    ref = one(db, "SELECT * FROM citations WHERE id=:id AND workspace_id=:w", id=key, w=w)
    if not ref:
        raise missing()
    block = one(db, source_query + " AND d.workspace_id=:w", b=ref["block_id"], w=w)
    if not block:
        return {**ref, "availability": "deleted", "quote": None, "context": None}
    start, end = ref["start_offset"], ref["end_offset"]
    return {
        **ref,
        "availability": "available",
        "title": block["title"],
        "quote": block["body"][start:end],
        "context": block["body"][max(0, start - 180) : end + 180],
        "context_start_offset": max(0, start - 180),
        "locator": {
            "kind": "pdf" if block["file_type"] == "PDF" else "paragraph",
            "page_index": block["page_index"],
            "ordinal": block["ordinal"],
            "start_offset": start,
            "end_offset": end,
        },
    }


@router.get("/source-blocks/{block_id}", response_model=out.SourceBlock)
def source_block(block_id: str, user: User, db: Db):
    block = one(db, source_query, b=block_id)
    if not block:
        raise missing()
    member(db, user, block["workspace_id"])
    return block


@router.post("/workspaces/{w}/citations", status_code=201, response_model=out.Citation)
def create_citation(w: str, body: Anchor, user: User, db: Db):
    member(db, user, w, True)
    return read_citation(db, w, save_citation(db, w, body))


@router.get("/citations/{key}", response_model=out.Citation)
def citation(key: str, user: User, db: Db):
    ref = resource(db, "citations", key, user)
    return read_citation(db, ref["workspace_id"], key)
