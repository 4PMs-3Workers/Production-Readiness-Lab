"""The soft-delete revision can advance and retreat from a real predecessor contract."""

from contextlib import nullcontext

import pytest
from tests.backend.unit.rollout_fixtures import controller, reference, release
from tools.deploy.release_manifest import (
    ACCOUNT_LIFECYCLE_TRANSITION,
    ROUTING_PREDECESSOR_SCHEMA,
    ROUTING_TRANSITION,
    SCHEMA,
    canonical,
    configuration,
    previous_configuration,
)
from tools.deploy.rollout_controller import ConfigurationTransition
from tools.deploy.rollout_runtime import PredecessorPolicy
from tools.deploy.rollout_schema import CATALOGS, SchemaSnapshot
from tools.deploy.rollout_state import RolloutError

OLD_REVISION = "20261019_1200_proposal_replay"


def historical_host(tmp_path, monkeypatch, *, revision=OLD_REVISION):
    host = controller(tmp_path)
    state = host.deploy(reference())
    previous = previous_configuration(
        configuration("local", False),
        transition=(
            ROUTING_TRANSITION
            if revision == ROUTING_PREDECESSOR_SCHEMA
            else ACCOUNT_LIFECYCLE_TRANSITION
        ),
    )
    assert previous is not None and state.operation is not None
    old = release(125, deployed_configuration=previous, schema_revision=revision)
    old_ref = reference(3)
    host.registry.releases[old_ref] = old
    old_selection = host.store.remember(old_ref, old)
    data = state.model_dump(mode="json")
    data.update(stable=old_selection.model_dump(mode="json"), configuration_sha256="d" * 64)
    data["operation"]["target"] = data["stable"]
    data["operation"]["verification"]["schema_revision"] = revision
    host.store.path.write_bytes(canonical(data))
    host.control.transition = ConfigurationTransition("d" * 64, previous)
    host.registry.releases[reference(2)] = release(124, old_ref)
    old_schema = SchemaSnapshot(
        tables=CATALOGS[revision],
        revisions=[revision],
        unsupported_objects=0,
        nontransactional_tables=0,
    )
    latest = host.runtime.snapshot
    host.runtime.snapshot = old_schema
    host.runtime.previous_stable = old_selection
    host.runtime.calls.clear()

    def migrate():
        assert host.runtime.snapshot == old_schema
        host.runtime.calls.append("upgrade")
        host.runtime.snapshot = latest

    def downgrade():
        assert host.runtime.snapshot == latest
        assert host.runtime.manifest == host.registry.releases[reference(2)]
        host.runtime.calls.append("downgrade")
        host.runtime.snapshot = old_schema

    monkeypatch.setattr(host.runtime, "migrate", migrate)
    monkeypatch.setattr(host.runtime, "downgrade_soft_delete", downgrade, raising=False)
    monkeypatch.setattr(host.runtime, "downgrade_routing", downgrade, raising=False)
    monkeypatch.setattr(host.runtime, "require_reversible_routing", lambda: None, raising=False)
    monkeypatch.setattr(host.runtime, "require_reversible_soft_delete", lambda: None, raising=False)
    monkeypatch.setattr(host.runtime, "predecessor_policy_guard", nullcontext)
    monkeypatch.setattr(
        host.runtime, "prepare_predecessor_policy", lambda: PredecessorPolicy({}, False)
    )
    return host, old_selection


@pytest.mark.parametrize("failure", [None, "readiness", "migration"])
def test_actual_merge_predecessor_upgrade_and_automatic_recovery(tmp_path, monkeypatch, failure):
    host, old = historical_host(tmp_path, monkeypatch, revision=ROUTING_PREDECESSOR_SCHEMA)

    def forbidden():
        pytest.fail(
            "Routing-only recovery must preserve quota, tombstones and current booking policy"
        )

    monkeypatch.setattr(host.runtime, "require_reversible_soft_delete", forbidden)
    monkeypatch.setattr(host.runtime, "prepare_predecessor_policy", forbidden)
    if failure == "readiness":

        def readiness(runtime):
            if runtime.manifest == host.registry.releases[reference(2)]:
                raise RolloutError("readiness-failed")

        host.control.readiness = readiness
    elif failure == "migration":

        def grants():
            raise RolloutError("migration-failed")

        monkeypatch.setattr(host.runtime, "apply_grants", grants)
    after = host.deploy(reference(2))
    assert after.operation is not None and after.operation.verification is not None
    assert host.runtime.calls.count("upgrade") == 1
    if failure:
        assert after.operation.phase == "rolled_back"
        assert after.operation.verification.schema_revision == ROUTING_PREDECESSOR_SCHEMA
        assert after.stable == old and not after.operation.requires_recovery
        assert host.runtime.calls.count("downgrade") == 1
        assert host.runtime.snapshot.revisions == [ROUTING_PREDECESSOR_SCHEMA]
    else:
        assert after.operation.phase == "succeeded"
        assert after.operation.verification.schema_revision == SCHEMA
        assert after.previous_stable == old and host.runtime.snapshot.revisions == [SCHEMA]


