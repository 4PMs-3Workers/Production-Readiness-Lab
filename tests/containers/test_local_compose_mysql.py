"""Single-env MySQL/API acceptance; RUN_COMPOSE_TESTS=1 enables real containers."""

from __future__ import annotations

import json
import os
import re
import secrets
import subprocess
from pathlib import Path
from uuid import uuid4

import pytest
from tests.containers.routing_fixtures import routing_sql
from tools.backup.recovery_config import render as recovery_configuration

ROOT = Path(__file__).resolve().parents[2]
pytestmark = pytest.mark.skipif(
    os.environ.get("RUN_COMPOSE_TESTS") != "1", reason="opt-in local Docker acceptance"
)

BOOKING_CLIENT = """
import http.cookiejar
import json
import os
import sys
from datetime import datetime, timedelta
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, Request, build_opener
from uuid import uuid4
from zoneinfo import ZoneInfo

credentials = json.load(sys.stdin)
cookies = http.cookiejar.CookieJar()
client = build_opener(HTTPCookieProcessor(cookies))
origin = os.environ["APPLICATION_ORIGIN"]

def request(path, data=None, headers=None):
    payload = None if data is None else json.dumps(data).encode()
    query = Request("http://127.0.0.1:8000" + path, data=payload,
                    headers={"Origin": origin, "Content-Type": "application/json",
                             **(headers or {})})
    with client.open(query, timeout=5) as response:
        return json.load(response)

assert request("/api/v1/auth/login", credentials)["role"] == "STUDENT"
purpose = next(p for p in request("/api/v1/purposes")["items"] if p["code"] == "CAREER_INTERNSHIP")
staff = request("/api/v1/staff?" + urlencode({"purpose_id": purpose["id"]}))["items"][0]
today = datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).date()
slot = None
for offset in range(1, 8):
    query = urlencode({"purpose_id": purpose["id"], "staff_id": staff["id"],
                       "date": (today + timedelta(days=offset)).isoformat()})
    slots = request("/api/v1/availability?" + query)["slots"]
    if slots:
        slot = slots[0]
        break
assert slot is not None, "Seed must provide an available future appointment"
csrf = next(cookie.value for cookie in cookies if cookie.name == "prl_csrf")
receipt = request("/api/v1/appointments",
                  {"purpose_id": purpose["id"], "staff_id": staff["id"],
                   "starts_at": slot["starts_at"]},
                  {"X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4())})
assert request("/api/v1/appointments/" + receipt["id"])["status"] == "UPCOMING"
print(json.dumps({"appointment_id": receipt["id"]}))
"""


