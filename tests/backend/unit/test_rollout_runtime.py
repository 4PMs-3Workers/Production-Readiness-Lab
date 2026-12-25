import json

import pytest
from tests.backend.unit.test_release_manifest import manifest_data
from tools.deploy.release_manifest import GRANTS_PATH, ROOT, Manifest, canonical, parse
from tools.deploy.rollout_runtime import Deadline, ReleaseRuntime
from tools.deploy.rollout_state import RolloutError


def runtime(tmp_path):
    return ReleaseRuntime(
        ["docker", "compose", "--project-name", "isolated"],
        {},
        "http://localhost:8080",
        "isolated",
        tmp_path,
    )


def test_routing_reversibility_checks_only_data_that_routing_downgrade_removes(
    tmp_path, monkeypatch
):
    host = runtime(tmp_path)
    statements = []

    def sql(statement):
        statements.append(statement)
        return b"0"

    monkeypatch.setattr(host, "sql", sql)
    host.require_reversible_routing()
    assert len(statements) == 1
    assert "routing_snapshot" in statements[0] and "routing_settings" in statements[0]
    assert "max_active_appointments" not in statements[0] and "deleted_at" not in statements[0]
    monkeypatch.setattr(host, "sql", lambda statement: b"1")
    with pytest.raises(RolloutError, match="rollback-incompatible"):
        host.require_reversible_routing()


def test_routing_downgrade_runs_candidate_job_after_draining_writers(tmp_path, monkeypatch):
    host = runtime(tmp_path)
    calls = []
    monkeypatch.setattr(host, "compose", lambda *args, **kwargs: calls.append((args, kwargs)))
    host.downgrade_routing()
    assert calls[0][0] == ("stop", "--timeout", "40", "api", "worker")
    assert calls[1][0][-4:] == ("python", "-m", "app.deploy", "rollback-routing")


def manifest():
    return parse(canonical(manifest_data()), Manifest)


def config(value):
    services = {
        name: dict(image=value.images[key].reference)
        for name, key in value.services.items()
        if name != "backup"
    }
    services.update({name: dict(image=ref) for name, ref in value.vendor_images.items()})
    return dict(services=services)


def test_plan_pins_images_and_removes_builds_before_service_changes(tmp_path, monkeypatch):
    host, release = runtime(tmp_path), manifest()
    host.select(release)
    calls = []

    def command(args, **kwargs):
        calls.append(args)
        return canonical(config(release))

    monkeypatch.setattr(host, "command", command)
    assert host.validate_plan()["services"]["api"]["image"] == release.images["backend"].reference
    assert len(calls) == 1 and "config" in calls[0]
    assert host.environment["SERVICE_RELEASE"] == release.provenance.source_sha
    assert host.overlay_path is not None
    assert b"build: !reset null" in host.overlay_path.read_bytes()


@pytest.mark.parametrize(
    "change",
    [
        lambda d: d["services"]["api"].update(build={"context": "."}),
        lambda d: d["services"]["worker"].update(image="image:latest"),
        lambda d: d["services"].pop("frontend"),
    ],
)
def test_build_fallback_or_reference_drift_is_refused(tmp_path, monkeypatch, change):
    host, release = runtime(tmp_path), manifest()
    host.select(release)
    data = config(release)
    change(data)
    monkeypatch.setattr(host, "compose", lambda *args, **kwargs: json.dumps(data).encode())
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.validate_plan()


def test_rollout_never_drops_volume_downgrades_or_rebuilds(tmp_path, monkeypatch):
    host = runtime(tmp_path)
    host.select(manifest())
    calls = []
    monkeypatch.setattr(host, "compose", lambda *args, **kwargs: calls.append(args))
    host.migrate()
    host.rollout()
    assert not any(
        word in {"down", "--volumes", "downgrade", "build"} for call in calls for word in call
    )
    assert all("--no-build" in call for call in calls if call[0] == "up")
    assert any("--no-deps" in call and "migrate" in call for call in calls)
    assert not any("mysql" in call for call in calls)


def test_existing_mysql_receives_verified_grants_over_stdin(tmp_path, monkeypatch):
    host = runtime(tmp_path)
    host.select(manifest())
    sql = (ROOT / GRANTS_PATH).read_bytes()
    host.root = tmp_path
    path = tmp_path / GRANTS_PATH
    path.parent.mkdir(parents=True)
    path.write_bytes(sql)
    calls = []
    monkeypatch.setattr(host, "compose", lambda *args, **kwargs: calls.append((args, kwargs)))
    host.apply_grants()
    [(args, options)] = calls
    assert args[:3] == ("exec", "-T", "mysql")
    assert options["input_data"] == sql
    assert "/opt/prl/apply-grants.sh" not in args
    path.write_bytes(sql + b"\n-- unexpected change\n")
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.apply_grants()
    assert len(calls) == 1


