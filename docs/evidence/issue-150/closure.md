# Issue #150 | Release decision and handover

**24 December 2026 · assessment v8 · technical NO-GO · unsigned.**
@nhungnt795 coordinates [#150](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/150).
No release version, exception, scope change, deployment approval or handover has been recorded.
Keep [#157](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/157) in draft.
[decision.json](decision.json) tracks each blocker, ticket and accountable role.

## 24 December update

The [source and publication check](integration-checkpoint.md) and
[identity record](integration-dec24.json) cover develop through #197.
Two published references exist for #187. Staging failed twice. Confirm host
state and the approval policy before another deployment. No final source,
independent retrieval or rollback baseline has been approved. The fields
below are reserved for the selected release. B01–B11 remain open.

## 22 December update

The [PR review](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/157#pullrequestreview-6455329457)
confirmed [merge CI](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50763906640)
and [candidate verification](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50763906659)
passed for head `45becd4`, base `b9e71fb` and checkout `8f726d3`. Publication was skipped.
The PR returned to draft. [#149 closed for the measured campaign](slo-review.md).
B05 still needs evidence for the final source. All eleven blockers remain unresolved.

## Historical verification on 21 December 2026 (assessment v5)

| Identity               | Observation                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| develop / main         | `214335b48b507708d7914c1f489461e826fcbafa` / `0cdfd82a59d98762867e0adf2d4920c3157fe745`                                                                                                                                                                                                                                                                           |
| Tested PR head         | `3e96170819c5234359f46b47938c070183e8b5c7`                                                                                                                                                                                                                                                                                                                        |
| GitHub merge checkout  | `8741e881b3b08b03c3001ab9c603c5a84d83d3af` with develop and tested head as parents                                                                                                                                                                                                                                                                                |
| Common Git tree        | `d4b8686e44492d8ff26653626917d20945a277b2`                                                                                                                                                                                                                                                                                                                        |
| Schema / configuration | `20261212_1200_support`. [Three public template identities](integration-combined.json) remain separate from effective runtime settings.                                                                                                                                                                                                                           |
| Publication            | No release branch or tag returned by the lookup below. [Candidate verification](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717973821/job/156507135007) passed. [Publish](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717973821/job/156507137038) was skipped. External publication remains unverified. |

Local verification used Node 24.19.0 and Vitest 5.0.4. Both suites passed
(44 tests total), including [#114](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/114)
deleting the only row on page two and returning to page one with 20 visible rows.
The earlier intake invocation without the workspace configuration failed to
resolve the frontend alias before collecting tests. The corrected invocation follows.

```sh
git ls-remote origin refs/heads/main refs/heads/develop 'refs/heads/release/*' 'refs/tags/*'
git fetch origin refs/pull/157/merge
git log -1 --format="%H %T %P" FETCH_HEAD
git rev-parse 'HEAD^{tree}'
node node_modules/vitest/vitest.mjs run --config src/frontend/vitest.config.ts tests/frontend/components/staff-unavailability.test.tsx tests/frontend/components/support-intake.test.tsx
```

The [first push recovery run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717969011/job/156503407224)
failed building application images before MySQL startup. The
[same-head retry](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717969011/job/156504195989)
and [merge recovery](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717973795/job/156503568189)
passed. Root cause remains unknown. After the Vite update, both
[push](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717969045/job/156503406806)
and [merge](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717973795/job/156503567968)
dependency checks passed. [Off-host recovery](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717973795/job/156503568151)
and [NFR HTTP lab](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717973795/job/156503568800)
also passed. [Full CI](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/50717973795)
was incomplete at review. Recheck both required contexts on the exact latest revision.

## Outstanding evidence by owner

| ID  | Owner                                       | Receipt needed before clearance                                                                                                                                                                                                                                                             |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B01 | QA/business and intake owners               | Complete [all role rows and E9/E10](acceptance.md) on the frozen target, including #114, routing, retries, T01–T14 and OTHER cutover. Retain the [combined regression record](integration-combined.json).                                                                                   |
| B02 | @ngynneyu and administrator                 | Complete the [remaining main, bypass and approval checks](integration-checkpoint.md#hosted-controls). Complete [hosted verification](../../tasks/evidence/issue-148/verification.md).                                                                                                       |
| B03 | Release maintainer and independent consumer | Use the [publication and staging history](integration-checkpoint.md#publication-and-staging), freeze identity below, supply both required CI links and [trusted publication](../../tasks/immutable-releases.md). Have a second operator retrieve by digest and compare manifest and images. |
| B04 | Independent teammate                        | Execute [I1/I2](../../tasks/demo-walkthrough/independent-checklist.md) on a fresh permitted target. Record worker progress, reset, subsequent booking, cleanup and errors.                                                                                                                  |
| B05 | @Duyhai2005 and QA                          | Preserve [#149 acceptance for dda9565](slo-review.md). Verify final identity and supply a complete approved 168-hour measurement for the later candidate.                                                                                                                                   |
| B06 | @ngoohung and QA                            | Attach [#53 workload](../../tasks/reproducible-booking-load.md) report, consistency checks and cleanup on the declared target.                                                                                                                                                              |
| B07 | @Duyhai2005 and operations                  | Attach [#54](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/54) drill receipts from authorized disposable infrastructure. Include alert delivery, restoration, data checks, measured RPO/RTO and cleanup.                                                                 |
| B08 | Performance reviewer                        | Compare [#140 export lab](../../tasks/nfr-03-export-load.md) source, limits and profile to the candidate. Record applicability and any reruns.                                                                                                                                              |
| B09 | Operations maintainers                      | Complete [runtime handover](operations-handover.md) with process counts, CPU/memory, total DB connections, access test, paging contact, backup schedule, store, retention and verified key custody.                                                                                         |
| B10 | Release and recovery maintainers            | Link original stable artifacts, compatibility and [rollback rehearsal](../../tasks/serialized-release-rollback.md), or explicit dated bootstrap approval and recovery baseline.                                                                                                             |
| B11 | Coordinator and reviewers                   | Record decisions and receipt below after reconciling B01–B10. Obtain final review and merge evidence.                                                                                                                                                                                       |

On a shared target complete workload and drills, clean up and recheck identity and
telemetry before the approved SLO window. Attribute separate targets individually.

## Release record to complete

Copy this section for each decision. Preserve failed attempts and earlier decisions.
Use redacted references only. Keep private logs, credentials and session data outside Git.

| Field                                                                                   | Value         |
| --------------------------------------------------------------------------------------- | ------------- |
| Version, scope, freeze owner and UTC approval                                           | Pending       |
| Source, release branch, main relationship, tag and actual merge SHA                     | Pending       |
| Required merge CI and Immutable candidate verified URLs for this identity               | Pending       |
| Publisher run, manifest reference and digest, frontend digest, shared API/worker digest | Pending       |
| Independent consumer, retrieval command, comparison and UTC receipt                     | Pending       |
| Target ID, schema, public profile hash and runtime attestation                          | Pending       |
| Gateway smoke, worker progress, rollback or bootstrap evidence                          | Pending       |
| Exceptions, impact, owner, approver, expiry and follow-up                               | None recorded |

For each result append a row with the same release identity and update the matching
blocker in [decision.json](decision.json) after review.

| ID / scenario | Executor / UTC | Target and command | Expected / actual | Redacted evidence | Correction, rerun and cleanup | Independent reviewer / verdict |
| ------------- | -------------- | ------------------ | ----------------- | ----------------- | ----------------------------- | ------------------------------ |
| Pending       | —              | —                  | —                 | —                 | —                             | —                              |

| Decision role                      | Person  | Version and UTC | GO or NO-GO / rationale | Signed reference |
| ---------------------------------- | ------- | --------------- | ----------------------- | ---------------- |
| Release coordinator                | Pending | —               | Unsigned                | —                |
| QA/business                        | Pending | —               | Unsigned                | —                |
| Independent operations maintainers | Pending | —               | Unsigned                | —                |

**Handover pending.** Record delivering and receiving maintainers, UTC, version,
accepted runbooks, access verification, open risks, escalation route and acknowledgement.
Close only after accountable GO, completed handover and reviewed merge. A NO-GO
decision leaves the issue open with owners and follow-up evidence.
