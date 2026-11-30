from io import BytesIO

import httpx
import pytest
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from app import models
from app.core import settings
from app.main import app
from app.parsing import chunks, parse
from app.qa import compose_answer


def text_pdf():
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=300)
    page = writer.add_blank_page(width=300, height=300)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 20 200 Td (Retrieval practice) Tj ET")
    page[NameObject("/Contents")] = stream
    out = BytesIO()
    writer.write(out)
    return out.getvalue()


def test_pdf_and_chunk_offsets(tmp_path):
    path = tmp_path / "course.pdf"
    path.write_bytes(text_pdf())
    blocks, status, warning = parse(path, "PDF")
    assert status == "partial" and warning
    assert blocks[1].page_index == 1 and "Retrieval practice" in blocks[1].body
    paragraph = "😀中文检索 abc" * 320
    ranges = list(chunks(paragraph))
    assert ranges[0][0] == 0 and ranges[-1][1] == len(paragraph)
    for (_, end), (start, _) in zip(ranges, ranges[1:]):
        assert end - start == 120


def test_pdf_metadata_with_and_without_valid_date(tmp_path):
    path = tmp_path / "metadata.pdf"
    for stamp, expected in [("D:20240306081500Z", "2024-03-06"), ("invalid-date", None)]:
        writer = PdfWriter()
        writer.add_blank_page(width=100, height=100)
        writer.add_metadata({"/Title": "课程", "/Author": "陈老师", "/CreationDate": stamp})
        writer.write(path)
        metadata = {}
        assert parse(path, "PDF", metadata)[1] == "needs_ocr"
        assert metadata["title"] == "课程" and metadata["author"] == "陈老师"
        assert (str(metadata["document_date"]) if "document_date" in metadata else None) == expected


def test_reject_invented_or_unmatched_quotes(monkeypatch):
    monkeypatch.setattr(settings, "ollama_url", "http://configured")
    monkeypatch.setattr(settings, "chat_model", "test-chat")
    hits = [{"text": "原文中的依据", "block_id": "block", "start_offset": 12}]
    calls = []

    def generate(workspace, question, evidence, repair):
        calls.append(repair)
        return [
            models.Claim(
                kind="synthesis",
                text="待核对",
                supports=[models.EvidenceQuote(evidence_id=2 if not repair else 1, quote="编造的文字")],
            )
        ]

    monkeypatch.setattr(models, "generate", generate)
    assert compose_answer("workspace", "依据", hits)[0] == "insufficient"
    assert calls == [False, True]

    def unavailable(*args):
        raise models.ModelUnavailable

    monkeypatch.setattr(models, "generate", unavailable)
    mode, notice, claims = compose_answer("workspace", "依据", hits)
    assert mode == "extractive" and notice and claims[0]["body"] == hits[0]["text"]


def test_weak_keyword_hits_do_not_become_answers(monkeypatch):
    monkeypatch.setattr(settings, "ollama_url", "")
    question = "什么是梯度下降"
    hits = [
        {"title": question, "text": "价格下降明显，市场波动较大。", "block_id": "weak", "start_offset": 0},
        {"title": "课件", "text": "梯度下降是一种迭代优化方法。", "block_id": "strong", "start_offset": 0},
    ]
    mode, _, claims = compose_answer("test", question, hits)
    assert mode == "extractive" and [c["body"] for c in claims] == [hits[1]["text"]]
    for query, evidence in [(question, hits[:1]), ("量子力学的定义", hits), ("什么是", hits)]:
        mode, _, claims = compose_answer("test", query, evidence)
        assert mode == "insufficient" and not claims
    scattered = [{**hits[0], "text": "alpha " + "." * 500 + " beta"}]
    assert compose_answer("test", "alpha beta", scattered)[0] == "insufficient"


def test_excerpt_contains_match_and_preserves_offsets(monkeypatch):
    monkeypatch.setattr(settings, "ollama_url", "")
    body = "😀" * 600 + "间隔练习" + "。" * 100
    _, _, claims = compose_answer("test", "间隔练习", [{"text": body, "block_id": "b", "start_offset": 27}])
    block, start, end = claims[0]["sources"][0]
    assert block == "b" and "间隔练习" in claims[0]["body"] == body[start - 27 : end - 27]


@pytest.mark.asyncio
async def test_chunked_request_size_limit():
    async def content():
        for _ in range(3):
            yield b"x" * (1024 * 1024)

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post(
            "/api/v1/auth/register", content=content(), headers={"Content-Type": "application/json"}
        )
    assert response.status_code == 413 and response.json()["request_id"]
