# CI correctness-budget correction

Refs #125 · 12 December 2026 · [Machine-readable results](ci-budget-followup.json)

## Observed results

On head 501c8107bb8b59ca03c6f5b945678fb5d0ee9cef, the [Backend models push run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48961878327) passed 3191 tests with seven load cases deselected. The [pull-request run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48961883017) passed 3189 and failed two.

The routing denial matrix received HTTP 503 instead of 200 for the wrong-purpose career case. The retry-count case observed one injected deadlock call instead of two. The production default query, lock and request budgets are one, 0.5 and three seconds. These correctness cases did not consistently apply the existing bounded policy_settings fixture to their HTTP or retry paths.

## Controlled reproduction and correction

A 1.25-second catalog-read delay reproduces the first assertion. A 0.75-second delay before the second policy lock reproduces the second assertion. Both regressions failed before the correction.

The routing matrix now applies its existing policy_settings to the HTTP catalog's SQL work as well as direct service calls. The retry-count case uses that same correctness fixture. Six delayed catalog variants and one delayed second-lock variant extend the original cases. Assertions still require the original status, denial, persisted-state and exact retry-count outcomes.

Production configuration, shared test defaults, workflow timeouts and dedicated deadline/cancellation assertions are unchanged.

| Verification                                                                                                                  | Observed result                 |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Controlled regressions before correction                                                                                      | 2 failed                        |
| Same controlled regressions after correction                                                                                  | 2 passed                        |
| Complete related routing, staff failure, catalog HTTP, booking timeout, student read timeout and authentication failure files | 104 passed, 0 failed, 0 skipped |
| Final regression check after import sorting                                                                                   | 2 passed                        |
| Full primary Black/Ruff selection and Pyright                                                                                 | Passed                          |

Checks use real isolated MySQL 8.4.11 schemas and --require-mysql. The 104-case selection includes the real-lock, short-deadline, cancellation and rollback tests. Raw CI logs and JUnit reports are retained outside tracked files, with report hashes in the JSON record.

The CI corrections are combined in the seventh review commit. The original six implementation commits are retained, and the earlier CI-only head is preserved in a local backup branch and bundle. Subsequent CI must be assessed at the updated head.
