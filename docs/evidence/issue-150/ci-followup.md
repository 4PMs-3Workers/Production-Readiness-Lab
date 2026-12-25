# CI preparation follow-up — 12 December 2026

The first preparation head was `5feeab96d76e058ce3a11bd59e455e8727a1bd77`.
Its failures are retained, rather than reclassified as successful acceptance:

| Observation                                                                | Exact evidence                                                                                                                                                                              | Interpretation                                                                                                                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STAFF profile focus test retained the old email at its immediate assertion | [Frontend attempt 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48959679348/attempts/1), `staff-profile.test.tsx:148`                                           | Same-head push units and PR real-API checks passed; unchanged local profile suite passed 10/10, and failed-job-only retry passed. A production identity bug was not reproduced. |
| Booking-context test failed before the tested GET                          | [Backend attempt 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48959679313/attempts/1), `test_context_failures_use_private_sanitized_policy[request-deadline-]` | The real login prerequisite returned 503 after 0.6508 seconds. The injected booking-context failure/deadline had not been reached.                                              |

## Authentication setup is separate from the deadline under test

The [booking-context helper](../../../tests/backend/integration/test_booking_context.py)
now gives only its real-SQL login prerequisite the existing correctness-test
budgets (query 10 s, lock 5 s, request 20 s), restoring the **exact original
Settings object in `finally`** before calling booking-context. Production settings
and the independent authentication safety tests are unchanged.

A controlled 0.65-second authentication lock delay reproduced login 503 with the
old helper: **one new regression failed**. With the corrected helper, that case
must log in successfully and assert that the original 3-second request, 1-second
query and 0.5-second lock settings are restored. Existing request-deadline cases
still inject a ten-second operation and require the three-second HTTP deadline
to win in under five seconds; error status, private headers and redaction checks
remain intact. This does not turn timeout tests into long-budget correctness tests.

## Focus assertion still rejects leaked identity

The [profile test](../../../tests/frontend/components/staff-profile.test.tsx)
finishes bootstrap effects before dispatching a separate native focus event.
It still checks that the old identity is absent **synchronously after focus**,
before resolving the deferred identity response, and additionally requires the
second authentication request to have started. There is no wait/sleep after
focus to allow a delayed privacy guard to pass.

A private negative probe deliberately disabled the provider's verifying flag:
the same immediate old-email assertion failed (**one failed, nine passed**).
The original provider bytes were restored and checked against Git; the real
profile suite then passed **10/10**. The full frontend suite passed **687 tests
across 56 files**. This strengthens deterministic test arrangement without
changing the production provider or relaxing privacy assertions.

## Verification and release boundary

The booking-context/authentication HTTP, endpoint, failure and concurrency family
passed **86 tests**, zero skips, on isolated MySQL 8.4.11 after the fix. This
includes the new slow-login/restored-settings case, booking-context request/query
deadlines and independent authentication lock/query/request safety cases. The
owned fixture was removed after verification.

Runnable input Git blobs for that earlier context/profile verification (line
endings normalized by Git, not working-tree hashes; later extraction is below):

- `tests/backend/integration/test_booking_context.py`:
  `e1ed33a6a9ab31039fe45d548feace1e94b31612`.
- `tests/frontend/components/staff-profile.test.tsx`:
  `2a966a251a3d11fd33a5a51f5e56abc9b42a6f7d`.

Actual backend family command, with a private isolated MySQL prerequisite:

```sh
python -m pytest tests/backend/integration/test_booking_context.py \
  tests/backend/integration/test_auth_failures.py \
  tests/backend/integration/test_auth_http.py \
  tests/backend/integration/test_auth_endpoints.py \
  tests/backend/integration/test_auth_concurrency.py --require-mysql -q
```

Black/Ruff/Prettier passed for the changed tests; frontend lint/typecheck passed.
After integrating `261c133`, the slow-login case and existing merge-gate unit
family passed **112 tests**, zero skips. Full integrated Pyright analyzed **567
files** with zero errors/warnings. The earlier 86-case run and this focused
integration run overlap; they are not a summed unique test count. Raw logs, fixture
credentials and private diagnostic files stay outside tracked evidence.

