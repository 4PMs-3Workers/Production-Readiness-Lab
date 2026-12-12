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

Runnable input Git blobs (line endings normalized by Git, not working-tree hashes):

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

PR #155 subsequently merged as `261c133`; the preparation branch integrates that
base while retaining the initial failure records. Final PR checks must run on
the updated H/B/M. Its `Pull request CI` preflight classifies the backend
integration-test change as NFR-03 required; the final `Required merge CI` gate
must consume that suite's successful matching-source output, alongside all other
mandatory suites. `Immutable candidate verified` is a separate required producer
context. Failed old-head attempts are not latest-head proof. These test changes
do not supply final artifact publication, operator acceptance, SLO measurement
or any unsigned GO decision in [decision.json](decision.json).
