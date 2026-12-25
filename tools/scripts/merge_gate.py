"""Evaluate PR and merge-group candidates, then verify their required CI evidence."""

import json
import os
import re
import subprocess
import sys
from fnmatch import fnmatchcase
from pathlib import Path

NFR_PATHS = (
    ".github/workflows/nfr03-export-lab.yml",
    "src/backend/**",
    "tests/backend/integration/**",
    "tests/backend/conftest.py",
    "requirements*.txt",
    "pyproject.toml",
    "alembic.ini",
    "tools/infra/offhost/**",
    "tools/deploy/release_manifest.py",
    "tests/backend/unit/test_nfr03*.py",
    "tests/load/**",
    "tools/load/**",
    "tools/deploy/profiles/**",
)

MOBILE_PATHS = ("src/mobile/**", "tests/mobile/**")
FRONTEND_PATHS = ("src/frontend/**", "tests/frontend/**")
COMPOSE_PATHS = ("tests/frontend/compose/**", "src/frontend/playwright.compose.config.ts")
DOCS_PATHS = ("README.md", "docs/other/**")

# Each output is written after that job's mandatory steps, including both matrix legs.
SUITES = {
    "backend": ("models",),
    "frontend": ("mock", "api"),
    "mobile": ("checks", "bundle"),
    "security": ("audit",),
    "containers": ("linux", "windows", "acceptance"),
    "recovery": ("mysql",),
    "offhost": ("encrypted",),
    "rollback": ("rehearsal",),
}


def matches(path: str, patterns: tuple[str, ...]) -> bool:
    for pattern in patterns:
        if pattern.endswith("/**"):
            if path.startswith(pattern[:-2]):
                return True
        elif path.count("/") == pattern.count("/") and fnmatchcase(path, pattern):
            return True
    return False


def applies(path: str) -> bool:
    return matches(path, NFR_PATHS)


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args])


def target_tip(target: str, reported: str) -> str:
    # GitHub can retain the PR's opening base SHA after the target advances.
    # Never accept that older commit as the base for checkout or path policy.
    tip = git("rev-parse", "--verify", f"refs/remotes/origin/{target}").decode().strip()
    if not all(re.fullmatch("[0-9a-f]{40}", sha) for sha in (reported, tip)):
        raise ValueError("missing or invalid base identity")
    print(f"target={target} reported_base={reported} fetched_base={tip}")
    if reported != tip and git("merge-base", reported, tip).decode().strip() != reported:
        raise ValueError("reported base is not an ancestor of the target")
    return tip


def verify_merge(base: str, head: str, merge: str) -> str:
    if not all(re.fullmatch("[0-9a-f]{40}", sha) for sha in (base, head, merge)):
        raise ValueError("missing or invalid event identity")
    actual = git("rev-parse", "HEAD").decode().strip()
    parents = git("show", "-s", "--format=%P", "HEAD").decode().split()
    print(f"event_merge={merge} checkout={actual} parents={parents}")
    if actual != merge or parents != [base, head]:
        raise ValueError("expected PR merge checkout with ordered base and head parents")
    print(f"base={base} head={head} merge={merge} checkout={actual}")
    return actual


def merge_group_context(event: dict, env: dict[str, str]) -> tuple[str, str, str]:
    group = event.get("merge_group")
    if (
        event.get("action") != "checks_requested"
        or not isinstance(group, dict)
        or not isinstance(group.get("base_sha"), str)
        or not isinstance(group.get("head_sha"), str)
    ):
        raise ValueError("expected a merge-group checks-requested event")

    ref = env["GITHUB_REF"]
    prefix = "refs/heads/gh-readonly-queue/"
    if not ref.startswith(prefix):
        raise ValueError("expected a GitHub merge-queue ref")
    target = ref[len(prefix) :].split("/", 1)[0]
    reported_target = group.get("base_ref", target)
    if not isinstance(reported_target, str):
        raise ValueError("invalid merge-group target")
    if reported_target.startswith("refs/heads/"):
        reported_target = reported_target.removeprefix("refs/heads/")
    if target not in {"develop", "main"} or reported_target != target:
        raise ValueError("expected a protected merge-group target")
    return target, group["base_sha"], group["head_sha"]


def verify_merge_group(base: str, head: str, merge: str) -> str:
    if not all(re.fullmatch("[0-9a-f]{40}", sha) for sha in (base, head, merge)):
        raise ValueError("missing or invalid merge-group identity")
    actual = git("rev-parse", "HEAD").decode().strip()
    ancestor = git("merge-base", base, merge).decode().strip()
    print(f"merge_group_head={head} checkout={actual} base={base} merge_base={ancestor}")
    if actual != merge or head != merge or ancestor != base:
        raise ValueError("merge-group checkout does not match its base and head")
    return actual


