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
