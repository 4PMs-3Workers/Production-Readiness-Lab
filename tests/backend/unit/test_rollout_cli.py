import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
import yaml
from tests.backend.unit.rollout_fixtures import controller as fixture_controller
from tests.backend.unit.rollout_fixtures import reference
from tools.deploy import demo, rollout
from tools.deploy.release_manifest import (
    ACCOUNT_LIFECYCLE_TRANSITION,
    ADMIN_POLICY_TRANSITION,
    INTAKE_TRANSITION,
    MOBILE_WORKSPACE_TRANSITION,
    PRE_MOBILE_TRANSITION,
    ROOM_CATALOG_TRANSITION,
    ROOM_TRANSITION,
    ROOT,
    ROUTING_TRANSITION,
    ReleaseError,
    configuration,
    require_configuration,
)
from tools.deploy.rollout_store import StateStore
from tools.infra.generate_gateway_routes import OPENAPI, business_routes, render


@pytest.mark.parametrize(
    "overlay,observability", [("local", False), ("https", False), ("https", True)]
)
@pytest.mark.parametrize(
    "direct_updates,mobile_workspace", [(False, False), (True, False), (True, True)]
)
def test_room_upgrade_only_accepts_exact_pre_room_route_map(
    tmp_path, overlay, observability, direct_updates, mobile_workspace
):
    current = configuration(overlay, observability)
    for item in current.files:
        target = tmp_path / item.path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / item.path, target)

    # e531180 and 2cb40ee used the original Dockerfile. a8e9943 includes mobile.
    if not mobile_workspace:
        baseline = Path(__file__).parents[1] / "fixtures/routing-predecessor"
        for relative, (before, _) in MOBILE_WORKSPACE_TRANSITION.items():
            captured = (baseline / relative).read_bytes()
            assert hashlib.sha256(captured).hexdigest() == before
            (tmp_path / relative).write_bytes(captured)
    name = "tools/deploy/nginx/route-map.conf"
    route_map = tmp_path / name
    routes = business_routes(yaml.safe_load(OPENAPI.read_bytes()))
    # All three historical room predecessors predate self-service passwords.
    routes.remove(("POST", "/api/v1/auth/password"))
    routes.remove(("GET", "/api/v1/admin/rooms"))
    routes.remove(("POST", "/api/v1/admin/rooms"))
    routes.remove(("GET", "/api/v1/staff/me/rooms"))
    transition = ROOM_CATALOG_TRANSITION if direct_updates else ROOM_TRANSITION
    if not direct_updates:
        routes.remove(("PUT", "/api/v1/staff/me/appointments/{appointment_id}/location"))
    compose = tmp_path / "tools/deploy/compose.yaml"
    compose.write_bytes(
        compose.read_bytes().replace(b"20261224_1200_rooms", b"20261212_1200_support")
    )
    grants = tmp_path / "tools/deploy/mysql/grants.sql"
    grants.write_bytes(
        b"".join(
            line for line in grants.read_bytes().splitlines(True) if b"ON prl.rooms " not in line
        )
    )
    route_map.write_bytes(render(routes).encode())
    assert hashlib.sha256(route_map.read_bytes()).hexdigest() == transition[name][0]
    previous = configuration(overlay, observability, tmp_path)
    selections: dict[str, object] = {"http_port": 8080}
    host = demo._configuration_identity(overlay, observability, selections, root=tmp_path)
    selected = rollout.reviewed_transition(
        overlay, observability, selections, previous_host_sha256=host
    )
    assert selected is not None and selected.previous_release == previous
    with pytest.raises(ReleaseError, match="incompatible-configuration"):
        require_configuration(previous)
    require_configuration(previous, allow_previous=True)

    route_map.write_bytes(route_map.read_bytes() + b"# unreviewed\n")
    with pytest.raises(ReleaseError, match="incompatible-configuration"):
        require_configuration(configuration(overlay, observability, tmp_path), allow_previous=True)


@pytest.mark.parametrize(
    "overlay,observability", [("local", False), ("https", False), ("https", True)]
)
def test_routing_transition_matches_exact_develop_tree(tmp_path, overlay, observability):
    # Captured predecessor Git blob bytes; works in shallow CI checkouts too.
    baseline = Path(__file__).parents[1] / "fixtures/routing-predecessor"
    current = configuration(overlay, observability)
    for item in current.files:
        target = tmp_path / item.path
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / item.path, target)
    for relative, (before, _) in ROUTING_TRANSITION.items():
        captured = (baseline / relative).read_bytes()
        assert hashlib.sha256(captured).hexdigest() == before
        (tmp_path / relative).write_bytes(captured)
    selections: dict[str, object] = {"http_port": 8080}
    old_hash = demo._configuration_identity(overlay, observability, selections, root=tmp_path)
    selected = rollout.reviewed_transition(
        overlay, observability, selections, previous_host_sha256=old_hash
    )
    assert selected is not None
    assert selected.previous_host_sha256 == old_hash
    assert selected.previous_release == configuration(overlay, observability, tmp_path)
    # An unreviewed edit must not inherit the exact-source transition.
    with (tmp_path / "tools/deploy/compose.yaml").open("ab") as changed:
        changed.write(b"\n# unreviewed host configuration\n")
    unknown = demo._configuration_identity(overlay, observability, selections, root=tmp_path)
    assert (
        rollout.reviewed_transition(
            overlay, observability, selections, previous_host_sha256=unknown
        )
        is None
    )
    rebound = demo._configuration_identity(overlay, observability, selections, root=ROOT)
    assert (
        rollout.reviewed_transition(
            overlay,
            observability,
            selections,
            previous_host_sha256=rebound,
            stable_configuration=selected.previous_release,
        )
        == selected
    )


