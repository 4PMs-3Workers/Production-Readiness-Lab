"""Owned network mutations, failure cleanup, and preservation of operator rules."""

import copy
import json
import os
from dataclasses import replace
from pathlib import Path

import pytest
from tools.deploy import staging_network as network
from tools.deploy.release_manifest import ROOT, canonical

CIDR = "93.184.216.35/32"


def environment(tmp_path):
    return {
        "GITHUB_REPOSITORY": "owner/repo",
        "GITHUB_REPOSITORY_OWNER_ID": "123",
        "GITHUB_REPOSITORY_ID": "456",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_REF": "refs/heads/develop",
        "GITHUB_RUN_ID": "789",
        "GITHUB_RUN_ATTEMPT": "1",
        "GITHUB_JOB": "staging",
        "RUNNER_OS": "Linux",
        "RUNNER_TEMP": str(tmp_path),
        "GITHUB_WORKFLOW_REF": "owner/repo/.github/workflows/release.yml@refs/heads/develop",
        "STAGING_CD_ENABLED": "true",
        "STAGING_SSH_INGRESS_MODE": "aws-oidc",
        "STAGING_SSH_DESTINATION": "cd@93.184.216.34",
        "STAGING_SSH_PORT": "22",
        "STAGING_AWS_ROLE_ARN": "arn:aws:iam::111122223333:role/staging-ingress",
        "STAGING_AWS_REGION": "ap-southeast-1",
        "STAGING_AWS_SECURITY_GROUP_ID": "sg-aaaaaaaaaaaaaaaaa",
        "STAGING_AWS_PROTECTED_SECURITY_GROUP_ID": "sg-bbbbbbbbbbbbbbbbb",
        "STAGING_AWS_INSTANCE_ID": "i-ccccccccccccccccc",
        "STAGING_AWS_OIDC_SUBJECT": "repo:owner@123/repo@456:environment:staging",
    }


@pytest.fixture
def values(tmp_path):
    return environment(tmp_path)


@pytest.fixture
def config(values):
    return network.Settings.load(values)


class FakeAws:
    def __init__(self, config):
        self.config = config
        self.calls = []
        self.authorize_failure: str | None = None
        self.revoke_failure: str | None = None
        self.inspect_failure = False
        self.record = {
            "GroupId": config.group,
            "OwnerId": config.account,
            "VpcId": "vpc-12345678",
            "Tags": [{"Key": k, "Value": v} for k, v in config.tags.items() if k != "prl:job"],
        }
        self.attachments = [
            {
                "OwnerId": config.account,
                "VpcId": "vpc-12345678",
                "Attachment": {
                    "InstanceId": config.instance,
                    "DeviceIndex": 0,
                    "Status": "attached",
                },
                "Association": {"PublicIp": config.destination},
                "Groups": [{"GroupId": config.group}, {"GroupId": config.protected_group}],
            }
        ]
        self.entries = [
            {
                "GroupId": config.group,
                "SecurityGroupRuleId": "sgr-eeeeeeeeeeeeeeeee",
                "IsEgress": True,
                "IpProtocol": "-1",
                "CidrIpv4": "127.0.0.1/32",
            }
        ]
        self.protected_entries = [
            {"port": 22, "cidr": "192.0.2.20/32"},
            {"port": 443, "cidr": "0.0.0.0/0"},
        ]

    def group(self, identifier):
        assert identifier == self.config.group != self.config.protected_group
        return copy.deepcopy(self.record)

    def interfaces(self, identifier):
        assert identifier == self.config.group
        return copy.deepcopy(self.attachments)

    def rules(self, identifier):
        assert identifier == self.config.group
        if self.inspect_failure:
            raise RuntimeError("private AWS diagnostic")
        return copy.deepcopy(self.entries)

    def authorize(self, identifier, cidr, tags):
        assert identifier == self.config.group != self.config.protected_group
        # The intent must survive a response lost after AWS creates the rule.
        assert network.load_intent(self.config).cidr == cidr
        if os.name == "posix":
            assert self.config.path.stat().st_mode & 0o777 == 0o600
        self.calls.append("authorize")
        if self.authorize_failure == "before":
            raise RuntimeError("private AWS diagnostic")
        self.entries.append(self.ingress(cidr, tags))
        if self.authorize_failure == "after":
            raise RuntimeError("private AWS diagnostic")

    def ingress(self, cidr=CIDR, tags=None):
        return {
            "GroupId": self.config.group,
            "SecurityGroupRuleId": "sgr-ddddddddddddddddd",
            "IsEgress": False,
            "IpProtocol": "tcp",
            "FromPort": 22,
            "ToPort": 22,
            "CidrIpv4": cidr,
            "Tags": [{"Key": k, "Value": v} for k, v in (tags or self.config.tags).items()],
        }

    def revoke(self, identifier, rule):
        assert identifier == self.config.group != self.config.protected_group
        self.calls.append(("revoke", rule))
        if self.revoke_failure == "before":
            raise RuntimeError("private AWS diagnostic")
        self.entries = [entry for entry in self.entries if entry["SecurityGroupRuleId"] != rule]
        if self.revoke_failure == "after":
            raise RuntimeError("private AWS diagnostic")


