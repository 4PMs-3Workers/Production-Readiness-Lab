"""Optional owned runner /32 ingress around the unchanged staging SSH protocol."""

from __future__ import annotations

import argparse
import ipaddress
import logging
import os
import re
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from tools.deploy import release_staging
from tools.deploy.release_manifest import Strict, canonical, read, write
from tools.deploy.staging_aws import Aws, oidc_token, runner_ip

PREFIX = "STAGING_AWS_"
PURPOSE = "prl-staging-cd-ingress"
GROUP = r"sg-(?:[0-9a-f]{8}|[0-9a-f]{17})"


class Api(Protocol):
    def group(self, identifier: str) -> dict: ...
    def interfaces(self, identifier: str) -> list[dict]: ...
    def rules(self, identifier: str) -> list[dict]: ...
    def authorize(self, identifier: str, cidr: str, tags: dict[str, str]) -> None: ...
    def revoke(self, identifier: str, rule: str) -> None: ...


@dataclass(frozen=True)
class Settings:
    role: str
    region: str
    group: str
    protected_group: str
    instance: str
    destination: str
    repository: str
    subject: str
    owner: str
    directory: Path

    @property
    def account(self) -> str:
        return self.role.split(":")[4]

    @property
    def path(self) -> Path:
        return self.directory / ("prl-staging-ingress-" + self.owner + ".json")

    @property
    def tags(self) -> dict[str, str]:
        return {"prl:purpose": PURPOSE, "prl:repository": self.repository, "prl:job": self.owner}

    @classmethod
    def load(cls, env: dict[str, str]) -> Settings:
        repository = env["GITHUB_REPOSITORY"]
        workflow = env["GITHUB_WORKFLOW_REF"]
        role = env[PREFIX + "ROLE_ARN"]
        region = env[PREFIX + "REGION"]
        group = env[PREFIX + "SECURITY_GROUP_ID"]
        protected = env[PREFIX + "PROTECTED_SECURITY_GROUP_ID"]
        instance = env[PREFIX + "INSTANCE_ID"]
        subject = env[PREFIX + "OIDC_SUBJECT"]
        directory = Path(env["RUNNER_TEMP"])
        run, attempt, job = env["GITHUB_RUN_ID"], env["GITHUB_RUN_ATTEMPT"], env["GITHUB_JOB"]
        destination = env["STAGING_SSH_DESTINATION"].split("@")
        legacy = "repo:" + repository + ":environment:staging"
        owner_name, repo_name = repository.split("/")
        immutable = (
            "repo:"
            + owner_name
            + "@"
            + env["GITHUB_REPOSITORY_OWNER_ID"]
            + "/"
            + repo_name
            + "@"
            + env["GITHUB_REPOSITORY_ID"]
            + ":environment:staging"
        )
        if (
            env.get("STAGING_CD_ENABLED") != "true"
            or env.get("GITHUB_EVENT_NAME") not in {"workflow_dispatch", "push"}
            or (
                env.get("GITHUB_EVENT_NAME") == "push"
                and (
                    workflow != repository + "/.github/workflows/release.yml@refs/heads/develop"
                    or env.get("GITHUB_JOB") not in {"baseline", "staging"}
                )
            )
            or env.get("GITHUB_REF") != "refs/heads/develop"
            or env.get("RUNNER_OS") != "Linux"
            or workflow
            not in {
                repository + "/.github/workflows/release.yml@refs/heads/develop",
                repository + "/.github/workflows/staging-rollback.yml@refs/heads/develop",
            }
            or not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)
            or not re.fullmatch(r"arn:aws:iam::[0-9]{12}:role/[A-Za-z0-9_+=,.@/-]+", role)
            or not re.fullmatch(r"[a-z]{2}(?:-[a-z]+)+-[0-9]", region)
            or not re.fullmatch(GROUP, group)
            or not re.fullmatch(GROUP, protected)
            or group == protected
            or not re.fullmatch(r"i-(?:[0-9a-f]{8}|[0-9a-f]{17})", instance)
            or subject not in {legacy, immutable}
            or not all(re.fullmatch(r"[1-9][0-9]{0,19}", value) for value in [run, attempt])
            or not all(
                re.fullmatch(r"[1-9][0-9]{0,19}", env[key])
                for key in ["GITHUB_REPOSITORY_OWNER_ID", "GITHUB_REPOSITORY_ID"]
            )
            or not re.fullmatch(r"[A-Za-z0-9_-]{1,30}", job)
            or len(run + "-" + attempt + "-" + job) > 60
            or not directory.is_absolute()
            or not directory.is_dir()
            or len(destination) != 2
            or not re.fullmatch(r"[a-z_][a-z0-9_-]*", destination[0])
            or env.get("STAGING_SSH_PORT", "22") != "22"
        ):
            raise ValueError("Refused network configuration")
        ip = ipaddress.IPv4Address(destination[1])
        if not ip.is_global:
            raise ValueError("Destination is not public IPv4")
        return cls(
            role,
            region,
            group,
            protected,
            instance,
            str(ip),
            repository,
            subject,
            run + "-" + attempt + "-" + job,
            directory,
        )


