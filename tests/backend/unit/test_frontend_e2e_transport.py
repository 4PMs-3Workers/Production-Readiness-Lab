"""The E2E server must not lend expiring sockets back to Next's proxy pool."""

import asyncio
import sys

import pytest
from tools.scripts import frontend_e2e_backend as harness


@pytest.mark.parametrize(
    ("method", "lose_receipt"), [("GET", False), ("POST", False), ("POST", True)]
)
def test_served_harness_closes_connections_and_preserves_application_response(
    tmp_path, monkeypatch, method, lose_receipt
):
    for key in ("LOSS", "HOLD", "HELD"):
        monkeypatch.setattr(harness, key, tmp_path / key)
    if lose_receipt:
        harness.LOSS.write_text("once", encoding="ascii")
    original_headers = [
        (b"connection", b"keep-alive"),
        (b"content-length", b"7"),
        (b"set-cookie", b"test-only-cookie=fixture; HttpOnly"),
        (b"x-request-id", b"test-only-request"),
    ]
    status = 200 if method == "GET" else 201
    sent = []
    cleaned = []

    async def prepare():
        return {"fixture": "test-only"}

    async def cleanup(fixture):
        cleaned.append(fixture)

    async def application(_scope, _receive, send):
        await send({"type": "http.response.start", "status": status, "headers": original_headers})
        await send({"type": "http.response.body", "body": b"receipt"})

    def serve(app, **_options):
        async def receive():
            return {"type": "http.request", "body": b""}

        async def send(message):
            sent.append(message)

        asyncio.run(
            app(
                {
                    "type": "http",
                    "http_version": "1.1",
                    "method": method,
                    "path": "/api/v1/appointments",
                },
                receive,
                send,
            )
        )

    monkeypatch.setattr(sys, "argv", ["frontend_e2e_backend.py", "serve"])
    monkeypatch.setattr(harness, "prepare", prepare)
    monkeypatch.setattr(harness, "cleanup", cleanup)
    monkeypatch.setattr(harness, "settings_for", lambda _fixture: None)
    monkeypatch.setattr(harness, "create_app", lambda _settings: application)
    monkeypatch.setattr(harness.uvicorn, "run", serve)
    harness.main()

    headers = sent[0]["headers"]
    assert [value for key, value in headers if key.lower() == b"connection"] == [b"close"]
    assert (b"set-cookie", b"test-only-cookie=fixture; HttpOnly") in headers
    assert (b"x-request-id", b"test-only-request") in headers
    assert sent[0]["status"] == status
    assert sent[1]["body"] == (b"" if lose_receipt else b"receipt")
    assert (b"content-length", b"0" if lose_receipt else b"7") in headers
    assert original_headers[0] == (b"connection", b"keep-alive")
    assert cleaned == [{"fixture": "test-only"}]