@pytest.mark.parametrize("outcome", [0, 1, "error", "interrupt"])
def test_ssh_result_or_interruption_always_removes_only_owned_ingress(config, outcome, capsys):
    api = FakeAws(config)
    protected = copy.deepcopy(api.protected_entries)
    baseline = copy.deepcopy(api.entries)

    def ssh():
        assert len(api.entries) == 2
        # Another actor's rule added during the operation must remain untouched.
        foreign = api.ingress("93.184.216.36/32", {"owner": "operator"})
        foreign["SecurityGroupRuleId"] = "sgr-fffffffffffffffff"
        api.entries.append(foreign)
        if outcome == "error":
            raise RuntimeError("SSH outcome needs host inspection")
        if outcome == "interrupt":
            raise KeyboardInterrupt
        return outcome

    if isinstance(outcome, int):
        assert network.operate(api, config, CIDR, ssh) == outcome
    else:
        with pytest.raises(KeyboardInterrupt if outcome == "interrupt" else RuntimeError):
            network.operate(api, config, CIDR, ssh)
    assert api.entries[:1] == baseline and len(api.entries) == 2
    assert api.entries[1]["CidrIpv4"] == "93.184.216.36/32"
    assert api.protected_entries == protected
    assert api.calls == ["authorize", ("revoke", "sgr-ddddddddddddddddd")]
    assert CIDR not in capsys.readouterr().out


@pytest.mark.parametrize("when", ["before", "after"])
def test_authorize_failure_resolves_owned_rule_without_invoking_ssh(config, when, monkeypatch):
    monkeypatch.setattr(network.time, "sleep", lambda _: None)
    api = FakeAws(config)
    baseline = copy.deepcopy(api.entries)
    api.authorize_failure = when
    with pytest.raises(RuntimeError):
        network.operate(api, config, CIDR, lambda: pytest.fail("Failed authorize reached SSH"))
    assert api.entries == baseline
    assert api.calls == (
        ["authorize"] if when == "before" else ["authorize", ("revoke", "sgr-ddddddddddddddddd")]
    )


