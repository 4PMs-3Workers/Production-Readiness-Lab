"""Actual-base MySQL/OCI upgrade through main(), with explicit ADMIN preparation."""

import json
import os
import subprocess
import sys
import tarfile
from uuid import uuid4

import pytest
from tests.rollout.fixtures import Artifacts, RolloutStack
from tests.rollout.routing_preparation import prepare_reviewed_routing
from tools.deploy import demo, rollout
from tools.deploy.release_images import command
from tools.deploy.release_manifest import ROOT, ROUTING_PREDECESSOR_SCHEMA, SCHEMA, canonical
from tools.deploy.rollout_http import SmokeCredentials, SmokeSession
from tools.deploy.rollout_readiness import ready
from tools.deploy.rollout_rehearsal import prerequisites
from tools.deploy.rollout_runtime import Deadline, ReleaseRuntime
from tools.deploy.rollout_schema import require_schema
from tools.deploy.rollout_smoke import booking_payload, business_smoke
from tools.deploy.rollout_state import (
    Event,
    HostState,
    Operation,
    RolloutError,
    Verification,
    timestamp,
)
from tools.deploy.rollout_store import StateStore

from app.demo.data import seed_id

BASE = "1e7b5cf787aa592f435261b2ddfe3918104a28c4"


def retain_predecessor(base, store, stack, manifest, reference, checks):
    stable = store.remember(reference, manifest)
    at = timestamp()
    before = HostState(
        project=stack.project,
        configuration_sha256=demo._configuration_identity(
            "local", False, {"http_port": stack.port}, root=base
        ),
        stable=stable,
        operation=Operation(
            operation_id=uuid4().hex,
            command="deploy",
            orchestrator_sha=BASE,
            target=stable,
            events=[
                Event(phase=phase, at=at, elapsed_seconds=0)
                for phase in (
                    "preflight",
                    "migration",
                    "rollout",
                    "readiness",
                    "smoke",
                    "succeeded",
                )
            ],
            verification=Verification(
                schema_revision=ROUTING_PREDECESSOR_SCHEMA,
                image_identity_verified=True,
                database_volume_preserved=True,
                worker_progress_verified=True,
                smoke_checks=checks,
            ),
        ),
    )
    # Read and write with the actual predecessor's validator, not a guessed state shape.
    subprocess.run(
        [
            sys.executable,
            "-c",
            "import sys; from pathlib import Path; "
            "from tools.deploy.release_manifest import parse; "
            "from tools.deploy.rollout_state import HostState; "
            "from tools.deploy.rollout_store import StateStore; "
            "StateStore(Path(sys.argv[1])).save(parse(sys.stdin.buffer.read(), HostState))",
            str(store.directory),
        ],
        input=canonical(before),
        cwd=base,
        env={**os.environ, "PYTHONPATH": str(base / "src/backend")},
        check=True,
        timeout=20,
    )
    assert store.load() == before
    return before


