# Issue #118 — cancellation CI follow-up

## Observed failure

Head `629d34c5d53a48be309830f84643fcedaa815c70`, push Backend models run
`48225309672`, job `148035422793`: backend suite command failed with 1 failed,
2838 passed and 7 deselected. The failed case was
`test_booking_and_cancellation_follow_lock_commit_order[True-staff-slot]`:
booking returned `ServiceUnavailable` after cancellation should release its slot.
Actual job logs were downloaded before editing. The PR backend counterpart passed;
neither observation establishes the original exception swallowed by the service.

## Design and commit plan

1. Reproduce the race harness deadline mismatch using an observed real InnoDB wait
   followed by a 1.05-second observer delay, for both orderings and both shared
   resources. The helper permits a three-second observer barrier while these tests
   pass production-default settings (0.5-second lock / one-second query budgets).
   No contention is inferred from elapsed time: the server wait must be observed first.
2. Use the existing `policy_settings` fixture only for lock-order correctness races,
   including the adjacent two-cancellation race. Keep production defaults, shared
   fixtures, test assertions and dedicated deadline tests unchanged. Pass the selected
   request budget explicitly to cancellation helpers.
3. Assert cancellation and creation results, committed appointment identities, booking
   audit events and recipient notices, then replay a successful replacement booking
   to verify idempotency and subsequent usability without duplicate side effects.
4. Run the full cancellation integration family, booking transaction family and bounded
   deadline regressions on real MySQL, plus Black/Ruff/Pyright and applicable checks.
   Commit implementation and its regression together:
   `test(backend): isolate cancellation race correctness from observer latency`.
5. Preserve dated RED/GREEN and actual CI observations without private raw logs or
   credentials. Commit documentation separately, push the existing feature branch,
   update PR #138, and inspect every configured workflow at the new head, including
   push duplicates. Download new failing logs before making further changes.

This is a bounded test-fixture correction, not a production timeout increase or a
claim that every historical `503` has the same cause. Superpowers skills are not
installed; equivalent diagnosis, TDD and verification steps are used explicitly.