def test_merge_recovery_refusal_retains_candidate_and_can_resume(tmp_path, monkeypatch):
    host, old = historical_host(tmp_path, monkeypatch, revision=ROUTING_PREDECESSOR_SCHEMA)

    def unavailable(runtime):
        raise RolloutError("readiness-failed")

    def configured():
        raise RolloutError("rollback-incompatible")

    host.control.readiness = unavailable
    monkeypatch.setattr(host.runtime, "require_reversible_routing", configured)
    failed = host.deploy(reference(2))
    assert failed.operation is not None and failed.operation.requires_recovery
    assert failed.operation.target.reference == reference(2) and failed.stable == old
    assert host.runtime.snapshot.revisions == [SCHEMA] and "downgrade" not in host.runtime.calls
    refused = host.rollback()
    assert refused.refusal is not None and refused.refusal.reason == "rollback-incompatible"
    assert refused.operation == failed.operation and refused.stable == old
    monkeypatch.setattr(host.runtime, "migrate", lambda: None)
    host.control.readiness = lambda runtime: None
    resumed = host.deploy(reference(2), resume=True)
    assert resumed.operation is not None and resumed.operation.phase == "succeeded"
    assert not resumed.operation.requires_recovery and resumed.previous_stable == old


def test_partial_routing_catalog_is_rejected_before_merge_host_migration(tmp_path, monkeypatch):
    host, old = historical_host(tmp_path, monkeypatch, revision=ROUTING_PREDECESSOR_SCHEMA)
    data = host.runtime.snapshot.model_dump()
    data["tables"]["faculties"] = ["id"]
    host.runtime.snapshot = SchemaSnapshot.model_validate(data)
    result = host.deploy(reference(2))
    assert result.refusal is not None and result.refusal.reason == "schema-partial"
    assert result.stable == old and "upgrade" not in host.runtime.calls


def test_existing_host_reaches_migration_and_records_new_schema(tmp_path, monkeypatch):
    host, old = historical_host(tmp_path, monkeypatch)
    before = host.store.load()
    assert before is not None and before.operation is not None
    assert before.operation.verification is not None
    assert before.operation.verification.schema_revision == OLD_REVISION

    after = host.deploy(reference(2))
    assert after.operation is not None and after.operation.phase == "succeeded"
    assert after.operation.verification is not None
    assert after.operation.verification.schema_revision == SCHEMA
    assert after.previous_stable == old
    assert host.runtime.calls.count("upgrade") == 1


def test_readiness_failure_rolls_back_to_actual_predecessor(tmp_path, monkeypatch):
    host, old = historical_host(tmp_path, monkeypatch)

    def readiness(runtime):
        if runtime.manifest == host.registry.releases[reference(2)]:
            raise RolloutError("readiness-failed")

    host.control.readiness = readiness
    result = host.deploy(reference(2))
    assert result.operation is not None and result.operation.phase == "rolled_back"
    assert result.operation.trigger_reason == "readiness-failed"
    assert result.operation.verification is not None
    assert result.operation.verification.schema_revision == OLD_REVISION
    assert result.stable == old
    assert host.runtime.snapshot.revisions == [OLD_REVISION]
    assert host.runtime.calls.count("downgrade") == 1


