"""HTTP acceptance tests against the disposable Compose stack created by env.ps1 integration."""

import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Event
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

import httpx
import pytest
from pypdf import PdfWriter
from test_processing import text_pdf

from app import documents, qa, search, worker
from app.core import engine, one, run, settings
from app.storage import directory

api = os.getenv("TRACE_TEST_API")
pytestmark = pytest.mark.skipif(not api, reason="需要独立联调栈，请运行 env.ps1 integration")


def expect(response, status=200):
    assert response.status_code == status, response.text[:1000]
    return response.json()


@pytest.fixture
def account():
    with httpx.Client(base_url=f"{api}/api/v1/", timeout=15, trust_env=False) as client:
        credentials = {"email": f"{uuid4()}@example.test", "password": str(uuid4())}
        response = expect(client.post("auth/register", json=credentials), 201)
        client.headers["X-CSRF-Token"] = response["csrf_token"]
        yield client, response["workspace"]["id"], credentials


def wait_job(client, job_id, expected="succeeded"):
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        job = expect(client.get(f"jobs/{job_id}"))
        if job["status"] in {"succeeded", "failed", "cancelled"}:
            assert job["status"] == expected, client.get(f"jobs/{job_id}/events").text
            return job
        time.sleep(0.2)
    pytest.fail(f"作业超时 {job_id}: {job}")


def upload(client, w, content, name="sample.md", **kwargs):
    return expect(client.post(f"workspaces/{w}/documents", files={"file": (name, content)}, **kwargs), 202)


def test_reupload_recovers_failed_extraction(account):
    client, w, _ = account
    content = "什么是梯度下降".encode()
    original = upload(client, w, content)
    wait_job(client, original["job_id"])
    version = original["version_id"]
    with engine.begin() as db:
        stored = one(db, "SELECT storage_key FROM document_versions WHERE id=:v", v=version)
    (directory("files") / stored["storage_key"]).unlink()
    failed = expect(client.post(f"document-versions/{version}/reprocess"), 202)
    wait_job(client, failed["job_id"], "failed")

    def retry(_):
        return upload(client, w, content, headers={"Idempotency-Key": "recover-file"})

    with ThreadPoolExecutor(2) as pool:
        first, replayed = pool.map(retry, range(2))
    assert first["job_id"] == replayed["job_id"] != failed["job_id"]
    assert first["document_id"] == original["document_id"] and first["version_id"] == version
    wait_job(client, first["job_id"])
    assert upload(client, w, content)["job_id"] == first["job_id"]
    assert expect(client.get(f"documents/{original['document_id']}"))["status"] == "ready"


def test_session_scope_and_conflicts(account):
    client, w, credentials = account
    assert expect(client.get("auth/me"))["user"]["email"] == credentials["email"]
    assert expect(client.get("workspaces"))["items"][0]["id"] == w
    csrf = client.headers.pop("X-CSRF-Token")
    problem = expect(client.post("workspaces", json={"name": "第二个空间"}), 403)
    assert problem["request_id"] and problem["code"] == "invalid_csrf"
    client.headers["X-CSRF-Token"] = csrf
    expect(client.post("workspaces", json={"name": "第二个空间"}), 201)
    first = expect(client.get("workspaces", params={"limit": 1}))
    other = expect(client.get("workspaces", params={"limit": 1, "cursor": first["next_cursor"]}))
    assert other["items"][0]["id"] != first["items"][0]["id"]
    response = client.post("auth/logout")
    assert response.status_code == 204
    expect(client.get("auth/me"), 401)
    expect(client.post("auth/login", json={**credentials, "password": "incorrect"}), 401)
    expect(client.post("auth/login", json=credentials))


def test_password_revokes_all_sessions(account):
    client, _, credentials = account
    with httpx.Client(base_url=client.base_url, trust_env=False) as second:
        expect(second.post("auth/login", json=credentials))
        old = credentials["password"]
        new = str(uuid4())
        expect(client.post("auth/password", json={"current_password": "incorrect", "new_password": new}), 403)
        expect(client.get("auth/me"))
        assert client.post("auth/password", json={"current_password": old, "new_password": new}).status_code == 204
        for session in (client, second):
            expect(session.get("auth/me"), 401)
        expect(client.post("auth/login", json=credentials), 401)
        expect(client.post("auth/login", json={**credentials, "password": new}))


