"""Actual Compose/MySQL isolation; the protected stack is a UUID-owned fixture."""

import copy
import json
import os
import re
import secrets
import ssl
import subprocess
import time
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from urllib.request import urlopen
from uuid import uuid4

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from tests.backend.unit.rollout_fixtures import release
from tools.deploy import demo, staging_layout
from tools.deploy.release_manifest import configuration, vendor_inventory
from tools.deploy.rollout_runtime import ReleaseRuntime
from tools.deploy.rollout_state import RolloutError


def docker(*arguments, timeout=120):
    outcome = subprocess.run(
        ["docker", *arguments], capture_output=True, timeout=timeout, check=False
    )
    assert outcome.returncode == 0, f"Owned Docker {arguments[:2]} failed ({outcome.returncode})"
    return outcome.stdout.decode().strip()


def tls(private):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
    certificate = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(datetime.now(UTC) - timedelta(minutes=1))
        .not_valid_after(datetime.now(UTC) + timedelta(hours=1))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost")]), False)
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), True)
        .sign(key, hashes.SHA256())
    )
    paths = {
        "PRL_TLS_CERT_FILE": private / "server.crt",
        "PRL_TLS_KEY_FILE": private / "server.key",
    }
    paths["PRL_TLS_CERT_FILE"].write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
    paths["PRL_TLS_KEY_FILE"].write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    for path in paths.values():
        path.chmod(0o644)  # Synthetic CI material must be readable by gateway UID101.
    return paths


def gateway_probe(runtime, private):
    # Tiny fake API proves gateway upstream routing/TLS. The separate real
    # application rollout suite supplies business-smoke evidence.
    config = private / "fake-api.conf"
    config.write_text(
        "pid /tmp/nginx.pid; events {} http { access_log off; server { listen 8000; "
        'location = /health/ready { return 200 \'{"source":"isolated-staging"}\'; } } }'
    )
    assert runtime.manifest is not None
    image = runtime.manifest.vendor_images["gateway"]
    docker("pull", image, timeout=180)
    runtime.compose("up", "-d", "--no-deps", "--no-build", "--pull", "never", "gateway")
    name = runtime.project + "-probe-api"
    try:
        docker(
            "run",
            "-d",
            "--name",
            name,
            "--label",
            "com.docker.compose.project=" + runtime.project,
            "--network",
            runtime.project + "_gateway_api",
            "--ip",
            "172.30.54.3",
            "--mount",
            "type=bind,source=" + str(config) + ",target=/etc/nginx/nginx.conf,readonly",
            "--entrypoint",
            "nginx",
            "--memory",
            "128m",
            "--cpus",
            "0.25",
            image,
            "-g",
            "daemon off;",
        )
        context = ssl.create_default_context(cafile=runtime.environment["PRL_TLS_CERT_FILE"])
        deadline = time.monotonic() + 30
        while True:
            try:
                with urlopen(
                    runtime.origin + "/health/ready", context=context, timeout=3
                ) as response:
                    assert response.status == 200 and json.load(response) == {
                        "source": "isolated-staging"
                    }
                break
            except OSError:
                assert time.monotonic() < deadline, "Verified TLS staging gateway failed"
                time.sleep(1)
    finally:
        owned = subprocess.run(["docker", "inspect", name], capture_output=True, check=False)
        if owned.returncode == 0:
            record = json.loads(owned.stdout)[0]
            assert record["Name"] == "/" + name
            assert record["Config"]["Labels"]["com.docker.compose.project"] == runtime.project
            docker("rm", "-f", record["Id"])


@contextmanager
def selected_runtime(tmp_path, monkeypatch, project, *, stage):
    assert re.fullmatch(r"prl-(staging|protected)-[0-9a-f]{32}", project)
    private = tmp_path / project
    private.mkdir()
    with monkeypatch.context() as selected:
        for name in demo.ENV_FILES:
            path = private / name
            path.write_text(
                "MYSQL_ROOT_PASSWORD=" + secrets.token_hex(24) + "\n"
                "PRL_RUNTIME_PASSWORD=" + secrets.token_hex(24) + "\n"
                "PRL_MIGRATION_PASSWORD=" + secrets.token_hex(24) + "\n"
                "PRL_SEED_PASSWORD=" + secrets.token_hex(24) + "\n"
            )
            selected.setenv(name, str(path))
        for name, path in tls(private).items():
            selected.setenv(name, str(path))
        for name in ("COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_PROJECT_NAME"):
            selected.delenv(name, raising=False)
        selected.setenv("PRL_HTTPS_BIND", "127.0.0.1")
        selected.setenv("PRL_HTTPS_PORT", "18443" if stage else "8443")
        selected.setenv("PRL_HTTPS_ORIGIN", f"https://localhost:{18443 if stage else 8443}")
        operator = demo.Demo("https", "a" * 40, project=project if stage else "prl-demo")
        base = list(operator.base)
        # The protected analogue uses the unmodified default layout under an owned
        # name. This fixture never starts, stops or inspects the real prl-demo project.
        base[base.index("--project-name") + 1] = project
        with operator._compose_environment():
            environment = dict(os.environ)
        runtime = ReleaseRuntime(
            base, environment, operator.origin, project, private / "rendered", overlay="https"
        )
        runtime.select(release(deployed_configuration=configuration("https", False)))
        yield runtime


