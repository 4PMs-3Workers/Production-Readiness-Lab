"""Real native HTTP/MySQL regression for unstaged readiness pool callbacks."""

import json
from pathlib import Path

import httpx
import pytest
from sqlalchemy import text
from tests.backend.integration import nfr03_native as native
from tests.backend.integration.test_booking_context import sign_in
from tools.deploy.release_manifest import SCHEMA


@pytest.mark.mysql
async def test_native_pool_diagnostics_preserves_readiness(
    availability_env, mysql_engine, monkeypatch, tmp_path
):
    env = availability_env
    await sign_in(env)
    settings = env.app.state.settings.model_copy(
        update={
            "database_url": mysql_engine.url.render_as_string(hide_password=False),
            "accepted_schema_revisions_raw": SCHEMA,
        }
    )
    monkeypatch.setenv("NFR03_SERVER_DIAGNOSTICS", "1")
    directory = Path("build/nfr03")
    previous = set(directory.glob("server-*.jsonl"))
    original_popen = native.subprocess.Popen
    errors = tmp_path / "server-stderr.txt"

    with errors.open("w", encoding="utf-8") as stderr:

        def capture_stderr(*args, **kwargs):
            kwargs["stderr"] = stderr
            return original_popen(*args, **kwargs)

        monkeypatch.setattr(native.subprocess, "Popen", capture_stderr)
        async with native.native_api(settings) as origin:
            async with httpx.AsyncClient(
                base_url=origin, cookies=dict(env.client.cookies), trust_env=False
            ) as client:
                for _ in range(2):
                    response = await client.get("/health/ready")
                    assert response.status_code == 200
                    assert response.json() == {"status": "ready"}
                authenticated = await client.get("/api/v1/auth/me")
                assert authenticated.status_code == 200
                async with mysql_engine.begin() as connection:
                    await connection.execute(
                        text("UPDATE alembic_version SET version_num = 'incompatible-test-schema'")
                    )
                try:
                    assert (await client.get("/health/ready")).status_code == 503
                    assert (await client.get("/health/live")).status_code == 200
                finally:
                    async with mysql_engine.begin() as connection:
                        await connection.execute(
                            text("UPDATE alembic_version SET version_num = :revision"),
                            {"revision": SCHEMA},
                        )
                assert (await client.get("/health/ready")).status_code == 200

    assert "TypeError" not in errors.read_text(encoding="utf-8")
    reports = set(directory.glob("server-*.jsonl")) - previous
    assert len(reports) == 1
    records = [json.loads(line) for line in reports.pop().read_text(encoding="utf-8").splitlines()]
    samples = [record for record in records if record.get("event") == "nfr03.server"]
    measured = next(
        record
        for record in samples
        if record["request_id"] == authenticated.headers["x-request-id"]
    )
    assert measured["auth_checkouts"] == 1
    assert measured["auth_acquisition_seconds"] >= 0
    assert measured["auth_hold_seconds"] >= 0
    assert not measured["server_failures"]

    runtime = [record for record in records if record.get("event") == "nfr03.runtime"]
    assert len(runtime) == 1
    assert runtime[0]["actual_checked_out"] == 0
    assert runtime[0]["pool"]["checked_out"] == 0
    assert runtime[0]["api_lag_samples"] >= 2
    assert runtime[0]["api_lag_p95_seconds"] >= 0
