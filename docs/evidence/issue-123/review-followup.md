# Review follow-up — 9 December 2026

The [review of `6b2fde9`](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/139#issuecomment-7538526723)
identified two cases not covered by the initial root-only MySQL tests.

For the privilege boundary, an isolated MySQL 8.4.11 test creates a disposable user
with direct global SELECT/PROCESS/TRIGGER/EVENT and only the documented per-table
reset DML grants. It verifies that exclusive locking reads on all three preserved
configuration tables are denied, then exercises preview, successful reset, replay,
configuration preservation and an unchanged sentinel database. The original code
failed with MySQL error 1142 on `service_settings`; shared locking reads now succeed.
The test also observes the shared configuration locks and exclusive mutable-row locks.

For committed replay, an isolated MySQL test performs a reset, signs in as an admin,
updates quota to 22 through the real CSRF-protected configuration API, and creates a
new student session. The original implementation failed with scenario capacity before
checking the receipt. The corrected replay returns the durable result without DML and
preserves every table and sentinel, while a new preview still refuses the unrepresentable
fixture. A foreign audit then causes the committed replay to refuse without writing.

The focused new regression tests passed locally on disposable MySQL 8.4.11. The original
contract/CLI unit suite passed 24 tests; Black and Ruff passed the backend workflow scope,
and configured Pyright reported zero errors. Raw, potentially sensitive logs remain
outside version control. These observations are separate from CI on the updated PR head.

## Purpose deactivation after a committed reset

The [additional review of `01e5c56`](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/139#issuecomment-7543530405)
identified purpose activation as another replacement prerequisite that incorrectly
blocked receipt recovery. A real MySQL 8.4.11 regression first verified committed
replay, deactivated an existing purpose with an authenticated, CSRF-protected admin
PUT (200), and created a subsequent student session. The original code then refused
the same committed plan with `unknown, missing, renamed or inactive purposes`.

The ownership inspection now retains the exact purpose ID/code checks, while the
replacement builder enforces activation for preview and uncommitted apply. The
quota/deactivation regression matrix passed both cases in 158.34 seconds. It checks
the original receipt, zero DML/DDL and unchanged target/sentinel snapshots, refuses
new preview/apply with inactive purposes, and still refuses a renamed purpose or
foreign audit before replay. The prior quota-22 case remains covered.

The reset contract/CLI unit files passed 24 tests. Backend workflow-scope Black/Ruff,
configured Pyright and runbook formatting passed locally. Current-head CI is checked
separately after publishing this correction; the earlier green head is historical evidence.
