"""Dependency integration checks; no business API or external services are created."""

from io import BytesIO
import sys

from argon2 import PasswordHasher
from celery import Celery
from fastapi import FastAPI, File, Form, UploadFile
import httpx
import jieba
from pgvector.sqlalchemy import Vector
from pydantic import BaseModel, Field, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict
from pypdf import PdfReader, PdfWriter
import psycopg
import pytest
from sqlalchemy import Column, Integer, MetaData, Table
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateTable


def test_runtime_is_isolated_linux():
    assert sys.platform == "linux"
    assert sys.prefix != sys.base_prefix
    assert sys.version_info[:2] == (3, 13)


@pytest.mark.asyncio
async def test_fastapi_multipart_upload():
    app = FastAPI()

    @app.post("/environment-upload")
    async def upload(title: str = Form(...), file: UploadFile = File(...)):
        return {"title": title, "bytes": len(await file.read()), "filename": file.filename}

    content = "本地依赖验证".encode()
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.post(
            "/environment-upload", data={"title": "资料"},
            files={"file": ("note.txt", content, "text/plain")},
        )
    assert response.status_code == 200
    assert response.json() == {"title": "资料", "bytes": len(content), "filename": "note.txt"}


def test_validation_and_settings(monkeypatch):
    class DocumentInput(BaseModel):
        title: str = Field(min_length=1)

    class Settings(BaseSettings):
        model_config = SettingsConfigDict(env_prefix="AISTOOL_TEST_")
        batch_size: int = 5

    monkeypatch.setenv("AISTOOL_TEST_BATCH_SIZE", "12")
    assert Settings().batch_size == 12
    with pytest.raises(ValidationError):
        DocumentInput(title="")


def test_postgres_vector_type_and_binary_driver():
    table = Table(
        "environment_vectors", MetaData(),
        Column("id", Integer, primary_key=True), Column("embedding", Vector(3)),
    )
    sql = str(CreateTable(table).compile(dialect=postgresql.dialect()))
    assert "VECTOR(3)" in sql
    assert psycopg.pq.__impl__ == "binary"
    assert psycopg.pq.version() > 0


def test_pdf_read_write():
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    buffer = BytesIO()
    writer.write(buffer)
    buffer.seek(0)
    reader = PdfReader(buffer)
    assert len(reader.pages) == 1
    assert int(reader.pages[0].mediabox.width) == 595


def test_chinese_segmentation():
    tokens = jieba.lcut("机器学习资料需要保留原文出处")
    assert "资料" in tokens
    assert "".join(tokens) == "机器学习资料需要保留原文出处"


def test_password_hashing():
    hasher = PasswordHasher()
    hashed = hasher.hash("environment-test-only")
    assert hashed.startswith("$argon2")
    assert hasher.verify(hashed, "environment-test-only")


def test_celery_task_configuration_without_external_broker():
    app = Celery("environment-test", broker="memory://", backend="cache+memory://")
    app.conf.update(task_always_eager=True, task_eager_propagates=True)

    @app.task
    def add(left, right):
        return left + right

    assert add.delay(2, 3).get() == 5
    app.close()


@pytest.mark.asyncio
async def test_async_http_client():
    app = FastAPI()

    @app.get("/environment-check")
    async def check():
        return {"ready": True}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.get("/environment-check")
    assert response.status_code == 200
    assert response.json() == {"ready": True}

