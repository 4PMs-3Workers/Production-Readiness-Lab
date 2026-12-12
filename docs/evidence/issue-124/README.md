# BIZ-03 faculty and specialty routing acceptance

The [rollout review follow-up](rollout-review-followup.md) covers the actual-base
CLI transition, explicit ADMIN preparation checkpoint and guarded recovery added
after the initial acceptance below.
The [assignment history follow-up](assignment-history-review.md) covers active-only
staff form limits, retained history and reassignment across the form/API/database.

Observed locally on 11 December 2026 against the current source identified in
[verification.json](verification.json). The integration predecessor is develop
`1e7b5cf787aa592f435261b2ddfe3918104a28c4`, schema
`20261127_1200_quota_acct_merge`; the candidate has one Alembic head,
`20261211_1200_faculty_routing`. Historical report SHAs are not this acceptance run.

The [approved policy and HTTP/backfill contract](../../tasks/faculty-specialty-routing.md)
records the accountable user's decisions before implementation. All five purposes
require explicit same-faculty/major/purpose scope. No school-wide or cross-faculty
exception was approved. Staff may have multiple faculty memberships; a student has
one verified major/faculty pair. Legacy text never grants eligibility.

## Traceability and actual assertions

The linked tests passed in the isolated runs recorded below. Parameterized thesis
and career cases are separate executions, not inferred from one generic purpose.

