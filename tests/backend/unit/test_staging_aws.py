"""Real SDK request validation and bounded OIDC metadata, without AWS credentials."""

import base64
import io
import json
from datetime import UTC, datetime, timedelta
from http.client import HTTPMessage
from types import SimpleNamespace
from urllib.request import Request

import pytest
from boto3.session import Session
from botocore.stub import Stubber
from tests.backend.unit.test_staging_network import environment
from tools.deploy import staging_aws as aws
from tools.deploy import staging_network as network


@pytest.fixture
def config(tmp_path):
    return network.Settings.load(environment(tmp_path))


def jwt(subject):
    claims = {
        "iss": "https://token.actions.githubusercontent.com",
        "aud": "sts.amazonaws.com",
        "sub": subject,
        "repository": "owner/repo",
        "ref": "refs/heads/develop",
        "environment": "staging",
    }
    payload = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
    return "fixture." + payload + ".unverified-fixture-signature"


def test_oidc_metadata_matches_exact_configured_subject_and_sends_bearer_only_to_github(
    config, monkeypatch
):
    token = jwt(config.subject)
    requests = []

    def read(request, limit):
        requests.append(request)
        assert limit == 32768 and request.get_header("Authorization") == "Bearer PRIVATE-FIXTURE"
        assert "audience=sts.amazonaws.com" in request.full_url
        return json.dumps({"value": token}).encode()

    monkeypatch.setattr(aws, "bounded_read", read)
    env = {
        "ACTIONS_ID_TOKEN_REQUEST_URL": "https://pipelines.actions.githubusercontent.com/token?audience=old",
        "ACTIONS_ID_TOKEN_REQUEST_TOKEN": "PRIVATE-FIXTURE",
    }
    assert aws.oidc_token(config, env) == token and len(requests) == 1
    # The synthetic signature is not authenticated here; STS is the verifier.
    monkeypatch.setattr(
        aws,
        "bounded_read",
        lambda *_: json.dumps({"value": jwt("repo:other/repo:environment:staging")}).encode(),
    )
    with pytest.raises(ValueError, match="Unexpected OIDC identity"):
        aws.oidc_token(config, env)


@pytest.mark.parametrize(
    "endpoint",
    [
        "http://pipelines.actions.githubusercontent.com/token",
        "https://actions.githubusercontent.com.evil.invalid/token",
        "https://user:pass@pipelines.actions.githubusercontent.com/token",
        "https://pipelines.actions.githubusercontent.com:8443/token",
    ],
)
def test_oidc_bearer_cannot_be_sent_to_an_unexpected_endpoint(config, monkeypatch, endpoint):
    monkeypatch.setattr(
        aws, "bounded_read", lambda *_: pytest.fail("Bearer left the trusted endpoint")
    )
    with pytest.raises(ValueError):
        aws.oidc_token(
            config,
            {
                "ACTIONS_ID_TOKEN_REQUEST_URL": endpoint,
                "ACTIONS_ID_TOKEN_REQUEST_TOKEN": "PRIVATE-FIXTURE",
            },
        )


@pytest.mark.parametrize("response", [b"127.0.0.1\n", b"10.1.1.1", b"::1", b"0.0.0.0/0", b"not-ip"])
def test_ip_discovery_refuses_nonpublic_or_ambiguous_sources(monkeypatch, response):
    monkeypatch.setattr(aws, "bounded_read", lambda *_: response)
    with pytest.raises(ValueError):
        aws.runner_ip()


def test_ip_discovery_produces_one_host_prefix(monkeypatch):
    monkeypatch.setattr(aws, "bounded_read", lambda *_: b"93.184.216.35\n")
    assert aws.runner_ip() == "93.184.216.35/32"


def test_network_reads_are_bounded_and_never_follow_bearer_redirects(monkeypatch):
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return None

        def read(self, count):
            assert count == 11
            return b"x" * 11

    def opener(handler):
        assert handler is aws.NoRedirect
        return SimpleNamespace(open=lambda request, timeout: Response())

    monkeypatch.setattr(aws, "build_opener", opener)
    with pytest.raises(ValueError, match="Oversized"):
        aws.bounded_read("https://checkip.amazonaws.com/", 10)
    assert (
        aws.NoRedirect().redirect_request(
            Request("https://pipelines.actions.githubusercontent.com/token"),
            io.BytesIO(),
            302,
            "",
            HTTPMessage(),
            "https://evil.invalid",
        )
        is None
    )


