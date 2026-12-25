import json
import subprocess
from pathlib import Path
from unittest.mock import Mock

import pytest
import yaml
from tools.scripts import merge_gate as gate
from tools.scripts import push_ci

BASE, HEAD, MERGE = ("a" * 40, "b" * 40, "c" * 40)
WORKFLOWS = Path(__file__).resolve().parents[3] / ".github/workflows"


def workflow(name: str) -> dict:
    return yaml.load((WORKFLOWS / name).read_text(encoding="utf-8"), Loader=yaml.BaseLoader)


def evidence(policy: str = "required") -> dict:
    jobs = {
        key: {"result": "success", "outputs": dict.fromkeys(proofs, MERGE)}
        for key, proofs in gate.SUITES.items()
    }
    jobs["preflight"] = {
        "result": "success",
        "outputs": {"sha": MERGE, "nfr": policy, "scope": "full"},
    }
    jobs["nfr"] = {
        "result": "success" if policy == "required" else "skipped",
        "outputs": {"lab": MERGE} if policy == "required" else {},
    }
    return jobs


@pytest.mark.parametrize("policy", ["required", "not-applicable"])
def test_only_classified_results_pass(policy):
    gate.evaluate(evidence(policy), MERGE, policy)


@pytest.mark.parametrize("job", list(evidence()))
@pytest.mark.parametrize(
    "result", ["failure", "cancelled", "neutral", "skipped", "pending", "", None, "absent"]
)
def test_each_dependency_fails_closed(job, result):
    jobs = evidence()
    if result == "absent":
        del jobs[job]
    else:
        jobs[job]["result"] = result
    with pytest.raises((KeyError, ValueError)):
        gate.evaluate(jobs, MERGE, "required")


def test_reusable_success_cannot_hide_missing_or_stale_inner_job():
    for job, data in evidence().items():
        for name in data["outputs"]:
            jobs = evidence()
            jobs[job]["outputs"][name] = HEAD
            with pytest.raises(ValueError):
                gate.evaluate(jobs, MERGE, "required")
            del jobs[job]["outputs"][name]
            with pytest.raises(KeyError):
                gate.evaluate(jobs, MERGE, "required")


@pytest.mark.parametrize("policy", ["", "unknown", "required"])
def test_skip_needs_matching_positive_classification(policy):
    jobs = evidence("not-applicable")
    jobs["preflight"]["outputs"]["nfr"] = policy
    with pytest.raises(ValueError):
        gate.evaluate(jobs, MERGE, "not-applicable")
    with pytest.raises(ValueError):
        gate.evaluate(jobs, MERGE, policy)


def test_final_diff_overrules_false_exemption():
    with pytest.raises(ValueError):
        gate.evaluate(evidence("not-applicable"), MERGE, "required")


@pytest.mark.parametrize(
    "path",
    [
        ".github/workflows/nfr03-export-lab.yml",
        "src/backend/a/b.py",
        "tests/backend/integration/n.py",
        "tests/backend/conftest.py",
        "requirements.txt",
        "requirements-offhost.txt",
        "pyproject.toml",
        "alembic.ini",
        "tools/infra/offhost/a.py",
        "tools/deploy/release_manifest.py",
        "tests/backend/unit/test_nfr03_harness.py",
        "tests/load/t.py",
        "tools/load/x.py",
        "tools/deploy/profiles/c.env",
    ],
)
def test_scope(path):
    assert gate.applies(path)


@pytest.mark.parametrize(
    "path",
    [
        "requirements/a.txt",
        "a/requirements.txt",
        "src/backend2/a",
        "tests/backend/unit/test_nfr03/x.py",
        "README.md",
    ],
)
def test_outside_scope(path):
    assert not gate.applies(path)


@pytest.mark.parametrize(
    "tail,expected",
    [
        (b"src/backend/deleted\0", "required"),
        (b"src/backend/old\0docs/new\0", "required"),
        (b"docs/old\0src/backend/new\0", "required"),
        (b"docs/name\nsrc/backend/file\0", "not-applicable"),
        (b"docs/\xff\0", "not-applicable"),
    ],
)
def test_complete_binary_diff(monkeypatch, tail, expected):
    raw = b"".join(f"docs/{i}\0".encode() for i in range(3500)) + tail
    git = Mock(return_value=raw)
    monkeypatch.setattr(gate, "git", git)
    assert gate.classify(gate.changed_paths(BASE, MERGE)) == expected
    git.assert_called_once_with("diff", "--no-renames", "--name-only", "-z", BASE, MERGE, "--")


@pytest.mark.parametrize(
    "actual,parents",
    [
        (HEAD, [BASE, HEAD]),
        (MERGE, [HEAD, BASE]),
        (MERGE, [BASE]),
        (MERGE, [MERGE, HEAD]),
        (MERGE, [BASE, BASE]),
    ],
)
def test_reject_head_only_wrong_or_stale_parents(monkeypatch, actual, parents):
    monkeypatch.setattr(
        gate, "git", Mock(side_effect=[actual.encode(), " ".join(parents).encode()])
    )
    with pytest.raises(ValueError):
        gate.verify_merge(BASE, HEAD, MERGE)


