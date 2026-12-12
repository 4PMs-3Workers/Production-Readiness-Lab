"""Exercise main -> real controller/resolver/smoke, mocking only external transports."""

import json
from contextlib import nullcontext
from types import SimpleNamespace

import httpx
import pytest
from tests.backend.unit.rollout_fixtures import MemoryRuntime, reference
from tests.backend.unit.smoke_fixtures import ACCOUNT
from tests.backend.unit.test_rollout_routing_preparation import RoutingAPI
from tests.backend.unit.test_rollout_schema_transition import historical_host
from tools.deploy import demo, rollout
from tools.deploy.release_manifest import ROUTING_PREDECESSOR_SCHEMA, ROUTING_TRANSITION, canonical
from tools.deploy.rollout_http import SmokeSession
from tools.deploy.rollout_schema import CATALOGS, SchemaSnapshot
from tools.deploy.rollout_state import RolloutError
from tools.deploy.rollout_store import StateStore, replace_state


@pytest.fixture
def cli(tmp_path, monkeypatch, capsys):
    host, stable = historical_host(tmp_path, monkeypatch, revision=ROUTING_PREDECESSOR_SCHEMA)
    selections: dict[str, object] = {"http_port": 8080}
    old_hash = demo._configuration_identity(
        "local",
        False,
        selections,
        overrides={path: before for path, (before, _) in ROUTING_TRANSITION.items()},
    )
    current_hash = demo._configuration_identity("local", False, selections)
    initial = host.store.load()
    assert initial is not None
    host.store.path.write_bytes(
        canonical(replace_state(initial, project="prl-demo", configuration_sha256=old_hash))
    )
    api = RoutingAPI("profile")
    shared = SimpleNamespace(
        snapshot=host.runtime.snapshot,
        calls=[],
        runtimes=[],
        fail_readiness=False,
        configured=False,
        crash=False,
    )

    class Runtime(MemoryRuntime):
        def __init__(self, base, environment, origin, project, scratch, **kwargs):
            super().__init__(scratch, StateStore(host.store.directory))
            self.project, self.origin = project, origin
            self.previous_stable = stable
            self.calls = shared.calls
            shared.runtimes.append(self)

        def effects(self, appointment: str) -> tuple[int, int, int]:
            return api.effects(appointment)

        def appointment_status(self, appointment: str) -> str:
            return api.rows[appointment]["status"]

        def schema(self):
            assert self.manifest is not None and self.overlay_path is not None
            return shared.snapshot

        def migrate(self):
            self.calls.append("migrate")
            shared.snapshot = SchemaSnapshot(
                tables=CATALOGS["20261212_1200_support"],
                revisions=["20261212_1200_support"],
                unsupported_objects=0,
                nontransactional_tables=0,
            )
            if shared.crash:
                shared.crash = False
                raise KeyboardInterrupt()

        def require_reversible_routing(self):
            if shared.configured:
                raise RolloutError("rollback-incompatible")

        def downgrade_routing(self):
            self.calls.append("downgrade-routing")
            shared.snapshot = SchemaSnapshot(
                tables=CATALOGS[ROUTING_PREDECESSOR_SCHEMA],
                revisions=[ROUTING_PREDECESSOR_SCHEMA],
                unsupported_objects=0,
                nontransactional_tables=0,
            )

    def readiness(runtime, context):
        if shared.fail_readiness and runtime.manifest.release_id == "release-124-1":
            raise RolloutError("readiness-failed")

    credential_file = tmp_path / "credentials.json"
    credential_file.write_text(
        json.dumps(
            {
                "email": ACCOUNT.email,
                "password": ACCOUNT.password,
                "purpose_code": ACCOUNT.purpose_code,
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("PRL_SMOKE_CREDENTIALS_FILE", str(credential_file))
    monkeypatch.delenv("PRL_SMOKE_CA_FILE", raising=False)
    monkeypatch.setattr(rollout, "lifecycle_directory", lambda root: host.store.directory)
    monkeypatch.setattr(rollout, "command", lambda *args, **kwargs: b"b" * 40)
    monkeypatch.setattr(rollout, "require_clean_source", lambda source: None)
    monkeypatch.setattr(
        rollout.demo,
        "Demo",
        lambda *args, **kwargs: SimpleNamespace(
            base=[],
            origin="http://localhost:8080",
            configuration_sha256=current_hash,
            configuration_selections=selections,
            _compose_environment=nullcontext,
        ),
    )
    monkeypatch.setattr(rollout, "ReleaseRuntime", Runtime)
    monkeypatch.setattr(rollout, "Registry", lambda **kwargs: host.registry)
    monkeypatch.setattr(rollout, "ready", readiness)
    monkeypatch.setattr(
        rollout,
        "SmokeSession",
        lambda origin, budget, **kwargs: SmokeSession(
            origin, budget, transport=httpx.MockTransport(api.handle)
        ),
    )

    def invoke(command="deploy", *, resume=False, number=2):
        args = [command]
        if command == "deploy":
            args.append(reference(number))
        args += ["--overlay", "local"]
        if resume:
            args.append("--resume")
        code = rollout.main(args)
        return code, json.loads(capsys.readouterr().out)

    return SimpleNamespace(invoke=invoke, host=host, stable=stable, api=api, shared=shared)


def test_cli_checkpoint_then_transient_preflight_refusal_and_fresh_resume(cli):
    code, report = cli.invoke()
    assert code == 1 and report["reason"] == "routing-preparation-required"
    checkpoint = cli.host.store.load()
    assert checkpoint.stable == cli.stable and checkpoint.operation.requires_recovery
    assert cli.api.posts == 0 and "downgrade-routing" not in cli.shared.calls
    cli.api.fault, cli.shared.configured = None, True
    code, _ = cli.invoke("rollback")
    assert code == 1 and cli.host.store.load().operation == checkpoint.operation
    cli.host.registry.missing = True
    code, report = cli.invoke(resume=True)
    assert code == 1 and report["reason"] == "missing-images"
    assert cli.host.store.load().operation.migration_started
    cli.host.registry.missing = False
    code, report = cli.invoke(resume=True)
    assert code == 0 and report["outcome"] == "succeeded", report
    final = cli.host.store.load()
    assert final.previous_stable == cli.stable and not final.operation.requires_recovery
    assert len(cli.shared.runtimes) == 4
    assert all(runtime is not cli.shared.runtimes[0] for runtime in cli.shared.runtimes[1:])
    assert cli.api.posts == 2 and len(cli.api.rows) == 1
    assert all(row["status"] == "CANCELLED" for row in cli.api.rows.values())
    assert (
        ACCOUNT.email not in canonical(report).decode()
        and ACCOUNT.password not in canonical(report).decode()
    )


def test_real_cli_readiness_failure_restores_exact_merge_pin(cli):
    cli.shared.fail_readiness = True
    cli.api.fault = None  # The retained predecessor has no routing eligibility requirement.
    code, report = cli.invoke()
    assert code == 1 and report["outcome"] == "rolled_back"
    state = cli.host.store.load()
    assert state.stable == cli.stable and not state.operation.requires_recovery
    assert state.operation.verification.schema_revision == ROUTING_PREDECESSOR_SCHEMA
    assert cli.shared.calls.count("downgrade-routing") == 1
    assert cli.api.posts == 2


def test_real_cli_crash_after_migration_resumes_from_a_fresh_runtime(cli):
    cli.shared.crash = True
    with pytest.raises(KeyboardInterrupt):
        cli.invoke()
    code, report = cli.invoke(resume=True)
    assert code == 1 and report["reason"] == "routing-preparation-required"
    cli.api.fault = None
    code, report = cli.invoke(resume=True)
    assert code == 0 and report["outcome"] == "succeeded", report
    assert cli.api.posts == 2
    assert cli.host.store.load().previous_stable == cli.stable
