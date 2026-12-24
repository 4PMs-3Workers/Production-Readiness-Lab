"""Existing Docker resources must pass read-only staging preflight."""

import copy
import json

import pytest
from tests.backend.unit.rollout_fixtures import release
from tools.deploy.release_manifest import canonical, configuration
from tools.deploy.rollout_runtime import ReleaseRuntime
from tools.deploy.rollout_state import RolloutError
from tools.deploy.staging_layout import SUBNETS


@pytest.fixture
def staged(tmp_path, monkeypatch):
    project = "prl-staging"
    selected = release(deployed_configuration=configuration("https", False))
    host = ReleaseRuntime(
        ["docker", "compose"],
        {},
        "https://localhost:18443",
        project,
        tmp_path / "rendered",
        overlay="https",
    )
    host.select(selected)
    services: dict[str, dict] = {
        name: {"image": selected.images[key].reference}
        for name, key in selected.services.items()
        if name != "backup"
    }
    services.update({name: {"image": image} for name, image in selected.vendor_images.items()})
    for name, service in services.items():
        service.update(
            mem_limit=(768 if name == "mysql" else 128 if name == "gateway" else 256) * 1024**2,
            cpus=0.5 if name == "mysql" else 0.25,
        )
    services["api"].update(
        networks={"gateway_api": {"ipv4_address": "172.30.54.3"}},
        environment={"TRUSTED_GATEWAY_CIDRS": "172.30.54.2/32"},
    )
    services["gateway"].update(
        networks={"gateway_api": {"ipv4_address": "172.30.54.2"}},
        ports=[{"host_ip": "127.0.0.1", "published": "18443", "target": 8443, "protocol": "tcp"}],
    )
    plan = {
        "name": project,
        "services": services,
        "networks": {
            name: {
                "name": project + "_" + name,
                "ipam": {
                    "config": [{"subnet": str(subnet), "gateway": str(subnet.network_address + 1)}]
                },
            }
            for name, subnet in SUBNETS.items()
        },
        "volumes": {"mysql_data": {"name": project + "_mysql_data"}},
    }
    live = {
        "volume": {
            "Name": project + "_mysql_data",
            "Driver": "local",
            "Scope": "local",
            "Labels": {
                "com.docker.compose.project": project,
                "com.docker.compose.volume": "mysql_data",
            },
        },
        "mysql": None,
        "fault": None,
        "networks": [],
    }
    calls = []

    def compose(*args, **kwargs):
        calls.append(("compose", *args))
        assert "config" in args, "A service-changing command reached staging preflight"
        return canonical(plan)

    def command(args, **kwargs):
        calls.append(tuple(args))
        resource, action = args[1:3]
        if live["fault"] == resource + "-" + action:
            raise RolloutError("incompatible-configuration")
        if resource == "network":
            return (
                (b"network" if live["networks"] else b"")
                if action == "ls"
                else json.dumps(live["networks"]).encode()
            )
        assert resource == "volume"
        if action == "ls":
            return b"prl-staging_mysql_data" if live["volume"] else b""
        if live["fault"] == "volume-data":
            return b"invalid-json"
        if live["fault"] == "volume-empty":
            return b"[]"
        return json.dumps([live["volume"]]).encode()

    monkeypatch.setattr(host, "compose", compose)
    monkeypatch.setattr(host, "command", command)
    monkeypatch.setattr(host, "inspect", lambda *_a, **_k: live["mysql"])
    return host, live, calls


@pytest.mark.parametrize("gateway", [None, "172.30.54.30"])
def test_rendered_plan_requires_the_explicit_selected_gateway(staged, monkeypatch, gateway):
    host, _, _ = staged
    original = host.compose

    def compose(*args, **kwargs):
        plan = json.loads(original(*args, **kwargs))
        network = plan["networks"]["data"]["ipam"]["config"][0]
        if gateway is None:
            network.pop("gateway")
        else:
            network["gateway"] = gateway
        return canonical(plan)

    monkeypatch.setattr(host, "compose", compose)
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.validate_plan()


@pytest.mark.parametrize(
    "labels",
    [
        {},
        {"com.docker.compose.project": "other"},
        {"com.docker.compose.project": "prl-staging", "com.docker.compose.volume": "other"},
    ],
)
def test_preflight_refuses_existing_foreign_or_unmanaged_volume(staged, labels):
    host, live, _ = staged
    live["volume"]["Labels"] = labels
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.validate_plan()


@pytest.mark.parametrize("fault", ["volume-ls", "volume-inspect", "volume-data", "volume-empty"])
def test_volume_inspection_failure_is_not_treated_as_absence(staged, fault):
    host, live, _ = staged
    live["fault"] = fault
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.validate_plan()


def test_prepare_database_rechecks_a_collision_that_appears_after_preflight(staged):
    host, live, _ = staged
    volume = copy.deepcopy(live["volume"])
    live["volume"] = None
    host.validate_plan()
    volume["Labels"] = {}
    live["volume"] = volume
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.prepare_database()


@pytest.mark.parametrize("owner", ["prl-staging", "other-project"])
def test_network_collision_stops_preflight_before_database_inspection(staged, owner):
    host, live, calls = staged
    live["networks"] = [
        {
            "Name": "prl-staging_data",
            "Driver": "bridge",
            "Scope": "local",
            "Internal": True,
            "Attachable": False,
            "Ingress": False,
            "EnableIPv6": False,
            "Labels": {"com.docker.compose.project": owner, "com.docker.compose.network": "data"},
            "IPAM": {
                "Driver": "default",
                "Config": [{"Subnet": "172.31.22.0/24", "Gateway": "172.31.22.1"}],
            },
        }
    ]
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.validate_plan()
    assert not any(call[:3] == ("docker", "volume", "ls") for call in calls)


def test_excessive_cfs_cpu_limit_is_refused(staged):
    host, live, _ = staged
    live["mysql"] = {
        "host_config": {
            "Memory": 768 * 1024**2,
            "NanoCpus": 0,
            "CpuQuota": 75_000,
            "CpuPeriod": 100_000,
        }
    }
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.validate_plan()


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("Memory", 0),
        ("Memory", 1024**3),
        ("NanoCpus", 0),
        ("NanoCpus", 750_000_000),
        ("Memory", None),
    ],
)
def test_preflight_refuses_retained_mysql_with_missing_or_excessive_caps(staged, field, value):
    host, live, _ = staged
    limits = {"Memory": 768 * 1024**2, "NanoCpus": 500_000_000, "CpuQuota": 0, "CpuPeriod": 0}
    limits[field] = value
    live["mysql"] = {"host_config": limits}
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.validate_plan()
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        host.prepare_database()


@pytest.mark.parametrize(
    ("nano", "quota", "period"),
    [(500_000_000, 0, 0), (250_000_000, 0, 0), (0, 50_000, 100_000), (0, 25_000, 0)],
)
def test_absent_or_correctly_bounded_owned_mysql_is_accepted_without_startup(
    staged, nano, quota, period
):
    host, live, calls = staged
    host.validate_plan()
    live["mysql"] = {
        "host_config": {
            "Memory": 768 * 1024**2,
            "NanoCpus": nano,
            "CpuQuota": quota,
            "CpuPeriod": period,
        }
    }
    host.validate_plan()
    assert all("up" not in call and "run" not in call for call in calls)
