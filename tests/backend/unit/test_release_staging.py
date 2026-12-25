"""CD authorization, immutable handoff, persisted preconditions and exit semantics."""

import os
import subprocess
import sys
from pathlib import Path

import pytest
import yaml
from tests.backend.unit.rollout_fixtures import controller, reference, release
from tools.deploy import release_staging as staging
from tools.deploy import rollout
from tools.deploy.release_manifest import ROOT, ReleaseError, canonical, parse
from tools.deploy.rollout_evidence import Result, result
from tools.deploy.rollout_state import RolloutError
from tools.deploy.rollout_store import replace_state

REPOSITORY = "ghcr.io/example/releases"


@pytest.mark.parametrize("command", ["client", "authorize"])
def test_runner_commands_work_without_host_only_httpx(command):
    script = """
import importlib.abc
import runpy
import sys

class Unavailable(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname == "httpx" or fullname.startswith("httpx."):
            raise ModuleNotFoundError("httpx is not installed on the CD runner")

sys.meta_path.insert(0, Unavailable())
sys.argv = ["tools.deploy.release_staging", sys.argv[1]]
runpy.run_module("tools.deploy.release_staging", run_name="__main__")
"""
    environment = dict(os.environ, STAGING_CD_ENABLED="false", GITHUB_EVENT_NAME="pull_request")
    environment.update(GITHUB_REPOSITORY="owner/repo", GITHUB_SHA="a" * 40)
    outcome = subprocess.run(
        [sys.executable, "-c", script, command],
        cwd=ROOT,
        env=environment,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert outcome.returncode == 1 and outcome.stderr == ""
    assert outcome.stdout.strip() == (
        '{"format":"prl-staging-error","reason":"staging-operation-failed"}'
    )


def prepared(tmp_path):
    host = controller(tmp_path)
    host.runtime.project = "prl-staging"
    first = host.deploy(reference())
    assert first.operation is not None and first.operation.phase == "succeeded"
    host.runtime.previous_stable = first.stable
    candidate = release(124, reference())
    host.registry.releases[reference(2)] = candidate
    request = staging.Request(
        command="deploy", expected_stable=reference(), reference=reference(2), source_sha="a" * 40
    )
    return host, first, request


def test_deploy_and_explicit_rollback_require_verified_persisted_results(tmp_path):
    host, first, request = prepared(tmp_path)
    deployed = staging.operate(request, host.control, REPOSITORY)
    assert staging.successful(request, deployed)
    assert deployed.state is not None
    persisted = host.store.load()
    assert persisted is not None and persisted.stable == deployed.state.stable
    assert persisted.previous_stable == first.stable
    host.runtime.previous_stable = deployed.state.stable
    rollback = staging.Request(command="rollback", expected_stable=reference(2))
    restored = staging.operate(rollback, host.control, REPOSITORY)
    assert staging.successful(rollback, restored)
    final = host.store.load()
    assert final is not None and final.stable == first.stable
    assert final.previous_stable is None


def test_automatic_recovery_keeps_the_deploy_failed(tmp_path):
    host, first, request = prepared(tmp_path)
    host.runtime.fail = "smoke"
    host.runtime.fail_release = "release-124-1"
    report = staging.operate(request, host.control, REPOSITORY)
    assert report.outcome == "rolled_back" and not staging.successful(request, report)
    persisted = host.store.load()
    assert persisted is not None and persisted.operation is not None
    assert persisted.stable == first.stable
    assert persisted.operation.verification is not None
    assert not persisted.operation.requires_recovery


@pytest.mark.parametrize("command", ["deploy", "rollback"])
@pytest.mark.parametrize("pending", [False, True])
def test_stale_queued_operation_preserves_exact_prior_state(tmp_path, command, pending):
    host, first, request = prepared(tmp_path)
    if pending:
        assert first.operation is not None
        operation = first.operation.model_dump(mode="json")
        operation.update(recovery_pending=True, verification=None)
        operation["events"] = operation["events"][:1]
        host.store.save(replace_state(first, operation=operation))
    before = host.store.path.read_bytes()
    calls = list(host.runtime.calls)
    with pytest.raises(RolloutError, match="incompatible-configuration"):
        if command == "deploy":
            assert request.reference is not None
            host.control.deploy(request.reference, expected_stable=reference(99))
        else:
            host.control.rollback(expected_stable=reference(99))
    assert host.store.path.read_bytes() == before
    assert host.runtime.calls == calls


def test_cd_cannot_bootstrap_an_unmanaged_host(tmp_path):
    host = controller(tmp_path)
    host.runtime.project = "prl-staging"
    request = staging.Request(
        command="deploy", expected_stable=reference(99), reference=reference(), source_sha="a" * 40
    )
    with pytest.raises(ValueError):
        staging.operate(request, host.control, REPOSITORY)
    assert host.store.load() is None and host.runtime.calls == []


@pytest.mark.parametrize("change", ["source", "repository", "predecessor"])
def test_handoff_mismatch_is_refused_before_lifecycle(tmp_path, change):
    host, _first, request = prepared(tmp_path)
    values = request.model_dump()
    if change == "source":
        values["source_sha"] = "b" * 40
    elif change == "repository":
        values["expected_stable"] = reference().replace("example", "elsewhere")
    else:
        values["expected_stable"] = reference(3)
    request = staging.Request(**values)
    before = host.store.path.read_bytes()
    calls = list(host.runtime.calls)
    with pytest.raises(ValueError):
        staging.operate(request, host.control, REPOSITORY)
    assert host.store.path.read_bytes() == before and host.runtime.calls == calls


def test_wrong_receipt_empty_state_or_failed_verification_cannot_be_green(tmp_path):
    host, _first, request = prepared(tmp_path)
    report = staging.operate(request, host.control, REPOSITORY)
    assert staging.successful(request, report)
    assert not staging.successful(request, Result(command="deploy", outcome="succeeded"))
    wrong = staging.Request(
        command="deploy", expected_stable=reference(), reference=reference(3), source_sha="a" * 40
    )
    assert not staging.successful(wrong, report)
    missing = report.model_dump(mode="json")
    missing["state"]["operation"]["verification"] = None
    with pytest.raises(ReleaseError):
        parse(canonical(missing), Result)
    assert not staging.successful(request, result("status", report.state))


@pytest.mark.parametrize("destination", ["-oProxyCommand=bad", "root@host;bad", "root@host x"])
def test_destination_cannot_inject_ssh_options_or_shell(destination):
    request = staging.Request(command="rollback", expected_stable=reference())
    with pytest.raises(ValueError):
        staging.send(request, destination, "22", "private fixture", "pinned fixture")


@pytest.mark.parametrize("exit_code", [0, 1, 255, "timeout"])
def test_ssh_is_pinned_has_no_remote_shell_and_checks_exit_receipt(
    tmp_path, monkeypatch, exit_code
):
    host, _first, request = prepared(tmp_path)
    report = staging.operate(request, host.control, REPOSITORY)
    created = []

    def ssh(arguments, **kwargs):
        assert arguments[-1] == "operator@staging.example.invalid"
        assert "StrictHostKeyChecking=yes" in arguments and "IdentitiesOnly=yes" in arguments
        assert "ClearAllForwardings=yes" in arguments and "ForwardAgent=no" in arguments
        assert "shell" not in kwargs and kwargs["input"] == canonical(request)
        identity = Path(arguments[arguments.index("-i") + 1])
        hosts = Path(
            next(x.split("=", 1)[1] for x in arguments if x.startswith("UserKnownHostsFile="))
        )
        created.extend([identity, hosts])
        assert (
            identity.read_text() == "private fixture\n" and hosts.read_text() == "pinned fixture\n"
        )
        if exit_code == "timeout":
            raise subprocess.TimeoutExpired(arguments, 1000)
        kwargs["stdout"].write(canonical(report))
        return subprocess.CompletedProcess(arguments, exit_code)

    monkeypatch.setattr(staging.subprocess, "run", ssh)
    if exit_code == 0:
        assert (
            staging.send(
                request,
                "operator@staging.example.invalid",
                "22",
                "private fixture",
                "pinned fixture",
            )
            == report
        )
    else:
        with pytest.raises((ValueError, subprocess.TimeoutExpired)):
            staging.send(
                request,
                "operator@staging.example.invalid",
                "22",
                "private fixture",
                "pinned fixture",
            )
    assert len(created) == 2 and all(not path.exists() for path in created)


def test_disabled_host_never_constructs_a_controller(tmp_path, monkeypatch):
    config = tmp_path / "host.json"
    config.write_text(canonical(staging.Host(checkout=str(ROOT), repository=REPOSITORY)).decode())
    monkeypatch.setattr(
        rollout, "controller", lambda *_: pytest.fail("Disabled host reached controller")
    )
    with pytest.raises(ValueError):
        staging.serve(
            config, canonical(staging.Request(command="rollback", expected_stable=reference()))
        )


def test_client_is_disabled_by_default_and_does_not_expose_private_errors(monkeypatch, capsys):
    monkeypatch.delenv("STAGING_CD_ENABLED", raising=False)
    monkeypatch.setattr(staging, "send", lambda *_: pytest.fail("Disabled CD used SSH"))
    assert staging.main(["client"]) == 1
    assert (
        capsys.readouterr().out.strip()
        == '{"format":"prl-staging-error","reason":"staging-operation-failed"}'
    )


def test_workflow_secret_boundary_same_run_artifact_and_shared_staging_lock():
    release_workflow = yaml.safe_load((ROOT / ".github/workflows/release.yml").read_text())
    events = release_workflow.get("on", release_workflow.get(True))
    assert events["workflow_dispatch"]["inputs"]["deploy_staging"]["default"] is False
    staging_job = release_workflow["jobs"]["staging"]
    assert (
        staging_job["needs"] == ["source", "publish", "baseline"]
        and staging_job["environment"] == "staging"
    )
    assert "workflow_dispatch" in staging_job["if"] and "refs/heads/develop" in staging_job["if"]
    download = next(
        step
        for step in staging_job["steps"]
        if step.get("uses", "").startswith("actions/download-artifact@")
    )
    assert download["with"]["artifact-ids"] == "${{ needs.publish.outputs.artifact_id }}"
    rollback_jobs = yaml.safe_load((ROOT / ".github/workflows/staging-rollback.yml").read_text())[
        "jobs"
    ]
    rollback = rollback_jobs["rollback"]
    assert rollback["environment"] == "staging" and "refs/heads/develop" in rollback["if"]
    assert (
        rollback["concurrency"]
        == staging_job["concurrency"]
        == {"group": "staging-deployment", "cancel-in-progress": False}
    )
    for name, job in release_workflow["jobs"].items():
        text = canonical(job).decode()
        if name not in {"staging", "baseline"}:
            assert "secrets.STAGING_SSH_KEY" not in text
    # Approval now completes in a separate job before OIDC is available at all.
    # A job-level id-token permission would otherwise reach install steps before
    # the old in-job authorization check.
    authorization = rollback_jobs["authorize"]
    assert rollback["needs"] == "authorize"
    assert "environment" not in authorization and "permissions" not in authorization
    assert any(
        "release_staging authorize" in step.get("run", "") for step in authorization["steps"]
    )
    assert "STAGING_SSH_KEY" not in canonical(authorization).decode()
    assert "AWS_ROLE_ARN" not in canonical(authorization).decode()
    for name, job in release_workflow["jobs"].items():
        if name not in {"staging", "baseline"}:
            assert job.get("permissions", {}).get("id-token") != "write"
    composite = yaml.safe_load((ROOT / ".github/actions/staging-operation/action.yml").read_text())
    steps = composite["runs"]["steps"]
    assert len(steps) == 2
    assert steps[0]["run"] == "python -m tools.deploy.staging_network client"
    assert steps[1]["run"] == "python -m tools.deploy.staging_network cleanup"
    assert steps[1]["if"] == "${{ always() }}"
    probe = release_workflow["jobs"]["baseline"]
    assert events["push"]["branches"] == ["develop"]
    assert "STAGING_AUTO_DEPLOY_ENABLED" in release_workflow["jobs"]["source"]["if"]
    assert probe["needs"] == "source" and probe["environment"] == "staging"
    assert probe["if"] == "github.event_name == 'push' && github.ref == 'refs/heads/develop'"
    assert probe["concurrency"] == staging_job["concurrency"]
    assert probe["steps"][-1]["with"]["operation"] == "status"
    candidate = release_workflow["jobs"]["candidate"]
    assert "needs.baseline.result == 'success'" in candidate["if"]
    assert (
        candidate["env"]["PREVIOUS_STABLE"]
        == staging_job["steps"][-1]["with"]["expected_stable"]
        == "${{ needs.baseline.outputs.previous_stable || inputs.previous_stable }}"
    )
    for job in [staging_job, rollback, probe]:
        assert job["permissions"]["id-token"] == "write"
        assert job["env"]["STAGING_SSH_INGRESS_MODE"] == "${{ vars.STAGING_SSH_INGRESS_MODE }}"
        key_steps = [
            step for step in job["steps"] if "secrets.STAGING_SSH_KEY" in canonical(step).decode()
        ]
        assert len(key_steps) == 1
        assert key_steps[0]["uses"] == "./.github/actions/staging-operation"
        installation = next(
            i for i, step in enumerate(job["steps"]) if "pip install" in step.get("run", "")
        )
        assert installation < job["steps"].index(key_steps[0])
        assert "requirements-offhost.txt" in job["steps"][installation]["run"]


@pytest.mark.parametrize("bad", [None, "event", "ref", "workflow", "source", "repository"])
def test_rollback_authorization_is_bound_to_reviewed_dispatch(monkeypatch, bad):
    values = dict(
        GITHUB_REPOSITORY="owner/repo",
        GITHUB_SHA="a" * 40,
        GITHUB_EVENT_NAME="workflow_dispatch",
        GITHUB_REF="refs/heads/develop",
        GITHUB_WORKFLOW_REF="owner/repo/.github/workflows/staging-rollback.yml@refs/heads/develop",
    )
    if bad == "event":
        values["GITHUB_EVENT_NAME"] = "pull_request"
    if bad == "ref":
        values["GITHUB_REF"] = "refs/heads/feature/unreviewed"
    if bad == "workflow":
        values["GITHUB_WORKFLOW_REF"] = "owner/repo/.github/workflows/other.yml@refs/heads/develop"
    if bad == "source":
        values["GITHUB_SHA"] = "HEAD"
    if bad == "repository":
        values["GITHUB_REPOSITORY"] = "owner/repo?query"
    for key, value in values.items():
        monkeypatch.setenv(key, value)
    calls = []
    monkeypatch.setattr(staging, "require_clean_source", lambda source: calls.append(source))
    monkeypatch.setattr(
        staging, "approved_merge", lambda repo, source: calls.append((repo, source))
    )
    if bad is None:
        staging.authorize_rollback()
        assert calls == ["a" * 40, ("owner/repo", "a" * 40)]
    else:
        with pytest.raises(ValueError):
            staging.authorize_rollback()
        assert calls == []


def test_status_checks_live_schema_without_mutation(tmp_path):
    host, first, _ = prepared(tmp_path)
    before = host.store.path.read_bytes()
    assert staging.baseline(host.control, REPOSITORY).state == first
    host.runtime.snapshot.tables.clear()
    with pytest.raises(RolloutError, match="schema-partial"):
        staging.baseline(host.control, REPOSITORY)
    host.runtime.snapshot.revisions[:] = ["20261212_1200_support"]
    with pytest.raises(RolloutError, match="schema-incompatible"):
        staging.baseline(host.control, REPOSITORY)
    host.runtime.project = "prl-demo"
    with pytest.raises(ValueError, match="isolated staging"):
        staging.baseline(host.control, REPOSITORY)
    assert host.store.path.read_bytes() == before


def test_status_only_outputs_verified_manifest(tmp_path, monkeypatch, capsys):
    host, first, _ = prepared(tmp_path)
    output = tmp_path / "out"
    for key, value in dict(
        STAGING_OPERATION="status",
        STAGING_CD_ENABLED="true",
        STAGING_SSH_DESTINATION="target",
        STAGING_SSH_KEY="private",
        STAGING_KNOWN_HOSTS="pinned",
        GITHUB_OUTPUT=str(output),
        GITHUB_REPOSITORY="Example",
    ).items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(staging, "send", lambda *_: result("status", first))
    assert staging.main(["client"]) == 0
    assert output.read_text() == "previous_stable=" + reference() + "\n"
    assert capsys.readouterr().out == ""
    monkeypatch.setenv("GITHUB_REPOSITORY", "another/repository")
    assert staging.main(["client"]) == 1
    assert output.read_text() == "previous_stable=" + reference() + "\n"