def test_metadata_tags_and_attachments(account):
    client, w, _ = account
    receipt = upload(client, w, "---\ntitle: 课程摘记\nauthor: 王老师\ndate: 2025-01-06\n---\n\n学习资料".encode())
    wait_job(client, receipt["job_id"])
    doc_url = "documents/" + receipt["document_id"]
    doc = expect(client.get(doc_url))
    assert (doc["title"], doc["author"], doc["document_date"]) == ("课程摘记", "王老师", "2025-01-06")
    expect(client.patch(doc_url, json={"author": "人工校正", "document_date": None}))
    wait_job(client, expect(client.post(f"document-versions/{receipt['version_id']}/reprocess"), 202)["job_id"])
    corrected = expect(client.get(doc_url))
    assert corrected["author"] == "人工校正" and corrected["document_date"] is None
    note = expect(client.post(f"workspaces/{w}/notes", json={"title": "方法", "tags": ["实验"], "kind": "假设"}), 201)
    url = "notes/" + note["id"]
    changed = expect(client.patch(url, json={"kind": "待验证观点", "tags": ["验证"], "revision": note["revision"]}))
    assert changed["tags"] == ["验证"]
    added = expect(client.post(url+"/attachments", files={"file": ("记录.txt", b"source")}), 201)
    download = url+"/attachments/"+added["id"]
    assert client.get(download).content == b"source"
    assert expect(client.get(url))["attachments"] == [added]
    with httpx.Client(base_url=client.base_url, trust_env=False) as stranger:
        expect(stranger.post("auth/register", json={"email": f"{uuid4()}@example.test", "password": str(uuid4())}), 201)
        expect(stranger.get(download), 404)
    exported = expect(client.post(f"workspaces/{w}/exports"), 202)
    wait_job(client, exported["job_id"])
    archive_url = f"exports/{exported['export_id']}/download"
    with ZipFile(BytesIO(client.get(archive_url).content)) as archive:
        attachment = json.loads(archive.read("notes.json"))[0]["attachments"][0]
        assert archive.read(attachment["path"]) == b"source"
    assert client.delete(download).status_code == 204
    expect(client.get(download), 404)
    expect(client.get(archive_url), 410)


def test_delete_between_indexing_and_publication(account, monkeypatch):
    client, w, _ = account
    original = upload(client, w, b"publication race")
    wait_job(client, original["job_id"])
    user = expect(client.get("auth/me"))["user"]["id"]
    doc = original["document_id"]
    with engine.begin() as db:
        job = documents.new_extraction(db, w, user, doc, original["version_id"])
        run(db, "UPDATE jobs SET dispatched_at=now()+interval '1 hour' WHERE id=:id", id=job["id"])
    ready, resume = Event(), Event()
    publish = worker.publication

    @contextmanager
    def pause_before_publish(job):
        ready.set()
        assert resume.wait(10)
        with publish(job) as db:
            yield db

    monkeypatch.setattr(worker, "publication", pause_before_publish)
    with ThreadPoolExecutor(1) as pool:
        attempt = pool.submit(worker.execute.run, job["id"])
        try:
            assert ready.wait(10)
            deletion = expect(client.delete("documents/" + doc), 202)
        finally:
            resume.set()
        attempt.result(timeout=15)
    wait_job(client, deletion["job_id"])
    wait_job(client, job["id"], "failed")
    assert not expect(client.post(f"workspaces/{w}/search", json={"query": "publication"}))["items"]


def test_real_model_read_timeout_falls_back(account, model_endpoint, monkeypatch):
    _, w, _ = account
    outputs, calls = model_endpoint
    gate = Event()
    outputs.append(gate)
    monkeypatch.setattr(settings, "model_timeout", 0.15)
    try:
        mode, _, claims = qa.compose_answer(w, "纸张", [{"text": "纸张由纤维制成", "block_id": "b", "start_offset": 0}])
    finally:
        gate.set()
    assert [path for path, _ in calls] == ["/api/chat"]
    assert mode == "extractive" and claims[0]["body"] == "纸张由纤维制成"


