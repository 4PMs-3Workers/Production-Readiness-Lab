# Intake acceptance before freeze (B01)

## Combined regression evidence, 21 December 2026

**B01 remains blocked on independent acceptance.** The [combined record](integration-combined.json)
maps #159, #160, #161 and #162 to #166, #164, #170 and #165 respectively.
All four merges are ancestors of develop `214335b`. The [source job](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49828579322/job/153530117152)
checked out `f51721d` with parents `214335b` and `9352912`. Its tree matches
the PR head. Alembic reported one head, `20261212_1200_support`. All three
public profiles recomputed with `release_manifest.configuration` matched the
13 December hashes.

[Backend](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49828580251/job/153530257874) reported 3,361 passes and 7 deselections.
[Real API](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49828580251/job/153530258565) passed 144 desktop and 144 mobile cases,
including 10 intake cases per viewport, with zero retries or global errors.
Both required checks and seven push workflows passed. Publication was skipped.
These results apply only to the recorded revisions.

## Historical snapshot, 13 December 2026

**Blocked.** [The review](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/157#issuecomment-7668747322)
adds four checks to the existing #125 handoff. The [delivery record](integration-b01.json)
lists assignees, exact heads, merge checkouts, actual merge SHAs, verification
links and outstanding work. A null field means no accepted receipt was available.
Keep #125 closed. [Scope and owners](scope.md#intake-requirements-before-freeze)
and [final-target checks](acceptance.md#intake-follow-up-acceptance) must be
reconciled before B01 can close.

## Source selection

The review covered H `a731eecc7fba9897aafbb0442452026775a0ba21`, B
`b55495cb9fca50ac7f179dec926d2d7b6ea35711` and M
`65cdc85dc5bea21bd25f5e60ed07d0efce147a34`. Both
[merge CI](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49071878619/job/150958532882)
and [candidate verification](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49071878664/job/150947973822)
passed. The [NFR lab](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49071878619/job/150947168117)
ran 168 contract tests and one baseline plus three candidate runs. The seven
push workflows eventually succeeded. The [first rollback attempt](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49071875804/job/150947116801)
failed during stable smoke. The [same-source rerun](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49071875804/job/150952562008)
passed without identifying the failing substep. Publication was skipped. These
historical checks establish neither trusted publication nor the absence of an
external release. The [backend history](ci-followup.md) distinguishes load
lifecycle, cold submit and permission acceptance.

After that review [#165](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/165)
merged into develop as `dda9565`. Its tested merge and actual merge have
the same tree but different commit IDs. The changed frontend left the schema
at `20261212_1200_support`. All three public template hashes recomputed from Git
blobs match [the #158 record](integration-intake.json).

| Implementation                                                                                              | API evidence on that checkout only                                       | Remaining dependency                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#165](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49072311533/job/150949174776) | `d7d150e` on `b55495c`, 138 desktop + 138 mobile, including 6 + 6 intake | Verify session cleanup again after the remaining merges.                                                                                                |
| [#164](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49086817429/job/150994130089) | `45c8f4a` on `dda9565`, 140 + 140, including 8 + 8 intake                | Tested head `3f97b21`. Later `73fe515` includes #165 and differs from that checkout only in its evidence README. Require its own fresh verdict.         |
| [#166](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49077862310/job/150965954506) | `aa11731` on `b55495c`, 137 + 137, including 5 + 5 intake                | Integrate with #164 and #165. Retain [the rollover review](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/166#issuecomment-7669185478). |
| [#161](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/161)                                | No implementation or accepted merge found                                | Require the ADMIN cursor regression and independent review. #114 covers a different list.                                                               |

## Local integration and conflict resolution

On #157, [7ebedfc](https://github.com/4PMs-3Workers/Production-Readiness-Lab/commit/7ebedfce39a55558a4ea359154a0e732e70d27a1)
integrated the merged #165 session cases and the rollover-safe booking fixture.
The subsequent [a22d11d](https://github.com/4PMs-3Workers/Production-Readiness-Lab/commit/a22d11d5e1aff89c3d644c529d2942143ff9a7c3)
adds the isolated first-submit regression. Application files match `dda9565`.
No pending business PR was imported into the release branch.

An isolated local rehearsal combined `a22d11d` with #164 `3f97b21` and #166
`c6f5684`. It excludes #161. The following resolutions are for the delivery owners
when refreshing their PRs against the actual merged source.

- In `ChooseTime`, parse current slot metadata and retain the single 409
  assignment refresh, explicit review and transient-error retry. Keep #165's
  session-scoped cleanup. Supply valid slot metadata even for empty or late
  test responses and assert successful empty-state recovery.
- Keep both API scenario groups, all helper imports, lost-receipt and logout
  cases. Use one rollover-safe day for both v4 and v5 reads. Check 409 → 200,
  no booking effects during recovery and one linked booking with the new advisor.
- Retain immediate and delayed booking races, same-key replay, slow/failed login
  restoration and both focus privacy assertions. Scope the correctness marker
  to the relevant tests so that the rollback/unknown-commit case and cold
  runtime app still run with original deadlines. Keep both permission cases.

## Verification

Windows, Python 3.12.14, MySQL 8.4.11 on isolated loopback fixtures, Node
24.18.0 and npm 12.2.0. Browser runs used an API-mode production build, real
MySQL, one worker and zero retries. Only the selected intake spec ran in the
browser checks. The local launcher selected its browser wrapper and deselected
two unrelated Python harness cases.

```sh
npm --workspace src/frontend run test -- support-intake.test.tsx api-session.test.tsx logout-confirmation.test.tsx staff-profile.test.tsx
npm --workspace src/frontend run typecheck
npm --workspace src/frontend run lint
npm --workspace src/frontend run build
npm --workspace src/frontend run test:e2e:api -- support-intake.spec.ts
python -m pytest tests/backend/integration/test_support_intake.py -q --require-mysql
```

On #157, 93 frontend tests, typecheck, lint, build, six desktop and six
mobile scenarios, and 19 intake tests passed. Black, Ruff and Pyright passed.
The separate preview added `support-slots.test.ts` to Vitest and
`tests/backend/integration/test_support_timeouts.py` and
`tests/backend/unit/test_support_contract.py` to pytest. It passed 120 frontend
and 47 backend tests, typecheck and build. Counts overlap with #157. All
backend selections had zero skips. The [record](integration-b01.json) retains
each local Git tree and its separate browser result.

The first two preview runs each passed eight cases and failed one per viewport.
First the student could not find the supplement action. After adding status
checks, the ADMIN purpose picker was unavailable. The status text also occurs
in history and can match a previous version. The final preview awaited the
actual resubmission response (200, version 3) and the current detail status
before switching actors. It passed **9 desktop and 9 mobile** with zero global
errors. The three trees differ only in the API spec. No deadline changed.
The coordinator retained the local preview diff against `a22d11d` with SHA-256
`82c9ce3463029c3b718f23a465b06720a19ea5ad655053d58da4dfee72d33056`.
This rehearsal did not change either open PR or verify #161.

## Before clearing B01

For any newer revision, @nhungnt795 must check the exact head, base and
merge checkout against [current checks](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/157/checks), including
push suites, merge CI, immutable candidate verification and applicable NFR.
Record the approved source separately from the regression checkout.

Independent QA/business must record E9 and E10 on the approved target, including
T01–T14 and the [OTHER cutover](../../tasks/support-intake-runbook.md).
Retain source, digests, configuration, target, executor, time, command, expected
and actual effects, corrections, cleanup and independent decision. No local
preview supplies a final-source receipt, production evidence or release approval.
