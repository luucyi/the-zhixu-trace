import asyncio
import logging
from typing import Annotated

from fastapi import APIRouter, Header, Request
from fastapi.responses import StreamingResponse

from . import contracts as out
from .auth import User, cookie_name, current_session, member, resource
from .core import Db, PageSize, Problem, as_json, digest, engine, many, one, page, run

router = APIRouter(tags=["作业"])
terminal = {"succeeded", "failed", "cancelled"}


def event(db, job_id, kind, data):
    row = one(
        db,
        """INSERT INTO job_events(job_id,event,data,created_at)
        SELECT id,:e,CAST(:v AS jsonb) || jsonb_build_object('elapsed_ms',
        round(extract(epoch FROM clock_timestamp()-created_at)*1000,2)),clock_timestamp() FROM jobs WHERE id=:j
        RETURNING data->>'elapsed_ms' AS duration""",
        j=job_id,
        e=kind,
        v=as_json(data),
    )
    logging.getLogger(__name__).info("job=%s stage=%s elapsed_ms=%s", job_id, data.get("stage", kind), row["duration"])


def replay(db, workspace, user, kind, key, payload):
    fingerprint = digest(as_json(payload))
    if key:
        run(
            db,
            "SELECT pg_advisory_xact_lock(hashtextextended(:key,0))",
            key=as_json([workspace, user, kind, key]),
        )
        previous = one(
            db,
            """SELECT j.*,r.fingerprint AS saved_fingerprint FROM request_keys r JOIN jobs j ON j.id=r.job_id
            WHERE r.workspace_id=:w AND r.user_id=:u AND r.operation=:k AND r.request_key=:key""",
            w=workspace,
            u=user,
            k=kind,
            key=key,
        )
        if previous and previous["saved_fingerprint"] != fingerprint:
            raise Problem(409, "idempotency_conflict", "这个幂等键已用于另一项请求。")
        return previous, fingerprint
    return None, fingerprint


def save_request(db, workspace, user, operation, key, fingerprint, job_id):
    if key:
        run(
            db,
            """INSERT INTO request_keys(workspace_id,user_id,operation,request_key,fingerprint,job_id)
            VALUES (:w,:u,:op,:key,:sig,:j)""",
            w=workspace,
            u=user,
            op=operation,
            key=key,
            sig=fingerprint,
            j=job_id,
        )


def enqueue_job(db, workspace, user, kind, target, key=None, fingerprint=None):
    job = one(
        db,
        """INSERT INTO jobs(workspace_id,user_id,kind,target_id)
        VALUES (:w,:u,:k,:t) RETURNING *""",
        w=workspace,
        u=user,
        k=kind,
        t=target,
    )
    save_request(db, workspace, user, kind, key, fingerprint, job["id"])
    event(db, job["id"], "stage", {"stage": "queued"})
    return job


def public_job(job):
    return {
        k: job[k]
        for k in (
            "id",
            "workspace_id",
            "kind",
            "target_id",
            "status",
            "stage",
            "attempts",
            "error",
            "created_at",
        )
    }


def audit(db, workspace, user, action, target):
    run(
        db,
        "INSERT INTO audit_events(workspace_id,user_id,action,target_id) VALUES (:w,:u,:a,:t)",
        w=workspace,
        u=user,
        a=action,
        t=target,
    )


def set_extraction_status(db, job, status, warning=None):
    if job["kind"] == "ingest":
        run(
            db,
            "UPDATE extractions SET status=:s, warning=:msg WHERE id=:t",
            s=status,
            msg=warning,
            t=job["target_id"],
        )


@router.get("/jobs/{job_id}", response_model=out.Job)
def job_detail(job_id: str, user: User, db: Db):
    return public_job(resource(db, "jobs", job_id, user))


@router.get("/workspaces/{w}/jobs", response_model=out.Page[out.Job])
def list_jobs(w: str, user: User, db: Db, limit: PageSize = 30, cursor: str | None = None):
    member(db, user, w)
    return page(
        db,
        """SELECT id,workspace_id,kind,target_id,status,stage,attempts,error,created_at FROM jobs
        WHERE workspace_id=:w""",
        {"w": w},
        limit,
        cursor,
    )


@router.post("/jobs/{job_id}/retry", status_code=202, response_model=out.Job)
def retry(job_id: str, user: User, db: Db):
    resource(db, "jobs", job_id, user, True)
    job = one(
        db,
        """UPDATE jobs SET status='queued',stage='queued',dispatched_at=NULL,attempts=0,
        runner=NULL,lease_until=NULL,error=NULL WHERE id=:j AND status IN ('failed','cancelled') RETURNING *""",
        j=job_id,
    )
    if not job:
        raise Problem(409, "job_state", "只有失败或已取消的任务可以重试。")
    set_extraction_status(db, job, "queued")
    event(db, job_id, "stage", {"stage": "queued"})
    return public_job(job)


@router.post("/jobs/{job_id}/cancel", response_model=out.Job)
def cancel(job_id: str, user: User, db: Db):
    resource(db, "jobs", job_id, user, True)
    job = one(
        db,
        """UPDATE jobs SET status='cancelled',stage='cancelled',runner=NULL,lease_until=NULL
        WHERE id=:j AND status IN ('running','queued') AND kind <> 'delete' RETURNING *""",
        j=job_id,
    )
    if not job:
        raise Problem(409, "job_state", "当前任务无法取消。")
    set_extraction_status(db, job, "cancelled")
    event(db, job_id, "cancelled", {"status": "cancelled"})
    return public_job(job)


@router.get(
    "/jobs/{job_id}/events",
    response_class=StreamingResponse,
    responses={200: {"description": "通过 Last-Event-ID 续传", "content": {"text/event-stream": {}}}},
)
def events(
    job_id: str,
    request: Request,
    user: User,
    db: Db,
    last_event_id: Annotated[int, Header(alias="Last-Event-ID", ge=0)] = 0,
):
    resource(db, "jobs", job_id, user)
    token = request.cookies.get(cookie_name)

    def read(after):
        with engine.begin() as conn:
            identity = current_session(conn, token)
            job = resource(conn, "jobs", job_id, identity["id"])
            rows = many(
                conn,
                """SELECT id,event,data FROM job_events WHERE job_id=:j AND id>:n
                ORDER BY id LIMIT 100""",
                j=job_id,
                n=after,
            )
            return rows, job["status"]

    async def stream():
        after = last_event_id
        idle = 0
        while not await request.is_disconnected():
            try:
                rows, status = await asyncio.to_thread(read, after)
            except Problem:
                return
            for row in rows:
                after = row["id"]
                yield f"id: {after}\nevent: {row['event']}\ndata: {as_json(row['data'])}\n\n"
            if len(rows) == 100:
                continue
            if status in terminal:
                return
            if idle % 15 == 0:
                yield "event: heartbeat\ndata: {}\n\n"
            idle += 1
            await asyncio.sleep(1)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
