"""Task 6 operator and manifest contracts."""

import importlib.util
import json
import os
from datetime import UTC, datetime
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
DEPLOY = ROOT / "tools/deploy"


def module(name):
    spec = importlib.util.spec_from_file_location(name, DEPLOY / f"{name}.py")
    assert spec is not None and spec.loader is not None
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


def timestamp():
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def v2_manifest(**updates):
    now = timestamp()
    value = {
        "manifest_version": 2,
        "source_sha": "a" * 40,
        "overlay": "https",
        "observability": True,
        "configuration_sha256": "b" * 64,
        "schema_revisions": ["20261224_1200_rooms"],
        "images": {
            "collector": {"id": "sha256:" + "c" * 64, "digests": []},
            "local_alert_receiver": {"id": "sha256:" + "d" * 64, "digests": []},
        },
        "verification": {"command": "evidence", "status": "passed"},
        "observability_verification": {"command": "evidence", "status": "degraded"},
        "deployment_state": "active",
        "target_origin": "https://app.example.invalid",
        "created_at": now,
        "updated_at": now,
    }
    value.update(updates)
    return value


def test_v2_manifest_records_independent_telemetry_result_and_services():
    evidence = module("evidence")
    manifest = evidence.validate(v2_manifest())
    assert manifest["verification"] == {"command": "evidence", "status": "passed"}
    assert manifest["observability_verification"] == {
        "command": "evidence",
        "status": "degraded",
    }
    assert set(manifest["images"]) == {"collector", "local_alert_receiver"}


@pytest.mark.parametrize("has_target_origin", [True, False])
@pytest.mark.parametrize("revision", ["20261019_1200_proposal_replay", "20261212_1200_support"])
def test_v2_manifest_accepts_historical_schema_revision(has_target_origin, revision):
    evidence = module("evidence")
    historical = v2_manifest(schema_revisions=[revision])
    if not has_target_origin:
        del historical["target_origin"]

    assert evidence.validate(historical) == historical


@pytest.mark.parametrize(
    "schema_revisions",
    [
        ["unknown_revision"],
        ["20261019_1200_proposal_replay", "20261224_1200_rooms"],
    ],
)
def test_manifest_rejects_unknown_or_multiple_schema_revisions(schema_revisions):
    evidence = module("evidence")
    with pytest.raises(ValueError, match="Invalid schema revisions"):
        evidence.validate(v2_manifest(schema_revisions=schema_revisions))


def test_v2_manifest_keeps_disabled_telemetry_explicit_and_strict():
    evidence = module("evidence")
    value = v2_manifest(
        overlay="local",
        observability=False,
        observability_verification=None,
        images={"api": {"id": "sha256:" + "c" * 64, "digests": []}},
    )
    assert evidence.validate(value)["observability"] is False
    with pytest.raises(ValueError):
        evidence.validate(dict(value, unexpected="private-value"))
    with pytest.raises(ValueError):
        evidence.validate(
            dict(value, observability_verification={"command": "up", "status": "passed"})
        )


def test_v2_manifest_target_origin_is_an_origin_without_credentials_or_path():
    evidence = module("evidence")
    assert evidence.validate(v2_manifest())["target_origin"] == "https://app.example.invalid"
    for target_origin in (
        "https://user:secret@app.example.invalid",
        "https://app.example.invalid/private",
        "https://app.example.invalid/?token=private",
        "not-a-url",
    ):
        with pytest.raises(ValueError, match="target origin"):
            evidence.validate(v2_manifest(target_origin=target_origin))


def test_runtime_attestation_contains_active_application_image_identity(tmp_path):
    evidence = module("evidence")
    images = {
        name: {"id": "sha256:" + letter * 64, "digests": []}
        for name, letter in (("api", "a"), ("frontend", "b"), ("worker", "c"), ("gateway", "d"))
    }
    manifest = evidence.create_v2(
        "a" * 40,
        "https",
        False,
        "b" * 64,
        "evidence",
        "passed",
        images,
        deployment_state="active",
        target_origin="https://app.example.invalid",
    )
    assert manifest["schema_revisions"] == ["20261224_1200_rooms"]
    path = tmp_path / "attestation.json"

    evidence.write_target_attestation(path, manifest)
    result = evidence.validate_target_attestation(json.loads(path.read_text()))

    assert result["source_sha"] == "a" * 40
    assert result["target_origin"] == "https://app.example.invalid"
    assert set(result["images"]) == {"api", "frontend", "worker", "gateway"}
    assert result["attestation_sha256"]
    with pytest.raises(ValueError, match="fingerprint"):
        evidence.validate_target_attestation(dict(result, configuration_sha256="c" * 64))
    evidence.write_unavailable_target_attestation(path)
    assert json.loads(path.read_text()) == {"schema_version": 1, "status": "unavailable"}


