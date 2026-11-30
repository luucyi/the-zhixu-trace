import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread

import pytest

from app.core import settings


@pytest.fixture
def model_endpoint(monkeypatch):
    """Local protocol fixture. No network service or actual model is required."""
    calls = []
    outputs = []

    class Endpoint(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append((self.path, body))
            response = outputs.pop(0)
            if isinstance(response, Event):
                response.wait(5)
                return
            payload = json.dumps(response).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Endpoint)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    monkeypatch.setattr(settings, "ollama_url", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setattr(settings, "chat_model", "test-chat")
    monkeypatch.setattr(settings, "embedding_model", "test-embed")
    try:
        yield outputs, calls
    finally:
        server.shutdown()
        thread.join()
        server.server_close()