def test_evidence_lifecycle(account):
    client, w, _ = account
    collection = expect(
        client.post(f"workspaces/{w}/collections", json={"name": "学习方法", "kind": "course"}), 201
    )
    tag = expect(client.post(f"workspaces/{w}/tags", json={"name": "实验"}), 201)
    spring = "😀间隔练习强调多次复习。"
    content = ("第一段用于定位。\n\n" + spring).encode()
    uploaded = upload(
        client,
        w,
        content,
        data={"collection_ids": collection["id"], "tag_ids": tag["id"]},
        headers={"Idempotency-Key": "upload-one"},
    )
    job = wait_job(client, uploaded["job_id"])
    doc, version = uploaded["document_id"], uploaded["version_id"]
    assert job["attempts"] == 1
    duplicate = upload(client, w, content)
    assert duplicate["duplicate"] and duplicate["document_id"] == doc
    expect(client.patch(f"documents/{doc}", json={"author": "李老师", "favorite": True}))
    doc_list = expect(client.get(f"workspaces/{w}/documents", params={"favorite": True, "tag_id": tag["id"]}))
    assert [d["id"] for d in doc_list["items"]] == [doc]
    f = client.get(f"document-versions/{version}/content", headers={"Range": "bytes=0-4"})
    assert f.status_code == 206 and f.content == content[:5]
    query = {
        "query": "间隔练习",
        "scope": {"collection_id": collection["id"], "tag_id": tag["id"], "author": "李老师"},
    }
    hit = expect(client.post(f"workspaces/{w}/search", json=query))["items"][0]
    assert (hit["ordinal"], hit["version_id"], hit["text"]) == (1, version, spring)
    anchor = {"block_id": hit["block_id"], "start_offset": 1, "end_offset": 5, "quote": "间隔练习"}
    expect(client.post(f"workspaces/{w}/citations", json={**anchor, "quote": "不存在"}), 422)
    link = expect(
        client.post(f"documents/{doc}/annotations", json={"anchor": anchor, "body": "我打算复现这个实验。"}),
        201,
    )
    note_id, citation_id = link["note_id"], link["citation_id"]
    cite = expect(client.get(f"citations/{citation_id}"))
    assert cite["quote"] == "间隔练习" and cite["context"] == spring and cite["locator"]["ordinal"] == 1
    note = expect(client.get(f"notes/{note_id}"))
    assert note["citation_count"] == 1
    linked = expect(client.get(f"workspaces/{w}/notes", params={"document_id": doc, "version_id": version}))
    assert [(n["id"], n["citation_count"]) for n in linked["items"]] == [(note_id, 1)]
    by_version = expect(client.get(f"workspaces/{w}/notes", params={"version_id": version}))
    assert [n["id"] for n in by_version["items"]] == [note_id]
    assert not expect(client.get(f"workspaces/{w}/notes", params={"document_id": doc, "version_id": "missing"}))["items"]
    blocks = expect(client.get(f"document-versions/{version}/blocks", params={"limit": 1}))
    assert blocks["total"] == 2 and blocks["next_after"] == 0
    expect(client.patch(f"notes/{note_id}", json={"revision": note["revision"], "body": "个人观察记录"}))
    expect(client.patch(f"notes/{note_id}", json={"revision": note["revision"], "body": "旧的草稿"}), 409)
    assert len(expect(client.get(f"notes/{note_id}/revisions"))["items"]) == 2
    personal = expect(client.post(f"workspaces/{w}/search", json={"query": "个人观察记录"}))
    assert any(h["kind"] == "note" and h["id"] == note_id for h in personal["items"])
    notes_only = {"query": "间隔练习", "scope": {"include_documents": False, "include_notes": True}}
    assert not expect(client.post(f"workspaces/{w}/search", json=notes_only))["items"]
    notes_only["query"] = "个人观察记录"
    assert [h["note_id"] for h in expect(client.post(f"workspaces/{w}/search", json=notes_only))["items"]] == [note_id]
    packet = {"question": "间隔练习", "scope": query["scope"]}

    def ask(_):
        return expect(
            client.post(
                f"workspaces/{w}/questions", json=packet, headers={"Idempotency-Key": "question-once"}
            ),
            202,
        )

    with ThreadPoolExecutor(2) as pool:
        answers = list(pool.map(ask, range(2)))
    assert answers[0] == answers[1]
    asked = answers[0]
    expect(
        client.post(
            f"workspaces/{w}/questions",
            json={"question": "其他问题"},
            headers={"Idempotency-Key": "question-once"},
        ),
        409,
    )
    wait_job(client, asked["job_id"])
    answer = expect(client.get(f"messages/{asked['message_id']}"))
    assert answer["mode"] == "extractive" and answer["claims"][0]["citations"][0]["quote"] == spring
    events = client.get(f"jobs/{asked['job_id']}/events").text
    ids = [int(line[4:]) for line in events.splitlines() if line.startswith("id: ")]
    assert ids == sorted(set(ids)) and "event: claim" in events and "event: completed" in events
    tail = client.get(f"jobs/{asked['job_id']}/events", headers={"Last-Event-ID": str(ids[-2])}).text
    assert "event: completed" in tail and f"id: {ids[0]}\n" not in tail
    assert client.get(f"jobs/{asked['job_id']}/events", headers={"Last-Event-ID": str(ids[-1])}).text == ""

    updated = expect(
        client.post(f"documents/{doc}/versions", files={"file": ("v2.txt", "第二版：记忆巩固".encode())}), 202
    )
    wait_job(client, updated["job_id"])
    assert expect(client.get(f"citations/{citation_id}"))["version_id"] == version
    assert expect(client.post(f"workspaces/{w}/search", json=query))["items"] == []
    damaged = expect(
        client.post(f"documents/{doc}/versions", files={"file": ("bad.pdf", b"%PDF-1.4\nbroken")}), 202
    )
    wait_job(client, damaged["job_id"], "failed")
    published = expect(client.get(f"documents/{doc}"))
    assert published["published_extraction_id"] == updated["extraction_id"]
    assert published["published_version_id"] == updated["version_id"] != published["current_version_id"]
    old = expect(client.post(f"document-versions/{version}/reprocess"), 202)
    wait_job(client, old["job_id"])
    assert expect(client.get(f"documents/{doc}"))["published_extraction_id"] == updated["extraction_id"]
    exported = expect(client.post(f"workspaces/{w}/exports"), 202)
    wait_job(client, exported["job_id"])
    with ZipFile(BytesIO(client.get(f"exports/{exported['export_id']}/download").content)) as archive:
        assert json.loads(archive.read("manifest.json"))["document_count"] == 1
        assert archive.read(f"originals/{version}.md") == content
        assert "个人观察记录" in archive.read(f"notes/{note_id}.md").decode()
    deleting = expect(client.delete(f"documents/{doc}"), 202)
    expect(client.get(f"document-versions/{version}/content"), 404)
    expect(client.get(f"exports/{exported['export_id']}/download"), 410)
    assert not expect(client.get(f"messages/{asked['message_id']}"))["claims"][0]["body"]
    wait_job(client, deleting["job_id"])
    assert expect(client.get(f"citations/{citation_id}"))["availability"] == "deleted"
    assert expect(client.get(f"notes/{note_id}"))["body"] == "个人观察记录"


