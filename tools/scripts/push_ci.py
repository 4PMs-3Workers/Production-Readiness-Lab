"""Route push checks, deferring only to a matching protected-target PR run."""

import json
import os
import subprocess
import time
from urllib.parse import urlencode


def api(path: str):
    response = subprocess.check_output(["gh", "api", path], timeout=12)
    return json.loads(response)


def covered(repo: str, branch: str, sha: str) -> bool:
    owner = repo.split("/")[0]
    query = urlencode({"state": "open", "head": f"{owner}:{branch}"})
    pulls = api(f"repos/{repo}/pulls?{query}")
    numbers = {
        pr["number"]
        for pr in pulls
        if pr["base"]["ref"] in {"develop", "main"}
        and pr["head"]["repo"]["full_name"] == repo
        and pr["head"]["ref"] == branch
        and pr["head"]["sha"] == sha
    }
    if not numbers:
        return False

    path = f"repos/{repo}/actions/workflows/merge-ci.yml/runs?event=pull_request&head_sha={sha}"
    runs = api(path)["workflow_runs"]
    if not runs:
        # The push event can arrive before GitHub registers the PR run.
        time.sleep(3)
        runs = api(path)["workflow_runs"]
    for run in runs:
        if (
            run["head_sha"] == sha
            and run["head_branch"] == branch
            and run["head_repository"]["full_name"] == repo
            and any(pr["number"] in numbers for pr in run["pull_requests"])
        ):
            return run["status"] in {"queued", "pending", "in_progress"} or (
                run["conclusion"] == "success"
            )
    return False


def scope(repo: str, ref: str, sha: str) -> str:
    if not ref.startswith("refs/heads/"):
        return "security"
    branch = ref.removeprefix("refs/heads/")
    if branch in {"develop", "main"}:
        return "protected"
    try:
        if covered(repo, branch, sha):
            return "covered"
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        print("::warning::Cannot verify PR coverage. Running push checks.")
    if branch.startswith(("feature/", "fixbug/", "hotfix/")):
        return "full"
    return "security"


if __name__ == "__main__":
    selected = scope(
        os.environ["GITHUB_REPOSITORY"], os.environ["GITHUB_REF"], os.environ["GITHUB_SHA"]
    )
    print(f"Push scope: {selected}")
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"scope={selected}", file=output)