@pytest.mark.parametrize(
    ("compatible", "policy_changed", "expected_calls"),
    [
        (False, False, ["check"]),
        (True, True, ["check", "stop", "start"]),
        (True, False, ["check", "stop", "continue"]),
    ],
)
def test_predecessor_policy_guard_rechecks_after_draining_the_current_api(
    tmp_path, monkeypatch, compatible, policy_changed, expected_calls
):
    host = runtime(tmp_path)
    retained = manifest()
    host.select(retained)
    calls = []
    initial = {"timezone": "America/New_York"}
    recheck = {"timezone": "UTC"} if policy_changed else initial
    snapshots = iter([initial, recheck])
    monkeypatch.setattr(host, "_booking_policy", lambda: next(snapshots))
    monkeypatch.setattr(host, "inspect", lambda *args, **kwargs: {"running": True})
    monkeypatch.setattr(host, "compose", lambda action, *args, **kwargs: calls.append(action))

    def command(args, *, reason, cap, input_data):
        calls.append("check")
        assert retained.images["backend"].reference in args and "--network" in args
        assert json.loads(input_data) == initial
        if not compatible:
            raise RolloutError(reason)

    monkeypatch.setattr(host, "command", command)

    def enter_guard():
        with host.predecessor_policy_guard():
            calls.append("continue")

    if compatible and not policy_changed:
        enter_guard()
    else:
        with pytest.raises(RolloutError, match="rollback-incompatible"):
            enter_guard()
    assert calls == expected_calls


def test_deadline_never_restarts_the_budget_between_stages():
    now = [10.0]
    budget = Deadline(300, clock=lambda: now[0])
    now[0] = 309
    assert budget.remaining(30) == 1
    now[0] = 310
    with pytest.raises(RolloutError, match="deadline-exceeded"):
        budget.remaining()


def test_prepared_policy_guard_rechecks_restart_budget_before_api_drain(tmp_path, monkeypatch):
    host = runtime(tmp_path)
    host.select(manifest())
    now = [0.0]
    host.deadline = Deadline(300, clock=lambda: now[0])
    monkeypatch.setattr(host, "_booking_policy", lambda: {"timezone": "UTC"})
    monkeypatch.setattr(host, "inspect", lambda *args, **kwargs: {"running": True})
    monkeypatch.setattr(host, "command", lambda *args, **kwargs: b"")
    actions = []
    monkeypatch.setattr(host, "compose", lambda action, *args, **kwargs: actions.append(action))
    now[0] = 199.0
    prepared = host.prepare_predecessor_policy()
    # Persisting the rollback decision can consume the remaining restart reserve.
    now[0] = 201.0
    with pytest.raises(RolloutError, match="deadline-exceeded"):
        with host.predecessor_policy_guard(prepared):
            pytest.fail("The API must stay running when the restart reserve has expired")
    assert actions == []


def test_downgrade_refusal_keeps_enough_time_to_restart_api(tmp_path, monkeypatch):
    host = runtime(tmp_path)
    host.select(manifest())
    now = [0.0]
    host.deadline = Deadline(300, clock=lambda: now[0])
    actions = []
    policy_reads = [0]

    def policy():
        policy_reads[0] += 1
        if policy_reads[0] > 1:
            now[0] += 15
        return {"timezone": "UTC"}

    def compose(action, *args, **kwargs):
        if action == "stop":
            now[0] += 50
        if action == "start":
            assert host.deadline.remaining() >= 15
        actions.append(action)

    def sql(statement):
        now[0] += 15
        return b"3" if statement.startswith("SELECT max_active_appointments") else b"1"

    monkeypatch.setattr(host, "_booking_policy", policy)
    monkeypatch.setattr(host, "inspect", lambda *args, **kwargs: {"running": True})
    monkeypatch.setattr(host, "command", lambda *args, **kwargs: b"")
    monkeypatch.setattr(host, "compose", compose)
    monkeypatch.setattr(host, "sql", sql)
    now[0] = 199.0
    prepared = host.prepare_predecessor_policy()
    with pytest.raises(RolloutError, match="rollback-incompatible"):
        with host.predecessor_policy_guard(prepared):
            host.require_reversible_soft_delete()
    assert actions == ["stop", "start"]


def test_downgrade_guard_refuses_drain_without_full_restart_reserve(tmp_path, monkeypatch):
    host = runtime(tmp_path)
    host.select(manifest())
    now = [0.0]
    host.deadline = Deadline(300, clock=lambda: now[0])
    monkeypatch.setattr(host, "_booking_policy", lambda: {"timezone": "UTC"})
    monkeypatch.setattr(host, "inspect", lambda *args, **kwargs: {"running": True})
    monkeypatch.setattr(host, "command", lambda *args, **kwargs: b"")
    actions = []
    monkeypatch.setattr(host, "compose", lambda action, *args, **kwargs: actions.append(action))
    prepared = host.prepare_predecessor_policy()
    now[0] = 201.0
    with pytest.raises(RolloutError, match="deadline-exceeded"):
        with host.predecessor_policy_guard(prepared):
            pytest.fail("Insufficient downgrade recovery reserve must refuse before drain")
    assert actions == []
