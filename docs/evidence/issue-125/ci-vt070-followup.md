# CI response-deadline test correction

Refs #125 · 12 December 2026 · [Machine-readable results](ci-vt070-followup.json)

## Observed failures

On head 4d596cfc7b729f70de17e731eccfc0913e9c7810, both PR backend jobs passed 3308 tests and failed the post-response VT-070 case. See the [synchronize run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48967415583) and [edited-event run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48967635085). The PR merge source was 9365c621a04607034e65bb4c8e525e76af589186 on develop 261c133e351e78345f075017ac69cc26c88d21c6.

The [push backend run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48967411788) passed 3197 tests and failed the paired stalled-body case. Each full selection deselected seven load cases.

Both unit cases use a 0.75-second request deadline. Cold lazy-route expansion can consume this budget before the intended response-boundary scenario starts. The post-response test also waited until only 90 ms remained before sending the body.

## Controlled reproduction and correction

A one-off cold-route probe delays the first route expansion by 0.8 seconds. Without setup expansion, it reproduces both observed outcomes: HTTP 503 in the post-response case and the outer TimeoutError in the stalled-body case. All three parameterized cases fail under that old setup.

The corrected unit cases expand lazy routes during setup. The post-response test sends the body promptly, then holds its actual background task on an event until the recorded request deadline has passed. It verifies the delivery begins strictly after that deadline and still commits once. Immediate and 150 ms delayed sends are covered. The paired stalled-body case still requires interruption at the request deadline and no background delivery.

The release callback checks the monotonic predicate before releasing the event. An intermediate Windows probe exposed an early timer callback with a timestamp equal to the deadline; the final predicate guard addresses clock granularity without weakening the strict assertion.

The request deadline remains 0.75 seconds, and the notice service's own 0.25-second budget is unchanged. Production code, shared defaults and CI workflow timeouts are unchanged.

| Verification                                      | Observed result                                 |
| ------------------------------------------------- | ----------------------------------------------- |
| Cold-route probe with old setup                   | 3 failed, reproducing the CI symptoms           |
| Final cases under the same cold-route probe       | 3 passed                                        |
| Final VT-070 and private HTTP middleware families | 39 passed, 0 skipped                            |
| Mutation ignoring deadline disarm after response  | Both post-response variants failed, as required |
| Final-file Black, Ruff and Pyright                | Passed                                          |

These are unit tests using the real ASGI app and database test doubles. The prior 104-case MySQL verification is recorded separately in the [correctness-budget follow-up](ci-budget-followup.md). Probe source hashes and raw report hashes are retained in the JSON record. Raw logs, plugins and JUnit files remain in the local handoff directory.