PR #155 subsequently merged as `261c133`; that stage of preparation integrated
the base while retaining the initial failure records. Final PR checks must run on
the updated H/B/M. Its `Pull request CI` preflight classifies the backend
integration-test change as NFR-03 required; the final `Required merge CI` gate
must consume that suite's successful matching-source output, alongside all other
mandatory suites. `Immutable candidate verified` is a separate required producer
context. Failed old-head attempts are not latest-head proof. These test changes
do not supply final artifact publication, operator acceptance, SLO measurement
or any unsigned GO decision in [decision.json](decision.json).

## Booking race correctness budgets — 12 December 2026

On preparation head `5edc3bc22b25b9957500b4d59e9f62c6082873c4`,
[backend attempt 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48972771374/attempts/1)
failed `test_same_student_overlapping_requests_with_different_staff_conflict`:
the responses were `[201, 503]`, rather than `[201, 409]`, with the 503 request
logged at 0.5523 seconds. The other 3,262 cases passed. The aggregate correctly
rejected the failed backend; its source/parent and NFR checks matched the current
H/B/M. All eight other workflows for this head succeeded.

That unmarked correctness race was using the production 0.5-second lock budget.
A legal lock timeout does not establish broken overlap serialization. A private
real-MySQL probe waited for the competing student-lock attempt, then held the
winner's acquired account locks for 0.65 seconds. The unchanged test reproduced
the exact `[201, 503]` failure (**one failed**). This controlled experiment
demonstrates the test-budget mismatch; it is not a trace of the original CI's
precise scheduling or a deployed performance result.

The [concurrency cases](../../../tests/backend/integration/test_booking_concurrency.py)
now select the existing `booking_stress` fixture path for both two-client overlap
and same-key replay, alongside the already marked four/fifty-client races. Each
race asserts that both application state and captured private-API middleware use
the existing bounded correctness budgets: HTTP 20 s, query 10 s and lock 5 s,
selected before middleware construction. No fixture values, production settings,
retry policy or CI gates change. Sequential cases keep their default budgets.

The same 0.65-second probe then passed both overlap and replay (**two passed**),
retaining exact status/error/receipt assertions and the fresh-session one-lifecycle
bundle checks: one appointment, one booking audit, two correctly owned notices.
No 503 is accepted as a conflict and no failed request is retried by the test.

Before integrating the later PR #158, the full concurrency,
[booking timeout](../../../tests/backend/integration/test_booking_timeouts.py),
booking failure/rollback and authentication failure family passed **43 tests**,
zero skips, on isolated MySQL 8.4.11. This includes the unchanged short-budget
lock/query/request abort and cleanup checks; authentication still verifies the
production 0.5-second lock budget. The two probe cases overlap with this family
and are not additional unique tests. Only owned fixtures were cleaned up.
Black, Ruff, TOML parsing and full Pyright (567 files, zero errors/warnings) passed.
The controlled probe and raw logs stay private; these remain author-run checks,
not independent final-candidate, SLO or accountable GO evidence.

## Integration after #158

Develop advanced during diagnosis: PR #158 merged as
`b55495cb9fca50ac7f179dec926d2d7b6ea35711`. The preparation branch integrates
that reviewed intake delivery; the application tree, support schema, gateway/grants
and all three public template hashes changed. The
[new integration record](integration-intake.json) preserves those exact identities,
the delivered #125 evidence and the separate local verification groups. Earlier
source/configuration records and the failed `5edc3bc` attempt remain historical.
Current CI must use the new H/B/M; neither a retry against the old base nor an old
candidate artifact supplies a fresh verdict.

The 0.65-second contention probe passes overlap and same-key replay on the new
booking implementation (**two passed**). An initial private replay probe waited
only for the student lock; UUID ordering can make the staff lock the first shared
wait. That observer precondition was corrected to recognize either shared account,
without changing production code or test assertions. Its failed diagnostic is
retained outside Git alongside the successful ordered probe.

