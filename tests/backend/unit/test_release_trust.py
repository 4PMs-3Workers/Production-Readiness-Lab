"""Source gate cannot confuse PR-head checks with a reviewed merged commit."""

import pytest
from tools.deploy.release_manifest import ReleaseError
from tools.deploy.release_trust import approved_merge, provenance, require_clean_source


def reviewed_pr():
    return {
        "number": 44,
        "merged_at": "2026-11-03T00:00:00Z",
        "merge_commit_sha": "a" * 40,
        "base": {"ref": "develop", "repo": {"full_name": "owner/repo"}},
        "head": {"sha": "b" * 40},
        "user": {"login": "author"},
    }


def approval():
    return {
        "state": "APPROVED",
        "commit_id": "b" * 40,
        "user": {"login": "reviewer"},
        "author_association": "MEMBER",
    }


def test_approved_merge_requires_latest_review_of_actual_head(monkeypatch):
    pr, review = reviewed_pr(), approval()
    monkeypatch.setattr(
        "tools.deploy.release_trust.github_list",
        lambda repo, resource: [pr] if resource.startswith("commits/") else [review],
    )
    assert approved_merge("owner/repo", "a" * 40) == (44, "b" * 40)
    for change in (
        {"commit_id": "c" * 40},
        {"state": "DISMISSED"},
        {"state": "CHANGES_REQUESTED"},
        {"author_association": "CONTRIBUTOR"},
        {"user": {"login": "author"}},
    ):
        review.clear()
        review.update(approval() | change)
        with pytest.raises(ReleaseError, match="source-not-reviewed"):
            approved_merge("owner/repo", "a" * 40)


@pytest.mark.parametrize(
    "ref,event",
    [
        ("refs/heads/feature/x", "workflow_dispatch"),
        ("refs/heads/develop", "pull_request"),
        ("refs/heads/main", "push"),
    ],
)
def test_pr_or_arbitrary_ref_cannot_enter_trusted_path(monkeypatch, ref, event):
    for name, value in {
        "GITHUB_REPOSITORY": "owner/repo",
        "GITHUB_RUN_ID": "1",
        "GITHUB_RUN_ATTEMPT": "1",
        "GITHUB_SHA": "a" * 40,
        "GITHUB_EVENT_NAME": event,
        "GITHUB_REF": ref,
        "GITHUB_WORKFLOW_REF": "owner/repo/.github/workflows/release.yml@" + ref,
    }.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(
        "tools.deploy.release_trust.command",
        lambda args: b"" if "status" in args else b"a" * 40,
    )
    with pytest.raises(ReleaseError, match="untrusted-source"):
        provenance(trusted=True)


@pytest.mark.parametrize(
    "status,head",
    [(b" M Dockerfile.backend", b"a" * 40), (b"?? payload", b"a" * 40), (b"", b"b" * 40)],
)
def test_dirty_or_changed_checkout_cannot_claim_the_expected_source(monkeypatch, status, head):
    monkeypatch.setattr(
        "tools.deploy.release_trust.command", lambda args: status if "status" in args else head
    )
    with pytest.raises(ReleaseError, match="source-checkout-mismatch"):
        require_clean_source("a" * 40)


def test_develop_push_still_requires_independent_merge_review(monkeypatch):
    source = "a" * 40
    for key, value in dict(
        GITHUB_REPOSITORY="owner/repo",
        GITHUB_RUN_ID="1",
        GITHUB_RUN_ATTEMPT="1",
        GITHUB_SHA=source,
        GITHUB_EVENT_NAME="push",
        GITHUB_REF="refs/heads/develop",
        GITHUB_WORKFLOW_REF="owner/repo/.github/workflows/release.yml@refs/heads/develop",
    ).items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(
        "tools.deploy.release_trust.command",
        lambda args: b"" if "status" in args else source.encode(),
    )
    monkeypatch.setattr("tools.deploy.release_trust.github_list", lambda *_: [])
    with pytest.raises(ReleaseError, match="source-not-reviewed"):
        provenance(trusted=True)
    monkeypatch.setattr("tools.deploy.release_trust.approved_merge", lambda *_: (123, "b" * 40))
    assert provenance(trusted=True).pr_merge_sha == source
