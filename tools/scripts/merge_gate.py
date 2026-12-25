"""Evaluate the PR merge commit and direct dependencies without network access."""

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


def applies(path: str) -> bool:
    for pattern in NFR_PATHS:
        if pattern.endswith("/**"):
            if path.startswith(pattern[:-2]):
                return True
        elif path.count("/") == pattern.count("/") and fnmatchcase(path, pattern):
            return True
    return False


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
        raise ValueError("expected event merge checkout with ordered base and head parents")
    print(f"base={base} head={head} merge={merge} checkout={actual}")
    return actual


def classify(base: str, merge: str) -> str:
    # Treat moves as delete + add. No API pagination, quoting or newline splitting.
    raw = git("diff", "--no-renames", "--name-only", "-z", base, merge, "--")
    paths = raw.removesuffix(b"\0").split(b"\0") if raw else []
    matches = sum(applies(path.decode("utf-8", "surrogateescape")) for path in paths)
    policy = "required" if matches else "not-applicable"
    print(f"base={base} merge={merge} changed={len(paths)} matched={matches} nfr={policy}")
    return policy


def require_success(needs: dict, job: str) -> dict:
    entry = needs[job]
    if entry["result"] != "success":
        raise ValueError(f"{job} did not succeed")
    return entry["outputs"]


def evaluate(needs: dict, merge: str, policy: str) -> None:
    preflight = require_success(needs, "preflight")
    if preflight["sha"] != merge or preflight["nfr"] != policy:
        raise ValueError("preflight evidence mismatch")
    for suite, proofs in SUITES.items():
        outputs = require_success(needs, suite)
        for proof in proofs:
            if outputs[proof] != merge:
                raise ValueError(f"{suite}/{proof} missing successful checkout proof")
    if policy == "required":
        if require_success(needs, "nfr")["lab"] != merge:
            raise ValueError("wrong lab checkout")
    elif policy != "not-applicable" or needs["nfr"]["result"] != "skipped":
        raise ValueError("unclassified NFR-03 result")


def main(mode: str) -> None:
    env = os.environ
    event = json.loads(Path(env["GITHUB_EVENT_PATH"]).read_bytes())
    pr = event["pull_request"]
    if (
        env["GITHUB_EVENT_NAME"] != "pull_request"
        or pr["base"]["ref"] not in {"develop", "main"}
        or pr["base"]["ref"] != env["GITHUB_BASE_REF"]
        or env["GITHUB_REF"] != f"refs/pull/{event['number']}/merge"
    ):
        raise ValueError("expected a protected-target PR merge event")
    base = target_tip(pr["base"]["ref"], pr["base"]["sha"])
    merge = verify_merge(base, pr["head"]["sha"], env["GITHUB_SHA"])
    if mode == "identity":
        return
    policy = classify(base, merge)
    if mode == "preflight":
        with Path(env["GITHUB_OUTPUT"]).open("a") as output:
            print(f"sha={merge}\nnfr={policy}", file=output)
    elif mode == "evaluate":
        evaluate(json.loads(env["DEPENDENCIES"]), merge, policy)
    else:
        raise ValueError("unknown mode")


if __name__ == "__main__":
    main(sys.argv[1])
