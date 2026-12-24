# Integration and publication evidence for #150

**24 December 2026, 13:01–13:05 UTC · NO-GO.** The integrated source,
published images and [accepted SLO measurement](slo-review.md) have different
identities. [The ledger](integration-dec24.json) records exact SHAs, template
hashes, workflow artifact checksums and published references. The [decision](decision.json)
keeps the final release unselected.

## Source and CI

| Revision                                                                                      | Source and verification                                                                                                                                                                                                                                                                                                                                                                                                                                             | Limit                                                                                                                                 |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| #157 before the update                                                                        | [Preflight](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51253422233/job/158318039136) checked `027543329713d85fbcec2c1b65c8dbc29648c82e` with parents `a5faa0f` and `5984b19`. [Merge CI](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51253422233/job/158347895091) and [candidate verification](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51253422299/job/158320840776) passed. | Historical evidence for the older base.                                                                                               |
| [#197](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/197)                    | [Preflight](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51577513536/job/159411089890) checked `4dae0a64c5e40425ad55c3914028d397b7f1307a` with parents `1872f58` and `9158458`. [Merge CI](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51577513536/job/159440817075) and [candidate verification](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51577513485/job/159412842178) passed. | Same tree as actual develop merge `cc88ac3`. The elapsed-status UI changed after publication.                                         |
| [#157 integration](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/157/checks) | `406cb7f` joins `5984b19` and `cc88ac3`. Application, tools, dependency lock and workflows match develop.                                                                                                                                                                                                                                                                                                                                                           | Verify both required contexts and applicable suites on the latest PR head, fetched base and merge checkout after the evidence update. |

The release contract on `cc88ac3` pins schema `20261212_1200_support`.
For local, HTTPS and HTTPS with observability, materialize each listed file
with `git show cc88ac3:<path>` to preserve Git bytes. Recompute
`tools.deploy.release_manifest.configuration(overlay, observability, root)`
and `schema_revision(root)`. The [template hashes](integration-dec24.json)
cover public inputs only. Both dispatches used HTTPS without observability.
The proposed [operational profile](operations-handover.md#runtime-and-resource-budget)
includes observability and remains unapproved.

## Hosted controls

Read-only checks used the rules, CODEOWNERS, branch, environment, workflow,
deployment and artifact endpoints of `4PMs-3Workers/Production-Readiness-Lab`.

- [Develop](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/rules/branches/develop)
  is the default. It requires both named checks strictly. [#174](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/174)
  added [ownership](../../../.github/CODEOWNERS), including tests and
  `pyproject.toml`. GitHub reported zero ownership syntax errors.
- [Main](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/rules/branches/main)
  still had no required status check rule. The main workflow reads for
  `merge-ci.yml` and `release.yml` returned 404. [#175](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/175)
  remained open. Both refs required one approval and code-owner review.
  Classic protection returned 404 and the visible ruleset responses omitted
  bypass actors. Effective exemptions remain unverified.
- The [release-publish](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/environments/release-publish)
  and [staging](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab/environments/staging)
  responses listed only a develop branch policy and disallowed admin bypass.
  The required-reviewer rule seen for publication on [22 December](hosted-controls.md)
  was absent from the current response. No self-review setting could be
  confirmed. The repository administrator must reconcile these observations
  with the [staging requirements](../../tasks/staging-cd.md) and demonstrate
  independent approval and the [hosted gate cases](../../tasks/ci-merge-gates.md)
  before relying on them. No settings were changed.

## Publication and staging

Both trusted-workflow dispatches used `1872f58`, the merge of [#187](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/187).
The [workflow](../../../.github/workflows/release.yml) was active. No release branch,
tag or GitHub Release appeared in the corresponding listings. The registry
references below came from the publisher's artifacts.

| Run                                                                                               | Observed result                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Remaining evidence                                                                                                  |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| [51537392690](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51537392690) | [First publish failed](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51537392690/job/159305136709). [Attempt 2 published](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51537392690/job/159340571213) with bootstrap enabled. Staging was skipped.                                                                                                                                                                         | Confirm bootstrap approval, retained bytes and recovery rehearsal before accepting a stable baseline.               |
| [51560352351](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51560352351) | [Published](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51560352351/job/159384700930) with the first reference as declared previous stable. Staging failed on [attempt 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51560352351/job/159386059729) and [attempt 2](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/51560352351/job/159431609942). The published artifact belongs to attempt 1. | The action returned `staging-operation-failed` twice. Root cause, active version and recovery state remain unknown. |

To check the four archives, compare each downloaded ZIP SHA-256 to
`gh api repos/4PMs-3Workers/Production-Readiness-Lab/actions/artifacts/<id>`.
Parse `source.json`, `candidate.json` and both proof files using the
[release contract](../../../tools/deploy/release_manifest.py). Verify provenance,
attempt, PR head, merged source, configuration and schema. Call
`require_compatible` and require each proof to match its spec. Validate each
`reference.txt` and compare the second spec's predecessor to the first reference.
All four ZIPs matched and both proof pairs passed. API and worker share the
backend digest within each publication. Each publisher's release test step
passed four cases.

This review read the publication receipts. The [independent registry pull](operations-handover.md#independent-consumer-receipt)
remains outstanding. Before retrying, the authorized operator should reconcile
the [staging journal and rollout status](../../tasks/staging-cd.md), actual service
digests, gateway readiness and worker progress. A failed operation may already
have recovered. No deployment, retry or rollback was performed for this review.

## Local checks

Run from the repository root against the integrated tree before the documentation
update. The Python environment used Windows. The frontend ran with Node 24.19.0
and npm 12.2.0.

```powershell
.venv/Scripts/python.exe -m pytest tests/backend/unit/test_merge_gate.py tests/backend/unit/test_release_staging.py tests/backend/unit/test_release_trust.py tests/backend/unit/test_staging_layout.py tests/backend/unit/test_staging_resources.py tests/backend/unit/test_staff_appointment_schemas.py tests/backend/unit/test_support_contract.py tests/slo -q -rs --tb=short
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm --workspace src/frontend run test -- appointment-status-label staff-appointments api-appointments login-role-redirect logout-confirmation support-intake staff-unavailability routing --maxWorkers=2
```

Python passed 282 cases and skipped three POSIX-only permission tests on
Windows. Frontend passed 161 tests in 11 files. These focused results supplement
the [role matrix](acceptance.md#integrated-role-checks). They do not supply
independent target acceptance or transfer the #149 result from `dda9565`.