| Phase / requirement                                         | Executed evidence and persisted-state assertions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1: decisions, cardinality, ownership, privacy, reassignment | [Approved contract](../../tasks/faculty-specialty-routing.md), generated [OpenAPI](../../api/openapi.yaml), [schema/privacy contract tests](../../../tests/backend/unit/test_catalog_schemas.py) and [OpenAPI checks](../../../tests/backend/unit/test_openapi_export.py). Public staff rows have exactly six reviewed fields and no email.                                                                                                                                                                                                                                                             |
| 2: fresh and real develop upgrade                           | [Migration tests](../../../tests/backend/integration/test_routing_migration.py) compare every `SHOW CREATE TABLE` after fresh installation and exact predecessor upgrade; repeat upgrade is a no-op. Quota **7**, deleted accounts, original legacy values and existing appointment history survive; old snapshots remain SQL NULL.                                                                                                                                                                                                                                                                     |
| 2: FK/unique/stable ID and reviewed mapping                 | The same MySQL suite rejects duplicate catalog/profile/membership/scope keys, orphan references, wrong-faculty majors and scopes without membership/staff-purpose parents. NULL, unknown, ambiguous and unique-but-unreviewed legacy values are counted without assigning IDs. Explicit reviewed mapping is atomic/idempotent; stale text or conflicting pairs refuse the batch.                                                                                                                                                                                                                        |
| 2: interrupted DDL/backfill and recovery                    | Injected MySQL DDL interruption retains the predecessor stamp and refuses blind resume. Injected backfill audit failure rolls back the whole batch and revision; retry applies both reviewed profiles once, then replays without duplicate audit. Populated routing, nonzero revision or booking evidence prevent destructive downgrade. See the operator recovery procedure in the contract.                                                                                                                                                                                                           |
| 3: thesis and career independently                          | [Shared-policy matrix](../../../tests/backend/integration/test_routing_policy.py): correct faculty/major/purpose permits slots, booking and proposal acceptance; wrong major, other faculty, wrong purpose, missing profile, revoked membership and revoked scope deny listing/direct slots/new booking/pending acceptance. Refused decisions preserve appointment interval/status/snapshot, pending proposal and audit/notification counts.                                                                                                                                                            |
| 3: active account/catalog and no fallback                   | [Catalog API tests](../../../tests/backend/integration/test_catalog_endpoints.py), [availability tests](../../../tests/backend/integration/test_availability_service.py), shared-policy matrix and [Admin tests](../../../tests/backend/integration/test_admin_routing.py) cover stopped/inactive staff/purpose, missing profile, and dormant faculty/major/purpose scopes. Retaining a dormant grant does not reactivate eligibility; new/reactivated grants need active catalog records. ACADEMIC_ADVISOR, GENERAL_ADVICE and OTHER each fail without their explicit scope and succeed when restored. |
| 3: authorization/version/audit                              | [Admin MySQL tests](../../../tests/backend/integration/test_admin_routing.py) use real sessions and CSRF. Anonymous, wrong-role, revoked-session, malformed-field, wrong-role target and stale-revision writes refuse. Valid multi-unit writes persist; no-op/stale/invalid operations add no audit. Normalized assignments guard account role conversion. Self endpoints have no assignment write method and cannot disclose another account.                                                                                                                                                          |
| 3: concurrent changes                                       | [InnoDB barrier tests](../../../tests/backend/integration/test_routing_concurrency.py) run both lock acquisition orders for Admin revocation versus booking and versus proposal acceptance. The losing transaction cannot cross the held policy fence. Admin-first denies without a new booking/change; consultation-first commits the prior valid decision before revocation.                                                                                                                                                                                                                          |
| 3: history, quota and transaction regressions               | [Booking](../../../tests/backend/integration/test_booking_service.py), [proposal](../../../tests/backend/integration/test_change_proposals.py), migration and core reset suites retain quota/configuration, half-open intervals, saved duration, immutable idempotent replay, deadline and atomic audit/notices. A revoked pending proposal stays pending after refusal; decline remains available. Original booking routing evidence is never replaced by later acceptance evidence.                                                                                                                   |
| 4: Admin edits and managed profiles                         | [Admin component test](../../../tests/frontend/components/admin-routing.test.tsx) blocks stale writes until reload; [routing service tests](../../../tests/frontend/unit/routing-services.test.ts) validate strict DTOs, incomplete profiles, self identity and definitive booking rejections. [Staff profile component regressions](../../../tests/frontend/components/staff-profile.test.tsx) exercise bootstrap/retry, role denial, account switch, expiry and late responses. Managed data is read-only.                                                                                            |
| 4: real cross-role UI and compact navigation                | [Real API E2E](../../../tests/frontend/api-e2e/routing.spec.ts), desktop and mobile: ADMIN creates stable faculty/major records, assigns a student and a staff member in two faculties, reloads persisted data; STAFF sees its managed profile. At 1280/320/390px the menu opens by keyboard, Escape restores focus, labels are usable and document width does not overflow. Existing navigation destinations retain their order.                                                                                                                                                                       |
| 5: integrated thesis/career transitions                     | The same E2E independently drives each student wizard through eligible choices, slots, booking, STAFF proposal and STUDENT acceptance, then a new pending proposal and ADMIN scope revocation. Acceptance returns 409 and leaves DB snapshot, original interval, pending state and audit/notices unchanged; listing becomes empty and a forged direct booking is denied. The test reads actual persisted state through the owned harness, not intercepted browser responses.                                                                                                                            |
| 5: optional fictional demo, two faculties/multiple majors   | [Routing demo tests](../../../tests/backend/integration/test_routing_demo.py) independently demonstrate thesis/career across CS, DS and CHEMISTRY with other-faculty/wrong-major/wrong-purpose denials. The separately registered routing component is deterministic, insert-only and idempotent; edited configuration is never overwritten and invalidates a reset preview. Reset retains normalized configuration, revision, component receipt and quota.                                                                                                                                             |
| 5: core demo independence                                   | [Core reset apply](../../../tests/backend/integration/test_demo_reset_apply.py) and [real auth/booking smoke](../../../tests/backend/integration/test_demo_reset_smoke.py) run with the default core owner manifest, without the optional routing component. After reset, ordinary ADMIN API configuration permits normal booking/replay. Core `dataset.json` and `scenarios.json` are byte-identical to the integration predecessor. See the [optional walkthrough](../../tasks/demo-routing.md).                                                                                                      |

## Reproducible checks and result boundaries

The machine-readable result file records individual, sometimes overlapping suites;
their counts must not be summed as unique tests. MySQL runs used owned, random-name
Docker MySQL **8.4.11** databases on loopback with `--require-mysql`; no routing
prerequisite was skipped. Fixtures, containers and networks were cleaned only after
ownership verification. There was no shared or production data mutation.

Commands used the repository's pinned dependencies, Python 3.12.14 locally and
Node 24.18.0/npm 12.2.0. CI uses the repository's Python 3.11 Linux job as well.

```text
python -m pytest tests/backend/unit tests/load tests/slo -m "not load" -q
python -m pytest <MySQL modules recorded in verification.json> -q --require-mysql
python -m black --check <backend-models workflow paths>
python -m ruff check <backend-models workflow paths>
pyright
python tools/scripts/export_openapi.py
python tools/infra/generate_gateway_routes.py --check
npm --workspace src/frontend run format:check
npm --workspace src/frontend run lint
npm --workspace src/frontend run typecheck
npm --workspace src/frontend run test -- --maxWorkers=2
npm --workspace src/frontend run build
npm --workspace src/frontend run test:e2e:api -- tests/frontend/api-e2e/routing.spec.ts
```