@pytest.mark.parametrize("target", ["main", "develop"])
def test_retarget_event_and_wrong_trigger(monkeypatch, tmp_path, target):
    event = tmp_path / "event"
    output = tmp_path / "output"
    event.write_text(
        json.dumps(
            {
                "number": 42,
                "action": "edited",
                "pull_request": {"base": {"ref": target, "sha": BASE}, "head": {"sha": HEAD}},
            }
        )
    )
    monkeypatch.setenv("GITHUB_EVENT_PATH", str(event))
    monkeypatch.setenv("GITHUB_EVENT_NAME", "pull_request")
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    monkeypatch.setenv("GITHUB_REF", "refs/pull/42/merge")
    monkeypatch.setenv("GITHUB_BASE_REF", target)
    monkeypatch.setenv("GITHUB_SHA", MERGE)
    # PR #155 retained its opening base SHA after develop advanced.
    tip = "d" * 40
    git = Mock(
        side_effect=[
            tip.encode(),
            BASE.encode(),
            MERGE.encode(),
            f"{tip} {HEAD}".encode(),
            b"docs/other/example.md\0",
        ]
    )
    monkeypatch.setattr(gate, "git", git)
    gate.main("preflight")
    assert output.read_text() == f"sha={MERGE}\nnfr=not-applicable\nscope=docs\n"
    assert git.call_args_list[0].args == ("rev-parse", "--verify", f"refs/remotes/origin/{target}")
    assert git.call_args_list[1].args == ("merge-base", BASE, tip)
    git.assert_called_with("diff", "--no-renames", "--name-only", "-z", tip, MERGE, "--")

    # The old event merge is stale even though its two parents match the payload.
    git.side_effect = [tip.encode(), BASE.encode(), MERGE.encode(), f"{BASE} {HEAD}".encode()]
    with pytest.raises(ValueError, match="ordered"):
        gate.main("identity")
    git.side_effect = [tip.encode(), HEAD.encode()]
    with pytest.raises(ValueError, match="ancestor"):
        gate.main("preflight")
    git.side_effect = [BASE.encode(), MERGE.encode(), f"{BASE} {HEAD}".encode()]
    gate.main("identity")
    monkeypatch.setenv("GITHUB_BASE_REF", "main" if target == "develop" else "develop")
    with pytest.raises(ValueError):
        gate.main("identity")
    monkeypatch.setenv("GITHUB_BASE_REF", target)
    for trigger in ("push", "workflow_dispatch"):
        monkeypatch.setenv("GITHUB_EVENT_NAME", trigger)
        with pytest.raises(ValueError):
            gate.main("identity")


@pytest.mark.parametrize(
    "paths,scope",
    [
        ([], "full"),
        (["docs/x"], "full"),
        (["README.md", "docs/other/a.md"], "docs"),
        (["src/mobile/package.json"], "full"),
        (["src/mobile/app.ts", "README.md"], "mobile"),
        (["src/frontend/app/page.tsx", "tests/frontend/e2e/a.ts"], "frontend"),
        (["tests/frontend/compose/real-demo.spec.ts"], "compose"),
        (["src/frontend/playwright.compose.config.ts"], "compose"),
        (["src/frontend/app/page.tsx", "tests/frontend/compose/a.ts"], "compose"),
        (["src/mobile/app.ts", "tests/frontend/compose/a.ts"], "full"),
    ],
)
def test_change_scope(paths, scope):
    assert gate.classify_scope(paths) == scope


@pytest.mark.parametrize(
    "scope,required",
    [
        ("docs", {"security"}),
        ("frontend", {"security", "frontend"}),
        ("mobile", {"security", "mobile"}),
        ("compose", {"security", "frontend", "containers"}),
    ],
)
def test_scoped_evidence(scope, required):
    jobs = evidence("not-applicable")
    jobs["preflight"]["outputs"]["scope"] = scope
    for suite in gate.SUITES.keys() - required:
        jobs[suite] = {"result": "skipped", "outputs": {}}
    gate.evaluate(jobs, MERGE, "not-applicable", scope)
    for suite in required:
        with pytest.raises(ValueError):
            gate.evaluate({**jobs, suite: {"result": "skipped"}}, MERGE, "not-applicable", scope)


