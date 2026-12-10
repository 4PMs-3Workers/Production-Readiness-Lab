# Additional SQL lifecycle CI evidence — 09/12/2026

AI diagnosis and observed test evidence. This supplements, rather than replaces,
the earlier cancellation report and its private RED/GREEN logs.

## Actual failure

[Push Backend models at ff587d4](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48230698789),
job `148053482464`, failed the same full backend command with **2 failed, 2841
passed, 7 deselected**. Actual logs were downloaded before editing. The previously
corrected race cases passed; the PR backend counterpart also passed. New failures:

- `test_cancel_releases_availability_slot_quota_and_keeps_booking_receipt`: the
  cancellation service raised `ServiceUnavailable` after the earlier booking,
  availability and quota checks succeeded.
- `test_http_history_create_replay_accept_and_ownership_with_mysql`: proposal
  creation returned HTTP 503 where the lifecycle contract requires 201.

Neither CI trace exposes the internal exception. We do not retroactively claim
that a particular hidden SQL error or timeout is proven from a 503 alone.

## Reproduction and scoped correction

Added 0/1.05-second policy-lock setup variants to **both complete lifecycle tests**.
The hook calls the real SQL repository after the delay; it does not stub a service
result. Old fixtures deterministically fail the delayed cancellation and return
503 for delayed HTTP creation: **2 failed, 28 deselected** after MySQL readiness
was verified. An earlier invocation before container readiness produced two setup
errors; those are not counted as the RED behavior evidence.

The entire cancellation/availability/quota/receipt lifecycle now uses the existing
`policy_settings`, with its request budget explicitly passed to cancellation.
The HTTP module overrides `auth_settings` **locally**, and selects bounded SQL
settings only for its MySQL-marked lifecycle cases, before app construction.
Guard-only HTTP tests still receive the parent defaults. Shared fixtures and
production settings remain unchanged. This follows the same 20/10/5-second
request/query/lock correctness budgets already used elsewhere in these tests.

The HTTP regression checks the settings captured by `PrivateApiHttpMiddleware`
are the actual app settings; changing only `app.state.settings` after construction
cannot satisfy this check. All original create/replay/accept/ownership/status
assertions remain. Fresh-session checks now also require the accepted appointment
and proposal to persist, exactly two audits/four notices overall, and one creation
and one acceptance notice for each participant after both replays.

Both affected modules passed **30/30** on real MySQL after correction. Black/Ruff
and Pyright passed. The full cancellation/booking/proposal integration families
passed **145/145**, no skips, in 266.71 seconds, including dedicated deadline
regressions. Exact source identities and safe results are in the adjacent summary.
Earlier rollout unit verification remains 197/197;
rollout source and tests have not changed since that run.

No test is skipped, no assertion is weakened, and no retry or global/production
timeout is increased. Final CI must be evaluated on the next pushed head,
including push duplicates; the old head's passing counterpart is not sufficient.