def test_private_scope_and_scanned_pdf(account):
    client, w, _ = account
    pdf = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.write(pdf)
    uploaded = upload(client, w, pdf.getvalue(), "scan.pdf")
    wait_job(client, uploaded["job_id"])
    doc = uploaded["document_id"]
    assert expect(client.get(f"documents/{doc}"))["status"] == "needs_ocr"
    with httpx.Client(base_url=client.base_url, trust_env=False) as stranger:
        other = expect(
            stranger.post(
                "auth/register", json={"email": f"{uuid4()}@example.test", "password": str(uuid4())}
            ),
            201,
        )
        stranger.headers["X-CSRF-Token"] = other["csrf_token"]
        for route in (
            f"documents/{doc}",
            f"document-versions/{uploaded['version_id']}/content",
            f"jobs/{uploaded['job_id']}/events",
            f"workspaces/{w}/notes",
        ):
            expect(stranger.get(route), 404)
        expect(stranger.post(f"workspaces/{w}/search", json={"query": "学习"}), 404)
        another = upload(stranger, other["workspace"]["id"], pdf.getvalue(), "scan.pdf")
        assert another["document_id"] != doc and not another["duplicate"]
        question = expect(
            stranger.post(
                f"workspaces/{other['workspace']['id']}/questions",
                json={"question": "原文中没有的词", "scope": {"document_ids": [doc]}},
            ),
            202,
        )
        wait_job(stranger, question["job_id"])
        assert expect(stranger.get(f"messages/{question['message_id']}"))["mode"] == "insufficient"


