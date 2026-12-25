"""Owned loopback API process for separating load-generator scheduling from ASGI."""

import asyncio
import json
import os
import socket
import subprocess
import sys
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

import httpx


def _emit_diagnostic(record):
    # The application publisher shares stdout and writes complete records directly.
    # One write keeps its records from landing between this JSON and its newline.
    payload = (json.dumps(record) + "\n").encode("utf-8")
    if os.write(sys.stdout.fileno(), payload) != len(payload):
        raise OSError("Incomplete diagnostic write")


@asynccontextmanager
async def native_api(settings):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    root = Path(__file__).resolve().parents[3]
    environment = dict(os.environ)
    values = settings.model_dump(mode="json", by_alias=True)
    values.update(
        COOKIE_SECRET=settings.cookie_secret.get_secret_value(),
        CSRF_SECRET=settings.csrf_secret.get_secret_value(),
    )
    environment.pop("EXPORT_MAX_CONCURRENCY", None)
    environment.update({key: str(value) for key, value in values.items() if value is not None})
    environment["PYTHONPATH"] = str(root / "src/backend")
    origin = f"http://127.0.0.1:{port}"
    # No command-line secrets, output bodies, or credential-bearing error logs.
    diagnostic = os.getenv("NFR03_SERVER_DIAGNOSTICS") == "1"
    (root / "build/nfr03").mkdir(parents=True, exist_ok=True)
    output = (
        (root / "build/nfr03" / ("server-" + uuid4().hex + ".jsonl")).open("w", encoding="utf-8")
        if diagnostic
        else None
    )
    process = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            (
                "tests.backend.integration.nfr03_native:diagnostic_app"
                if diagnostic
                else "app.factory:create_app"
            ),
            "--factory",
            "--workers",
            "1",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--no-access-log",
            "--no-proxy-headers",
        ],
        cwd=root,
        env=environment,
        stdin=subprocess.DEVNULL,
        stdout=output if output else subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )
    try:
        async with httpx.AsyncClient(trust_env=False, timeout=1) as client:
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError("Owned NFR API exited during startup")
                try:
                    response = await client.get(origin + "/health/ready")
                    if response.status_code == 200:
                        break
                except httpx.TransportError:
                    pass
                await asyncio.sleep(0.1)
            else:
                raise RuntimeError("Owned NFR API did not become live")
        yield origin
    finally:
        process.terminate()
        forced = False
        try:
            try:
                await asyncio.to_thread(process.wait, timeout=15)
            except subprocess.TimeoutExpired:
                forced = True
                process.kill()
                await asyncio.to_thread(process.wait, timeout=5)
        finally:
            if output is not None:
                output.close()
        if forced:
            raise RuntimeError("Owned NFR API exceeded its shutdown deadline")


def diagnostic_app():
    import pytest
    from tests.backend.integration.test_appointment_export_nfr03 import (
        SAMPLE,
        STAGE,
        bounded,
        install_profiling,
        p95,
        sample_lag,
    )
    from tools.load.export_probe import measure_pool

    from app.factory import create_app

    app = create_app()
    original = app.router.lifespan_context
    patch = pytest.MonkeyPatch()
    install_profiling(patch)

    @asynccontextmanager
    async def lifespan(application):
        try:
            async with original(application):
                with measure_pool(application.state.engine, SAMPLE, STAGE) as pool_metrics:
                    lag = deque(maxlen=10000)
                    stop, ready = asyncio.Event(), asyncio.Event()
                    sampler = asyncio.create_task(sample_lag(stop, lag, ready))
                    await ready.wait()
                    try:
                        yield
                    finally:
                        stop.set()
                        await bounded(sampler, 1)
                        checked_out = application.state.engine.pool.checkedout()
                        _emit_diagnostic(
                            {
                                "event": "nfr03.runtime",
                                "pool": pool_metrics,
                                "actual_checked_out": checked_out,
                                "api_lag_samples": len(lag),
                                "api_lag_p95_seconds": p95([value for _, value in lag]),
                            }
                        )
        finally:
            patch.undo()

    app.router.lifespan_context = lifespan

    class Probe:
        async def __call__(self, scope, receive, send):
            if scope["type"] != "http":
                return await app(scope, receive, send)
            record = {"event": "nfr03.server", "sample": uuid4().hex, "server_failures": []}
            token = SAMPLE.set(record)

            async def capture(message):
                if message["type"] == "http.response.start":
                    record["status"] = message["status"]
                await send(message)

            try:
                await app(scope, receive, capture)
            finally:
                record.pop("_acquire_started", None)
                record["request_id"] = scope.get("state", {}).get("request_id")
                _emit_diagnostic(record)
                SAMPLE.reset(token)

    return Probe()
