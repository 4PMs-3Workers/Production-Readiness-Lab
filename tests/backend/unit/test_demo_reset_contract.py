import json
import os
from datetime import UTC, datetime
from uuid import uuid4

import pytest

from app.demo.data import SeedError
from app.demo.reset_contract import (
    ROOT,
    Component,
    OwnerProof,
    ResetConfig,
    ResetPlan,
    Target,
    finish_proof,
    read_private,
    write_new_private,
)

TARGET = "prl_demo_scenarios_" + "a" * 32


def config_values():
    return {
        "ENVIRONMENT": "demo",
        "DATABASE_URL": f"mysql+asyncmy://operator:private-url@127.0.0.1/{TARGET}",
        **{
            f"DEMO_{role}_PASSWORD": "private-role-password"
            for role in ("ADMIN", "STAFF", "STUDENT")
        },
    }


def owner():
    return OwnerProof(
        state="provisioning",
        target=Target(host="127.0.0.1", port=3306, database=TARGET, server_uuid=uuid4()),
        owner_id=uuid4(),
        secret="f" * 64,
        schema_revision="reviewed-schema",
        base_sha256="b" * 64,
        components=(Component(name="core", version="core-v1", manifest_sha256="c" * 64),),
    )


@pytest.mark.parametrize("environment", ["", "test", "load", "staging", "production"])
def test_reset_environment_refuses_before_reading_owner(tmp_path, environment):
    with pytest.raises(SeedError):
        ResetConfig.from_env(
            TARGET, tmp_path / "owner.json", {**config_values(), "ENVIRONMENT": environment}
        )


@pytest.mark.parametrize(
    "database", ["mysql", "prl", "prl_load_test", "prl_models_test_" + "a" * 32]
)
def test_reset_cannot_select_system_application_or_test_target(tmp_path, database):
    with pytest.raises(SeedError):
        ResetConfig.from_env(database, tmp_path / "owner.json", config_values())


@pytest.mark.parametrize(
    "url",
    [
        f"mysql+asyncmy://operator:secret@remote.example.invalid/{TARGET}",
        f"mysql+asyncmy://operator:secret@localhost/{TARGET}?unix_socket=/tmp/redirect",
        f"mysql+asyncmy://operator:secret@localhost/{TARGET}?host=remote.example.invalid",
        "mysql+asyncmy://operator:secret@localhost/mysql",
    ],
)
def test_reset_redirect_and_wrong_endpoint_refuse_sanitized(tmp_path, url):
    with pytest.raises(SeedError) as failure:
        ResetConfig.from_env(
            TARGET, tmp_path / "owner.json", {**config_values(), "DATABASE_URL": url}
        )
    assert "secret" not in str(failure.value) and url not in str(failure.value)


def test_owner_file_is_independent_private_and_never_silently_overwritten(tmp_path):
    path, proof = tmp_path / "owner.json", owner()
    write_new_private(path, proof)
    assert read_private(path, OwnerProof) == proof
    assert proof.secret not in repr(proof)
    assert proof.secret not in json.dumps(proof.marker_identity())
    assert proof.marker_identity()["secret_sha256"] == proof.secret_sha256
    with pytest.raises(SeedError, match="never replaced"):
        write_new_private(path, owner())
    ready = finish_proof(path, proof)
    assert ready.state == "ready" and ready.secret == proof.secret
    assert read_private(path, OwnerProof) == ready
    if os.name != "nt":
        assert path.stat().st_mode & 0o077 == 0
    with pytest.raises(SeedError, match="changed"):
        finish_proof(path, proof)


def test_owner_cannot_be_repository_data_or_relative_path(tmp_path):
    for path in ("owner.json", ROOT / "build/owner.json"):
        with pytest.raises(SeedError):
            ResetConfig.from_env(TARGET, path, config_values())
    config = ResetConfig.from_env(TARGET, tmp_path / "owner.json", config_values())
    assert "private-role-password" not in repr(config) and "private-url" not in repr(config)


def test_incomplete_or_endpoint_mismatched_proof_never_authorizes_reset(tmp_path):
    path, proof = tmp_path / "owner.json", owner()
    write_new_private(path, proof)
    config = ResetConfig.from_env(TARGET, path, config_values())
    with pytest.raises(SeedError, match="incomplete"):
        config.read_owner()
    other = proof.model_copy(update={"target": proof.target.model_copy(update={"port": 3307})})
    # A ready file still cannot redirect the explicit connection.
    path.unlink()
    write_new_private(path, other.model_copy(update={"state": "ready"}))
    with pytest.raises(SeedError, match="allowlist"):
        config.read_owner()


def test_duplicate_fields_and_public_permissions_refuse(tmp_path):
    path = tmp_path / "owner.json"
    path.write_text('{"state":"ready","state":"provisioning"}', encoding="utf-8")
    path.chmod(0o600)
    with pytest.raises(SeedError, match="invalid"):
        read_private(path, OwnerProof)
    path.write_text(owner().model_dump_json(), encoding="utf-8")
    if os.name != "nt":
        path.chmod(0o644)
        with pytest.raises(SeedError, match="private"):
            read_private(path, OwnerProof)


def test_confirmation_binds_target_state_credentials_and_exact_plan():
    proof = owner()
    plan = ResetPlan(
        operation_id=uuid4(),
        target=proof.target,
        owner_id=proof.owner_id,
        schema_revision=proof.schema_revision,
        base_sha256=proof.base_sha256,
        components=proof.components,
        anchor=datetime(2026, 12, 8, tzinfo=UTC),
        state_sha256="a" * 64,
        credential_commitment="b" * 64,
        scenario_plan_sha256="c" * 64,
        quota=7,
        scope={"sessions_revoked": 3},
    )
    assert TARGET in plan.confirmation
    plan.require_confirmation(plan.confirmation)
    for value in (None, "yes", "RESET:" + TARGET, plan.confirmation.upper()):
        with pytest.raises(SeedError, match="confirmation"):
            plan.require_confirmation(value)
    changed = plan.model_copy(update={"state_sha256": "d" * 64})
    with pytest.raises(SeedError):
        changed.require_confirmation(plan.confirmation)
    assert proof.commitment({"ADMIN": "one"}) != proof.commitment({"ADMIN": "two"})