def test_transition_is_selected_from_the_persisted_host_identity():
    selections: dict[str, object] = {"http_port": 8080}
    identities = []
    for transition in (
        ROUTING_TRANSITION,
        ADMIN_POLICY_TRANSITION,
        ACCOUNT_LIFECYCLE_TRANSITION,
        INTAKE_TRANSITION,
        ROOM_TRANSITION,
        PRE_MOBILE_TRANSITION,
        ROOM_CATALOG_TRANSITION,
    ):
        expected = demo._configuration_identity(
            "local",
            False,
            selections,
            root=ROOT,
            overrides={path: before for path, (before, _) in transition.items()},
        )
        identities.append(expected)
        selected = rollout.reviewed_transition(
            "local",
            False,
            selections,
            previous_host_sha256=expected,
        )
        assert selected is not None and selected.previous_host_sha256 == expected
    assert len(set(identities)) == 7
    assert (
        rollout.reviewed_transition(
            "local",
            False,
            selections,
            previous_host_sha256="0" * 64,
        )
        is None
    )


def test_status_needs_no_credentials_and_does_not_claim_fresh_health(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(rollout, "ROOT", tmp_path)
    assert rollout.main(["status"]) == 0
    assert json.loads(capsys.readouterr().out)["outcome"] == "empty"


def test_failed_deployment_even_with_successful_recovery_is_not_cli_deploy_success(
    tmp_path, monkeypatch, capsys
):
    from tests.backend.unit.rollout_fixtures import release

    host = fixture_controller(tmp_path)
    first = host.deploy(reference())
    host.runtime.previous_stable = first.stable
    host.registry.releases[reference(2)] = release(124, reference())
    host.runtime.fail, host.runtime.fail_release = "smoke", "release-124-1"
    monkeypatch.setattr(rollout, "controller", lambda *args: host.control)
    assert rollout.main(["deploy", reference(2), "--overlay", "local"]) == 1
    value = json.loads(capsys.readouterr().out)
    assert value["outcome"] == "rolled_back"
    assert value["state"]["stable"]["reference"] == reference()


def test_cli_rejects_unknown_input_without_echoing_it():
    completed = subprocess.run(
        [sys.executable, "-m", "tools.deploy.rollout", "deploy", "sensitive-password"],
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert completed.returncode == 1
    assert "sensitive-password" not in completed.stdout + completed.stderr
    assert "Traceback" not in completed.stdout + completed.stderr


def test_legacy_lifecycle_cannot_bypass_managed_release_decisions(tmp_path, monkeypatch):
    from tests.backend.unit.test_demo_operator import module
    from tools.deploy.rollout_state import HostState

    demo = module("demo")
    monkeypatch.setattr(demo, "ROOT", tmp_path)
    StateStore(tmp_path / "build/deploy").save(
        HostState(project="prl-demo", configuration_sha256="c" * 64)
    )

    def forbidden(*args, **kwargs):
        raise AssertionError("Legacy mutation reached the stack")

    monkeypatch.setattr(demo, "run", forbidden)
    assert demo.main(["up", "--overlay", "local"]) == 1


def test_rebound_host_requires_exact_stable_configuration():
    from tools.deploy.release_manifest import configuration, previous_configuration

    selections: dict[str, object] = {"http_port": 8080}
    current = configuration("local", False)
    current_host = demo._configuration_identity("local", False, selections, root=ROOT)
    legacy = previous_configuration(current, transition=ACCOUNT_LIFECYCLE_TRANSITION)
    selected = rollout.reviewed_transition(
        "local",
        False,
        selections,
        previous_host_sha256=current_host,
        stable_configuration=legacy,
    )
    assert selected is not None and selected.previous_release == legacy
    for host_hash, stable in [(current_host, current), (current_host, None), ("0" * 64, legacy)]:
        assert (
            rollout.reviewed_transition(
                "local",
                False,
                selections,
                previous_host_sha256=host_hash,
                stable_configuration=stable,
            )
            is None
        )
