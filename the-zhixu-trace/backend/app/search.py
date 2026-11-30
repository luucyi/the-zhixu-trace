from collections import Counter
from datetime import datetime
from typing import Literal

from fastapi import APIRouter
from pydantic import Field, model_validator

from . import models
from .auth import Input, Name, User, member
from .contracts import DocumentHit, Items, NoteHit
from .core import Db, as_json, many, settings
from .parsing import excerpt, query_terms, terms

router = APIRouter(tags=["检索"])


class Scope(Input):
    document_ids: list[str] | None = Field(default=None, max_length=100)
    collection_id: str | None = None
    tag_id: str | None = None
    author: str | None = Field(default=None, max_length=240)
    file_type: Literal["PDF", "MD", "TXT"] | None = None
    created_from: datetime | None = None
    created_to: datetime | None = None
    include_archived: bool = False
    include_notes: bool = True
    include_documents: bool = True

    @model_validator(mode="after")
    def valid_dates(self):
        for date in (self.created_from, self.created_to):
            if date and date.tzinfo is None:
                raise ValueError("筛选日期须包含时区")
        if self.created_from and self.created_to and self.created_from > self.created_to:
            raise ValueError("起始日期不能晚于结束日期")
        return self


class SearchInput(Input):
    query: Name
    scope: Scope = Field(default_factory=Scope)
    limit: int = Field(default=15, ge=1, le=50)
    cursor: int = Field(default=0, ge=0, le=180)


class SearchResults(Items[DocumentHit | NoteHit]):
    next_cursor: int | None
    mode: Literal["keyword", "hybrid"]
    notice: str | None
    scope: Scope


def search(db, w, body):
    scope = body.scope
    tokens = list(dict.fromkeys(terms(body.query)))
    useful = query_terms(body.query)
    params = {"w": w, "q": " | ".join(useful[:48]), "raw": body.query}
    where = ["d.workspace_id=:w", "d.deleted_at IS NULL"]
    note_where = ["n.workspace_id=:w"]
    if not scope.include_archived:
        where.append("NOT d.archived")
    if scope.document_ids is not None:
        where.append("d.id=ANY(CAST(:ids AS text[]))")
        params["ids"] = scope.document_ids
    for key, clause in {
        "collection_id": "EXISTS(SELECT 1 FROM document_collections dc WHERE dc.document_id=d.id AND dc.collection_id=:collection_id)",
        "tag_id": "EXISTS(SELECT 1 FROM document_tags dt WHERE dt.document_id=d.id AND dt.tag_id=:tag_id)",
        "file_type": "v.file_type=:file_type",
        "author": "strpos(lower(d.author),lower(:author))>0",
        "created_from": "d.created_at>=:created_from",
        "created_to": "d.created_at<=:created_to",
    }.items():
        if (value := getattr(scope, key)) is not None:
            where.append(clause)
            params[key] = value
            if key in {"created_from", "created_to"}:
                note_where.append(clause.replace("d.created_at", "n.created_at"))
            if key == "collection_id":
                note_where.append("n.collection_id=:collection_id")
    source = """SELECT c.id,'document' AS kind,d.id AS document_id,d.title,v.id AS version_id,
        b.extraction_id,b.id AS block_id,b.page_index,b.ordinal,c.start_offset,c.end_offset,
        substring(b.body FROM c.start_offset+1 FOR c.end_offset-c.start_offset) AS text"""
    joins = """ FROM chunks c JOIN source_blocks b ON c.block_id=b.id
        JOIN documents d ON d.published_extraction_id=b.extraction_id
        JOIN extractions e ON e.id=b.extraction_id JOIN document_versions v ON v.id=e.version_id WHERE """
    source_scope = joins + " AND ".join(where)
    query = "to_tsquery('simple',:q)"
    by_keyword = []
    if tokens and scope.include_documents:
        title_match = "strpos(lower(d.title),lower(:raw))>0"
        by_keyword = many(
            db,
            source
            + f",ts_rank_cd(c.lexemes,{query})+({title_match})::int AS score"
            + source_scope
            + f" AND (c.lexemes @@ {query} OR {title_match}) ORDER BY score DESC,d.id,b.ordinal,c.start_offset LIMIT 90",
            **params,
        )
    if tokens and scope.include_notes and scope.document_ids is None and not (scope.tag_id or scope.file_type or scope.author):
        notes = many(
            db,
            f"""SELECT n.id,'note' AS kind,n.id AS note_id,n.title,n.body AS text,
            ts_rank_cd(n.lexemes,{query}) AS score FROM notes n WHERE """
            + " AND ".join(note_where)
            + f" AND n.lexemes @@ {query} ORDER BY score DESC,n.id LIMIT 90",
            **params,
        )
        for note in notes:
            _, note["text"] = excerpt(note["text"], body.query, useful or tokens, 900)
        by_keyword = sorted(by_keyword + notes, key=lambda hit: (-hit["score"], hit["id"]))
    by_vector = []
    notice = "向量模型未启用，使用关键词检索。"
    if not scope.include_documents:
        notice = None
    elif settings.ollama_url and settings.embedding_model:
        try:
            vector = models.embed(w, [body.query])[0]
            by_vector = many(
                db,
                source
                + ",(c.embedding <=> CAST(:vec AS vector)) AS distance"
                + source_scope
                + """ AND c.embedding_model=:model AND vector_dims(c.embedding)=:dim
                ORDER BY distance,c.id LIMIT 90""",
                **params,
                vec=as_json(vector),
                dim=len(vector),
                model=settings.embedding_model,
            )
            notice = None if by_vector else "当前范围没有对应模型的向量，使用关键词检索。"
        except models.ModelUnavailable as exc:
            notice = f"{exc}，已使用关键词检索。"
    ranks = Counter()
    hits = {}
    for method, group in (("keyword", by_keyword), ("vector", by_vector)):
        for rank, item in enumerate(group, 1):
            key = (item["kind"], item["id"])
            ranks[key] += 1 / (60 + rank)
            if key not in hits:
                hits[key] = {k: v for k, v in item.items() if k not in {"score", "distance"}}
                hits[key]["methods"] = []
            hits[key]["methods"].append(method)
    # Show two hits per source before filling the rest of the result list.
    counts = Counter()
    first, remaining = [], []
    for key in sorted(ranks, key=lambda k: (-ranks[k], k)):
        hit = hits[key]
        source_id = hit.get("document_id") or hit["id"]
        counts[source_id] += 1
        (first if counts[source_id] <= 2 else remaining).append(hit)
    ranked = first + remaining
    end = body.cursor + body.limit
    return {
        "items": ranked[body.cursor : end],
        "next_cursor": end if end < len(ranked) and end <= 180 else None,
        "mode": "hybrid" if by_vector else "keyword",
        "notice": notice,
        "scope": scope.model_dump(mode="json"),
    }


@router.post("/workspaces/{w}/search", response_model=SearchResults)
def search_workspace(w: str, body: SearchInput, user: User, db: Db):
    member(db, user, w)
    return search(db, w, body)
