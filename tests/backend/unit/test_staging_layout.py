"""Staging cannot select the live namespace, shared storage or public bindings."""

import copy
import json
from pathlib import Path

import pytest
from tests.backend.unit.rollout_fixtures import controller, reference
from tools.deploy import demo, release_staging, rollout, staging_layout
from tools.deploy.release_manifest import ROOT
from tools.deploy.rollout_store import StateStore


@pytest.fixture
def inputs(monkeypatch, tmp_path):
    for name in (*demo.ENV_FILES, "PRL_TLS_CERT_FILE", "PRL_TLS_KEY_FILE"):
        path = tmp_path / name
        path.write_text("fixture-only\n")
        monkeypatch.setenv(name, str(path))
    for name in ("COMPOSE_FILE", "COMPOSE_PROFILES", "COMPOSE_PROJECT_NAME"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("PRL_HTTPS_ORIGIN", "https://localhost:18443")
    monkeypatch.setenv("PRL_HTTPS_BIND", "127.0.0.1")
    monkeypatch.setenv("PRL_HTTPS_PORT", "18443")
    monkeypatch.setattr(demo, "ROOT", tmp_path)


def test_stage_project_is_explicit_and_bound_to_the_host_configuration(inputs):
    legacy = demo.Demo("https", "a" * 40)
    isolated = demo.Demo("https", "a" * 40, project="prl-staging")
    assert legacy.base[legacy.base.index("--project-name") + 1] == "prl-demo"
    assert "project" not in legacy.configuration_selections
    assert isolated.base[isolated.base.index("--project-name") + 1] == "prl-staging"
    assert Path(isolated.base[-1]).name == "compose.staging.yaml"
    assert isolated.configuration_selections["project"] == "prl-staging"
    assert isolated.configuration_sha256 != legacy.configuration_sha256
    args = rollout.parser().parse_args(
        ["deploy", reference(), "--overlay", "https", "--project", "prl-staging"]
    )
    assert args.project == "prl-staging"


@pytest.mark.parametrize("project", ["other", "prl-demo;command", "prl-staging-other", ""])
def test_unknown_namespace_never_reaches_compose(inputs, project):
    with pytest.raises(demo.OperationFailed):
        demo.Demo("https", "a" * 40, project=project)


@pytest.mark.parametrize("change", ["public_bind", "live_port", "external_origin", "local", "obs"])
def test_stage_requires_loopback_https_and_its_bounded_application_profile(
    inputs, monkeypatch, change
):
    if change == "public_bind":
        monkeypatch.setenv("PRL_HTTPS_BIND", "0.0.0.0")
    elif change == "live_port":
        monkeypatch.setenv("PRL_HTTPS_PORT", "8443")
        monkeypatch.setenv("PRL_HTTPS_ORIGIN", "https://localhost:8443")
    elif change == "external_origin":
        monkeypatch.setenv("PRL_HTTPS_ORIGIN", "https://husbridge.id.vn:18443")
    with pytest.raises(demo.OperationFailed):
        demo.Demo(
            "local" if change == "local" else "https",
            "a" * 40,
            project="prl-staging",
            observability=change == "obs",
        )


def test_cd_refuses_the_live_project_before_registry_or_state_changes(tmp_path, monkeypatch):
    host = controller(tmp_path)
    host.runtime.project = "prl-demo"
    host.deploy(reference())
    before = host.store.path.read_bytes()
    calls = list(host.runtime.calls)
    monkeypatch.setattr(host.registry, "fetch", lambda *_: pytest.fail("Live CD read registry"))
    with pytest.raises(ValueError, match="existing application"):
        release_staging.operate(
            release_staging.Request(command="rollback", expected_stable=reference()),
            host.control,
            "ghcr.io/example/releases",
        )
    assert host.store.path.read_bytes() == before and host.runtime.calls == calls


def test_host_config_cannot_enable_the_live_namespace_or_duplicate_observability():
    for values in ({"project": "prl-demo"}, {"observability": True}):
        with pytest.raises(ValueError):
            release_staging.Host.model_validate(
                {"checkout": str(ROOT), "repository": "ghcr.io/example/releases", **values}
            )


@pytest.mark.parametrize("change", ["foreign", "broader", "wrong_name", "own"])
def test_subnet_reuse_requires_exact_project_ownership(change):
    record = {
        "Name": "prl-staging_gateway_api",
        "Labels": {
            "com.docker.compose.project": "prl-staging",
            "com.docker.compose.network": "gateway_api",
        },
        "Driver": "bridge",
        "Scope": "local",
        "Internal": True,
        "Attachable": False,
        "Ingress": False,
        "EnableIPv6": False,
        "IPAM": {
            "Driver": "default",
            "Config": [{"Subnet": "172.30.54.0/29", "Gateway": "172.30.54.1"}],
        },
    }
    if change == "foreign":
        record["Labels"]["com.docker.compose.project"] = "prl-demo"
    elif change == "broader":
        record["IPAM"]["Config"][0]["Subnet"] = "172.30.0.0/16"
    elif change == "wrong_name":
        record["Name"] = "shared"
    if change == "own":
        staging_layout.validate_networks([record], "prl-staging")
    else:
        with pytest.raises(ValueError):
            staging_layout.validate_networks([record], "prl-staging")


def test_existing_live_subnet_does_not_overlap_the_staging_range():
    staging_layout.validate_networks(
        [{"Name": "prl-demo_gateway_api", "IPAM": {"Config": [{"Subnet": "172.30.34.0/29"}]}}],
        "prl-staging",
    )


@pytest.mark.parametrize("owner", ["other-project", "prl-staging"])
def test_same_name_network_with_disjoint_subnet_is_refused(owner):
    record = {
        "Name": "prl-staging_data",
        "Labels": {
            "com.docker.compose.project": owner,
            "com.docker.compose.network": "data",
        },
        "Driver": "bridge",
        "Scope": "local",
        "Internal": True,
        "Attachable": False,
        "Ingress": False,
        "EnableIPv6": False,
        "IPAM": {
            "Driver": "default",
            "Config": [{"Subnet": "172.31.22.0/24", "Gateway": "172.31.22.1"}],
        },
    }
    with pytest.raises(ValueError):
        staging_layout.validate_networks([record], "prl-staging")


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("Driver", "overlay"),
        ("Internal", False),
        ("Attachable", True),
        ("EnableIPv6", True),
        ("Ingress", True),
        ("Scope", "swarm"),
        ("Options", {"com.docker.network.bridge.enable_icc": "false"}),
    ],
)
def test_owned_network_properties_must_match_the_selected_layout(field, value):
    record = {
        "Name": "prl-staging_data",
        "Driver": "bridge",
        "Scope": "local",
        "Internal": True,
        "Attachable": False,
        "Ingress": False,
        "EnableIPv6": False,
        "Labels": {
            "com.docker.compose.project": "prl-staging",
            "com.docker.compose.network": "data",
        },
        "IPAM": {
            "Driver": "default",
            "Config": [{"Subnet": "172.30.54.16/28", "Gateway": "172.30.54.17"}],
        },
    }
    staging_layout.validate_networks([record], "prl-staging")
    record["Options"] = {
        "com.docker.network.enable_ipv4": "true",
        "com.docker.network.enable_ipv6": "false",
    }
    staging_layout.validate_networks([record], "prl-staging")
    invalid = copy.deepcopy(record)
    invalid[field] = value
    with pytest.raises(ValueError):
        staging_layout.validate_networks([invalid], "prl-staging")


