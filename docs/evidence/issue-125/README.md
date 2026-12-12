# BIZ-04 · Local verification and review handoff

Refs #125 · 12 December 2026 · [Contract](../../tasks/support-intake.md) · [Acceptance matrix](../../tasks/support-intake-acceptance.md) · [Walkthrough](../../tasks/support-intake-runbook.md) · [Machine-readable results](verification.json)

## PR #158 review follow-up · 12 December 2026

Refs #125. Local Windows lab, Python 3.12, Node 24, MySQL 8.4.11. Source before review fixes was `2cfb3ae`, target `261c133`, previous GitHub merge `603a243`. Backend tree `ca4c7289d90c00df7a2209f63f0d562ecf510cd3` was identical on that merge and during rehearsal. Updated support UI blob `22e1b292bab0cc78ea7cd436ba0524af2697fd67`. The new merge requires its own checks.

- `pytest tests/backend/unit/test_rollout_cli_transition.py` passed 3/3 with an independent two-POST assertion after crash/resume.
- The production API build with the original UI failed the desktop reload test. Playwright forwarded the POST to the real API, saw success and discarded the response. Resubmitting after reload produced two MySQL requests, two create audits and duplicate notices. The account-switch control passed.
- After the fix, `vitest run --config vitest.config.ts support-intake` passed 7/7 and `playwright test --config playwright.api.config.ts support-intake` passed 8/8 across desktop and mobile, no skips. The harness compared the exact recipient multiset against both active, non-deleted admins. One request, one creation audit, one notice each, same key and receipt ID. Another account used a different key and ID. Neither input was written to browser storage. Recovery requires the original tab, session and retained session storage.

### Isolated cutover rehearsal

A local pytest probe used the fictional legacy OTHER fixture from `test_legacy_other_replay_proposal_and_direct_cutover[False]`. The fixture was prepared by downgrading an empty intake schema to `20261211_1200_faculty_routing` with legacy data present. The deployment exercise began on a fresh MySQL instance restored from that routing snapshot. No shared database or external deployment was involved.

1. Create isolated MySQL instances using `10-identities.sh`. Restore a second copy of the pre-migration logical dump and compare revision and inventory. Dumps used `mysqldump --single-transaction --hex-blob --set-gtid-purged=OFF --no-tablespaces` with writers stopped.
2. Run `python -m app.deploy migrate` as the migration identity, `bash /opt/prl/apply-grants.sh` inside MySQL, then `python -m app.deploy schema` as runtime. Verified `20261212_1200_support`. Before and after, one OTHER appointment each was COMPLETED, CANCELLED, UPCOMING and CHANGE_PENDING. Compared ordered IDs, lifecycle, start, duration, purpose and creation key/hash, two audits, four notices, two purposes, one proposal and the quota setting. All selected values matched.
3. Submit via ASGI using the restricted runtime connection. Both ADMIN inboxes returned the linked notice with a null appointment. Run `python -m app.worker --once` against the same schema. The worker is a proposal scanner. The inbox API reads these notices. The deployment rollback command returned nonzero and the revision and inventory stayed unchanged.
4. Restore the post-intake dump into a fresh instance, reapply grants and verify schema. The first local probe incorrectly expected HTTP 201 on replay and failed on HTTP 200. The corrected probe distinguishes creation (201) and replay (200), compares the receipt, checks both inboxes and runs the worker again. The corrected rehearsal passed in 117.92 seconds with one request and unchanged inventory after replay.

This is a functional lab exercise with clean snapshots. Production cutover, reconciliation of writes after a backup, and independent acceptance remain outstanding.

## Source and environment

The branch incorporates develop `5a5f39d3cad3a29db640514c0405385712cf5de9`, the #156 walkthrough merge. It retains the shared bell merged by #153 at `05b7c6fe8ae343d282dd82c19922980df1f193f2`. The initial #154 handoff was `9cb5c60724266c9c6cf1a8f43c13b5e146ab6bfe`.

The bulk backend run used runtime source `1d30fbbd196b0b2c85a6e5c4eb7e28b770fe9302` on Linux with Python 3.11.18. Later checks used the original-key fix at `51334974ca246030810788bb77d2c6ca2b6d21ef`. Its application delta consists of `app/api/support.py` and `app/services/support.py`. Test-only changes include stronger OTHER coverage, updated navigation assertions and atomic diagnostic records. The final handoff manifest records the six-commit review history and verifies that reorganizing commits preserves the complete file tree.

MySQL 8.4.11 used disposable UUID schemas and `--require-mysql`. Schema head is `20261212_1200_support`, following `20261211_1200_faculty_routing`. Targeted backend checks used Python 3.12.14 on Windows. Frontend checks used Node 24.19.0, npm 12.2.0, locked dependencies, production Next.js builds and Chromium. The mobile regression used a detached checkout with test-only ports 3102/8102 and a linked dependency root. The primary checkout used ports 3101/8101.

## Results

