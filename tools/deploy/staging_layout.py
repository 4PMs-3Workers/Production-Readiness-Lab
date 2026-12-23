"""Operator-bound staging layout; default deployment identities stay unchanged."""

from __future__ import annotations

import hashlib
import ipaddress
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

PROJECT = "prl-staging"
OVERLAY = "tools/deploy/compose.staging.yaml"
SUBNET = ipaddress.ip_network("172.30.54.0/29")
SUBNETS = {
    "gateway_api": SUBNET,
    "data": ipaddress.ip_network("172.30.54.16/28"),
    "proxy": ipaddress.ip_network("172.30.54.32/28"),
    "edge": ipaddress.ip_network("172.30.54.48/28"),
}
SERVICES = {"mysql", "api", "worker", "frontend", "gateway", "schema", "migrate", "seed"}


def gateway_configuration(root: Path, templates: Path) -> dict[str, str]:
    """Keep reviewed route/privacy behavior; replace only the fixed API socket."""
    from tools.backup.recovery_config import render

    expected = {}
    for name in ("nginx.conf", "routes.conf"):
        source = (templates / name).read_text(encoding="utf-8")
        if "172.30.34.3:8000" not in source:
            raise ValueError("Inspect changed gateway upstream before staging")
        expected[name] = source.replace("172.30.34.3:8000", "172.30.54.3:8000")
    digest = hashlib.sha256(json.dumps(expected, sort_keys=True).encode()).hexdigest()
    directory = root / "build/deploy/staging-gateway" / digest
    if any(path.is_symlink() for path in (directory, *directory.parents)):
        raise ValueError("Staging gateway cache must not use symlinks")
    if not directory.exists():
        render(directory, str(SUBNET), templates=templates)
    for name, content in expected.items():
        if (directory / name).is_symlink() or (directory / name).read_bytes() != content.encode():
            raise ValueError("Staging gateway cache differs from reviewed templates")
    return {
        "PRL_STAGING_NGINX_CONF": str((directory / "nginx.conf").resolve()),
        "PRL_STAGING_NGINX_ROUTES": str((directory / "routes.conf").resolve()),
    }


def isolated(project: str) -> bool:
    return bool(re.fullmatch(r"prl-staging(?:-[0-9a-f]{32})?", project))


def project_name(project: str) -> str:
    if project != "prl-demo" and not isolated(project):
        raise ValueError("Unsupported deployment namespace")
    return project


def origin_port(origin: str, bind: str = "127.0.0.1") -> int:
    value = urlsplit(origin)
    port = value.port
    if (
        value.scheme != "https"
        or value.hostname not in {"localhost", "127.0.0.1"}
        or bind != "127.0.0.1"
        or port is None
        or port < 1024
        or port == 8443
    ):
        raise ValueError("Staging requires its own loopback HTTPS endpoint")
    return port


def validate_plan(config: dict, project: str, origin: str) -> None:
    port = origin_port(origin)
    services = config["services"]
    if config.get("name") != project or set(services) != SERVICES:
        raise ValueError("Unexpected staging namespace or services")
    volumes = config.get("volumes", {})
    if set(volumes) != {"mysql_data"}:
        raise ValueError("Unexpected staging volume")
    if volumes["mysql_data"].get("external") or volumes["mysql_data"].get("name") != (
        project + "_mysql_data"
    ):
        raise ValueError("Staging must own its database volume")
    if set(config["networks"]) != set(SUBNETS):
        raise ValueError("Unexpected staging network layout")
    for name, network in config["networks"].items():
        if network.get("external") or network.get("name") != project + "_" + name:
            raise ValueError("Staging must own its networks")
        if network["ipam"]["config"] != [{"subnet": str(SUBNETS[name])}]:
            raise ValueError("Unexpected staging subnet")
    api, gateway = services["api"], services["gateway"]
    if (
        api["networks"]["gateway_api"]["ipv4_address"] != "172.30.54.3"
        or gateway["networks"]["gateway_api"]["ipv4_address"] != "172.30.54.2"
        or api["environment"]["TRUSTED_GATEWAY_CIDRS"] != "172.30.54.2/32"
    ):
        raise ValueError("Staging gateway trust differs from its subnet")
    for name, service in services.items():
        if (
            service.get("container_name")
            or service.get("network_mode")
            or service.get("privileged")
        ):
            raise ValueError("Staging cannot select another container namespace")
        maximum = (768 if name == "mysql" else 128 if name == "gateway" else 256) * 1024**2
        if not 0 < int(service.get("mem_limit", 0)) <= maximum:
            raise ValueError("Staging memory budget is missing or exceeded")
        if not 0 < float(service.get("cpus", 0)) <= (0.5 if name == "mysql" else 0.25):
            raise ValueError("Staging CPU budget is missing or exceeded")
        if name != "gateway" and service.get("ports"):
            raise ValueError("Only the staging gateway may publish a port")
    ports = gateway.get("ports", [])
    if len(ports) != 1 or any(
        ports[0].get(key) != value
        for key, value in {
            "host_ip": "127.0.0.1",
            "published": str(port),
            "target": 8443,
            "protocol": "tcp",
        }.items()
    ):
        raise ValueError("Staging gateway must bind its own loopback port")


def validate_networks(records: list, project: str) -> None:
    for record in records:
        for configuration in (record.get("IPAM") or {}).get("Config") or []:
            subnet = configuration.get("Subnet")
            if not subnet:
                continue
            network = ipaddress.ip_network(subnet)
            if network.version == 4:
                for name, expected in SUBNETS.items():
                    if network.overlaps(expected) and (
                        network != expected
                        or record.get("Name") != project + "_" + name
                        or (record.get("Labels") or {}).get("com.docker.compose.project") != project
                    ):
                        raise ValueError("Staging subnet overlaps a different Docker network")