@pytest.fixture
def ec2(config):
    # Explicit fictional credentials prevent ambient profile/IMDS lookup. Stubber
    # validates parameters against the pinned botocore service model; no HTTP.
    adapter = aws.Aws.__new__(aws.Aws)
    adapter.ec2 = Session(
        aws_access_key_id="FIXTURE", aws_secret_access_key="FIXTURE", region_name=config.region
    ).client("ec2")
    with Stubber(adapter.ec2) as stub:
        yield adapter, stub
        stub.assert_no_pending_responses()


def test_sdk_creates_only_tagged_tcp22_and_revokes_by_owned_rule_id(config, ec2):
    api, stub = ec2
    stub.add_response(
        "authorize_security_group_ingress",
        {"Return": True},
        {
            "GroupId": config.group,
            "IpPermissions": [
                {
                    "IpProtocol": "tcp",
                    "FromPort": 22,
                    "ToPort": 22,
                    "IpRanges": [{"CidrIp": "93.184.216.35/32"}],
                }
            ],
            "TagSpecifications": [
                {
                    "ResourceType": "security-group-rule",
                    "Tags": [{"Key": k, "Value": v} for k, v in config.tags.items()],
                }
            ],
        },
    )
    stub.add_response(
        "revoke_security_group_ingress",
        {"Return": True},
        {"GroupId": config.group, "SecurityGroupRuleIds": ["sgr-ddddddddddddddddd"]},
    )
    api.authorize(config.group, "93.184.216.35/32", config.tags)
    api.revoke(config.group, "sgr-ddddddddddddddddd")


@pytest.mark.parametrize(
    "method,operation,key",
    [
        ("rules", "describe_security_group_rules", "SecurityGroupRules"),
        ("interfaces", "describe_network_interfaces", "NetworkInterfaces"),
    ],
)
def test_sdk_refuses_incomplete_paginated_identity(config, ec2, method, operation, key):
    api, stub = ec2
    name = "group-id"
    stub.add_response(
        operation,
        {key: [], "NextToken": "more"},
        {"Filters": [{"Name": name, "Values": [config.group]}], "MaxResults": 1000},
    )
    with pytest.raises(ValueError, match="pagination"):
        getattr(api, method)(config.group)


def test_oidc_exchange_uses_unsigned_sts_then_only_temporary_role_credentials(config, monkeypatch):
    sts = Session(
        aws_access_key_id="FIXTURE", aws_secret_access_key="FIXTURE", region_name=config.region
    ).client("sts")
    signed = Session(
        aws_access_key_id="FIXTURE", aws_secret_access_key="FIXTURE", region_name=config.region
    ).client("sts")
    ec2 = object()
    credentials = {
        "AccessKeyId": "ASIA" + "X" * 16,
        "SecretAccessKey": "Y" * 40,
        "SessionToken": "PRIVATE-TEMP-FIXTURE",
        "Expiration": datetime.now(UTC) + timedelta(minutes=30),
    }
    sessions = []

    class Factory:
        def __init__(self, **kwargs):
            sessions.append(kwargs)

        def client(self, service, *, config, endpoint_url):
            assert config.retries["total_max_attempts"] == 1
            assert endpoint_url == "https://" + service + ".ap-southeast-1.amazonaws.com"
            if len(sessions) == 1:
                from botocore import UNSIGNED

                assert service == "sts" and config.signature_version is UNSIGNED
                return sts
            return signed if service == "sts" else ec2

    monkeypatch.setattr("boto3.session.Session", Factory)
    with Stubber(sts) as initial, Stubber(signed) as identity:
        initial.add_response(
            "assume_role_with_web_identity",
            {"Credentials": credentials},
            {
                "RoleArn": config.role,
                "RoleSessionName": "prl-" + config.owner,
                "WebIdentityToken": "PRIVATE-TOKEN-FIXTURE",
                "DurationSeconds": 1800,
            },
        )
        identity.add_response(
            "get_caller_identity",
            {
                "Account": config.account,
                "UserId": "fixture",
                "Arn": "arn:aws:sts::111122223333:assumed-role/staging-ingress/session",
            },
            {},
        )
        adapter = aws.Aws(config, "PRIVATE-TOKEN-FIXTURE")
        assert adapter.ec2 is ec2
        initial.assert_no_pending_responses()
        identity.assert_no_pending_responses()
    assert sessions == [
        {"region_name": config.region},
        {
            "aws_access_key_id": credentials["AccessKeyId"],
            "aws_secret_access_key": credentials["SecretAccessKey"],
            "aws_session_token": credentials["SessionToken"],
            "region_name": config.region,
        },
    ]