| Check                                                                       | Observed result                                                                                                                                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bulk backend, load-contract and SLO-contract selection with `-m "not load"` | 3183 passed, 5 failed, 0 errors, 0 skipped. The initial full run was not green.                                                                                           |
| Complete files rerun after diagnosis                                        | 56 passed, including all five initial failures. Original deadlines and assertions were retained.                                                                          |
| Newly merged #156 walkthrough                                               | 1 passed against the combined runtime. This is an author-run rehearsal.                                                                                                   |
| Original-key fix regression                                                 | 93 selected unit tests and 51 MySQL tests passed. Both booking orders with the same uppercase UUID header now reject a conflicting intent without new effects.            |
| Frontend unit suite                                                         | 693 passed in 57 files after the locked npm 12.2.0 installation.                                                                                                          |
| Frontend mock E2E                                                           | 124 passed.                                                                                                                                                               |
| Real API E2E                                                                | 268 distinct cases covered across initial runs and full-file reruns, including four intake cases after the key fix. Initial failed summaries are retained in `frontend/`. |
| Formatting, lint, typecheck, API production build                           | Passed. Generated OpenAPI matched the tracked file after line-ending normalization. Gateway verification covered 68 business operations.                                  |

Four initial backend HTTP checks returned 503 during the long run and passed when their complete files were rerun with unchanged budgets. The native pool-diagnostic failure exposed interleaved stdout records. The test harness now emits a complete JSON line with one write. Deterministic framing tests and the native Linux diagnostic passed.

Initial API E2E failures comprised outdated menu/bell expectations and four 45-second routing timeouts. The navigation suite now includes the support destinations, personal ADMIN bell and keyboard order. It passed as part of the 28-case navigation/intake rerun. All six routing cases passed in a separate run with the same timeout.

The final key-scope check exposed a separate defect in intake normalization. Ordinary appointment keys are opaque text. Intake now preserves the original header text when recording and checking the shared appointment namespace. Two regression cases failed before this fix and passed afterward.

## Coverage of BIZ-04

| Matrix        | Evidence                                                                                                                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T01, T03, T07 | Independent clients, clarification/resubmission, two-admin stale writes, two booking keys, exact replay, changed payload and original-text key scope.                                                                                                |
| T02, T13      | Fresh migration and populated predecessor inventory containing historical and upcoming OTHER rows, a pending proposal, audit and inbox records. Eligible legacy acceptance passes. Revoked scope refuses acceptance and retains pending state.       |
| T04–T06       | Wrong owner and assignment, reassignment and closure, revoked admin, CSRF, signed cursor scope, rate limits, Unicode normalization, unrelated policy revision and an eligible profile move.                                                          |
| T07–T09       | Independent MySQL sessions, barriers and third-connection observation of actual lock waits in both race orders. Failures after flush and commit, dropped HTTP response, direct effect counts, quota, conflicts, adjacency and appointment lifecycle. |
| T10–T12       | Independent ADMIN inboxes, stable read timestamp, personal badge, late session responses, stale review, uncertain retry and same-session focus verification. Real API flows cover desktop and 320/390 px.                                            |
| T14           | Deterministic opt-in examples in two faculties, verified ownership, repeated initialization and reset, mismatched receipt refusal, core-only counters and ordinary manually submitted intake activity.                                               |

[Desktop triage](screenshots/desktop-triage.png), [desktop booking](screenshots/desktop-booked.png), [mobile triage](screenshots/mobile-triage.png) and [mobile booking](screenshots/mobile-booked.png) contain fictional data.

## Commands and release boundary

The bulk selection was `python -m pytest tests/backend tests/load tests/slo -m "not load" --require-mysql`, partitioned into isolated file groups and a sequential group. Unit tests ran afterward. The final key check used `test_support_intake.py`, `test_booking_service.py`, `test_booking_concurrency.py` and `test_booking_failures.py`. Exact report counts and source revisions are preserved in `verification.json`.

Frontend checks used locked `npm ci`, formatting, lint, TypeScript, Vitest and Next.js build commands. API browser tests used `playwright.api.config.ts`, and mock tests used `playwright.config.ts`. Full-file reruns cover navigation, routing and the current intake workflow. Visual badge tests retain the existing controlled unread-count override. The intake business flow uses real API responses and MySQL.

Release, rollout, recovery and off-host acceptance reached missing-prerequisite failures in the separate lab container. Required Docker/OCI/encryption tools and attested release inputs were unavailable. These rehearsals remain unverified. Automatic approval review rejected a separate frontend container with the reason “blocked by policy”, so frontend verification used Windows. A native diagnostic on Windows also cannot collect graceful-shutdown records from a forcibly terminated process. Its Linux counterpart passed.

D1–D7 are approved. Implementation and local checks are delivered for review. Remote CI, independent acceptance, review and merge remain pending. No push, remote PR, comment, deployment or issue closure was performed by this task. Lab results provide functional evidence and do not establish deployed SLOs. Validate the complete D5 inventory and release prerequisites before any authorized cutover.

## CI follow-up

The first remote Backend models run stopped at Black before tests began. The [formatting correction](ci-format-followup.md) records the exact failure, local reproduction and successful full formatting checks. Earlier local Ruff formatting checks did not cover Black's separate gate.

The subsequent PR backend run exposed two correctness-test budget assumptions. The [budget correction](ci-budget-followup.md) records controlled red/green reproductions, the 104-case related run and the unchanged production/deadline settings.

The next merged CI run exposed cold-route and send-timing assumptions in the VT-070 response-deadline unit tests. The [response-deadline correction](ci-vt070-followup.md) records exact CI failures, controlled cold-route reproduction, final family results and a deadline-disarm mutation check.
