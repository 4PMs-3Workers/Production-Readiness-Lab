# Backend CI follow-up — 2026-12-08

Requested after two backend CI failures on PR #134 at `c61239e`. This follow-up changes only two test files and their diagnostics; all application, runtime configuration, workflow, and frontend source files remain unchanged.

## Observed failures

- [Push backend run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48009666042/job/147284267199): `test_known_aborted_lock_failures_retry_in_fresh_transactions[1205]` returned FAILED instead of EXPIRED. The assertion did not print the reason. The unchanged targeted tests passed locally; a controlled 1.1-second SQL latency then reproduced `DEADLINE_EXCEEDED` during attempt two with the default 0.5-second locking budget. The test's purpose is successful transaction recovery after an injected known abort, and separate cases explicitly test deadlines.
- [PR backend run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48009701958/job/147284384264): `test_mysql_load_schema_prepare_verify_and_cleanup` failed its aggregate invariant assertion. Captured requests include a cancellation 503 and six other 503s. The workload starts 20 concurrent sessions, while its application used the default pool of 5 + 5 overflow. A controlled 0.6-second connection occupancy reproduced pool-acquisition 503s and failed the unchanged successful-proposal requirement. No invariant checker was relaxed.

Each original backend job passed 2718 cases and failed one case. Raw CI logs remain outside tracked evidence. Results below are fresh, not historical baseline results.

## Changes

- `tests/backend/integration/worker/test_failures.py`: only the known-abort retry-order case reuses the existing `policy_settings` functional SQL budgets and the fixture's schema revision. Its exact outcome, reason, attempt count, fresh transaction/session cleanup, audit and notification assertions remain. The four dedicated lock/query/request/cancellation budget cases are unchanged. Failure output now includes the candidate result.
- `tests/load/test_mysql_lifecycle.py`: provision `config.sessions` pool connections, with zero overflow, in this disposable acceptance app. Application runtime defaults, connection/pool timeouts and the invariant checker remain unchanged. The later test-only SQL budget refinement is recorded below. All workload, replay, invariant and schema-cleanup assertions remain; failed invariants now print their aggregate diagnostics.

No tests were skipped, no retries were added, and no global/production timeout was increased. Real load tooling and the application's normal capacity/error behavior are unchanged.

## Verification

Local runtime: Python 3.12.14 (supported by the package's Python >=3.11 requirement), MySQL 8.4.13; Black 26.10.1, Ruff 0.14.0, Pyright 1.1.407. CI uses Python 3.11 and is recorded at the new head in the PR.

| Check                                                        | Result                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Unchanged original targeted cases, real MySQL                | PASS — 3 cases; confirms intermittent/resource-sensitive failures                                      |
| Same bounded worker SQL-latency probe before / after         | RED — 2 DEADLINE_EXCEEDED failures / GREEN — 2 passed                                                  |
| Same bounded load connection-occupancy probe before / after  | RED — pool 503s and failed proposal assertion / GREEN — all invariant/replay/cleanup assertions passed |
| Complete worker and load families                            | PASS — **170 tests**, 0 failures, 0 errors, 0 skipped                                                  |
| Dedicated lock/query/request/cancel deadlines                | PASS — all four original cases included above                                                          |
| Black on both changed test files                             | PASS                                                                                                   |
| Ruff on both changed test files                              | PASS                                                                                                   |
| Whole-project Pyright using the existing interpreter         | PASS — 0 errors                                                                                        |
| Application/runtime/frontend/workflow diff against `c61239e` | Empty                                                                                                  |

Actual verification commands, from the isolated checkout with `MYSQL_TEST_URL` naming the task's private MySQL instance and `PYTHONPATH=src/backend`:

```powershell
D:/SE/.venv/Scripts/python.exe -m pytest tests/backend/integration/worker tests/load -m 'not load' -q --require-mysql --junitxml=D:/SE/build/issue-133/backend-follow-up.xml
D:/SE/.venv/Scripts/python.exe -m black --check tests/backend/integration/worker/test_failures.py tests/load/test_mysql_lifecycle.py
D:/SE/.venv/Scripts/python.exe -m ruff check tests/backend/integration/worker/test_failures.py tests/load/test_mysql_lifecycle.py
D:/SE/.venv/Scripts/pyright.exe --pythonpath D:/SE/.venv/Scripts/python.exe
git diff --exit-code c61239e -- src/backend src/frontend tools .github
git diff --check
```

The temporary fault plugin only injected the specified bounded delays; original assertions and business responses were not replaced. It is not enabled in normal verification or CI. Opt-in performance tests retain their existing `not load` selection, as in the backend workflow. [Aggregate results](backend-follow-up-summary.json). Final-head CI results and commit identity are recorded in the PR.

## Second CI observation: query deadlines after capacity was fixed

At `bc80a1c`, [push backend passed](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48015386759/job/147303093731): 2719 tests plus the query-plan/concurrent-read acceptance. [PR backend still failed](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48015393421/job/147303114584): the same load invariant case, with five 503 responses including three cancellations around 1.16–1.23 seconds. Adequate pool capacity did not address the separate one-second query budget on this slower runner.

A second controlled probe delayed only cancellation SQL by 1.1 seconds. With the existing pool fix and default query budget, it reproduced the exact aggregate failure: 3 cancellation effect mismatches and 3 ambiguous write failures; all other database/replay/state checks passed. No checker was replaced. The same probe passed after giving only this disposable concurrent functional acceptance app the existing functional SQL policy's bounded budgets: query 10s, lock 5s, request 20s. Normal runtime defaults and the dedicated deadline tests are unchanged.

The test also JSON-formats aggregate assertion diagnostics so pytest cannot shorten the dictionary and hide the failed checks.

Fresh verification after this refinement:

- Cancellation-only query-latency probe: RED before / GREEN after, retaining every assertion.
- Complete load tests and worker failure/deadline module: **112 passed**, 0 skipped.
- Black, Ruff and whole-project Pyright: PASS.
- Application, frontend, load-tool and workflow source diff from `c61239e`: empty.

```powershell
D:/SE/.venv/Scripts/python.exe -m pytest tests/backend/integration/worker/test_failures.py tests/load -m 'not load' -q --require-mysql --junitxml=D:/SE/build/issue-133/backend-query-follow-up.xml
```

The previous 170-test result above belongs to the first iteration; the fresh narrower result here covers every changed load test and all four unchanged worker deadline cases. New full CI results are recorded at the latest head in the PR, without treating the earlier push success as proof for the later source.
