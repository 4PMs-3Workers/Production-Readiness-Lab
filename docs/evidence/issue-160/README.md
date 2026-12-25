# Issue #160 verification

Base source is develop b55495c. This delivery uses approved option A. Booking
rechecks the live policy; a still-valid start can be booked with the new duration.
No database migration or booking POST change is introduced.

## Observed checks on 13 December 2026

Environment was Windows, Python 3.12, Node 24.22.1, locked npm dependencies and a
dedicated MySQL 8.4.11 container on loopback port 33160. Integration fixtures
created disposable migrated schemas. No shared application database was used.

- Initial component regression reproduced both stale-flag directions, with
  two new failures and seven existing passes.
- Final frontend run passed 711 tests across 58 files. Focused support tests
  cover malformed metadata, blank descriptions, changed duration, definitive
  rejection recovery and preserving the original uncertain booking command.
- Production API build and TypeScript passed. ESLint and changed-file Prettier
  checks passed.
- Support contract/OpenAPI, availability service and availability endpoint
  selection passed 89 tests with required MySQL enabled.
- The complete support integration file passed 20 tests after correcting the
  fault-injection edit. The subsequently added option-A case passed separately.
- The two requirement-transition integration cases passed after strengthening
  their setup to explicitly establish the opposite flag before reading detail.
- The separate option-A test passed, verifying the current persisted duration
  when the policy changes after preview.
- Support API E2E passed all 12 desktop/mobile cases, with zero global errors
  and no retries. The [safe summary](api-e2e-summary.json) records case identities.
- Pyright passed with zero errors/warnings using the explicit Python path.
  Ruff, changed-file Black, gateway map verification (68 operations), deterministic
  OpenAPI export and git diff checks passed.

## Failures retained in the work log

The initial linked dependency directory could not be built by Turbopack.
Dependencies were installed directly in this checkout. A frontend run overlapping
that replacement reported React hook errors; the subsequent isolated run passed.
The initial Pyright invocation could not locate the worktree environment;
the explicit Python interpreter resolved it without changing project settings.

An early E2E draft used the ordinary ADMIN configuration write helper to classify
a support request, omitting its required idempotency header. It returned 422.
The final cases perform classification through the actual ADMIN UI and pass.

An overly broad test-file edit temporarily included Purpose in the existing
fault-injection model list. The resulting unsupported flush expectation failed.
That accidental edit was removed and the complete support integration file
was rerun. It is not treated as an application regression.

These are local lab results. Full repository CI and independent PR review remain
required before merge. No release promotion or production SLO claim is made.

## CI follow-up — PR #164

The first required merge CI run (49062653907) failed in two backend cases.
Every other component suite passed, including real API E2E, container acceptance,
recovery, off-host recovery, rollback and export performance. The final merge
gate correctly refused the failed backend result.

The overlap race expected 201/409 under a 0.5-second lock budget. Delaying its
first lock-owning writer by 0.65 seconds reproduced 201/503 with the original
fixture. The test now uses the existing booking_stress correctness fixture,
asserts its pre-middleware request/query/lock settings and retains both immediate
and delayed races with the original committed-bundle assertions.

The booking-context error case failed during prerequisite login, before its
injected endpoint failure. A real SELECT SLEEP(0.65) during the login lock
reproduced that setup failure. Reuse the login_setup helper proposed by the
release workstream in PR #157, only for this prerequisite. A finally block restores
the identical Settings object. New tests check successful delayed login and failed
login restoration. Auth and booking deadline tests keep their original settings.

The three initial controlled cases passed after the fixture corrections.
Production application code and timeout defaults are unchanged by this follow-up.

## Push-workflow follow-up

The pull-request runs on 01dea65 passed, but the separate push Backend models
run 49067190083 failed with one error in support login setup and one failure in
the support policy/request lock-order test. A statement that every check was
green at that point was incorrect.

The support fixture now reuses sign_in_for_setup and asserts the original
Settings object is restored after each of its six prerequisite logins.
The policy/request ordering test uses the existing booking_stress fixture.
Adding a controlled 1.15-second delay while the winner holds its transaction
reproduced the original timeout before applying that fixture correction.
After correction, all ten targeted policy-order/requirements cases passed on
MySQL 8.4.11, and Pyright reported zero errors/warnings. The persisted-state and
lock-wait observations remain mandatory. Production code/defaults are unchanged.

Both push and pull_request workflow results must be checked on the same final
SHA before describing the complete CI result as green.

## Complete workflow audit after a192f42

All PR-event workflows passed on a192f42, but push Backend models run
49072145312 failed in test_booking_key_scope_keeps_original_header_text[True].
Creating its support prerequisite returned 503 in 1.036 seconds. A controlled
1.15-second SQL delay in that creation path reproduced the same failure before
the fixture correction.

The support integration module tests state, ownership, replay and lock order.
It now consistently uses the existing bounded booking_stress fixture, rather
than mixing correctness assertions with a one-second production query deadline.
The original status, side-effect and database-state assertions are preserved.
Both directions of the opaque-key collision case also run with delayed SQL.

The separate test_support_timeouts module uses the original default policy,
explicitly asserts the original 3/1/0.5-second budgets, then selects a short
query budget for a controlled delayed SQL statement after the actual support
writes. It passed, verifying 503, private error headers, unchanged row counts
after rollback and a successful next request. Application code is unchanged.

## Review follow-up — business-date validation

The nine push/PR workflows on e536f3c completed successfully, including push
Backend models 49077574844 and PR Required merge CI 49077577780.
The review identified an additional malformed-response case: a slot could have
the correct interval length but begin on a different business date.

Three new cases reproduced acceptance of invalid starts on e536f3c. The parser
now checks each start using the shared getBusinessDate helper and the response
timezone. Two positive cases cover Asia/Ho_Chi_Minh and America/Los_Angeles
where the UTC date differs from the requested business date. The targeted
support/business-time selection passed 51 tests after the correction. This
does not claim the API was generating out-of-day intervals.

## Frontend push follow-up on 33bbb96

Push Frontend job 150991676389 failed one of 716 tests in staff-profile's
focus/account-switch case. The test found the rendered email and dispatched a
native focus before settling the bootstrap effects. The fixture now completes
bootstrap with act before that separate event, consistent with the release
workstream correction in PR #157. It checks exactly one initial identity read
and two reads immediately after focus. The synchronous private-data hiding
assertion is retained, followed by the original new-account assertions.
The complete staff-profile suite passed 10 tests after this correction.
The subsequent full-suite run exposed the same bootstrap race in the failed-focus/
session-expiry case. Both native-focus tests now settle bootstrap and assert the
verification request count before checking their original privacy/error outcomes.

## Integration with PR #165

All seven push workflows and both PR workflows passed on 3f97b21. The final
freshness check then found develop had advanced to dda9565 through PR #165
(support session cleanup, issue #162). Its overlapping provider, support form
and test changes were merged into this branch without textual conflicts.
The combined source requires fresh checks; the earlier green runs remain
historical evidence for their original source identity.