def test_outstanding_soft_delete_refuses_downgrade_without_changing_schema(tmp_path, monkeypatch):
    host, old = historical_host(tmp_path, monkeypatch)
    deployed = host.deploy(reference(2))
    assert deployed.operation is not None and deployed.operation.phase == "succeeded"

    def refuse():
        raise RolloutError("rollback-incompatible")

    monkeypatch.setattr(host.runtime, "require_reversible_soft_delete", refuse)
    result = host.rollback()
    assert result.refusal is not None and result.refusal.reason == "rollback-incompatible"
    assert result.operation == deployed.operation
    assert result.stable == deployed.stable and result.previous_stable == old
    assert host.runtime.snapshot.revisions == [SCHEMA]
    assert "downgrade" not in host.runtime.calls

    # A refused rollback must not block a healthy host from deploying forward.
    host.registry.releases[reference(4)] = release(126, reference(2))
    host.runtime.previous_stable = deployed.stable
    monkeypatch.setattr(host.runtime, "migrate", lambda: None)
    next_release = host.deploy(reference(4))
    assert next_release.operation is not None and next_release.operation.phase == "succeeded"


def test_resume_rolls_back_when_grants_fail_after_a_committed_migration(tmp_path, monkeypatch):
    host, old = historical_host(tmp_path, monkeypatch)
    migrate = host.runtime.migrate

    def interrupt_after_migration():
        migrate()
        raise KeyboardInterrupt()

    monkeypatch.setattr(host.runtime, "migrate", interrupt_after_migration)
    with pytest.raises(KeyboardInterrupt):
        host.deploy(reference(2))
    assert host.runtime.snapshot.revisions == [SCHEMA]

    def refuse_grants():
        raise RolloutError("migration-failed")

    monkeypatch.setattr(host.runtime, "migrate", lambda: None)
    monkeypatch.setattr(host.runtime, "apply_grants", refuse_grants)
    result = host.deploy(reference(2), resume=True)
    assert result.operation is not None and result.operation.phase == "rolled_back"
    assert result.operation.trigger_reason == "migration-failed"
    assert result.stable == old and host.runtime.snapshot.revisions == [OLD_REVISION]


@pytest.mark.parametrize("after_migration", [False, True])
def test_fresh_controller_recovers_transition_after_host_rebind(
    tmp_path, monkeypatch, after_migration
):
    from tools.deploy import demo, rollout
    from tools.deploy.release_manifest import ROOT
    from tools.deploy.rollout_controller import RolloutController
    from tools.deploy.rollout_store import StateStore, replace_state

    host, old = historical_host(tmp_path, monkeypatch)
    selections: dict[str, object] = {"http_port": 8080}
    old_hash = demo._configuration_identity(
        "local",
        False,
        selections,
        root=ROOT,
        overrides={p: before for p, (before, _) in ACCOUNT_LIFECYCLE_TRANSITION.items()},
    )
    current_hash = demo._configuration_identity("local", False, selections, root=ROOT)
    before = host.store.load()
    assert before is not None
    host.store.path.write_bytes(canonical(replace_state(before, configuration_sha256=old_hash)))
    host.control.configuration_sha256 = current_hash
    host.control.transition = ConfigurationTransition(
        old_hash, host.store.manifest(old).configuration
    )
    migrate = host.runtime.migrate

    def crash():
        if after_migration:
            migrate()
        raise KeyboardInterrupt()

    monkeypatch.setattr(host.runtime, "migrate", crash)
    with pytest.raises(KeyboardInterrupt):
        host.deploy(reference(2))
    persisted = host.store.load()
    assert persisted is not None and persisted.configuration_sha256 == current_hash
    assert host.runtime.snapshot.revisions == ([SCHEMA] if after_migration else [OLD_REVISION])
    store = StateStore(host.store.directory)

    def resolve(state):
        return rollout.reviewed_transition(
            "local",
            False,
            selections,
            previous_host_sha256=state.configuration_sha256,
            stable_configuration=store.manifest(state.stable).configuration,
        )

    fresh = RolloutController(
        store,
        host.registry,
        host.runtime,
        "b" * 40,
        current_hash,
        smoke=host.control.smoke,
        readiness=host.control.readiness,
        transition_resolver=resolve,
    )
    monkeypatch.setattr(host.runtime, "migrate", (lambda: None) if after_migration else migrate)
    result = fresh.deploy(reference(2), resume=True)
    assert result.operation is not None and result.operation.phase == "succeeded"
    assert result.previous_stable == old
    assert host.runtime.snapshot.revisions == [SCHEMA]