def test_real_cli_actual_base_upgrade_preparation_resume_and_recovery(
    tmp_path, monkeypatch, capsys
):
    assert os.environ.get("RUN_ROLLOUT_REHEARSAL") == "1", "Required rollout rehearsal cannot skip"
    source = prerequisites()
    base = tmp_path / "base"
    base.mkdir()
    archive = tmp_path / "base.tar"
    command(["git", "archive", "--format=tar", "-o", str(archive), BASE], cwd=ROOT)
    with tarfile.open(archive) as tree:
        tree.extractall(base, filter="data")
    artifacts, stack = Artifacts(tmp_path / "artifacts", source), None
    try:
        artifacts.start()
        old_backend = artifacts.build(
            "base-backend", base / "Dockerfile.backend", base, source_sha=BASE
        )
        old_frontend = artifacts.build(
            "base-frontend", base / "Dockerfile.frontend", base, source_sha=BASE
        )
        old = artifacts.manifest(
            1,
            old_backend,
            old_frontend,
            None,
            root=base,
            source_sha=BASE,
            schema_revision=ROUTING_PREDECESSOR_SCHEMA,
        )
        old_ref = artifacts.registry.publish(artifacts.repository + "/releases", old)
        artifacts.registry.verify_images(old, pull=True)
        for reference in old.vendor_images.values():
            command(["docker", "pull", "--platform", "linux/amd64", reference])
        backend = artifacts.build("head-backend", ROOT / "Dockerfile.backend", ROOT)
        frontend = artifacts.build("head-frontend", ROOT / "Dockerfile.frontend", ROOT)
        candidate = artifacts.manifest(2, backend, frontend, old_ref)
        candidate_ref = artifacts.registry.publish(artifacts.repository + "/releases", candidate)
        stack = RolloutStack(tmp_path / "stack", old, root=base)
        stack.start()
        store = StateStore(tmp_path / "state")
        staff_id = str(seed_id("users", stack.staff_email))
        student = SmokeCredentials(
            stack.student_email, stack.student_password, "CAREER_INTERNSHIP", staff_id
        )
        admin = SmokeCredentials(
            "khue.nguyen@demo.example.invalid", stack.seed_passwords["ADMIN"], "CAREER_INTERNSHIP"
        )
        original = ReleaseRuntime(
            stack.base, stack.env, stack.origin, stack.project, tmp_path / "old-rendered"
        )
        original.select(old)
        require_schema(original.schema(), [ROUTING_PREDECESSOR_SCHEMA])
        database = original.database_identity()
        ready(original)
        with SmokeSession(stack.origin, Deadline(90)) as session:
            checks = business_smoke(
                session, student, original.effects, persisted_status=original.appointment_status
            )
        before = retain_predecessor(base, store, stack, old, old_ref, checks)
        with SmokeSession(stack.origin, Deadline(30)) as session:
            session.login(student)
            payload = booking_payload(session, student)
            committed = session.request(
                "POST",
                "/api/v1/appointments",
                201,
                private=True,
                json=payload,
                key="routing-predecessor-history",
            ).json()
        # Pre-existing develop data that routing-only recovery must preserve.
        tombstone = seed_id("users", "linh.tran@demo.example.invalid").hex
        stack.sql(
            "UPDATE prl.service_settings SET max_active_appointments=7 WHERE id=1; "
            "UPDATE prl.users SET deleted_at=UTC_TIMESTAMP(6), is_active_before_delete=1, "
            f"is_active=0 WHERE id=UNHEX('{tombstone}');"
        )
        preserved_sql = (
            "SELECT JSON_OBJECT('quota',(SELECT max_active_appointments "
            "FROM prl.service_settings WHERE id=1),"
            "'tombstone',(SELECT CONCAT(deleted_at,':',is_active_before_delete,':',is_active) "
            f"FROM prl.users WHERE id=UNHEX('{tombstone}')));"
        )
        preserved = original.sql(preserved_sql)

        # Only Docker namespace/bind/state locations are adapted to the UUID-owned
        # fixture. CLI parsing, factory, resolver, controller, OCI, SQL, HTTP,
        # migration and smoke all run their production implementations.
        selected_stack = stack
        real_demo = demo.Demo
        runtimes = []
        faults = {"readiness": True, "crash": False}

        class OwnedDemo(real_demo):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                assert self.base[3] == "prl-demo"
                self.base[3] = selected_stack.project
                self.base += ["-f", str(ROOT / "tools/deploy/compose.recovery.yaml")]

        class OwnedRuntime(ReleaseRuntime):
            def __init__(self, base, environment, origin, project, scratch, **kwargs):
                assert project == "prl-demo"
                super().__init__(
                    base, environment, origin, selected_stack.project, scratch, **kwargs
                )
                assert self.manifest is None and self.overlay_path is None
                runtimes.append(self)

            def migrate(self):
                super().migrate()
                if faults["crash"]:
                    faults["crash"] = False
                    raise KeyboardInterrupt()

        def live_readiness(runtime, context):
            ready(runtime, context)
            if faults["readiness"] and runtime.manifest == candidate:
                raise RolloutError("readiness-failed")

        for key, value in stack.env.items():
            monkeypatch.setenv(key, value)
        monkeypatch.setenv("PRL_DEPLOY_EVIDENCE_DIR", str(store.directory))
        credential_file = tmp_path / "smoke.json"
        credential_file.write_bytes(
            canonical(
                {
                    "email": student.email,
                    "password": student.password,
                    "purpose_code": student.purpose_code,
                    "staff_id": student.staff_id,
                }
            )
        )
        credential_file.chmod(0o600)
        monkeypatch.setenv("PRL_SMOKE_CREDENTIALS_FILE", str(credential_file))
        monkeypatch.delenv("PRL_SMOKE_CA_FILE", raising=False)
        monkeypatch.setattr(rollout.demo, "Demo", OwnedDemo)
        monkeypatch.setattr(rollout, "ReleaseRuntime", OwnedRuntime)
        monkeypatch.setattr(rollout, "ready", live_readiness)
        monkeypatch.setattr(rollout, "lifecycle_directory", lambda root: store.directory)

        def invoke(command_name="deploy", *, resume=False, reference=candidate_ref):
            args = ["--plain-http", command_name]
            if command_name == "deploy":
                args.append(reference)
            args += ["--overlay", "local"]
            if resume:
                args.append("--resume")
            code = rollout.main(args)
            report = json.loads(capsys.readouterr().out)
            assert student.email not in canonical(report).decode()
            assert student.password not in canonical(report).decode()
            state = store.load()
            assert state is not None and state.operation is not None
            return code, report, state

        code, report, recovered = invoke()
        assert code == 1 and report["outcome"] == "rolled_back", report
        assert recovered.operation is not None and recovered.operation.verification is not None
        assert recovered.stable == before.stable and not recovered.operation.requires_recovery
        assert recovered.operation.verification.schema_revision == ROUTING_PREDECESSOR_SCHEMA
        original.require_database(database)
        require_schema(original.schema(), [ROUTING_PREDECESSOR_SCHEMA])
        assert original.sql(preserved_sql) == preserved
        assert original.appointment_status(committed["id"]) == "UPCOMING"

        faults.update(readiness=False, crash=True)
        with pytest.raises(KeyboardInterrupt):
            invoke()
        code, report, checkpoint = invoke(resume=True)
        assert code == 1 and report["reason"] == "routing-preparation-required", report
        assert checkpoint.operation is not None
        assert checkpoint.stable == before.stable and checkpoint.operation.requires_recovery
        assert checkpoint.operation.verification is None
        current = runtimes[-1]
        require_schema(current.schema(), [SCHEMA])
        assert (
            current.sql("SELECT COUNT(*) FROM prl.appointments WHERE routing_snapshot IS NOT NULL;")
            == b"0"
        )
        with SmokeSession(stack.origin, Deadline(20)) as session:
            session.login(student)
            response = session.request(
                "GET",
                "/api/v1/staff",
                409,
                private=True,
                params={"purpose_id": payload["purpose_id"]},
            )
            assert response.json()["error"]["code"] == "STUDENT_ROUTING_PROFILE_REQUIRED"

        prepare_reviewed_routing(stack, admin, student, staff_id, payload["purpose_id"])
        code, report, refused = invoke("rollback")
        assert code == 1 and report["reason"] == "rollback-incompatible", report
        assert refused.operation == checkpoint.operation and refused.stable == before.stable
        code, report, after = invoke(resume=True)
        assert code == 0 and report["outcome"] == "succeeded", report
        assert after.operation is not None and after.stable is not None
        assert after.previous_stable == before.stable and after.stable.reference == candidate_ref
        assert not after.operation.requires_recovery
        current = runtimes[-1]
        current.require_database(database)
        assert current.sql(preserved_sql) == preserved
        assert current.appointment_status(committed["id"]) == "UPCOMING"
        assert (
            current.sql(
                "SELECT COUNT(*) FROM prl.appointments "
                "WHERE routing_snapshot IS NOT NULL AND status='CANCELLED';"
            )
            == b"1"
        )
        code, report, healthy = invoke("rollback")
        assert code == 1 and report["reason"] == "rollback-incompatible"
        assert healthy.operation is not None
        assert healthy.operation == after.operation and not healthy.operation.requires_recovery
        forward = artifacts.manifest(3, backend, frontend, candidate_ref)
        forward_ref = artifacts.registry.publish(artifacts.repository + "/releases", forward)
        code, report, subsequent = invoke(reference=forward_ref)
        assert code == 0 and report["outcome"] == "succeeded", report
        assert subsequent.previous_stable == after.stable
        runtimes[-1].require_database(database)
        assert runtimes[-1].sql(preserved_sql) == preserved
        assert runtimes[-1].appointment_status(committed["id"]) == "UPCOMING"
        evidence = ROOT / "build/rollback-review/routing-transition.json"
        evidence.parent.mkdir(parents=True, exist_ok=True)
        evidence.write_bytes(
            canonical(
                dict(
                    format="prl-routing-cli-lab",
                    source_sha=source,
                    predecessor_sha=BASE,
                    predecessor_schema=ROUTING_PREDECESSOR_SCHEMA,
                    outcome="passed",
                    automatic_recovery=True,
                    interrupted_resume=True,
                    reviewed_admin_preparation=True,
                    complete_booking_smoke=True,
                    data_loss_rollback_refused=True,
                    forward_deploy=True,
                    database_and_history_preserved=True,
                    configured_quota=7,
                )
            )
        )
    finally:
        try:
            if stack is not None:
                stack.cleanup()
        finally:
            artifacts.close()
