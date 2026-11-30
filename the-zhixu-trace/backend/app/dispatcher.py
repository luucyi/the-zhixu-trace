import logging
import time

from .core import engine, many, run
from .exports import clear_invalid_exports
from .storage import reconcile_files
from .worker import celery, fail_attempt

log = logging.getLogger(__name__)


def dispatch():
    with engine.begin() as db:
        stale = many(
            db,
            """SELECT * FROM jobs WHERE status='running' AND lease_until<=now()
            LIMIT 20 FOR UPDATE SKIP LOCKED""",
        )
        for job in stale:
            fail_attempt(db, job, "后台进程中断，任务租约已到期。", retryable=True)
    with engine.begin() as db:
        queued = many(
            db,
            """SELECT id FROM jobs WHERE status='queued' AND
            (dispatched_at IS NULL OR dispatched_at<now()-interval '30 seconds')
            ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED""",
        )
        for job in queued:
            celery.send_task("trace.execute", args=[job["id"]], retry=False)
            run(db, "UPDATE jobs SET dispatched_at=now() WHERE id=:id", id=job["id"])


def main():
    logging.basicConfig(level=logging.INFO)
    cleaned = 0
    reconciled = 0
    while True:
        try:
            dispatch()
            if time.monotonic() - cleaned >= 60:
                with engine.begin() as db:
                    clear_invalid_exports(db)
                cleaned = time.monotonic()
            if time.monotonic() - reconciled >= 3600:
                with engine.begin() as db:
                    reconcile_files(db)
                reconciled = time.monotonic()
        except Exception as exc:
            log.warning("dispatch retry error_type=%s", type(exc).__name__)
        time.sleep(1)


if __name__ == "__main__":
    main()