def test_single_env_migration_grants_seed_booking_and_database_persistence(tmp_path: Path):
    project = "prl-env-" + uuid4().hex
    values = {
        name: secrets.token_hex(32)
        for name in (
            "MYSQL_ROOT_PASSWORD",
            "PRL_MIGRATION_PASSWORD",
            "PRL_RUNTIME_PASSWORD",
            "PRL_SEED_PASSWORD",
            "PRL_BACKUP_PASSWORD",
            "COOKIE_SECRET",
            "CSRF_SECRET",
            "DEMO_ADMIN_PASSWORD",
            "DEMO_STAFF_PASSWORD",
            "DEMO_STUDENT_PASSWORD",
        )
    }
    values["PRL_IMAGE_TAG"] = project
    values["PRL_BACKUP_VOLUME"] = project + "-backup"
    # Valid placeholders allow cleanup to render even if image build fails.
    # Both are replaced with the observed source/image before any backup job.
    values["PRL_SOURCE_SHA"] = "a" * 40
    values["PRL_BACKEND_IMAGE_ID"] = "sha256:" + "b" * 64
    values.update(recovery_configuration(tmp_path / "recovery"))
    env_path = tmp_path / ".env"
    env_path.write_text("".join(f"{key}={value}\n" for key, value in values.items()))
    environment = {
        key: value
        for key, value in os.environ.items()
        if key not in values and not key.startswith(("COMPOSE_", "PRL_"))
    }
    base = [
        "docker",
        "compose",
        "--env-file",
        str(env_path),
        "--project-name",
        project,
        "-f",
        str(ROOT / "compose.yaml"),
    ]

    def run(args, *, input=None, timeout=180):
        result = subprocess.run(
            args,
            cwd=ROOT,
            env=environment,
            input=input,
            text=True,
            capture_output=True,
            timeout=timeout,
        )
        for key, value in values.items():
            if "PASSWORD" in key or "SECRET" in key:
                result.stdout = result.stdout.replace(value, "[redacted]")
                result.stderr = result.stderr.replace(value, "[redacted]")
        return result

    def compose(*args, input=None, timeout=180):
        result = run(base + list(args), input=input, timeout=timeout)
        assert result.returncode == 0, result.stdout + result.stderr
        return result.stdout.strip()

    def sql(statement, database="prl"):
        return compose(
            "exec",
            "-T",
            "mysql",
            "bash",
            "-c",
            'MYSQL_PWD="$PRL_RUNTIME_PASSWORD" mysql --no-defaults --protocol=TCP '
            f"-h127.0.0.1 -uprl_runtime --batch --skip-column-names {database}",
            input=statement,
        )

    try:
        compose("config", "--quiet")
        compose("build", "api", timeout=600)
        values["PRL_SOURCE_SHA"] = run(["git", "rev-parse", "HEAD"]).stdout.strip()
        values["PRL_BACKEND_IMAGE_ID"] = run(
            ["docker", "image", "inspect", "--format", "{{.Id}}", "prl-backend:" + project]
        ).stdout.strip()
        env_path.write_text("".join(f"{key}={value}\n" for key, value in values.items()))
        compose("--profile", "operations", "run", "--rm", "-T", "migrate")
        compose("exec", "-T", "mysql", "bash", "/opt/prl/apply-grants.sh")
        compose("--profile", "seed", "run", "--rm", "-T", "seed")
        assert sql("SELECT version_num FROM alembic_version;") == "20261211_1200_faculty_routing"
        assert sql("SELECT COUNT(*) FROM users;") == "42"
        sql(routing_sql())
        compose("up", "-d", "--wait", "api", "worker")
        receipt = json.loads(
            compose(
                "exec",
                "-T",
                "api",
                "python",
                "-c",
                BOOKING_CLIENT,
                input=json.dumps(
                    {
                        "email": "nhien.nguyen@demo.example.invalid",
                        "password": values["DEMO_STUDENT_PASSWORD"],
                    }
                ),
            )
        )
        assert re.fullmatch(r"[0-9a-f-]{36}", receipt["appointment_id"])
        assert sql("SELECT COUNT(*) FROM appointments;") == "1"
        assert sql("SELECT COUNT(*) FROM audit_events;") == "1"
        assert sql("SELECT COUNT(*) FROM notifications;") == "2"
        compose("stop", "api", "worker")
        compose("restart", "mysql")
        compose("up", "-d", "--wait", "mysql")
        assert sql("SELECT COUNT(*) FROM appointments;") == "1"
        assert sql("SELECT COUNT(*) FROM notifications;") == "2"
        compose("up", "-d", "--wait", "api", "worker")
        compose(
            "exec",
            "-T",
            "api",
            "python",
            "-c",
            "import urllib.request; "
            "assert urllib.request.urlopen('http://127.0.0.1:8000/health/ready').status == 200",
        )
        assert (
            run(
                [
                    "docker",
                    "volume",
                    "create",
                    "--label",
                    "prl.backup.storage=1",
                    "--label",
                    "com.docker.compose.project=" + project,
                    values["PRL_BACKUP_VOLUME"],
                ]
            ).returncode
            == 0
        )
        base[-1] = str(ROOT / "compose.backup.yaml")
        backup_report = json.loads(
            compose("--profile", "backup", "run", "--rm", "--no-deps", "-T", "backup", "backup")
        )
        assert backup_report["success"] is True
        base[-3] = project + "-recovery"
        base[-1] = str(ROOT / "compose.recovery.yaml")
        compose("up", "-d", "--wait", "mysql")
        restore_report = json.loads(
            compose(
                "--profile",
                "backup",
                "run",
                "--rm",
                "--no-deps",
                "-T",
                "backup",
                "restore",
                "--backup-id",
                backup_report["backup_id"],
                "--target-database",
                "prlrestore",
            )
        )
        assert restore_report["success"] is True
        assert restore_report["row_hashes_verified"] is True
        compose("exec", "-T", "mysql", "bash", "/opt/prl/apply-recovery-grants.sh")
        assert sql("SELECT COUNT(*) FROM appointments;", "prlrestore") == "1"
        compose("up", "-d", "--wait", "api", "worker")
        compose(
            "exec",
            "-T",
            "api",
            "python",
            "-c",
            BOOKING_CLIENT,
            input=json.dumps(
                {
                    "email": "nhien.nguyen@demo.example.invalid",
                    "password": values["DEMO_STUDENT_PASSWORD"],
                }
            ),
        )
        assert sql("SELECT COUNT(*) FROM appointments;", "prlrestore") == "2"
        assert sql("SELECT COUNT(*) FROM audit_events;", "prlrestore") == "2"
        assert sql("SELECT COUNT(*) FROM notifications;", "prlrestore") == "4"
    finally:
        # Cleanup is restricted to this random test project; no shared volumes.
        assert re.fullmatch(r"prl-env-[0-9a-f]{32}", project)
        for owned_project, filename in (
            (project + "-recovery", "compose.recovery.yaml"),
            (project, "compose.yaml"),
        ):
            base[-3], base[-1] = owned_project, str(ROOT / filename)
            down = run(base + ["down", "--remove-orphans", "--timeout", "20"])
            assert down.returncode == 0, "Could not stop the test-owned project"
            volume = owned_project + "_mysql_data"
            inspected = run(["docker", "volume", "inspect", volume])
            if inspected.returncode == 0:
                labels = json.loads(inspected.stdout)[0].get("Labels") or {}
                assert labels.get("com.docker.compose.project") == owned_project
                assert run(["docker", "volume", "rm", volume]).returncode == 0
        volume = values["PRL_BACKUP_VOLUME"]
        inspected = run(["docker", "volume", "inspect", volume])
        if inspected.returncode == 0:
            assert (
                json.loads(inspected.stdout)[0]["Labels"]["com.docker.compose.project"] == project
            )
            assert run(["docker", "volume", "rm", volume]).returncode == 0