@contextmanager
def database(tmp_path, monkeypatch, project, *, stage):
    with selected_runtime(tmp_path, monkeypatch, project, stage=stage) as runtime:
        runtime.validate_plan()
        try:
            runtime.compose("up", "-d", "--no-build", "--pull", "never", "mysql", cap=90)
            deadline = time.monotonic() + 90
            while True:
                identifier = runtime.compose("ps", "-q", "mysql").decode().strip()
                if (
                    identifier
                    and docker("inspect", "--format", "{{.State.Health.Status}}", identifier)
                    == "healthy"
                ):
                    break
                assert time.monotonic() < deadline, "Owned MySQL did not become healthy"
                time.sleep(1)
            yield runtime
        finally:
            # Refuse teardown unless every container still has this exact UUID owner.
            teardown(runtime)


def teardown(runtime):
    assert re.fullmatch(r"prl-(staging|protected)-[0-9a-f]{32}", runtime.project)
    identifiers = runtime.compose("ps", "-a", "-q").decode().split()
    for item in json.loads(docker("inspect", *identifiers)) if identifiers else []:
        assert item["Config"]["Labels"]["com.docker.compose.project"] == runtime.project
    runtime.compose("down", "--volumes", cap=90)


def test_fresh_compose_resources_match_selected_staging_plan(tmp_path, monkeypatch):
    assert os.environ.get("RUN_ROLLOUT_REHEARSAL") == "1", "Required engine probe cannot skip"
    project = "prl-staging-" + uuid4().hex
    with selected_runtime(tmp_path, monkeypatch, project, stage=True) as runtime:
        assert runtime.manifest is not None
        docker("pull", runtime.manifest.vendor_images["mysql"], timeout=180)
        try:
            # Create owned resources without starting MySQL or writing a schema.
            runtime.compose("create", "--no-build", "--pull", "never", "mysql")
            try:
                runtime.validate_plan()
            except RolloutError:
                identifiers = docker(
                    "network",
                    "ls",
                    "--quiet",
                    "--filter",
                    "label=com.docker.compose.project=" + project,
                ).split()
                networks = (
                    json.loads(docker("network", "inspect", *identifiers)) if identifiers else []
                )
                fields = (
                    "Name",
                    "Labels",
                    "Driver",
                    "Scope",
                    "Internal",
                    "Attachable",
                    "Ingress",
                    "EnableIPv4",
                    "EnableIPv6",
                    "ConfigOnly",
                    "Options",
                    "IPAM",
                )
                volume = json.loads(docker("volume", "inspect", project + "_mysql_data"))[0]
                record = runtime.inspect("mysql")
                print(
                    "STAGING_ENGINE_DIAGNOSTIC="
                    + json.dumps(
                        {
                            "engine": docker("version", "--format", "{{.Server.Version}}"),
                            "networks": [
                                {key: item.get(key) for key in fields} for item in networks
                            ],
                            "volume": {
                                key: volume.get(key)
                                for key in ("Name", "Labels", "Driver", "Scope", "Options")
                            },
                            "mysql_caps": record.get("host_config") if record else None,
                        },
                        sort_keys=True,
                    )
                )
                raise
            record = runtime.inspect("mysql")
            assert record is not None and record["running"] is False
        finally:
            teardown(runtime)


def test_staging_database_volume_subnet_and_teardown_cannot_touch_protected_stack(
    tmp_path, monkeypatch
):
    assert os.environ.get("RUN_ROLLOUT_REHEARSAL") == "1", "Required isolation test cannot skip"
    mysql = vendor_inventory(False)["mysql"]
    docker("pull", mysql, timeout=180)
    protected_project = "prl-protected-" + uuid4().hex
    stage_project = "prl-staging-" + uuid4().hex
    with database(tmp_path, monkeypatch, protected_project, stage=False) as protected:
        identity = protected.database_identity()
        protected.sql(
            "CREATE TABLE prl.isolation_probe (id INT PRIMARY KEY, value INT); "
            "INSERT INTO prl.isolation_probe VALUES (1, 173);"
        )
        with database(tmp_path, monkeypatch, stage_project, stage=True) as stage:
            assert stage.sql("SELECT VERSION();").startswith(b"8.4.")
            separate = stage.database_identity()
            assert (
                separate.container_id != identity.container_id
                and separate.volume != identity.volume
            )
            assert (
                stage.sql(
                    "SELECT COUNT(*) FROM information_schema.tables "
                    "WHERE table_schema='prl' AND table_name='isolation_probe';"
                )
                == b"0"
            )
            stage.sql(
                "CREATE TABLE prl.isolation_probe (id INT PRIMARY KEY, value INT); "
                "INSERT INTO prl.isolation_probe VALUES (1, 294);"
            )
            assert protected.sql("SELECT value FROM prl.isolation_probe WHERE id=1;") == b"173"
            assert stage.sql("SELECT value FROM prl.isolation_probe WHERE id=1;") == b"294"
            plan = stage.validate_plan()
            gateway_probe(stage, tmp_path / stage_project)
            for mutation in ("volume", "port", "memory", "subnet"):
                invalid = copy.deepcopy(plan)
                if mutation == "volume":
                    invalid["volumes"]["mysql_data"]["name"] = identity.volume
                elif mutation == "port":
                    invalid["services"]["gateway"]["ports"][0]["host_ip"] = "0.0.0.0"
                elif mutation == "memory":
                    invalid["services"]["api"]["mem_limit"] = 0
                else:
                    invalid["networks"]["gateway_api"]["ipam"]["config"] = [
                        {"subnet": "172.30.34.0/29"}
                    ]
                with pytest.raises(ValueError):
                    staging_layout.validate_plan(invalid, stage_project, stage.origin)
        # Stage teardown must preserve both protected data and physical identity.
        assert protected.database_identity() == identity
        assert protected.sql("SELECT value FROM prl.isolation_probe WHERE id=1;") == b"173"