@pytest.mark.parametrize("stale_reads", [4, 8, 20])
def test_lost_authorize_waits_for_visibility_across_cleanup_steps(
    config, monkeypatch, capsys, stale_reads
):
    api = FakeAws(config)
    api.authorize_failure = "after"
    baseline = copy.deepcopy(api.entries)
    rules = api.rules
    remaining = stale_reads

    def delayed_rules(group):
        nonlocal remaining
        if api.calls and remaining:
            remaining -= 1
            return baseline
        return rules(group)

    monkeypatch.setattr(api, "rules", delayed_rules)
    monkeypatch.setattr(network.time, "sleep", lambda _: None)
    with pytest.raises(RuntimeError):
        network.operate(api, config, CIDR, lambda: pytest.fail("Unexpected SSH"))
    intent = network.load_intent(config)
    assert ("verified_absent" in capsys.readouterr().out) == (stale_reads == 4)
    if stale_reads == 20:
        with pytest.raises(RuntimeError, match="Unresolved"):
            network.cleanup(api, config, intent)
        assert "verified_absent" not in capsys.readouterr().out
        assert not network.load_intent(config).closed
        return
    network.cleanup(api, config, intent)
    assert api.entries == baseline
    assert api.calls == ["authorize", ("revoke", "sgr-ddddddddddddddddd")]
    assert network.load_intent(config).closed


def test_lost_revoke_response_is_verified_by_readback(config):
    api = FakeAws(config)
    baseline = copy.deepcopy(api.entries)
    api.revoke_failure = "after"
    assert network.operate(api, config, CIDR, lambda: 0) == 0
    assert api.entries == baseline


def test_cleanup_failure_cannot_turn_successful_ssh_green(config, monkeypatch):
    api = FakeAws(config)
    api.revoke_failure = "before"
    monkeypatch.setattr(network.time, "sleep", lambda _: None)
    with pytest.raises(ValueError, match="confirm owned ingress removal"):
        network.operate(api, config, CIDR, lambda: 0)
    assert len(api.entries) == 2  # The residual rule stays visible; no false absence.


@pytest.mark.parametrize(
    "bad",
    [
        "owner",
        "tags",
        "shared",
        "instance",
        "primary",
        "protected",
        "ip",
        "vpc",
        "egress",
        "manual",
        "orphan",
    ],
)
def test_foreign_or_drifted_network_refuses_before_any_mutation(config, bad):
    api = FakeAws(config)
    if bad == "owner":
        api.record["OwnerId"] = "999988887777"
    if bad == "tags":
        api.record["Tags"] = []
    if bad == "shared":
        api.attachments.append(copy.deepcopy(api.attachments[0]))
    if bad == "instance":
        api.attachments[0]["Attachment"]["InstanceId"] = "i-11111111111111111"
    if bad == "primary":
        api.attachments[0]["Attachment"]["DeviceIndex"] = 1
    if bad == "protected":
        api.attachments[0]["Groups"] = [{"GroupId": config.group}]
    if bad == "ip":
        api.attachments[0]["Association"]["PublicIp"] = "93.184.216.100"
    if bad == "vpc":
        api.attachments[0]["VpcId"] = "vpc-87654321"
    if bad == "egress":
        api.entries[0]["CidrIpv4"] = "0.0.0.0/0"
    if bad in {"manual", "orphan"}:
        api.entries.append(
            api.ingress(
                tags=(
                    {"owner": "operator"}
                    if bad == "manual"
                    else {**config.tags, "prl:job": "789-0-staging"}
                )
            )
        )
    before = copy.deepcopy(api.entries)
    with pytest.raises(ValueError):
        network.operate(api, config, CIDR, lambda: pytest.fail("Unsafe network reached SSH"))
    assert api.entries == before and api.calls == [] and not config.path.exists()


@pytest.mark.parametrize("cidr", ["0.0.0.0/0", "93.184.216.0/24", "127.0.0.1/32", "::/0"])
def test_only_one_public_ipv4_is_accepted(config, cidr):
    api = FakeAws(config)
    with pytest.raises(ValueError):
        network.operate(api, config, cidr, lambda: pytest.fail("Bad source reached SSH"))
    assert api.calls == []