class Intent(Strict):
    account: str
    region: str
    group: str
    repository: str
    owner: str
    cidr: str
    closed: bool = False


def tags(value: dict) -> dict[str, str]:
    values = value.get("Tags", [])
    result = {entry["Key"]: entry["Value"] for entry in values}
    if len(result) != len(values):
        raise ValueError("Duplicate ownership tags")
    return result


def owned_group(api: Api, config: Settings) -> dict:
    group = api.group(config.group)
    expected = {"prl:purpose": PURPOSE, "prl:repository": config.repository}
    if (
        group.get("GroupId") != config.group
        or group.get("OwnerId") != config.account
        or any(tags(group).get(k) != v for k, v in expected.items())
    ):
        raise ValueError("Group ownership differs")
    return group


def preflight(api: Api, config: Settings) -> None:
    group = owned_group(api, config)
    interfaces = api.interfaces(config.group)
    if len(interfaces) != 1:
        raise ValueError("Group is shared or detached")
    interface = interfaces[0]
    attachment = interface.get("Attachment", {})
    if (
        interface.get("OwnerId") != config.account
        or interface.get("VpcId") != group.get("VpcId")
        or attachment.get("InstanceId") != config.instance
        or attachment.get("DeviceIndex") != 0
        or attachment.get("Status") != "attached"
        or interface.get("Association", {}).get("PublicIp") != config.destination
        or not {config.group, config.protected_group}
        <= {value["GroupId"] for value in interface.get("Groups", [])}
    ):
        raise ValueError("Interface identity differs")
    rules = api.rules(config.group)
    if (
        len(rules) != 1
        or not rules[0].get("IsEgress")
        or (
            rules[0].get("GroupId") != config.group
            or rules[0].get("IpProtocol") != "-1"
            or rules[0].get("CidrIpv4") != "127.0.0.1/32"
        )
    ):
        raise ValueError("Unexpected existing ingress or egress")


def matching(api: Api, config: Settings, intent: Intent) -> list[str]:
    found = []
    for rule in api.rules(config.group):
        if not all(tags(rule).get(key) == value for key, value in config.tags.items()):
            continue
        identifier = rule.get("SecurityGroupRuleId", "")
        if (
            rule.get("GroupId") != config.group
            or rule.get("IsEgress") is not False
            or rule.get("IpProtocol") != "tcp"
            or rule.get("FromPort") != 22
            or rule.get("ToPort") != 22
            or rule.get("CidrIpv4") != intent.cidr
            or any(rule.get(key) for key in ["CidrIpv6", "PrefixListId", "ReferencedGroupInfo"])
            or not re.fullmatch(r"sgr-(?:[0-9a-f]{8}|[0-9a-f]{17})", identifier)
        ):
            raise ValueError("Owned rule differs from intent")
        found.append(identifier)
    if len(found) > 1:
        raise ValueError("Duplicate owned rules")
    return found


