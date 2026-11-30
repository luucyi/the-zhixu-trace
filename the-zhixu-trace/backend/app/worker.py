import logging
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile

from celery import Celery, signals
from sqlalchemy import text

from . import models
from .auth import member
from .core import Problem, as_json, engine, lock_space, one, run, settings, uid
from .exports import check_export, purge_document, write_archive
from .jobs import event, set_extraction_status
from .parsing import chunks, parse, terms
from .qa import compose_answer, get_evidence, publish_answer
from .storage import directory

log = logging.getLogger(__name__)
celery = Celery("trace", broker=settings.redis_url)
celery.conf.update(
    task_default_queue="trace",
    task_ignore_result=True,
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    task_soft_time_limit=300,
    task_time_limit=330,
    broker_connection_retry_on_startup=True,
    broker_connection_timeout=3,
    broker_transport_options={"visibility_timeout": 420, "socket_timeout": 3, "socket_connect_timeout": 3},
)


@signals.worker_process_init.connect
def reset_connection_pool(**kwargs):
    engine.dispose(close=False)


class Superseded(Exception):
    """The caller no longer owns this attempt (cancel, timeout or concurrent delivery)."""


def stage(job, name):
    with engine.begin() as db:
        row = one(
            db,
            """UPDATE jobs SET stage=:s,lease_until=now()+interval '6 minutes'
            WHERE id=:j AND runner=:r AND status='running' RETURNING id""",
            s=name,
            j=job["id"],
            r=job["runner"],
        )
        if not row:
            raise Superseded
        event(db, job["id"], "stage", {"stage": name})


@contextmanager
def publication(job):
    with engine.begin() as db:
        lock_space(db, job["workspace_id"])
        row = one(
            db,
            "SELECT id FROM jobs WHERE id=:j AND runner=:r AND status='running' FOR UPDATE",
            j=job["id"],
            r=job["runner"],
        )
        if not row:
            raise Superseded
        member(db, job["user_id"], job["workspace_id"], True)
        yield db
        run(
            db,
            "UPDATE jobs SET status='succeeded',stage='completed',runner=NULL,lease_until=NULL WHERE id=:j",
            j=job["id"],
        )
        event(db, job["id"], "completed", {"status": "succeeded"})


def ingest(job):
    target = job["target_id"]
    lookup = """SELECT e.id,v.id AS version_id,v.file_type,v.storage_key,d.id AS document_id
        FROM extractions e JOIN document_versions v ON v.id=e.version_id JOIN documents d ON d.id=v.document_id
        WHERE e.id=:e AND d.workspace_id=:w AND d.deleted_at IS NULL"""
    with engine.begin() as db:
        member(db, job["user_id"], job["workspace_id"], True)
        row = one(db, lookup, e=target, w=job["workspace_id"])
    if not row:
        raise Problem(410, "deleted", "资料已删除。")
    stage(job, "parsing")
    metadata = {}
    blocks, status, warning = parse(directory("files") / row["storage_key"], row["file_type"], metadata)
    stage(job, "indexing")
    block_rows, chunk_rows, passages = [], [], []
    for block in blocks:
        block_id = uid()
        block_rows.append(dict(id=block_id, e=target, n=block.ordinal, p=block.page_index, b=block.body))
        for start, end in chunks(block.body):
            body = block.body[start:end]
            passages.append(body)
            chunk_rows.append(
                dict(b=block_id, start=start, end=end, terms=" ".join(terms(body)), vector=None, model=None)
            )
    if settings.ollama_url and settings.embedding_model and passages:
        stage(job, "embedding")
        try:
            for i in range(0, len(passages), 32):
                for item, vec in zip(
                    chunk_rows[i : i + 32],
                    models.embed(job["workspace_id"], passages[i : i + 32]),
                    strict=True,
                ):
                    item.update(vector=as_json(vec), model=settings.embedding_model)
        except models.ModelUnavailable as exc:
            for item in chunk_rows:
                item.update(vector=None, model=None)
            warning = " ".join(filter(None, [warning, f"{exc}，已建立关键词索引，可重新解析补建向量。"]))
    with publication(job) as db:
        if not one(db, lookup, e=target, w=job["workspace_id"]):
            raise Problem(410, "deleted", "资料已删除。")
        if block_rows:
            db.execute(
                text(
                    "INSERT INTO source_blocks(id,extraction_id,ordinal,page_index,body) VALUES (:id,:e,:n,:p,:b)"
                ),
                block_rows,
            )
        if chunk_rows:
            db.execute(
                text("""INSERT INTO chunks(block_id,start_offset,end_offset,tokens,embedding,embedding_model)
                VALUES (:b,:start,:end,:terms,CAST(:vector AS vector),:model)"""),
                chunk_rows,
            )
        set_extraction_status(db, job, status, warning)
        for field, value in metadata.items():
            run(db, f"""UPDATE documents SET {field}=:value WHERE id=:d AND requested_extraction_id=:e
                AND NOT (:field=ANY(manual_fields))""", value=value, field=field, d=row["document_id"], e=target)
        # Only the most recently requested batch can replace the published searchable index.
        if chunk_rows:
            run(
                db,
                """UPDATE documents SET published_extraction_id=:e,updated_at=now()
                WHERE id=:d AND requested_extraction_id=:e""",
                e=target,
                d=row["document_id"],
            )