def test_inspection_error_is_not_absence_and_does_not_delete_rules(config):
    api = FakeAws(config)
    intent = network.Intent(
        account=config.account,
        region=config.region,
        group=config.group,
        repository=config.repository,
        owner=config.owner,
        cidr=CIDR,
    )
    api.entries.append(api.ingress())
    api.inspect_failure = True
    with pytest.raises(RuntimeError):
        network.cleanup(api, config, intent)
    assert len(api.entries) == 2 and api.calls == []


@pytest.mark.parametrize("bad", ["port", "source", "egress", "protocol", "identifier"])
def test_cleanup_checks_rule_shape_and_never_replaces_it_with_cidr_delete(config, bad):
    api = FakeAws(config)
    entry = api.ingress()
    if bad == "port":
        entry["ToPort"] = 443
    if bad == "source":
        entry["CidrIpv4"] = "0.0.0.0/0"
    if bad == "egress":
        entry["IsEgress"] = True
    if bad == "protocol":
        entry["IpProtocol"] = "-1"
    if bad == "identifier":
        entry["SecurityGroupRuleId"] = "sgr-untrusted"
    api.entries.append(entry)
    intent = network.Intent(
        account=config.account,
        region=config.region,
        group=config.group,
        repository=config.repository,
        owner=config.owner,
        cidr=CIDR,
    )
    with pytest.raises(ValueError):
        network.cleanup(api, config, intent)
    assert api.calls == [] and api.entries[-1] == entry


@pytest.mark.parametrize(
    "key,value",
    [
        ("GITHUB_EVENT_NAME", "pull_request"),
        ("GITHUB_REF", "refs/heads/main"),
        ("GITHUB_WORKFLOW_REF", "owner/repo/.github/workflows/other.yml@refs/heads/develop"),
        ("STAGING_CD_ENABLED", "false"),
        ("STAGING_SSH_PORT", "2222"),
        ("STAGING_AWS_SECURITY_GROUP_ID", "sg-bbbbbbbbbbbbbbbbb"),
        ("STAGING_AWS_ROLE_ARN", "arn:aws:iam::*:role/admin"),
        ("STAGING_AWS_OIDC_SUBJECT", "repo:owner/*:environment:staging"),
        ("STAGING_SSH_DESTINATION", "cd@localhost"),
        ("RUNNER_TEMP", "relative"),
        ("GITHUB_JOB", "../../escape"),
        ("GITHUB_RUN_ATTEMPT", "0"),
    ],
)
def test_untrusted_or_ambiguous_settings_are_rejected_before_oidc(values, key, value):
    values[key] = value
    with pytest.raises((ValueError, KeyError)):
        network.Settings.load(values)


def test_legacy_and_immutable_subjects_are_explicit_and_attempts_have_distinct_intents(values):
    first = network.Settings.load(values)
    values["STAGING_AWS_OIDC_SUBJECT"] = "repo:owner/repo:environment:staging"
    values["GITHUB_RUN_ATTEMPT"] = "2"
    second = network.Settings.load(values)
    assert first.path != second.path and first.tags != second.tags


def test_cleanup_without_a_pre_authorize_intent_never_requests_aws_identity(values, monkeypatch):
    monkeypatch.setattr(network.os, "environ", values)
    monkeypatch.setattr(network, "Aws", lambda *_: pytest.fail("Absent intent reached AWS"))
    monkeypatch.setattr(
        network, "oidc_token", lambda *_: pytest.fail("Absent intent requested OIDC")
    )
    assert network.main(["cleanup"]) == 0


def test_static_mode_retains_existing_ssh_protocol_and_refuses_partial_aws_settings(monkeypatch):
    monkeypatch.setattr(network.os, "environ", {})
    monkeypatch.setattr(
        network.release_staging, "main", lambda argv: 7 if argv == ["client"] else 99
    )
    assert network.main(["client"]) == 7
    assert network.main(["cleanup"]) == 0
    monkeypatch.setattr(network.os, "environ", {"STAGING_AWS_ROLE_ARN": "private fixture"})
    assert network.main(["client"]) == 1