def test_gate_wiring_and_unique_pr_triggers():
    ci = workflow("merge-ci.yml")
    release = workflow("release.yml")
    assert set(ci["on"]) == {"pull_request", "merge_group"}
    assert ci["on"]["merge_group"]["branches"] == ["develop", "main"]
    assert ci["on"]["merge_group"]["types"] == ["checks_requested"]
    for config in (ci, release):
        trigger = config["on"]["pull_request"]
        assert set(trigger["branches"]) == {"main", "develop"}
        assert {"opened", "synchronize", "reopened", "edited"} <= set(trigger["types"])
        assert "paths" not in trigger
    for job in (ci["jobs"]["preflight"], ci["jobs"]["required"], release["jobs"]["source"]):
        checkout = job["steps"][0]["with"]
        assert checkout["fetch-depth"] == "0"
        assert checkout["ref"] == "${{ github.sha }}"
        assert checkout["persist-credentials"] == "false"
    jobs = ci["jobs"]
    for suite in ("frontend", "containers"):
        assert "needs.preflight.outputs.scope == 'compose'" in jobs[suite]["if"]
    assert "if" not in jobs["security"]
    assert set(jobs["required"]["needs"]) == set(evidence())
    assert jobs["required"]["if"] == "always()"
    assert jobs["required"]["name"] == "Required merge CI"
    assert jobs["nfr"]["if"] == "needs.preflight.outputs.nfr == 'required'"
    for name, proofs in {**gate.SUITES, "nfr": ("lab",)}.items():
        call = jobs[name]
        assert call["with"]["source_sha"] == "${{ needs.preflight.outputs.sha }}"
        assert "secrets" not in call
        suite = workflow(Path(call["uses"]).name)
        triggers = suite["on"]
        assert set(triggers["workflow_call"]["outputs"]) == set(proofs)
        assert "push" not in triggers
        if name == "nfr":
            assert "workflow_dispatch" in triggers
        else:
            push = workflow("push-ci.yml")
            assert push["on"] == ["push"]
            routed = push["jobs"][name]
            assert routed["needs"] == "route"
            condition = "needs.route.outputs.scope == 'full'"
            if name in {"frontend", "mobile"}:
                condition += " || needs.route.outputs.scope == 'protected'"
            elif name == "security":
                condition = "needs.route.outputs.scope != 'covered'"
            assert routed["if"] == condition
            assert routed["uses"] == call["uses"]
            assert routed["with"]["source_sha"] == "${{ github.sha }}"
        if name == "security":
            assert set(triggers["pull_request"]["branches-ignore"]) == {"develop", "main"}
        else:
            assert "pull_request" not in triggers
        if name == "mobile":
            assert "workflow_call" in triggers
        for job in suite["jobs"].values():
            assert job["steps"][0]["with"]["ref"] == "${{ inputs.source_sha || github.sha }}"
            assert job["steps"][-1]["id"] == "proof"
    verified = release["jobs"]["verified"]
    assert verified["needs"] == ["source", "candidate"]
    assert verified["if"] == "always() && github.event_name == 'pull_request'"
    assert "&& 'Immutable candidate verified' || 'Dispatch candidate summary'" in verified["name"]
    assert release["jobs"]["publish"]["environment"] == "release-publish"


@pytest.mark.parametrize(
    "ref,expected",
    [
        ("refs/heads/develop", "protected"),
        ("refs/heads/main", "protected"),
        ("refs/tags/feature/v1", "security"),
        ("refs/heads/feature/a/b", "full"),
        ("refs/heads/fixbug/a", "full"),
        ("refs/heads/hotfix/a", "full"),
        ("refs/heads/codex/a", "security"),
    ],
)
def test_push_without_pr(monkeypatch, ref, expected):
    api = Mock(return_value=[])
    monkeypatch.setattr(push_ci, "api", api)
    assert push_ci.scope("org/repo", ref, HEAD) == expected
    if expected == "protected" or ref.startswith("refs/tags/"):
        api.assert_not_called()


@pytest.mark.parametrize("error", [subprocess.TimeoutExpired("gh", 12), ValueError(), KeyError()])
def test_push_api_failure_keeps_checks(monkeypatch, error):
    monkeypatch.setattr(push_ci, "api", Mock(side_effect=error))
    assert push_ci.scope("org/repo", "refs/heads/feature/a", HEAD) == "full"
    assert push_ci.scope("org/repo", "refs/heads/codex/a", HEAD) == "security"


@pytest.mark.parametrize(
    "override,expected",
    [
        ({}, "covered"),
        ({"status": "in_progress"}, "covered"),
        ({"status": "completed", "conclusion": "success"}, "covered"),
        ({"status": "completed", "conclusion": "cancelled"}, "full"),
        ({"status": "completed", "conclusion": "failure"}, "full"),
        ({"head_sha": BASE}, "full"),
        ({"head_branch": "feature/b"}, "full"),
        ({"head_repository": {"full_name": "fork/repo"}}, "full"),
        ({"pull_requests": [{"number": 99}]}, "full"),
    ],
)
def test_push_requires_matching_pr_run(monkeypatch, override, expected):
    repo = {"full_name": "org/repo"}
    pr = {
        "number": 1,
        "head": {"repo": repo, "ref": "feature/a", "sha": HEAD},
        "base": {"ref": "develop"},
    }
    run = {
        "head_sha": HEAD,
        "head_branch": "feature/a",
        "head_repository": repo,
        "pull_requests": [{"number": 1}],
        "status": "queued",
        **override,
    }
    monkeypatch.setattr(push_ci.time, "sleep", Mock())
    api = Mock(side_effect=[[pr], {"workflow_runs": []}, {"workflow_runs": [run]}])
    monkeypatch.setattr(push_ci, "api", api)
    assert push_ci.scope("org/repo", "refs/heads/feature/a", HEAD) == expected
    assert "state=open" in api.call_args_list[0].args[0]
    assert f"merge-ci.yml/runs?event=pull_request&head_sha={HEAD}" in api.call_args.args[0]
