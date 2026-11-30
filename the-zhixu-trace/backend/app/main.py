import logging
from time import perf_counter

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from redis.exceptions import RedisError
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from starlette.exceptions import HTTPException

from . import auth, documents, evidence, exports, jobs, notes, organization, qa, search
from .contracts import Error
from .core import Problem, broker, engine, one, settings, uid

app = FastAPI(
    title="知序 Trace API",
    version="0.1.0",
    description="私有资料、检索、原文证据和笔记。",
    max_body_size=1024 * 1024,
)
for module in (auth, documents, organization, search, evidence, notes, qa, jobs, exports):
    app.include_router(
        module.router,
        prefix="/api/v1",
        responses={s: {"model": Error} for s in (401, 403, 404, 409, 413, 422, 429)},
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "PATCH", "HEAD", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token", "Idempotency-Key", "Last-Event-ID", "Range"],
    expose_headers=["X-Request-ID", "Content-Range", "Accept-Ranges"],
)


def error(request, status, code, message, **extra):
    request.state.error_code = code
    return JSONResponse(
        {"code": code, "message": message, "request_id": request.state.request_id, **extra},
        status_code=status,
    )


@app.exception_handler(Problem)
async def business_error(request, exc):
    return error(request, exc.status, exc.code, exc.message)


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return error(
        request,
        422,
        "validation",
        "请求字段无效。",
        fields=[{"field": e["loc"], "message": e["msg"]} for e in exc.errors()],
    )


@app.exception_handler(IntegrityError)
async def integrity(request, exc):
    return error(request, 409, "conflict", "已存在相同记录，或关联对象已被修改。")


@app.exception_handler(HTTPException)
async def http_error(request, exc):
    if exc.status_code == 413:
        return error(request, 413, "request_too_large", "请求体超过大小限制。")
    return error(request, exc.status_code, "http_error", str(exc.detail))


@app.middleware("http")
async def request_context(request: Request, call_next):
    request.state.request_id = uid()
    start = perf_counter()
    try:
        response = await call_next(request)
    except Exception as exc:
        logging.getLogger(__name__).error(
            "request=%s error_type=%s", request.state.request_id, type(exc).__name__
        )
        response = error(request, 500, "internal_error", "服务暂时无法完成请求。")
    response.headers["X-Request-ID"] = request.state.request_id
    elapsed = (perf_counter() - start) * 1000
    route = request.scope.get("route")
    logging.getLogger("uvicorn.error").info("request=%s route=%s stage=response status=%d error=%s elapsed_ms=%.2f",
        request.state.request_id, getattr(route, "path", "unmatched"), response.status_code,
        getattr(request.state, "error_code", "-"), elapsed)
    response.headers["Server-Timing"] = f"app;dur={elapsed:.2f}"
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.get("/health/ready", tags=["运行状态"])
def readiness():
    try:
        with engine.begin() as db:
            row = one(db, "SELECT version_num FROM alembic_version")
        if not row or not broker.ping():
            raise Problem(503, "not_ready", "数据库迁移或队列尚未就绪。")
    except (RedisError, SQLAlchemyError):
        raise Problem(503, "not_ready", "数据库或队列尚未就绪。") from None
    return {"status": "ok", "migration": row["version_num"]}