def answer(job):
    stage(job, "retrieving")
    with engine.begin() as db:
        question, hits = get_evidence(db, job)
    stage(job, "checking_evidence")
    result = compose_answer(job["workspace_id"], question, hits)
    with publication(job) as db:
        publish_answer(db, job, result)


def export(job):
    stage(job, "archiving")
    with NamedTemporaryFile(dir=directory("incoming"), prefix="trace-", delete=False) as handle:
        temp = Path(handle.name)
    try:
        with engine.begin() as db:
            run(db, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            write_archive(db, job, temp)
        with publication(job) as db:
            row = check_export(db, job["target_id"], job["user_id"])
            temp.replace(directory("exports") / row["id"])
            run(db, "UPDATE exports SET ready=true WHERE id=:id", id=row["id"])
    finally:
        temp.unlink(missing_ok=True)


def fail_attempt(db, job, message, retryable=False):
    retry = retryable and job["attempts"] < 3
    state = "queued" if retry else "failed"
    row = one(
        db,
        """UPDATE jobs SET status=:s,stage=:s,error=:msg,dispatched_at=NULL,runner=NULL,lease_until=NULL
        WHERE id=:j AND runner=:r AND status='running' RETURNING id""",
        s=state,
        msg=message,
        j=job["id"],
        r=job["runner"],
    )
    if row:
        set_extraction_status(db, job, state, message)
        event(db, job["id"], "stage" if retry else "failed", {"stage": state, "message": message})


@celery.task(name="trace.execute")
def execute(job_id):
    with engine.begin() as db:
        job = one(
            db,
            """UPDATE jobs SET status='running',stage='starting',attempts=attempts+1,error=NULL,
            runner=:r,lease_until=now()+interval '6 minutes' WHERE id=:j AND status='queued' RETURNING *""",
            r=uid(),
            j=job_id,
        )
        if not job:
            return
        set_extraction_status(db, job, "running")
        event(db, job_id, "stage", {"stage": "starting", "attempt": job["attempts"]})
    try:
        if job["kind"] == "delete":
            with publication(job) as db:
                purge_document(db, job)
        else:
            {"ingest": ingest, "question": answer, "export": export}[job["kind"]](job)
    except Superseded:
        return
    except Problem as exc:
        log.warning("job=%s stage=failed error=%s", job_id, exc.code)
        with engine.begin() as db:
            fail_attempt(db, job, exc.message)
    except Exception as exc:
        # SQL parameters, model bodies and parser messages may contain private text.
        log.error("job=%s failed error_type=%s", job_id, type(exc).__name__)
        with engine.begin() as db:
            fail_attempt(db, job, "后台处理失败，请查看作业状态并重试。", retryable=True)