def test_owned_network_requires_its_logical_compose_label_and_complete_ipam():
    for ipam in ({}, {"Config": []}, {"Config": [{"Subnet": "172.30.54.16/28"}]}):
        record = {
            "Name": "prl-staging_data",
            "Labels": {"com.docker.compose.project": "prl-staging"},
            "IPAM": ipam,
        }
        with pytest.raises(ValueError):
            staging_layout.validate_networks([record], "prl-staging")


def test_real_controller_factory_selects_staging_for_operator_bootstrap(
    inputs, monkeypatch, tmp_path
):
    account = tmp_path / "smoke.json"
    account.write_text(
        json.dumps(
            {
                "email": "student@example.invalid",
                "password": "fixture-only",
                "purpose_code": "GENERAL",
            }
        )
    )
    monkeypatch.setenv("PRL_SMOKE_CREDENTIALS_FILE", str(account))
    monkeypatch.delenv("PRL_SMOKE_CA_FILE", raising=False)
    monkeypatch.setattr(rollout, "command", lambda *_a, **_k: b"a" * 40)
    monkeypatch.setattr(rollout, "require_clean_source", lambda *_: None)
    args = rollout.parser().parse_args(
        ["deploy", reference(), "--overlay", "https", "--project", "prl-staging"]
    )
    host = rollout.controller(args, StateStore(tmp_path / "state"))
    assert host.runtime.project == "prl-staging"
    assert host.runtime.base[host.runtime.base.index("--project-name") + 1] == "prl-staging"
    assert Path(host.runtime.base[-1]).name == "compose.staging.yaml"
    assert host.runtime.origin == "https://localhost:18443"
    assert host.store.load() is None


def test_gateway_rendering_preserves_routes_and_privacy_except_the_api_socket(tmp_path):
    templates = ROOT / "tools/deploy/nginx"
    first = staging_layout.gateway_configuration(tmp_path, templates)
    assert staging_layout.gateway_configuration(tmp_path, templates) == first
    for name, variable in (
        ("nginx.conf", "PRL_STAGING_NGINX_CONF"),
        ("routes.conf", "PRL_STAGING_NGINX_ROUTES"),
    ):
        rendered = Path(first[variable])
        expected = (templates / name).read_bytes().replace(b"172.30.34.3:8000", b"172.30.54.3:8000")
        assert rendered.read_bytes() == expected
        rendered.write_bytes(b"unreviewed replacement")
        with pytest.raises(ValueError):
            staging_layout.gateway_configuration(tmp_path, templates)
        rendered.write_bytes(expected)
