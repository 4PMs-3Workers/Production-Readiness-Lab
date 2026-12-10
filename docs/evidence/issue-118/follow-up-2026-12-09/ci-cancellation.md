# Cancellation CI follow-up — 09/12/2026

AI diagnosis and verification; not human approval or deployed performance evidence.

## Observed CI failure

At `629d34c5d53a48be309830f84643fcedaa815c70`, [push Backend models](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48225309672)
failed its full backend command:

```text
python -m pytest tests/backend tests/load -m "not load" -q --require-mysql --junitxml=build/backend-tests.xml
```

Actual job `148035422793` logs were downloaded before editing. Result: 1 failed,
2838 passed, 7 deselected. The failure was
`test_booking_and_cancellation_follow_lock_commit_order[True-staff-slot]`:
`booking_result` was `ServiceUnavailable` where creation after cancellation must succeed.
The PR backend counterpart and both frontend workflows passed on that head.
The failing log does not expose the original internal exception; its exact cause
cannot retrospectively be proven from `ServiceUnavailable` alone.

## Reproduced harness defect and correction

The race helper permits up to three seconds for an observer to confirm a real
InnoDB lock wait. The correctness tests passed `auth_settings`, whose production
defaults allow only 0.5 seconds per lock and one second per query transaction.
The holder intentionally waits for that observer before it can commit.
Consequently the test's own barrier may exhaust service budgets before the
business ordering assertion is reached.

Added parameterized real-MySQL coverage for 0 and 1.05 seconds of observer delay,
both transaction orderings, and both shared resources (staff slot/student quota).
Every delay occurs **after** InnoDB confirms the contender is blocked. With the old
fixture all four delayed cases fail with service-unavailable outcomes. This is a
deterministic reproduction of the harness defect, not a claim that the original
runner's hidden exception is known.

Only the two lock-order correctness tests now use the existing `policy_settings`
fixture (20-second request, 10-second query, 5-second lock); cancellation receives
its selected request budget explicitly. Production settings, global fixtures,
race observer limits, dedicated deadline tests and all prior business assertions
remain unchanged. The shared `ordered_race` helper is unchanged.

Strengthened checks verify both operations' outcomes, the committed replacement's
identity, participants/start/status, cancellation bundle, exactly one creation
audit and two correctly addressed notices. Replaying the same replacement key
must return its receipt without adding any row, audit or notification. The reversed
ordering still requires the precise conflict/quota error and no extra effects.

## Verification

RED: delayed variants with old settings — 4 failed, 6 deselected.
Final local results are recorded in the adjacent safe check summary. Raw logs and
JUnit reports remain private outside tracked files. Node 24.19.0 and isolated
Python 3.11.4 were used with an owned MySQL 8.4.11 loopback container.

An initial mistaken invocation of `tests/rollout` ran two tests successfully and
refused two real rehearsal cases because `RUN_ROLLOUT_REHEARSAL` was unset.
This is not counted as a passing rehearsal. The intended complete rollout **unit**
family was then run from `tests/backend/unit/test_rollout_*.py`: 197 passed.
Linux rehearsal evidence remains the separate CI workflow's responsibility.

No skip, retry configuration, advisory exception or production/global timeout was
changed. Dated evidence and earlier RED logs/screenshots were preserved. All checks
must be inspected again at the final pushed head, including push duplicates.
