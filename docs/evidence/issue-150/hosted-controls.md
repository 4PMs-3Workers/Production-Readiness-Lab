# B02 and B03 | GitHub controls on 22 December 2026

Historical checkpoint. See the [24 December update](integration-checkpoint.md#hosted-controls)
for merged ownership, changed environment rules and subsequent dispatches.

Read-only observations at approximately 07:57 UTC. These update the [12 December snapshot](publication-policy.json).
The public endpoints below describe live settings that can change. Keep this record tied to the listed refs.

## Merge controls

| Ref                                                                                                                | Evidence                                                                                                                                                                                                                       | Effective rules returned                                                                                       |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| [develop](https://github.com/4PMs-3Workers/Production-Readiness-Lab/tree/a5faa0f2e7e5b208901333902644543ec1030f5a) | [Explicit rule 24726339](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/rulesets/24726339), [effective rules](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/rules/branches/develop) | Strict required checks from GitHub Actions app 15368, both Required merge CI and Immutable candidate verified. |
| [main](https://github.com/4PMs-3Workers/Production-Readiness-Lab/tree/0cdfd82a59d98762867e0adf2d4920c3157fe745)    | [Explicit rule 24492531](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/rulesets/24492531), [effective rules](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/rules/branches/main)    | No required-status-check rule in this response. Only README.md exists on the branch.                           |

Both active rulesets prevent deletion and non-fast-forward updates. Both require
a PR, one approval, code-owner review where applicable, stale review dismissal,
approval of the latest push and resolved review threads. Neither public ruleset
response exposed bypass actors. Classic protection reads returned HTTP 401 for
both branches. No conclusion about hidden exemptions follows from those reads.

**B02 remains unverified.** The develop tree had no CODEOWNERS file.
Track [#174](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/174) for ownership and [#175](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/175)
for the main workflow bootstrap. Both were open at inspection. The administrator
and independent maintainer should reconcile classic protection and bypass actors,
confirm both main producers before requiring those checks and complete the
[hosted matrix](../../tasks/ci-merge-gates.md). Do not infer hosted rejection
or approval behavior from successful producer jobs.

## Publishing controls

The default branch is develop. [release.yml](https://github.com/4PMs-3Workers/Production-Readiness-Lab/blob/a5faa0f2e7e5b208901333902644543ec1030f5a/.github/workflows/release.yml#L265-L269)
was [active](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/actions/workflows/release.yml), blob `5632f438d077b776bf0c7cb34b93e7b1617019e8`.
Publication requires workflow dispatch on develop and the
[release-publish environment](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/environments/release-publish).
Its [only allowed branch](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/environments/release-publish/deployment-branch-policies)
was develop. The sole reviewer was @ngynneyu, self-review was disabled
and administrators could not bypass the environment. A different authorized
operator must initiate a future approved dispatch if this reviewer is to approve it.

**B03 remains unverified.** The [dispatch listing](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/actions/workflows/release.yml/runs?event=workflow_dispatch)
and [release listing](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/releases) were empty. Git returned no release/*
branch or tag. Private registry contents and credentials were outside this check.
Obtain an approved freeze, trusted publication and [independent digest verification](operations-handover.md).
No settings, releases or deployments were changed.

## Integration check

The [push audit](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51004937801/job/157466748586)
on `15fe9e2` rejected parse5 8.0.1. Integrating [#176](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/176)
at `66a777146d3cf4fefd32785b95d925ec714f3a70` brought in parse5 8.1.1 and
entities 9.0.0. The lockfile matches develop. No exceptions changed.
This records repository contents only. Operational cleanup under #163 remains
outside the agreed release scope.

- `npm audit --package-lock-only` returned zero findings.
- `python -m pytest tests/backend/unit/test_session_cleanup.py tests/backend/unit/test_merge_gate.py -q --tb=short` passed 143 tests.
- `python -m alembic heads` returned only `20261212_1200_support`.
- All three [public template hashes](integration-combined.json) matched when recomputed with `tools.deploy.release_manifest.configuration`. The src tree remained `554e36ee7ae8d36e85cbd1f153d8eb21c8a51cc0`. These checks do not select a release identity or extend the [#149 verdict](slo-review.md).