def test_reject_invalid_uploads(account):
    client, w, _ = account
    for name, body, status in [
        ("a.pdf", b"text", 415),
        ("a.txt", b"\xff", 415),
        ("a.md", b"  ", 422),
        ("a.py", b"text", 415),
    ]:
        expect(client.post(f"workspaces/{w}/documents", files={"file": (name, body)}), status)
    assert expect(client.get(f"workspaces/{w}/documents"))["items"] == []


def test_streamed_file_uses_upload_limit(account):
    client, w, _ = account
    payload = b"Trace upload" + b" " * (1024 * 1024)
    parts = iter(
        [
            b'--trace\r\nContent-Disposition: form-data; name="file"; filename="course.txt"\r\n\r\n',
            payload,
            b"\r\n--trace--\r\n",
        ]
    )
    resp = client.post(
        f"workspaces/{w}/documents",
        content=parts,
        headers={"Content-Type": "multipart/form-data; boundary=trace"},
    )
    receipt = expect(resp, 202)
    wait_job(client, receipt["job_id"])
    assert expect(client.get(f"documents/{receipt['document_id']}"))["size"] == len(payload)


def test_private_citations_downloads_and_readonly_member(account):
    client, w, _ = account
    receipt = upload(client, w, "仅该空间的来源".encode())
    wait_job(client, receipt["job_id"])
    hit = expect(client.post(f"workspaces/{w}/search", json={"query": "来源"}))["items"][0]
    question = expect(client.post(f"workspaces/{w}/questions", json={"question": "来源"}), 202)
    wait_job(client, question["job_id"])
    message = expect(client.get(f"messages/{question['message_id']}"))
    citation = message["claims"][0]["citations"][0]["id"]
    exported = expect(client.post(f"workspaces/{w}/exports"), 202)
    wait_job(client, exported["job_id"])
    with httpx.Client(base_url=client.base_url, trust_env=False) as viewer:
        identity = expect(
            viewer.post("auth/register", json={"email": f"{uuid4()}@example.test", "password": str(uuid4())}),
            201,
        )
        viewer.headers["X-CSRF-Token"] = identity["csrf_token"]
        paths = [
            f"citations/{citation}",
            f"source-blocks/{hit['block_id']}",
            f"messages/{message['id']}",
            f"exports/{exported['export_id']}/download",
            f"jobs/{question['job_id']}/events",
        ]
        for path in paths:
            expect(viewer.get(path), 404)
        assert (
            expect(viewer.post(f"workspaces/{identity['workspace']['id']}/search", json={"query": "来源"}))[
                "items"
            ]
            == []
        )
        # Sharing UI is a later phase; the data model already enforces read-only membership.
        with engine.begin() as db:
            run(db, "INSERT INTO workspace_members VALUES (:w,:u,'viewer')", w=w, u=identity["user"]["id"])
        assert expect(viewer.get(f"citations/{citation}"))["availability"] == "available"
        expect(viewer.patch(f"documents/{receipt['document_id']}", json={"title": "编辑"}), 403)
        with engine.begin() as db:
            run(
                db,
                "DELETE FROM workspace_members WHERE workspace_id=:w AND user_id=:u",
                w=w,
                u=identity["user"]["id"],
            )
        for path in paths:
            expect(viewer.get(path), 404)


