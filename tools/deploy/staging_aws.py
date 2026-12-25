"""Bounded GitHub OIDC exchange and AWS SDK adapter; no persistent credentials."""

from __future__ import annotations

import base64
import ipaddress
import json
from typing import TYPE_CHECKING, Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

if TYPE_CHECKING:
    from tools.deploy.staging_network import Settings


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def bounded_read(request: Request | str, limit: int) -> bytes:
    # Never follow a redirect carrying GitHub's bearer credential.
    with build_opener(NoRedirect).open(request, timeout=10) as response:
        raw = response.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("Oversized network response")
    return raw


def runner_ip() -> str:
    value = bounded_read("https://checkip.amazonaws.com/", 64).decode("ascii").strip()
    address = ipaddress.IPv4Address(value)
    if not address.is_global:
        raise ValueError("Runner address is not public IPv4")
    return str(address) + "/32"


def oidc_token(settings: Settings, environment: dict[str, str]) -> str:
    address = urlsplit(environment["ACTIONS_ID_TOKEN_REQUEST_URL"])
    if (
        address.scheme != "https"
        or not (address.hostname or "").endswith(".actions.githubusercontent.com")
        or address.username is not None
        or address.password is not None
        or address.port not in {None, 443}
        or address.fragment
    ):
        raise ValueError("Unexpected GitHub OIDC endpoint")
    query = [(key, value) for key, value in parse_qsl(address.query) if key != "audience"]
    request = Request(
        urlunsplit(address._replace(query=urlencode([*query, ("audience", "sts.amazonaws.com")]))),
        headers={"Authorization": "Bearer " + environment["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]},
    )
    raw = bounded_read(request, 32768)
    token = json.loads(raw)["value"]
    if not isinstance(token, str) or len(token) > 16384:
        raise ValueError("Invalid OIDC response")
    pieces = token.split(".")
    if len(pieces) != 3:
        raise ValueError("Invalid OIDC encoding")
    claims = json.loads(base64.urlsafe_b64decode(pieces[1] + "=" * (-len(pieces[1]) % 4)))
    # These checks catch configuration mistakes. AWS STS, not this decoder,
    # authenticates the signature, issuer, audience, subject and token lifetime.
    if (
        claims.get("iss") != "https://token.actions.githubusercontent.com"
        or claims.get("aud") != "sts.amazonaws.com"
        or claims.get("sub") != settings.subject
        or claims.get("repository") != settings.repository
        or claims.get("ref") != "refs/heads/develop"
        or claims.get("environment") != "staging"
    ):
        raise ValueError("Unexpected OIDC identity")
    return token


class Aws:
    def __init__(self, settings: Settings, token: str):
        # Reuse requirements-offhost.txt; application/runtime dependencies do not change.
        from boto3.session import Session
        from botocore import UNSIGNED
        from botocore.config import Config

        budget = dict(connect_timeout=5, read_timeout=10, retries={"total_max_attempts": 1})
        session = Session(region_name=settings.region)
        sts_url = "https://sts." + settings.region + ".amazonaws.com"
        ec2_url = "https://ec2." + settings.region + ".amazonaws.com"
        sts = session.client(
            "sts", endpoint_url=sts_url, config=Config(signature_version=UNSIGNED, **budget)
        )
        credentials = sts.assume_role_with_web_identity(
            RoleArn=settings.role,
            RoleSessionName="prl-" + settings.owner,
            WebIdentityToken=token,
            DurationSeconds=1800,
        )["Credentials"]
        temporary = Session(
            aws_access_key_id=credentials["AccessKeyId"],
            aws_secret_access_key=credentials["SecretAccessKey"],
            aws_session_token=credentials["SessionToken"],
            region_name=settings.region,
        )
        identity = temporary.client(
            "sts", endpoint_url=sts_url, config=Config(**budget)
        ).get_caller_identity()
        if identity["Account"] != settings.account:
            raise ValueError("AWS account differs")
        self.ec2: Any = temporary.client("ec2", endpoint_url=ec2_url, config=Config(**budget))

    def group(self, identifier: str) -> dict:
        groups = self.ec2.describe_security_groups(GroupIds=[identifier])["SecurityGroups"]
        if len(groups) != 1:
            raise ValueError("Missing security group")
        return groups[0]

    def interfaces(self, identifier: str) -> list[dict]:
        response = self.ec2.describe_network_interfaces(
            Filters=[{"Name": "group-id", "Values": [identifier]}], MaxResults=1000
        )
        if response.get("NextToken"):
            raise ValueError("Unexpected interface pagination")
        return response["NetworkInterfaces"]

    def rules(self, identifier: str) -> list[dict]:
        response = self.ec2.describe_security_group_rules(
            Filters=[{"Name": "group-id", "Values": [identifier]}], MaxResults=1000
        )
        if response.get("NextToken"):
            raise ValueError("Unexpected rule pagination")
        return response["SecurityGroupRules"]

    def authorize(self, identifier: str, cidr: str, tags: dict[str, str]) -> None:
        # No automatic mutation retry: an unreadable response may have committed.
        self.ec2.authorize_security_group_ingress(
            GroupId=identifier,
            IpPermissions=[
                {"IpProtocol": "tcp", "FromPort": 22, "ToPort": 22, "IpRanges": [{"CidrIp": cidr}]}
            ],
            TagSpecifications=[
                {
                    "ResourceType": "security-group-rule",
                    "Tags": [{"Key": key, "Value": value} for key, value in tags.items()],
                }
            ],
        )

    def revoke(self, identifier: str, rule: str) -> None:
        self.ec2.revoke_security_group_ingress(GroupId=identifier, SecurityGroupRuleIds=[rule])