def cleanup(api: Api, config: Settings, intent: Intent) -> None:
    validate_intent(config, intent)
    owned_group(api, config)
    # An empty read cannot distinguish a lost authorize response from delayed
    # visibility. Keep the intent pending across both cleanup processes.
    for delay in (0, 1, 2, 4, 8, 16):
        if delay:
            time.sleep(delay)
        found = matching(api, config, intent)
        if found or intent.closed:
            break
    else:
        raise RuntimeError("Unresolved ingress authorization")

    for attempt in range(5):
        if not found:
            break
        try:
            api.revoke(config.group, found[0])
        except Exception:
            # A lost response is not a reason to revoke by CIDR or delete a
            # different rule. Confirm absence independently below.
            pass
        if attempt:
            time.sleep(1)
        found = matching(api, config, intent)
    if found:
        raise ValueError("Could not confirm owned ingress removal")
    if not intent.closed:
        write(config.path, intent.model_copy(update={"closed": True}))
    print('{"format":"prl-staging-network","phase":"closed","verified_absent":true}')


def load_intent(config: Settings) -> Intent:
    if config.path.is_symlink() or not config.path.is_file() or config.path.stat().st_size > 4096:
        raise ValueError("Invalid private intent")
    intent = read(config.path, Intent)
    validate_intent(config, intent)
    return intent


def validate_intent(config: Settings, intent: Intent) -> None:
    address = ipaddress.IPv4Network(intent.cidr)
    if (
        intent.account != config.account
        or intent.region != config.region
        or intent.group != config.group
        or intent.repository != config.repository
        or intent.owner != config.owner
        or address.prefixlen != 32
        or not address.network_address.is_global
    ):
        raise ValueError("Intent identity differs")


def operate(api: Api, config: Settings, cidr: str, invoke: Callable[[], int]) -> int:
    address = ipaddress.IPv4Network(cidr)
    if address.prefixlen != 32 or not address.network_address.is_global:
        raise ValueError("Runner ingress must be one public IPv4")
    preflight(api, config)
    intent = Intent(
        account=config.account,
        region=config.region,
        group=config.group,
        repository=config.repository,
        owner=config.owner,
        cidr=cidr,
    )
    descriptor = os.open(config.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(descriptor, "wb") as output:
        output.write(canonical(intent))
        output.flush()
        os.fsync(output.fileno())
    try:
        api.authorize(config.group, cidr, config.tags)
        for attempt in range(5):
            if matching(api, config, intent):
                break
            if attempt < 4:
                time.sleep(1)
        else:
            raise ValueError("Could not observe runner ingress")
        print('{"format":"prl-staging-network","phase":"opened","port":22,"prefix_length":32}')
        return invoke()
    finally:
        cleanup(api, config, intent)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["client", "cleanup"])
    args = parser.parse_args(argv)
    for name in ("boto3", "botocore", "urllib3"):
        logging.getLogger(name).setLevel(logging.CRITICAL + 1)
    try:
        env = dict(os.environ)
        mode = env.get("STAGING_SSH_INGRESS_MODE", "") or "static"
        if env.get("GITHUB_EVENT_NAME") == "push" and mode != "aws-oidc":
            raise ValueError("Automatic staging requires OIDC")
        if mode == "static":
            if any(value for key, value in env.items() if key.startswith(PREFIX)):
                raise ValueError("AWS settings require explicit OIDC mode")
            return release_staging.main(["client"]) if args.command == "client" else 0
        if mode != "aws-oidc":
            raise ValueError("Invalid ingress mode")
        config = Settings.load(env)
        if args.command == "client":
            release_staging.client_request()  # Validate the immutable request before AWS access.
        if args.command == "cleanup" and not config.path.exists() and not config.path.is_symlink():
            return 0  # Intent precedes every possible AWS mutation.
        intent = load_intent(config) if args.command == "cleanup" else None
        print('{"format":"prl-staging-network","phase":"identity"}')
        api = Aws(config, oidc_token(config, env))
        if args.command == "cleanup":
            assert intent is not None
            cleanup(api, config, intent)
            return 0
        print('{"format":"prl-staging-network","phase":"preflight"}')
        return operate(api, config, runner_ip(), lambda: release_staging.main(["client"]))
    except Exception:
        print(
            '{"format":"prl-staging-network","outcome":"failed","reason":"network-operation-failed"}'
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