def changed_paths(base: str, merge: str) -> list[str]:
    # Treat moves as delete + add. No API pagination, quoting or newline splitting.
    raw = git("diff", "--no-renames", "--name-only", "-z", base, merge, "--")
    return [
        path.decode("utf-8", "surrogateescape") for path in raw.rstrip(b"\0").split(b"\0") if path
    ]


def classify(paths: list[str]) -> str:
    matched = sum(applies(path) for path in paths)
    policy = "required" if matched else "not-applicable"
    print(f"changed={len(paths)} matched={matched} nfr={policy}")
    return policy


def classify_scope(paths: list[str]) -> str:
    if not paths or "src/mobile/package.json" in paths:
        return "full"
    code_paths = [path for path in paths if not matches(path, DOCS_PATHS)]
    if not code_paths:
        scope = "docs"
    elif all(matches(path, MOBILE_PATHS) for path in code_paths):
        scope = "mobile"
    elif all(matches(path, FRONTEND_PATHS) for path in code_paths):
        scope = (
            "compose" if any(matches(path, COMPOSE_PATHS) for path in code_paths) else "frontend"
        )
    else:
        scope = "full"
    print(f"changed={len(paths)} scope={scope}")
    return scope


def selected_suites(scope: str) -> set[str]:
    if scope == "full":
        return set(SUITES)
    if scope in {"mobile", "frontend"}:
        return {scope, "security"}
    if scope == "compose":
        return {"frontend", "containers", "security"}
    if scope == "docs":
        return {"security"}
    raise ValueError("unclassified CI scope")


def require_success(needs: dict, job: str) -> dict:
    entry = needs[job]
    if entry["result"] != "success":
        raise ValueError(f"{job} did not succeed")
    return entry["outputs"]


def evaluate(needs: dict, merge: str, policy: str, scope: str = "full") -> None:
    preflight = require_success(needs, "preflight")
    if preflight["sha"] != merge or preflight["nfr"] != policy or preflight["scope"] != scope:
        raise ValueError("preflight evidence mismatch")
    required = selected_suites(scope)
    for suite, proofs in SUITES.items():
        if suite in required:
            outputs = require_success(needs, suite)
            for proof in proofs:
                if outputs[proof] != merge:
                    raise ValueError(f"{suite}/{proof} missing successful checkout proof")
        elif needs[suite]["result"] != "skipped":
            raise ValueError(f"unselected {suite} suite was not skipped")
    if policy == "required":
        if require_success(needs, "nfr")["lab"] != merge:
            raise ValueError("wrong lab checkout")
    elif policy != "not-applicable" or needs["nfr"]["result"] != "skipped":
        raise ValueError("unclassified NFR-03 result")


def event_identity(event: dict, env: dict[str, str]) -> tuple[str, str, str]:
    if env["GITHUB_EVENT_NAME"] == "pull_request":
        pr = event["pull_request"]
        target = pr["base"]["ref"]
        if (
            target not in {"develop", "main"}
            or target != env["GITHUB_BASE_REF"]
            or env["GITHUB_REF"] != f"refs/pull/{event['number']}/merge"
        ):
            raise ValueError("expected a protected-target PR merge event")
        base = target_tip(target, pr["base"]["sha"])
        return target, base, verify_merge(base, pr["head"]["sha"], env["GITHUB_SHA"])
    if env["GITHUB_EVENT_NAME"] == "merge_group":
        target, base, head = merge_group_context(event, env)
        return target, base, verify_merge_group(base, head, env["GITHUB_SHA"])
    raise ValueError("expected a protected-target PR or merge-group event")


def write_output(**values: str) -> None:
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        for name, value in values.items():
            print(f"{name}={value}", file=output)


def main(mode: str) -> None:
    env = os.environ
    event = json.loads(Path(env["GITHUB_EVENT_PATH"]).read_bytes())
    _, base, merge = event_identity(event, env)
    if mode == "identity":
        return
    paths = changed_paths(base, merge)
    scope = classify_scope(paths)
    policy = classify(paths)
    if mode == "preflight":
        write_output(sha=merge, nfr=policy, scope=scope)
    elif mode == "evaluate":
        evaluate(json.loads(env["DEPENDENCIES"]), merge, policy, scope)
    else:
        raise ValueError("unknown mode")


if __name__ == "__main__":
    main(sys.argv[1])