The first combined SQL verification exceeded the private launcher's 600-second
outer budget near its end and produced no complete JUnit report; it is not counted
as passing. The booking-safety and intake/demo/reset groups therefore run under
separate owned fixtures with the same bounded launcher and unchanged assertions.
They passed **43 booking-safety** and **33 intake/demo/reset** tests, zero skips;
complete results are in the integration record. Do not add overlapping probe/case
counts. Release manifest/trust/controller/CLI checks passed **89 tests**,
and full integrated Pyright analyzed **577 files**, zero errors/warnings. These
checks do not establish a candidate freeze, published digest, independent target
acceptance, seven-day SLO or GO signature.

## Availability login prerequisites — 12 December 2026

On head `01a2933007323909b7a1d0ff1efa1c8866f59e88`,
[backend attempt 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48990024609/attempts/1)
failed two availability cases before their intended checks: the expired-session
case's login returned 503 rather than 200; the ineligible-purpose case continued
after an unchecked login 503 and received 401 rather than 404. The latter login
took 1.1333 seconds with a one-second query budget. The PR backend passed 3,309
cases and failed these two; the same-head push passed 3,311, and the other eight
workflows succeeded. The aggregate correctly rejected backend failure on the
matching `b55495c` / `2995c32` base/merge; this was not a freshness refusal.

A private real-SQL probe delayed only the login identity read by 1.15 seconds.
The unchanged cases reproduced both exact assertions (**two failed**). With the
corrected prerequisite, both passed under that same delay (**two passed**).

The [shared setup helper](../../../tests/backend/integration/login_setup.py)
temporarily selects the existing correctness Settings for login alone, requires
HTTP 200 before proceeding and restores the **exact original Settings object in
`finally`**, including when login fails. Availability's student and separate-client
logins opt into it explicitly; booking-context reuses it rather than duplicating
the helper. The middleware configuration and independent auth helpers/defaults
are unchanged. The target GET, role/session rejection, private headers, query
and request-deadline assertions still run under their original budgets.

Three real-MySQL regressions verify slow query setup (1.15 s), slow account-lock
setup (0.65 s) and failed-login restoration/fail-fast behavior. They require the
original HTTP/query/lock settings (3/1/0.5 s) after setup, a real session and the
unchanged availability result. The full availability endpoint/service/context
family passed **83 tests**; the independent auth failure/HTTP/endpoint/concurrency
family passed **64 tests**, both zero skips on owned MySQL 8.4.11. Another **eight**
focused export/pool-recovery/private-read/context cases passed after checking the
existing callers and preserving the context wrapper's return contract. These
groups and the two probe cases overlap and are not extra unique tests. Black/Ruff passed;
full Pyright analyzed **578 files**, zero errors/warnings. Raw diagnostics and
fixture inputs remain private. These results are author-run correctness/safety
checks and do not supply operational GO or a seven-day SLO campaign.

## Real API fixture rollover — 13 December 2026

On head `f04b4b9a69052dd5f8c78b1f658f21e7425f2d28`, backend and the other
required suites passed, but both real-API frontend jobs failed:
[push attempt 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48998731760/attempts/1)
and [PR attempt 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48998737810/attempts/1).
The push recorded four failed mobile cases immediately after 17:00 UTC on
12 December (00:00 in the configured `Asia/Ho_Chi_Minh` business timezone):
the remounted conflict flow, both routing proposal flows and support intake's
slot selection. The PR recorded the same two routing failures and intake failure
after that boundary. Neither job's safe report contained global errors or retries.

The harness computed `fixture.date` once at server startup. Reset restored the
catalog but left that date unchanged, so later proposal/intake flows submitted
the new business day's current date instead of its valid D+1 minimum. Separately,
the remount test selected the first newly displayed day rather than the calendar
day occupied by its independent winning booking.

The [harness](../../../tools/scripts/frontend_e2e_backend.py) now derives the date
from MySQL UTC time and the restored business policy on preparation and every
reset, using the application's existing calendar calculation. It publishes the
refreshed fixture file only after the reset transaction commits. Routing proposals
and intake use a date one day beyond that minimum to remain valid across a
mid-flow midnight. The conflict test likewise starts on a future day and selects
that exact saved date after remount; it retains the real 409, same-key/payload
receipt, fresh replacement intent and one-audit/two-notice assertions. Other tests
that deliberately choose the first day retain their original behavior.