def test_runtime_attestation_is_unavailable_for_non_active_manifest():
    evidence = module("evidence")
    value = evidence.create_v2(
        "a" * 40,
        "https",
        False,
        "b" * 64,
        "down",
        "passed",
        {},
        deployment_state="down",
        target_origin="https://app.example.invalid",
    )

    assert evidence.create_target_attestation(value) == {
        "schema_version": 1,
        "status": "unavailable",
    }


def test_v1_manifest_remains_readable_with_its_exact_historical_shape():
    evidence = module("evidence")
    current = evidence.create("a" * 40, "https", "up", "passed", {})
    assert current["manifest_version"] == 1
    assert current["schema_revisions"] == ["20261224_1200_rooms"]
    historical = dict(current, schema_revisions=["20261019_1200_proposal_replay"])
    assert evidence.validate(historical) == historical
    with pytest.raises(ValueError):
        evidence.validate(dict(historical, observability=False))


@pytest.fixture
def observability_environment(monkeypatch, tmp_path):
    demo = module("demo")
    for name in demo.ENV_FILES:
        path = tmp_path / name
        path.write_text("")
        monkeypatch.setenv(name, str(path))
    for name in (
        "PRL_TLS_CERT_FILE",
        "PRL_TLS_KEY_FILE",
        "PRL_OPS_TLS_CERT_FILE",
        "PRL_OPS_TLS_KEY_FILE",
    ):
        path = tmp_path / name
        path.write_text("certificate material")
        monkeypatch.setenv(name, str(path))
    for name in ("PRL_GRAFANA_ADMIN_USER_FILE", "PRL_GRAFANA_ADMIN_PASSWORD_FILE"):
        path = tmp_path / name
        path.write_text("private-credential-value")
        monkeypatch.setenv(name, str(path))
    monkeypatch.setenv("PRL_HTTPS_ORIGIN", "https://app.example.invalid:8443")
    monkeypatch.setenv("PRL_OPS_ORIGIN", "https://ops.example.invalid:8443")
    monkeypatch.setenv("PRL_OPS_CIDRS", "203.0.113.10/32")
    monkeypatch.setenv("PRL_EXPECTED_WORKER_SLOTS", "1")
    for name in ("COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_PROJECT_NAME"):
        monkeypatch.delenv(name, raising=False)
    return demo, tmp_path


def test_demo_selects_base_https_then_observability_and_checks_required_inputs(
    observability_environment,
):
    demo, _ = observability_environment
    instance = demo.Demo("https", "a" * 40, observability=True)
    selected = [
        instance.base[index + 1] for index, value in enumerate(instance.base[:-1]) if value == "-f"
    ]
    assert selected == [
        str(demo.ROOT / "tools/deploy/compose.yaml"),
        str(demo.ROOT / "tools/deploy/compose.https.yaml"),
        str(demo.ROOT / "tools/deploy/compose.observability.yaml"),
    ]


@pytest.mark.parametrize(
    "name,value",
    [
        ("PRL_OPS_CIDRS", ""),
        ("PRL_OPS_ORIGIN", "https://ops.example.invalid;include=/tmp/evil"),
        ("PRL_OPS_ORIGIN", "https://app.example.invalid:8443"),
        ("PRL_GRAFANA_ADMIN_PASSWORD_FILE", ""),
        ("PRL_OPS_TLS_KEY_FILE", ""),
    ],
)
def test_invalid_ops_inputs_fail_without_echoing_values(
    observability_environment, monkeypatch, name, value
):
    demo, _ = observability_environment
    monkeypatch.setenv(name, value)
    with pytest.raises(demo.OperationFailed) as caught:
        demo.Demo("https", "a" * 40, observability=True)
    if value:
        assert value not in str(caught.value)
    assert "private-credential-value" not in str(caught.value)


@pytest.mark.parametrize(
    "name",
    ["PRL_GRAFANA_ADMIN_USER_FILE", "PRL_GRAFANA_ADMIN_PASSWORD_FILE"],
)
@pytest.mark.parametrize(
    "contents",
    [
        b"synthetic-secret\r\n",
        b"synthetic-secret\nsecond-line",
        b"synthetic-secret\n\n",
        b"synthetic-secret\x00",
        b"\xef\xbb\xbfsynthetic-secret\n",
        b"synthetic-secret\xff",
    ],
    ids=["crlf", "multiple-lines", "multiple-terminal-lf", "nul", "utf8-bom", "invalid-utf8"],
)
def test_grafana_credential_files_reject_ambiguous_line_endings_without_echoing_or_rewriting(
    observability_environment, monkeypatch, name, contents
):
    demo, _ = observability_environment
    path = Path(os.environ[name])
    path.write_bytes(contents)
    monkeypatch.setenv(name, str(path))

    with pytest.raises(demo.OperationFailed) as caught:
        demo.Demo("https", "a" * 40, observability=True)

    assert "synthetic-secret" not in str(caught.value)
    assert path.read_bytes() == contents


