"""UUID-owned Docker collisions/drift refuse before MySQL startup or migration."""

import json
import os
from uuid import uuid4

import pytest
from tests.backend.unit.rollout_fixtures import MemoryRegistry, reference
from tests.rollout.test_staging_layout import database, docker, selected_runtime
from tools.deploy.rollout_controller import RolloutController
from tools.deploy.rollout_store import StateStore


@pytest.fixture(autouse=True)
def required_lab():
    assert os.environ.get("RUN_ROLLOUT_REHEARSAL") == "1", "Collision acceptance cannot skip"


def refuse(runtime, directory, monkeypatch):
    assert os.environ.get("RUN_ROLLOUT_REHEARSAL") == "1", "Collision acceptance cannot skip"
    assert runtime.manifest is not None
    registry = MemoryRegistry()  # Synthetic provenance only; Docker inspection is real.
    registry.releases[reference()] = runtime.manifest
    store = StateStore(directory)
    commands = []
    original = runtime.command

    def command(args, **kwargs):
        commands.append(args)
        return original(args, **kwargs)

    def unexpected(*_args):
        pytest.fail("Preflight refusal reached readiness or business smoke")

    with monkeypatch.context() as selected:
        selected.setattr(runtime, "command", command)
        control = RolloutController(
            store, registry, runtime, "a" * 40, "b" * 64, smoke=unexpected, readiness=unexpected
        )
        state = control.deploy(reference())
    assert store.load() == state and state.stable is None and state.operation is not None
    assert state.operation.phase == "failed"
    assert state.operation.events[-1].reason == "incompatible-configuration"
    assert not state.operation.requires_recovery
    assert all(event.phase != "migration" for event in state.operation.events)
    # Config/ps and Docker inspect/list are read-only. Even an attempted start fails this proof.
    assert not any(
        set(args)
        & {"up", "run", "start", "stop", "restart", "kill", "update", "rm", "down", "exec"}
        for args in commands
    )
    assert (
        runtime.compose("ps", "--all", "-q").strip() == b"" or runtime.inspect("mysql") is not None
    )


def marker(runtime, value):
    runtime.sql(
        "CREATE TABLE prl.collision_probe (id INT PRIMARY KEY, value INT); "
        f"INSERT INTO prl.collision_probe VALUES (1, {value});"
    )


@pytest.mark.parametrize("foreign_owner", [True, False])
def test_same_name_disjoint_network_refuses_before_any_service_change(
    tmp_path, monkeypatch, foreign_owner
):
    owner = uuid4().hex
    stage_project = "prl-staging-" + uuid4().hex
    with database(tmp_path, monkeypatch, "prl-protected-" + uuid4().hex, stage=False) as protected:
        identity = protected.database_identity()
        marker(protected, 173)
        with selected_runtime(tmp_path, monkeypatch, stage_project, stage=True) as stage:
            network = stage_project + "_data"
            identifier = docker(
                "network",
                "create",
                "--internal",
                "--subnet",
                "172.30.55.0/24",
                "--label",
                "prl.test.owner=" + owner,
                "--label",
                "com.docker.compose.project="
                + ("prl-protected-" + owner if foreign_owner else stage_project),
                "--label",
                "com.docker.compose.network=data",
                network,
            )
            try:
                before = json.loads(docker("network", "inspect", identifier))[0]
                refuse(stage, tmp_path / "refusal", monkeypatch)
                assert json.loads(docker("network", "inspect", identifier))[0] == before
                assert stage.inspect("mysql", optional=True) is None
                assert protected.database_identity() == identity
                assert protected.sql("SELECT value FROM prl.collision_probe WHERE id=1;") == b"173"
            finally:
                record = json.loads(docker("network", "inspect", identifier))[0]
                assert record["Name"] == network and record["Labels"]["prl.test.owner"] == owner
                docker("network", "rm", identifier)


def volume_probe(image, volume, *, write=False):
    return docker(
        "run",
        "--rm",
        "--memory",
        "128m",
        "--cpus",
        "0.25",
        "--network",
        "none",
        "--mount",
        "type=volume,source=" + volume + ",target=/probe" + ("" if write else ",readonly"),
        "--entrypoint",
        "bash",
        image,
        "-ec",
        (
            "printf foreign-fixture-data > /probe/foreign-marker"
            if write
            else "find /probe -type f -exec sha256sum '{}' ';' | sort"
        ),
    )


@pytest.mark.parametrize("ownership", ["foreign", "unmanaged", "wrong_logical_volume"])
def test_existing_volume_collision_never_starts_mysql_or_changes_foreign_data(
    tmp_path, monkeypatch, ownership
):
    owner = uuid4().hex
    project = "prl-staging-" + uuid4().hex
    with selected_runtime(tmp_path, monkeypatch, project, stage=True) as stage:
        assert stage.manifest is not None
        image = stage.manifest.vendor_images["mysql"]
        docker("pull", image, timeout=180)
        volume = project + "_mysql_data"
        labels = ["--label", "prl.test.owner=" + owner]
        if ownership != "unmanaged":
            labels += [
                "--label",
                "com.docker.compose.project="
                + (project if ownership == "wrong_logical_volume" else "prl-protected-" + owner),
                "--label",
                "com.docker.compose.volume="
                + ("other_data" if ownership == "wrong_logical_volume" else "mysql_data"),
            ]
        docker("volume", "create", *labels, volume)
        try:
            volume_probe(image, volume, write=True)
            data = volume_probe(image, volume)
            before = json.loads(docker("volume", "inspect", volume))[0]
            refuse(stage, tmp_path / "refusal", monkeypatch)
            assert stage.inspect("mysql", optional=True) is None
            assert json.loads(docker("volume", "inspect", volume))[0] == before
            assert volume_probe(image, volume) == data
        finally:
            record = json.loads(docker("volume", "inspect", volume))[0]
            assert record["Name"] == volume and record["Labels"]["prl.test.owner"] == owner
            docker("volume", "rm", volume)


def test_retained_mysql_resource_drift_refuses_without_recreation_or_data_changes(
    tmp_path, monkeypatch
):
    with database(tmp_path, monkeypatch, "prl-protected-" + uuid4().hex, stage=False) as protected:
        protected_identity = protected.database_identity()
        marker(protected, 173)
        with database(tmp_path, monkeypatch, "prl-staging-" + uuid4().hex, stage=True) as stage:
            identity = stage.database_identity()
            marker(stage, 294)
            for mode, arguments in (
                ("memory", ["--memory", "1g", "--memory-swap", "2g"]),
                ("cpu", ["--cpus", "0.75"]),
            ):
                docker("update", *arguments, identity.container_id)
                before = stage.inspect("mysql")
                assert before is not None
                before["mounts"].sort(key=lambda mount: mount["Destination"])
                try:
                    refuse(stage, tmp_path / mode, monkeypatch)
                    after = stage.inspect("mysql")
                    assert after is not None
                    # Docker emits this collection from a map; compare every mount,
                    # independent of enumeration order, retaining all field checks.
                    after["mounts"].sort(key=lambda mount: mount["Destination"])
                    assert after == before
                    assert stage.sql("SELECT value FROM prl.collision_probe WHERE id=1;") == b"294"
                    assert protected.database_identity() == protected_identity
                    assert (
                        protected.sql("SELECT value FROM prl.collision_probe WHERE id=1;") == b"173"
                    )
                finally:
                    docker(
                        "update",
                        "--memory",
                        "768m",
                        "--memory-swap",
                        "1536m",
                        "--cpus",
                        "0.5",
                        identity.container_id,
                    )
                stage.validate_plan()
                assert stage.database_identity() == identity