A controlled real-MySQL regression crosses 23:59:59 to 00:00 at the year boundary:
the old reset leaves `2027-01-01` instead of `2027-01-02` (**one failed**). The
corrected full catalog/reset family passed **two tests**, zero skips, on owned
MySQL 8.4.11. It verifies restored timezone, unchanged fixture identity/catalog,
agreement with actual booking-context and nonempty availability, plus an
idempotent second reset. The server/browser clock, production policies, deadlines,
CI completeness/privacy gates and retry policy are unchanged.

The targeted real-API conflict, routing and intake flows passed **ten desktop/mobile
cases**, zero retries, using the production frontend build and an owned MySQL
8.4.11 fixture. The response-probe/transport unit family passed **54 tests**.
Black/Ruff, full Pyright, frontend build/typecheck/lint, Prettier, whitespace,
135 local links and the seven-record dossier consistency check passed. Private
launcher diagnostics are retained separately; overlapping groups are not summed.

The PR attempt also recorded three earlier failures at the committed-response
hold, staff-detail login and proposal-flow login assertions. Those precede the
business midnight and are not attributed to rollover; their source-line-only
reports do not establish a cause. Preserve that failed attempt and check those
unchanged flows in local diagnosis and full latest-source CI rather than treating
an earlier successful head as proof. All results here remain author-run lab
evidence; NO-GO and the missing final-candidate acceptance remain unchanged.

Those three unchanged flows subsequently passed six local desktop/mobile cases.
On `7a6a7ee31a4588bc4db2e3e67457e249da10f3f2`, both push and PR safe API reports
passed all **272 expected cases**, zero retries/global errors, with completeness
enforced. This verifies the rollover correction on that source without asserting
an unobserved cause for the earlier pre-midnight failures.

## Deployed runtime permission acceptance — 13 December 2026

The same `7a6a7ee` [push backend attempt](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49061438084/attempts/1)
failed `test_intake_with_deployed_runtime_grants` on its first submit (503 instead
of 201): **3,314 passed, one failed, seven load cases deselected**. The captured
request duration was 0.732 seconds. The [same-head PR attempt](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49061444678/attempts/1)
passed the backend and Required merge CI. No missing SQL privilege was established
by those logs. The permission test still used the default 3/1/0.5-second
HTTP/query/lock settings rather than the existing bounded correctness policy.

A controlled real-MySQL case delays account locking by 0.65 seconds only on the
temporary runtime user's engine, then executes the actual lock query. With the
old fixture selection, submit reproduces the exact **503 instead of 201**
(**one failed**). Selecting the explicit `runtime_grants` marker before app and
middleware construction makes both normal and delayed grant cases pass
(**two passed**), with 20/10/5-second correctness settings asserted on both the
app and captured middleware. This selects a test policy for permission acceptance;
production defaults and other unmarked cases retain their original deadlines.

The test still applies the checked-in table/column grants to a unique temporary
user in its owned schema and runs submit/replay, classify, booking/replay and
private inbox reads through that account. It also requires MySQL permission
errors 1142/1143 for forbidden receipt updates, decision/audit deletes and owner
changes. Fresh-session checks require exactly one linked appointment, three
decisions, three receipts, four audits and five notices, with the final request
BOOKED at version three and the original booking receipt unchanged on replay.
The existing unmarked rollback/unknown-commit case explicitly verifies default
3/1/0.5-second settings. No grant, business assertion, retry or CI gate is relaxed.

The complete intake family passed **18 tests**, and the independent booking
concurrency/timeout/failure and authentication failure family passed **43 tests**,
zero skips on separately owned MySQL 8.4.11 fixtures. The final focused normal/slow
grant pair passed with the precise DBAPI permission-error checks; those two cases
are already included in the intake family. Support contract units passed **17 tests**.
Black/Ruff, full Pyright (zero errors/warnings), TOML marker parsing, Prettier,
whitespace, 135 local links and the seven-record consistency check passed. The
controlled failure, successful probes and CI attempts remain separate historical
records. These are author-run lab checks; operational NO-GO remains unchanged.