def test_grafana_credential_files_accept_lf_and_remain_unchanged(observability_environment):
    demo, _ = observability_environment
    paths = [
        Path(os.environ["PRL_GRAFANA_ADMIN_USER_FILE"]),
        Path(os.environ["PRL_GRAFANA_ADMIN_PASSWORD_FILE"]),
    ]
    for path in paths:
        path.write_bytes(b"  synthetic-secret with spaces  \n")

    instance = demo.Demo("https", "a" * 40, observability=True)

    assert instance.ops_origin == "https://ops.example.invalid:8443"
    assert all(path.read_bytes() == b"  synthetic-secret with spaces  \n" for path in paths)


@pytest.mark.parametrize("command", ["status", "stop", "down"])
def test_recorded_cleanup_skips_grafana_credential_content_validation(
    observability_environment, monkeypatch, command
):
    demo, workspace = observability_environment
    credential_paths = [
        Path(os.environ["PRL_GRAFANA_ADMIN_USER_FILE"]),
        Path(os.environ["PRL_GRAFANA_ADMIN_PASSWORD_FILE"]),
    ]
    for path in credential_paths:
        path.write_bytes(b"synthetic-secret\r\n")

    sha = "a" * 40
    images = {
        "collector": {"id": "sha256:" + "c" * 64, "digests": []},
        "local_alert_receiver": {"id": "sha256:" + "d" * 64, "digests": []},
    }
    evidence = demo.evidence
    manifest = evidence.create_v2(
        sha,
        "https",
        True,
        "b" * 64,
        "up",
        "passed",
        images,
        observability_verification={"command": "evidence", "status": "degraded"},
        deployment_state="active",
    )
    root = workspace / "repo"
    manifest_path = root / "build" / "deploy" / sha / "manifest.json"
    evidence.write(manifest_path, manifest)

    monkeypatch.setattr(demo, "ROOT", root)
    monkeypatch.setattr(demo, "run", lambda args, timeout=180: sha)
    monkeypatch.setattr(demo, "require_clean_source", lambda _sha: None)
    monkeypatch.setattr(demo.Demo, "execute", lambda self, requested: None)
    monkeypatch.setattr(
        demo.Demo,
        "images",
        lambda self, configured_only=False, **kwargs: images,
    )

    assert demo.main([command, "--overlay", "local"]) == 0
    assert all(path.read_bytes() == b"synthetic-secret\r\n" for path in credential_paths)


def test_observability_requires_https_before_any_compose_call(
    observability_environment, monkeypatch
):
    demo, _ = observability_environment
    calls = []
    monkeypatch.setattr(demo, "run", lambda args, timeout=180: calls.append(args) or "a" * 40)
    assert demo.main(["config", "--overlay", "local", "--observability"]) == 2
    assert not any(args[:2] == ["docker", "compose"] for args in calls)


def test_nonsecret_configuration_identity_changes_for_cidr_but_not_secret_contents(
    observability_environment, monkeypatch
):
    demo, _ = observability_environment
    before = demo.Demo("https", "a" * 40, observability=True)
    credential = Path(__import__("os").environ["PRL_GRAFANA_ADMIN_PASSWORD_FILE"])
    credential.write_text("different-private-credential")
    same_public_config = demo.Demo("https", "a" * 40, observability=True)
    assert before.configuration_sha256 == same_public_config.configuration_sha256
    monkeypatch.setenv("PRL_OPS_CIDRS", "203.0.113.11/32")
    changed_acl = demo.Demo("https", "a" * 40, observability=True)
    assert changed_acl.configuration_sha256 != same_public_config.configuration_sha256
    assert "different-private-credential" not in str(changed_acl.configuration_sha256)


def test_status_exact_digest_lookup_rejects_wrong_cached_vendor_artifact(
    observability_environment, monkeypatch
):
    demo, _ = observability_environment
    instance = demo.Demo("https", "a" * 40, observability=True)
    expected = instance.locked_images["mysql"]
    monkeypatch.setattr(
        instance,
        "_configuration",
        lambda services=(): {"services": {"mysql": {"image": expected}}},
    )
    monkeypatch.setattr(instance, "compose", lambda *args, **kwargs: "")
    calls = []

    def local_image(args, timeout=180):
        calls.append(args)
        if args[:4] == ["docker", "image", "ls", "--quiet"]:
            return ""
        if args[:3] == ["docker", "image", "inspect"]:
            assert args[-1] == expected
            return json.dumps(
                {
                    "Id": "sha256:" + "c" * 64,
                    "RepoDigests": ["mysql@sha256:" + "d" * 64],
                    "Labels": {},
                }
            )
        raise AssertionError("unexpected Docker command")

    monkeypatch.setattr(demo, "run", local_image)

    with pytest.raises(demo.ProvenanceMismatch):
        instance.images(omit_missing=True)

    assert [call[-1] for call in calls if call[:3] == ["docker", "image", "inspect"]] == [expected]
    assert not [call for call in calls if call[:4] == ["docker", "image", "ls", "--quiet"]]