def test_cli_redacts_identity_errors_and_validates_request_before_aws(values, monkeypatch, capsys):
    monkeypatch.setattr(network.os, "environ", values)
    monkeypatch.setattr(network.release_staging, "client_request", lambda: None)
    monkeypatch.setattr(
        network, "oidc_token", lambda *_: (_ for _ in ()).throw(RuntimeError("TOKEN-SECRET"))
    )
    assert network.main(["client"]) == 1
    captured = capsys.readouterr()
    assert "TOKEN-SECRET" not in captured.out + captured.err and captured.err == ""
    reports = [json.loads(line) for line in captured.out.splitlines()]
    assert reports[0]["phase"] == "identity" and reports[-1]["outcome"] == "failed"
    monkeypatch.setattr(
        network.release_staging, "client_request", lambda: (_ for _ in ()).throw(ValueError())
    )
    monkeypatch.setattr(
        network, "oidc_token", lambda *_: pytest.fail("Bad immutable request reached OIDC")
    )
    assert network.main(["client"]) == 1


def test_foreign_or_duplicate_private_intent_cannot_be_adopted(config):
    intent = network.Intent(
        account=config.account,
        region=config.region,
        group=config.group,
        repository=config.repository,
        owner=config.owner,
        cidr=CIDR,
    )
    config.path.write_bytes(canonical(intent))
    with pytest.raises(ValueError):
        network.load_intent(replace(config, repository="different/repo"))
    api = FakeAws(config)
    with pytest.raises(FileExistsError):
        network.operate(api, config, CIDR, lambda: pytest.fail("Existing intent reached SSH"))
    assert api.calls == [] and network.load_intent(config) == intent


@pytest.mark.parametrize("change", [{"region": "us-east-1"}, {"account": "999988887777"}])
def test_cleanup_intent_cannot_cross_accounts_or_regions(config, change):
    api = FakeAws(config)
    intent = network.Intent(
        account=config.account,
        region=config.region,
        group=config.group,
        repository=config.repository,
        owner=config.owner,
        cidr=CIDR,
    )
    changed = network.Intent(**{**intent.model_dump(), **change})
    with pytest.raises(ValueError, match="Intent identity"):
        network.cleanup(api, config, changed)
    assert api.calls == []


def test_cloudformation_limits_mutations_to_a_new_group_and_an_exact_oidc_subject():
    template = json.loads((ROOT / "tools/infra/staging/oidc-ingress.template.json").read_bytes())
    resources = template["Resources"]
    assert {value["Type"] for value in resources.values()} == {
        "AWS::EC2::SecurityGroup",
        "AWS::IAM::Role",
        "AWS::IAM::OIDCProvider",
    }
    group = resources["RunnerIngressGroup"]["Properties"]
    assert "GroupName" not in group and group["SecurityGroupIngress"] == []
    assert len(group["SecurityGroupEgress"]) == 1
    assert group["SecurityGroupEgress"][0]["CidrIp"] == "127.0.0.1/32"
    role = resources["RunnerIngressRole"]["Properties"]
    assert "ManagedPolicyArns" not in role and "RoleName" not in role
    trust = role["AssumeRolePolicyDocument"]["Statement"]
    assert len(trust) == 1 and trust[0]["Action"] == "sts:AssumeRoleWithWebIdentity"
    assert trust[0]["Condition"] == {
        "StringEquals": {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub": {"Ref": "GitHubOidcSubject"},
        }
    }
    statements = role["Policies"][0]["PolicyDocument"]["Statement"]
    writes = [
        value
        for value in statements
        if value["Action"]
        not in [
            [
                "ec2:DescribeSecurityGroups",
                "ec2:DescribeSecurityGroupRules",
                "ec2:DescribeNetworkInterfaces",
            ],
            "sts:GetCallerIdentity",
        ]
    ]
    assert {value["Action"] for value in writes} == {
        "ec2:AuthorizeSecurityGroupIngress",
        "ec2:RevokeSecurityGroupIngress",
        "ec2:CreateTags",
    }
    for value in writes:
        resource = value["Resource"]["Fn::Sub"]
        assert "${AWS::AccountId}" in resource and "${AWS::Region}" in resource
        if value["Action"] == "ec2:RevokeSecurityGroupIngress" or ":security-group/" in resource:
            assert resource.endswith(":security-group/${RunnerIngressGroup}")
        else:
            assert resource.endswith(":security-group-rule/*")
        if value["Action"] == "ec2:CreateTags":
            assert (
                value["Condition"]["StringEquals"]["ec2:CreateAction"]
                == "AuthorizeSecurityGroupIngress"
            )
    assert "Default" not in template["Parameters"]["GitHubOidcSubject"]


