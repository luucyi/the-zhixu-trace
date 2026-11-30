import base64
import hashlib
import json
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import Depends, Header, Query
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from redis import Redis
from sqlalchemy import URL, Connection, create_engine, text


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TRACE_")
    database_url: str = ""
    db_password: str = "trace-local"
    redis_url: str = "redis://redis:6379/0"
    storage: Path = Path("/var/lib/trace")
    secure_cookie: bool = False
    origins: str = "http://127.0.0.1:5173,http://localhost:5173"
    upload_mb: int = Field(default=25, ge=1, le=256)
    max_pages: int = Field(default=300, ge=1)
    max_chars: int = Field(default=2_000_000, ge=1)
    max_blocks: int = Field(default=12000, ge=1)
    ollama_url: str = ""
    embedding_model: str = ""
    chat_model: str = ""
    model_timeout: float = Field(default=30, gt=0, le=90)
    daily_model_calls: int = Field(default=300, ge=0)

    @property
    def allowed_origins(self):
        return [item.strip().rstrip("/") for item in self.origins.split(",") if item.strip()]


settings = Settings()
engine = create_engine(
    settings.database_url
    or URL.create(
        "postgresql+psycopg", username="trace", password=settings.db_password, host="db", database="trace"
    ),
    pool_pre_ping=True,
    hide_parameters=True,
)
broker = Redis.from_url(settings.redis_url, socket_connect_timeout=2, socket_timeout=2)


def connection() -> Iterator[Connection]:
    with engine.connect() as db:
        yield db
        db.commit()


Db = Annotated[Connection, Depends(connection, scope="function")]
PageSize = Annotated[int, Query(ge=1, le=100)]
RequestKey = Annotated[str | None, Header(alias="Idempotency-Key", min_length=1, max_length=160)]


class Problem(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status = status
        self.code = code
        self.message = message
        super().__init__(message)


def missing():
    return Problem(404, "not_found", "找不到该资源或无权访问。")


def uid():
    return str(uuid4())


def digest(value: str):
    return hashlib.sha256(value.encode()).hexdigest()


def as_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def run(db, sql, **params):
    return db.execute(text(sql), params)


def one(db, sql, **params):
    row = run(db, sql, **params).mappings().first()
    return dict(row) if row is not None else None


def many(db, sql, **params):
    return [dict(row) for row in run(db, sql, **params).mappings()]


def page(db, sql, params, limit, cursor=None):
    """Paginate a query that exposes unique id and created_at columns."""
    where = ""
    params = dict(params, fetch=limit + 1)
    if cursor:
        try:
            stamp, key = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
            params.update(stamp=datetime.fromisoformat(stamp), key=str(UUID(key)))
            if params["stamp"].tzinfo is None:
                raise ValueError
        except (ValueError, UnicodeError):
            raise Problem(422, "invalid_cursor", "分页游标无效。") from None
        where = "WHERE (created_at, id) < (:stamp, :key)"
    rows = many(
        db, f"SELECT * FROM ({sql}) results {where} ORDER BY created_at DESC, id DESC LIMIT :fetch", **params
    )
    next_cursor = None
    if len(rows) > limit:
        rows.pop()
        last = rows[-1]
        value = f"{last['created_at'].isoformat()}|{last['id']}"
        next_cursor = base64.urlsafe_b64encode(value.encode()).decode()
    return {"items": rows, "next_cursor": next_cursor}


def lock_space(db, workspace_id):
    run(db, "SELECT id FROM workspaces WHERE id=:w FOR UPDATE", w=workspace_id)