## MySQL load fixture lifecycle — 13 December 2026

On `b8d2847c55237cffe12dddb2bd58181bf5665299`, the
[push backend job](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49066329410/job/150929401350)
reported **one failed, 3,315 passed, seven deselected**.
`test_mysql_load_schema_prepare_verify_and_cleanup` failed at line 118 because
`workload.created_proposal_ids` was empty. This failure was separate from the
earlier support-intake submit under runtime grants.

All 20 workload sessions authenticated. The first wave returned 19 HTTP 503s
across ten staff proposal-history GETs, five appointment-list GETs, three
cancellation POSTs and one availability GET. The [runner](../../../tools/load/runner.py)
requires a successful history read before creating a proposal. The log contained
no proposal-creation POST. One availability GET succeeded, followed by appointment
creation (201) and replay (200). The workload recorded one verified replay and
three ambiguous write failures.

The [lifecycle test](../../../tests/load/test_mysql_lifecycle.py) now selects
`DB_CONNECT_TIMEOUT_SECONDS=5` only for its own app. Both cases passed locally
on isolated MySQL 8.4.11 with zero skips.

- `[normal]` opens real connections without an injected delay.
- `[cold-connections]` leaves the first physical connection available for reuse
  during sequential login. An engine-local hook delays each subsequent connection
  by 1.1 seconds inside the connect budget before calling the real driver. The test
  verifies that the delay ran. With the original one-second budget the controlled
  case failed the same empty-proposal assertion. With five seconds it passed.

Both cases retain the one-second workload, nonempty proposal IDs, at least as many
verified replays as created proposals, database invariants and verification that
the owned schema was removed. Production defaults and the workload runner are unchanged.

The [push backend](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49071875715/job/150947116565)
checked out `a731eecc7fba9897aafbb0442452026775a0ba21`. The
[PR backend](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/49071878619/job/150947167960)
checked out merge candidate `65cdc85dc5bea21bd25f5e60ed07d0efce147a34` against
base `b55495cb9fca50ac7f179dec926d2d7b6ea35711`. Each reported **3,317 passed,
seven deselected**. The seven opt-in load cases did not run in these jobs.

The probe verifies behavior under the injected delay. The original CI root cause
remains unproven without direct connection diagnostics or an equivalent reproduction
of the runner conditions. This functional check provides no production latency,
final-target workload or SLO evidence.

## First support submit on a cold runtime pool — 13 December 2026

At [a22d11d](https://github.com/4PMs-3Workers/Production-Readiness-Lab/commit/a22d11d5e1aff89c3d644c529d2942143ff9a7c3),
`python -m pytest tests/backend/integration/test_support_intake.py --require-mysql -q`
passed **19 tests, zero skips** on isolated MySQL 8.4.11. This includes two
distinct checks in [the intake suite](../../../tests/backend/integration/test_support_intake.py).

- **First connection.** `test_intake_cold_runtime_submit_under_default_deadlines`
  provisions the runtime user and grants through the administrative connection.
  It reuses an authenticated session from a separate app. The new app receives
  the original settings before construction and verifies request/query/lock
  limits of **3/1/0.5 seconds** on both the app and the captured middleware.
  The runtime engine's `first_connect` event has not fired immediately before
  submit and has fired after HTTP 201. There is no injected delay or prior
  permission probe. Same-key replay returns 200 with the identical receipt.
  Independent reads confirm one owner-bound request awaiting classification at
  version one, no appointment, one decision, one receipt, one audit and two
  notices. Counts remain unchanged on replay.
- **Permissions.** Both `[normal]` and `[slow-runtime-lock]` use the existing
  **20/10/5-second** policy. They probe denied writes first, require MySQL
  1142/1143, and retain the complete classification, booking, replay, inbox
  and committed-effect assertions. They cannot establish cold-pool behavior.

The earlier runtime-account submit 503 and the empty-proposal failure in the
load fixture have separate logs, test setups and regression cases. Neither
probe establishes the cause of the other incident.