The frontend suite passed **663 tests**; production API-mode build and routing E2E
passed **6 cases**, with zero retries/global errors. Black, Ruff, Pyright, frontend
format/lint/typecheck, generated OpenAPI and the 52-operation gateway route map
passed. The broad backend/unit run passed **1983 tests**, with four Windows-only
POSIX permission skips and one load-schema check requiring MySQL; the latter is
also executed separately with the owned MySQL fixture. These results are recorded
explicitly in JSON and the full no-skip Linux/MySQL suite remains mandatory in CI. No timeout,
assertion or required integration gate was weakened. A sandbox run unable to start
Git Bash was rerun with normal host permissions, not converted into a skip.

This is local evidence captured before the final commit was created. Exact Git
blob identities below bind the runnable overrides to the integration base without
a circular claim about this document's own commit. The PR's checks bind the final
head SHA to fresh CI; a local pass is not a substitute for those checks or review.

## CI integration follow-up

The initial head `6c31d5d` exposed missing normalized assignments in the old owned
Compose/recovery fixtures: [MySQL recovery](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48773146474),
[encrypted recovery](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48773147054)
and [historical rollback rehearsal](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48773146665).
The API correctly rejected the unconfigured smoke students with 409.

Fresh owned fixtures now explicitly insert the two smoke students' reviewed
synthetic faculty/major and their career adviser's scope. They do not edit core
seed rows, create an optional component receipt, or enable a policy bypass.
[Real MySQL verification](../../../tests/backend/integration/test_compose_routing_fixture.py)
checks actual eligibility, unchanged core table contents and refusal to overwrite.
The independent core persona API walkthrough also passed with explicit test assignments.

The historical empty-schema readiness failure still verifies successful automatic
rollback. After configured routing and new booking snapshots exist, that rehearsal
now verifies read-only downgrade refusal, unchanged running services/data, and a
subsequent compatible deployment. Restoring service hours cannot make loss of
routing evidence safe. Fresh final-head CI is required after these fixture changes.

The [next encrypted recovery run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48774763602)
identified a separate immutable-source startup override. It now applies the same
explicit fixture configuration. Recovered targets are never reseeded; they must
recover those routing rows from the encrypted backup itself. The off-host CLI,
recovered-smoke and escrow unit family passed 39 checks after this correction.
The historical DST probe also pins the same explicitly assigned career adviser
before and after upgrade, instead of comparing the predecessor's first broad
catalog result with a differently scoped new result.

The [full backend run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48773147595)
also exposed the old seven-SELECT preview budget and positive worker/race fixture
prerequisites. Availability now batches catalog, profile, scope and revision reads
using the same shared eligibility predicates. The unchanged constant-query,
read-only assertion remains `<= 7`; all **57** availability/routing/catalog/race
checks passed. Another **39** real MySQL checks passed for the fifty-student race,
worker/API ordering, expiry and historical proposal-replay migration guards.

The [full frontend run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48777134228)
identified outdated expectations for the additional Admin destination, duplicate
legacy/verified profile labels and the improved no-match guidance. Assertions now
check each named profile region, every Admin destination and zero adviser choices.
A native HTML pattern error observed in Chromium was fixed without relaxing the
server's stable-code validation. All **10** navigation/profile/preferences rows
passed in the local desktop/mobile checkpoint; that broader run also had one routing
screenshot deadline. The final complete **6-case routing family** is recorded
separately, including native browser validation and all API/MySQL assertions, with
the original 45-second case limit. Denial screenshots retain the complete
error/original-slot/pending/history region; shell screenshots remain separate.
No timeout or business assertion was weakened. Fresh final-head CI must pass the
whole suite, not just these focused runs.

## Screenshots from the real API run

All accounts, catalog values and appointment content shown are owned fictional
fixtures (`*.example.invalid`). These are original Playwright screenshots; no
cookies, passwords, database URLs, owner proofs or private plans are included.

| View                                         | Captured result                                                                               |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Admin persisted multi-unit assignment        | [1280px](images/admin-1280.png), [320px](images/admin-320.png), [390px](images/admin-390.png) |
| Staff private read-only managed profile      | [Profile](images/staff-managed-profile.png)                                                   |
| Career authorized choices                    | [Desktop](images/career-desktop-choices.png), [mobile](images/career-mobile-choices.png)      |
| Thesis authorized choices                    | [Desktop](images/thesis-desktop-choices.png), [mobile](images/thesis-mobile-choices.png)      |
| Revoked acceptance preserves pending/history | [Career](images/career-mobile-revoked.png), [thesis](images/thesis-mobile-revoked.png)        |
