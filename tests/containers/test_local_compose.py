"""Render the local stack with one env file and no external env-file paths."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def local_env() -> dict[str, str]:
    return {
        "DATABASE_URL": "mysql+asyncmy://native_user:native_password@127.0.0.1/native_db",
        "MYSQL_TEST_URL": "mysql+asyncmy://native_test:native_password@127.0.0.1",
        "APPLICATION_ORIGIN": "http://127.0.0.1:3000",
        "DEMO_SEED_DATABASE": "native_db",
        "MYSQL_ROOT_PASSWORD": "root-test-secret-123456789",
        "PRL_MIGRATION_PASSWORD": "migration-test-secret-123456789",
        "PRL_RUNTIME_PASSWORD": "runtime-test-secret-123456789",
        "PRL_SEED_PASSWORD": "seed-test-secret-123456789",
        "COOKIE_SECRET": "cookie-test-secret-1234567890123456789",
        "CSRF_SECRET": "csrf-test-secret-123456789012345678901",
        "DEMO_ADMIN_PASSWORD": "admin-test-password-123456789",
        "DEMO_STAFF_PASSWORD": "staff-test-password-123456789",
        "DEMO_STUDENT_PASSWORD": "student-test-password-123456789",
        "DB_POOL_SIZE": "7",
        "WORKER_POLL_INTERVAL_SECONDS": "2.5",
        "PRL_HTTP_PORT": "8181",
        "LOGIN_MAX_BODY_BYTES": "8192",
        "API_MAX_BODY_BYTES": "16384",
        "COOKIE_SAMESITE": "strict",
    }


def render(
    tmp_path: Path, entries: dict[str, str], filename: str = "compose.yaml"
) -> subprocess.CompletedProcess[str]:
    env_file = tmp_path / ".env"
    env_file.write_text("".join(f"{key}={value}\n" for key, value in entries.items()))
    # Never inherit developer secrets or old PRL_*_ENV_FILE exports.
    environment = {
        key: value
        for key, value in os.environ.items()
        if key not in entries
        and not key.startswith(("PRL_", "MYSQL_", "DEMO_", "COOKIE_", "CSRF_"))
        and key not in {"COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_ENV_FILES"}
    }
    return subprocess.run(
        [
            "docker",
            "compose",
            "--env-file",
            str(env_file),
            "-f",
            str(ROOT / filename),
            "--profile",
            "operations",
            "--profile",
            "seed",
            "--profile",
            "backup",
            "config",
            "--format",
            "json",
        ],
        cwd=ROOT,
        env=environment,
        capture_output=True,
        text=True,
        timeout=30,
    )


def test_local_compose_uses_internal_database_and_preserves_runtime_settings(tmp_path, local_env):
    result = render(tmp_path, local_env)
    assert result.returncode == 0, "Local stack must render from just one env file"
    services = json.loads(result.stdout)["services"]
    for name in ("api", "worker", "schema"):
        environment = services[name]["environment"]
        assert environment["DATABASE_URL"] == (
            f"mysql+asyncmy://prl_runtime:{local_env['PRL_RUNTIME_PASSWORD']}@mysql/prl"
        )
        assert environment["APPLICATION_ORIGIN"] == "http://localhost:8181"
        assert environment["ACCEPTED_SCHEMA_REVISIONS"] == "20261127_1200_quota_acct_merge"
        assert environment["DB_POOL_SIZE"] == "7"
        assert environment["WORKER_POLL_INTERVAL_SECONDS"] == "2.5"
        assert environment["COOKIE_SECURE"] == "false"
        assert environment["LOGIN_MAX_BODY_BYTES"] == "8192"
        assert environment["API_MAX_BODY_BYTES"] == "16384"
        assert environment["COOKIE_SAMESITE"] == "strict"
    assert services["migrate"]["environment"]["DATABASE_URL"] == (
        f"mysql+asyncmy://prl_migration:{local_env['PRL_MIGRATION_PASSWORD']}@mysql/prl"
    )
    assert services["seed"]["environment"]["DEMO_SEED_DATABASE"] == "prl"
    assert services["seed"]["environment"]["DATABASE_URL"] == (
        f"mysql+asyncmy://prl_seed:{local_env['PRL_SEED_PASSWORD']}@mysql/prl"
    )
    published = {name for name, service in services.items() if service.get("ports")}
    assert published == {"gateway"}
    assert services["gateway"]["ports"][0]["host_ip"] == "127.0.0.1"
    assert services["gateway"]["ports"][0]["published"] == "8181"


def test_local_compose_does_not_distribute_unrelated_secrets(tmp_path, local_env):
    result = render(tmp_path, local_env)
    assert result.returncode == 0, "Local stack must render from just one env file"
    services = json.loads(result.stdout)["services"]
    for name in ("api", "worker", "schema"):
        serialized = json.dumps(services[name])
        for key in (
            "MYSQL_ROOT_PASSWORD",
            "PRL_MIGRATION_PASSWORD",
            "PRL_SEED_PASSWORD",
            "DEMO_ADMIN_PASSWORD",
            "DEMO_STAFF_PASSWORD",
            "DEMO_STUDENT_PASSWORD",
        ):
            assert local_env[key] not in serialized
    for name in ("frontend", "gateway"):
        serialized = json.dumps(services[name])
        for key, value in local_env.items():
            if "PASSWORD" in key or "SECRET" in key or key.endswith("DATABASE_URL"):
                assert value not in serialized
    for service in services.values():
        assert not service.get("env_file"), "Only explicitly mapped variables reach containers"


@pytest.mark.parametrize(
    "missing",
    ["MYSQL_ROOT_PASSWORD", "PRL_MIGRATION_PASSWORD", "PRL_RUNTIME_PASSWORD", "PRL_SEED_PASSWORD"],
)
def test_local_compose_refuses_missing_database_password(tmp_path, local_env, missing):
    del local_env[missing]
    result = render(tmp_path, local_env)
    assert result.returncode != 0
    assert missing in result.stderr
    assert not any(value in result.stderr for key, value in local_env.items() if "SECRET" in key)


def server_values(local_env, tmp_path):
    return dict(
        local_env,
        PRL_HTTPS_ORIGIN="https://booking.example.invalid:8443",
        PRL_HTTPS_PORT="8443",
        PRL_TLS_CERT_FILE=str(tmp_path / "server.crt"),
        PRL_TLS_KEY_FILE=str(tmp_path / "server.key"),
    )


def test_server_compose_uses_same_env_and_enforces_https(tmp_path, local_env):
    result = render(tmp_path, server_values(local_env, tmp_path), "compose.deploy.yaml")
    assert result.returncode == 0, "Server stack must render without four external env files"
    services = json.loads(result.stdout)["services"]
    for name in ("api", "worker", "schema"):
        environment = services[name]["environment"]
        assert environment["APPLICATION_ORIGIN"] == "https://booking.example.invalid:8443"
        assert environment["COOKIE_SECURE"] == "true"
        assert environment["ENVIRONMENT"] == "demo"
        assert environment["DB_POOL_SIZE"] == "7"
        assert environment["LOGIN_MAX_BODY_BYTES"] == "8192"
        assert environment["API_MAX_BODY_BYTES"] == "16384"
        assert environment["COOKIE_SAMESITE"] == "strict"
    assert services["gateway"]["ports"][0]["target"] == 8443
    assert all(not service.get("env_file") for service in services.values())


def test_monitoring_uses_same_env_without_grafana_credential_files(tmp_path, local_env):
    values = dict(
        server_values(local_env, tmp_path),
        SERVICE_RELEASE="a" * 40,
        PRL_OPS_HOST="ops.example.invalid",
        PRL_OPS_ORIGIN="https://ops.example.invalid:8443",
        PRL_OPS_CIDRS="127.0.0.1/32",
        PRL_OPS_TLS_CERT_FILE=str(tmp_path / "ops.crt"),
        PRL_OPS_TLS_KEY_FILE=str(tmp_path / "ops.key"),
        PRL_GRAFANA_ADMIN_USER="operator",
        PRL_GRAFANA_ADMIN_PASSWORD="grafana-test-password-123456789",
        PRL_BACKUP_VOLUME="prl-test-backup-store",
    )
    result = render(tmp_path, values, "compose.observability.yaml")
    assert result.returncode == 0, "Monitoring must use the same single env file"
    services = json.loads(result.stdout)["services"]
    grafana = services["grafana"]
    assert grafana["environment"]["GF_SECURITY_ADMIN_USER"] == "operator"
    assert (
        grafana["environment"]["GF_SECURITY_ADMIN_PASSWORD"] == values["PRL_GRAFANA_ADMIN_PASSWORD"]
    )
    assert not any("/run/secrets/" in volume["target"] for volume in grafana["volumes"])
    for name, service in services.items():
        if name != "grafana":
            assert values["PRL_GRAFANA_ADMIN_PASSWORD"] not in json.dumps(service)


def test_backup_uses_its_own_identity_from_same_env(tmp_path, local_env):
    values = dict(
        local_env,
        PRL_BACKUP_PASSWORD="backup-test-password-123456789",
        PRL_BACKUP_VOLUME="prl-test-backup-store",
        PRL_SOURCE_SHA="a" * 40,
        PRL_BACKEND_IMAGE_ID="sha256:" + "b" * 64,
        BACKUP_KEEP_COUNT="11",
    )
    result = render(tmp_path, values, "compose.backup.yaml")
    assert result.returncode == 0, "Backup must not need a separate backup.env"
    services = json.loads(result.stdout)["services"]
    backup = services["backup"]
    assert backup["environment"]["DATABASE_URL"] == (
        f"mysql+asyncmy://prl_backup:{values['PRL_BACKUP_PASSWORD']}@mysql/prl"
    )
    assert backup["environment"]["BACKUP_KEEP_COUNT"] == "11"
    assert not backup.get("env_file")
    for key in ("MYSQL_ROOT_PASSWORD", "PRL_MIGRATION_PASSWORD", "DEMO_ADMIN_PASSWORD"):
        assert values[key] not in json.dumps(backup)


def test_recovery_runtime_and_restore_job_target_same_separate_database(tmp_path, local_env):
    values = dict(
        local_env,
        PRL_BACKUP_PASSWORD="backup-test-password-123456789",
        PRL_BACKUP_VOLUME="prl-test-backup-store",
        PRL_SOURCE_SHA="a" * 40,
        PRL_BACKEND_IMAGE_ID="sha256:" + "b" * 64,
        PRL_RECOVERY_SUBNET="172.30.36.0/29",
        PRL_RECOVERY_GATEWAY_IP="172.30.36.2",
        PRL_RECOVERY_API_IP="172.30.36.3",
        PRL_RECOVERY_NGINX_CONF=str(tmp_path / "nginx.conf"),
        PRL_RECOVERY_NGINX_ROUTES=str(tmp_path / "routes.conf"),
    )
    result = render(tmp_path, values, "compose.recovery.yaml")
    assert result.returncode == 0, "Recovery must use the same env file"
    services = json.loads(result.stdout)["services"]
    for name in ("api", "worker", "schema", "migrate", "seed"):
        assert services[name]["environment"]["DATABASE_URL"].endswith("@mysql/prlrestore")
    assert services["mysql"]["environment"]["MYSQL_DATABASE"] == "prlrestore"
    assert services["seed"]["environment"]["DEMO_SEED_DATABASE"] == "prlrestore"
    backup = services["backup"]["environment"]
    assert backup["DATABASE_URL"].endswith("@mysql/prl")
    assert backup["RESTORE_DATABASE_URL"].endswith("@mysql/prlrestore")
    assert services["api"]["environment"]["TRUSTED_GATEWAY_CIDRS"] == "172.30.36.2/32"