@pytest.mark.parametrize("host_exit", [0, 1])
def test_full_oidc_cli_keeps_the_ssh_status_and_backup_cleanup_is_idempotent(
    values, config, monkeypatch, host_exit
):
    api = FakeAws(config)
    calls = []
    monkeypatch.setattr(network.os, "environ", values)
    monkeypatch.setattr(network.release_staging, "client_request", lambda: calls.append("request"))
    monkeypatch.setattr(
        network, "oidc_token", lambda *_: calls.append("identity") or "PRIVATE-FIXTURE"
    )
    monkeypatch.setattr(network, "Aws", lambda *_: api)
    monkeypatch.setattr(network, "runner_ip", lambda: CIDR)
    monkeypatch.setattr(
        network.release_staging, "main", lambda argv: calls.append(argv) or host_exit
    )
    assert network.main(["client"]) == host_exit
    assert calls == ["request", "identity", ["client"]]
    assert network.main(["cleanup"]) == 0
    assert calls == ["request", "identity", ["client"], "identity"]
    assert api.calls == ["authorize", ("revoke", "sgr-ddddddddddddddddd")]
    assert len(api.entries) == 1


def test_backup_step_can_clean_a_real_persisted_intent_after_primary_cleanup_failure(
    values, config, monkeypatch
):
    api = FakeAws(config)
    api.revoke_failure = "before"
    monkeypatch.setattr(network.time, "sleep", lambda _: None)
    with pytest.raises(ValueError):
        network.operate(api, config, CIDR, lambda: 0)
    assert len(api.entries) == 2 and config.path.exists()
    api.revoke_failure = None
    monkeypatch.setattr(network.os, "environ", values)
    monkeypatch.setattr(network, "Aws", lambda *_: api)
    monkeypatch.setattr(network, "oidc_token", lambda *_: "PRIVATE-FIXTURE")
    monkeypatch.setattr(
        network.release_staging, "main", lambda *_: pytest.fail("Cleanup sent a host request")
    )
    assert network.main(["cleanup"]) == 0
    assert len(api.entries) == 1


def test_broken_intent_alias_is_not_treated_as_absence(values, config, monkeypatch):
    monkeypatch.setattr(network.os, "environ", values)
    original = Path.is_symlink
    monkeypatch.setattr(Path, "is_symlink", lambda path: path == config.path or original(path))
    monkeypatch.setattr(
        network, "oidc_token", lambda *_: pytest.fail("Invalid intent reached OIDC")
    )
    assert network.main(["cleanup"]) == 1


def test_push_only_for_develop_release_jobs(tmp_path):
    env = environment(tmp_path)
    env.update(GITHUB_EVENT_NAME="push", GITHUB_JOB="baseline")
    network.Settings.load(env)
    env["GITHUB_JOB"] = "staging"
    network.Settings.load(env)
    env["GITHUB_WORKFLOW_REF"] = env["GITHUB_WORKFLOW_REF"].replace(
        "release.yml", "staging-rollback.yml"
    )
    with pytest.raises(ValueError):
        network.Settings.load(env)