def test_pdf_quote_and_worker_recovery(account):
    client, w, _ = account
    receipt = upload(client, w, text_pdf(), "course.pdf")
    wait_job(client, receipt["job_id"])
    hit = expect(client.post(f"workspaces/{w}/search", json={"query": "Retrieval practice"}))["items"][0]
    assert hit["page_index"] == 1 and "Retrieval practice" in hit["text"]
    citation = expect(
        client.post(
            f"workspaces/{w}/citations",
            json={"block_id": hit["block_id"], "start_offset": 0, "end_offset": 9, "quote": "Retrieval"},
        ),
        201,
    )
    assert citation["locator"]["page_index"] == 1
    uid = expect(client.get("auth/me"))["user"]["id"]
    with engine.begin() as db:
        job = documents.new_extraction(db, w, uid, receipt["document_id"], receipt["version_id"])
        # Reproduce the persisted state left by a lost worker, before any blocks were committed.
        run(
            db,
            """UPDATE jobs SET status='running',attempts=1,runner='abandoned',
            lease_until=now()-interval '1 minute' WHERE id=:id""",
            id=job["id"],
        )
    recovered = wait_job(client, job["id"])
    assert recovered["attempts"] == 2
    worker.execute.run(job["id"])
    blocks = expect(
        client.get(
            f"document-versions/{receipt['version_id']}/blocks", params={"extraction_id": job["target_id"]}
        )
    )
    assert len(blocks["items"]) == 2
    with engine.begin() as db:
        pending = documents.new_extraction(db, w, uid, receipt["document_id"], receipt["version_id"])
        run(db, "UPDATE jobs SET dispatched_at=now()+interval '1 hour' WHERE id=:id", id=pending["id"])
    assert expect(client.post(f"jobs/{pending['id']}/cancel"))["status"] == "cancelled"
    worker.execute.run(pending["id"])
    expect(client.post(f"jobs/{pending['id']}/retry"), 202)
    wait_job(client, pending["id"])


def test_configured_model_protocol_pgvector_and_fallback(account, model_endpoint, monkeypatch):
    client, w, _ = account
    user = expect(client.get("auth/me"))["user"]["id"]
    receipt = upload(client, w, "样本中记录了纸张纤维。".encode(), headers={"Idempotency-Key": "initial"})
    wait_job(client, receipt["job_id"])
    # A second idempotency key may point to the same physical upload.
    again = upload(client, w, "样本中记录了纸张纤维。".encode(), headers={"Idempotency-Key": "alias"})
    assert again["job_id"] == receipt["job_id"]
    expect(
        client.post(
            f"workspaces/{w}/documents",
            files={"file": ("sample.md", b"different")},
            headers={"Idempotency-Key": "alias"},
        ),
        409,
    )
    outputs, calls = model_endpoint
    with engine.begin() as db:
        job = documents.new_extraction(db, w, user, receipt["document_id"], receipt["version_id"])
        run(db, "UPDATE jobs SET dispatched_at=now()+interval '1 hour' WHERE id=:id", id=job["id"])
    outputs.append({"embeddings": [[1.0, 0.0, 0.0]]})
    worker.execute.run(job["id"])
    wait_job(client, job["id"])
    query = search.SearchInput(query="stationery")
    outputs.append({"embeddings": [[0.9, 0.1, 0]]})
    with engine.begin() as db:
        result = search.search_workspace(w, query, user, db)
    assert result["mode"] == "hybrid" and result["items"][0]["methods"] == ["vector"]
    with engine.begin() as db:
        asked = qa.ask(w, qa.Question(question="纸张"), user, db, None)
        run(db, "UPDATE jobs SET dispatched_at=now()+interval '1 hour' WHERE id=:id", id=asked["job_id"])
    valid = {
        "kind": "synthesis",
        "text": "资料记录了纸张的成分。",
        "supports": [{"evidence_id": 1, "quote": "纸张纤维"}],
    }
    outputs.extend(
        [
            {"embeddings": [[1, 0, 0]]},
            {"message": {"content": "unstructured"}},
            {"message": {"content": json.dumps({"claims": [valid]})}},
        ]
    )
    worker.execute.run(asked["job_id"])
    message = expect(client.get(f"messages/{asked['message_id']}"))
    assert message["mode"] == "generated" and message["claims"][0]["citations"][0]["quote"] == "纸张纤维"
    assert [path for path, _ in calls].count("/api/chat") == 2
    monkeypatch.setattr(settings, "daily_model_calls", 0)
    with engine.begin() as db:
        result = search.search_workspace(w, search.SearchInput(query="纸张"), user, db)
    assert result["mode"] == "keyword" and result["items"] and result["notice"]
    assert not outputs
