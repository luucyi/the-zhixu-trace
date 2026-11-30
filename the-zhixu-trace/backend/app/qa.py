import math

from fastapi import APIRouter
from pydantic import Field

from . import contracts as out
from . import models
from .auth import Input, User, member, resource
from .core import Db, PageSize, RequestKey, as_json, many, one, page, run, settings
from .evidence import Anchor, read_citation, save_citation
from .jobs import enqueue_job, event, replay
from .parsing import STOP_TERMS, excerpt, query_terms, terms
from .search import Scope, SearchInput, search

router = APIRouter(tags=["问答"])


class Question(Input):
    question: str = Field(min_length=1, max_length=240, pattern=r"\S")
    scope: Scope = Field(default_factory=Scope)


@router.post("/workspaces/{w}/questions", status_code=202, response_model=out.QuestionReceipt)
def ask(w: str, body: Question, user: User, db: Db, key: RequestKey = None):
    member(db, user, w, True)
    packet = body.model_dump(mode="json")
    previous, sig = replay(db, w, user, "question", key, packet)
    if previous:
        return {"job_id": previous["id"], "message_id": previous["target_id"]}
    row = one(
        db,
        """INSERT INTO messages(workspace_id,question,scope) VALUES (:w,:q,CAST(:s AS jsonb))
        RETURNING id""",
        w=w,
        q=body.question,
        s=as_json(packet["scope"]),
    )
    job = enqueue_job(db, w, user, "question", row["id"], key, sig)
    return {"job_id": job["id"], "message_id": row["id"]}


def get_evidence(db, job):
    message = resource(db, "messages", job["target_id"], job["user_id"])
    scope = Scope.model_validate(message["scope"]).model_copy(update={"include_notes": False})
    hits = search(db, job["workspace_id"], SearchInput(query=message["question"], scope=scope, limit=6))
    return message["question"], hits["items"]


def compose_answer(workspace, question, hits):
    tokens = query_terms(question)
    needed = set(tokens) - STOP_TERMS
    threshold = max(1, math.ceil(len(needed) * 0.6))

    def supported(text):
        return len(needed.intersection(terms(text))) >= threshold

    hits = [hit for hit in hits if supported(hit["text"])]
    insufficient = ("insufficient", "当前资料中没有足以回答该问题的原文。", [])
    if not hits:
        return insufficient
    notice = "以下内容为检索命中的原文摘录。"
    if settings.ollama_url and settings.chat_model:
        try:
            verified = []
            for repair in (False, True):
                claims = models.generate(workspace, question, hits, repair)
                if claims is None:
                    continue
                valid = [value for claim in claims if (value := models.validate_claim(claim, hits))]
                if len(valid) == len(claims):
                    if valid:
                        return "generated", None, valid
                    return "insufficient", "当前资料不足以支持回答。", []
                verified = valid
            if verified:
                return "generated", "已略去引用未通过校验的结论。", verified
            return "insufficient", "模型回答未通过原文引用校验。", []
        except models.ModelUnavailable as exc:
            notice = f"{exc}，以下为原文摘录。"
    claims = []
    for hit in hits:
        offset, quote = excerpt(hit["text"], question, tokens, 360)
        if not supported(quote):
            continue
        start = hit["start_offset"] + offset
        claims.append(
            {
                "kind": "excerpt",
                "body": quote,
                "sources": [(hit["block_id"], start, start + len(quote))],
            }
        )
        if len(claims) == 4:
            break
    return ("extractive", notice, claims) if claims else insufficient


def publish_answer(db, job, result):
    mode, notice, claims = result
    accepted = 0
    for claim in claims:
        # A document may have been deleted while the model was running.
        sources = claim["sources"]
        ids = list({b for b, _, _ in sources})
        visible = one(
            db,
            """SELECT count(*) AS n FROM source_blocks b JOIN extractions e ON e.id=b.extraction_id
            JOIN document_versions v ON v.id=e.version_id JOIN documents d ON d.id=v.document_id
            WHERE b.id=ANY(CAST(:ids AS text[])) AND d.workspace_id=:w AND d.deleted_at IS NULL""",
            ids=ids,
            w=job["workspace_id"],
        )
        if visible["n"] != len(ids):
            continue
        row = one(
            db,
            """INSERT INTO answer_claims(message_id,ordinal,kind,body) VALUES (:m,:n,:k,:b) RETURNING id""",
            m=job["target_id"],
            n=accepted,
            k=claim["kind"],
            b=claim["body"],
        )
        for block, start, end in sources:
            cid = save_citation(
                db, job["workspace_id"], Anchor(block_id=block, start_offset=start, end_offset=end)
            )
            run(db, "INSERT INTO claim_sources VALUES (:id,:c)", id=row["id"], c=cid)
        event(db, job["id"], "claim", {"message_id": job["target_id"], "claim_id": row["id"]})
        accepted += 1
    if claims and not accepted:
        mode, notice = "insufficient", "相关资料已删除，当前证据不足。"
    run(
        db,
        "UPDATE messages SET mode=:mode,notice=:n,model=:model,prompt_version=:p WHERE id=:id",
        mode=mode,
        n=notice,
        model=settings.chat_model if mode == "generated" else None,
        p="evidence-1" if mode == "generated" else None,
        id=job["target_id"],
    )


def render_message(db, row):
    w = row["workspace_id"]
    claims = many(
        db, "SELECT id,ordinal,kind,body FROM answer_claims WHERE message_id=:m ORDER BY ordinal", m=row["id"]
    )
    for claim in claims:
        refs = many(
            db,
            "SELECT citation_id FROM claim_sources WHERE claim_id=:id ORDER BY citation_id",
            id=claim["id"],
        )
        citations = [read_citation(db, w, r["citation_id"]) for r in refs]
        available = bool(citations) and all(c["availability"] == "available" for c in citations)
        if not available:
            claim["body"] = None
        claim.update(citations=citations, availability="available" if available else "source_deleted")
    job = one(db, "SELECT id,status FROM jobs WHERE kind='question' AND target_id=:m", m=row["id"])
    return {**row, "job": job, "claims": claims}


@router.get("/messages/{key}", response_model=out.Answer)
def answer(key: str, user: User, db: Db):
    return render_message(db, resource(db, "messages", key, user))


@router.get("/workspaces/{w}/messages", response_model=out.Page[out.Message])
def questions(w: str, user: User, db: Db, limit: PageSize = 30, cursor: str | None = None):
    member(db, user, w)
    return page(
        db,
        "SELECT id,question,scope,mode,created_at FROM messages WHERE workspace_id=:w",
        {"w": w},
        limit,
        cursor,
    )
