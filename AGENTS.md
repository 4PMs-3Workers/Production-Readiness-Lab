# Repository guidance

This repository is a student consultation booking system with `STUDENT`, `STAFF`, and `ADMIN`
roles. Apply the repository-wide guidance below to new work and reviews. The preserved VT-069
instructions at the end apply only to that workstream.

- Communicate with the user in Vietnamese; write commits, PR descriptions, and GitHub review
  comments in English. Distinguish observed results from assumptions and unverified claims.
- Follow [coding conventions](docs/other/CONVENTION.md) and [Git Flow](docs/other/GITFLOW.md).
  Work through a reviewed PR, normally targeting `develop`; preserve unrelated local changes.
- Read the linked issue and relevant `docs/tasks/` contract, [database design](docs/architecture/database-design.md),
  [system design](docs/architecture/system-design.md), and [OpenAPI](docs/api/openapi.yaml).
  Reconcile historical task notes with the actual PR base and explicitly approved changes.

## Code Review Rules

### Scope and actionable findings

- Review the diff against the PR's actual base and follow affected callers, services, workers,
  migrations, and UI flows. Report concrete defects introduced or exposed by this change;
  distinguish unrelated pre-existing problems and unimplemented future features.
- Each finding needs a short changed-line reference, a reachable trigger, the violated contract,
  and its user or security impact. Calibrate priority to impact and prerequisites. Do not report
  speculation as a confirmed bug, duplicate findings, or request stylistic rewrites that CI handles.
- An intentional business change needs an approved requirement and consistent API, schema, UI,
  and tests. If the requirement is unresolved, identify the ambiguity rather than invent a policy.
  Use [security review guidance](SECURITY.md) for authorization, sensitive data, and abuse cases.

### Team conventions and API behavior

- Keep FastAPI routers thin, business rules and transaction ownership in services, and repository
  queries on the caller's session. Check new write paths for accidental early commits, shared
  concurrent `AsyncSession` use, and bypasses of shared authorization or deadline helpers.
- Preserve strict TypeScript, App Router composition, centralized frontend `services/` calls,
  and the documented naming conventions. Review loading, error, empty, and retry states when
  changed behavior can leave users blocked or display incorrect data.
- Keep request/response schemas, error codes, status codes, pagination, and OpenAPI consistent.
  Private API failures need the same privacy protections as successful responses; an error must
  not silently become an empty list, zero unread count, or successful mutation in the UI.

### Booking and consultation rules

- Availability is a preview. Revalidate active accounts, purpose/staff eligibility, service hours,
  booking horizon, duration, staff unavailability, conflicts, and quota inside the write transaction.
  `UPCOMING` and `CHANGE_PENDING` both occupy a slot and count toward the student's quota.
  Intervals are half-open `[start, end)`: adjacency is allowed; overlapping staff or student bookings
  are not. Preserve duration snapshots on existing appointments.
- Read quota from `service_settings.max_active_appointments`; `3` is only the migration/seed
  default. Missing, invalid, or unreadable runtime configuration must return `503`, not a fallback.
  Lowering quota preserves existing appointments; frontend drafts, saves, and messages must retain
  nondefault values.
- A pending change proposal keeps the original slot occupied and does not reserve its proposed
  slot. Acceptance rechecks availability and applies the saved duration. Preserve documented
  rejection, cancellation, expiry, and terminal-state behavior, including worker/API races.
- Retrying an uncertain booking or proposal creation must keep the same idempotency key and
  payload. Check ownership-scoped keys, immutable replay receipts, proposal version/pending-ID
  preconditions, deterministic lock order, and bounded retries. A replay/no-op must not duplicate
  appointments, audit events, or notifications. Core state, audit, and required notices commit
  together; the additional [VT-070 no-show notice](docs/tasks/vt070-no-show-notice.md) is explicitly
  best effort after the response and must not be turned into a durable-delivery promise.
- Persist instants in UTC and apply the configured business timezone to boundaries and display.
  Do not hide discrepancies by changing stored instants, dropping meaningful seconds, or silently
  substituting the browser timezone when business context could not be loaded.

### Roles, ownership, and browser state

- `STUDENT` accesses their own appointments, proposal decisions, read-only profile, and inbox.
  `STAFF` manages assigned consultations and their own availability/preferences and inbox.
  `ADMIN` manages accounts, catalog, and service configuration; it has no implicit access to
  private consultation content or another user's inbox. Check object-level permissions server-side.
- Student profile fields, including missing legacy fields, remain admin-managed; a student cannot
  grant eligibility by editing their own role, faculty, or major. Account changes must preserve
  soft-delete history, last-active-role guards, session revocation, and stale-write protection.
- On logout or account changes, invalidate private caches/drafts and prevent stale responses or
  pending mutations from crossing identities. For changed list/inbox flows, verify unread totals
  across the full result, pagination after the last item is removed, and usable mobile/keyboard UI.
- Only for PRs implementing approved BIZ-03/BIZ-04 requirements: check faculty/major and
  expertise eligibility across listing, booking, and proposal acceptance; check authorized support
  classification, concurrent admin edits, and at most one linked appointment. A support request
  does not reserve a slot or consume appointment quota. Do not require these future features in
  unrelated PRs or decide unsettled policy in a review.

### Data changes and verification

- Review migrations against the actual Alembic head and existing data; preserve history and
  reviewed schema/release compatibility. Base demo seeding is insert-only and idempotent.
  Any separate reset path needs independent ownership and database/environment checks before
  mutation; matching an email or UUID alone is not proof that data may be overwritten.
- Use the toolchain pinned by manifests and CI. Check affected backend services/API/worker tests,
  frontend components, and real API E2E as appropriate. Concurrency, locking, and migrations need
  relevant real MySQL 8.4 evidence; mocks or silently skipped integration tests do not prove them.
  Assert persisted state and side effects, not only HTTP status.
- State what ran and what could not run. Documentation-only edits need formatting, diff, and
  reference checks; they do not require the application suite. For code changes, follow relevant
  workflows and inspect CI at the latest PR head. Never obtain green by weakening assertions,
  silently skipping prerequisites, increasing global timeouts, or loosening security gates.

## PR #66 (VT-069): scoped workstream notes

The following existing instructions apply only to PR #66/VT-069 or an explicitly assigned
continuation. Their branch, baseline, rollout allowlists, and test requirements do not select
the branch or scope of another PR.

- Work on `feature/bt3-23001890-vt069`, targeting `develop`; baseline is `12a74f7308550ccc294a783edde79db267a526d1`. Preserve other worktrees and unrelated changes. Do not merge, deploy, or force-push.
- User communication and assignment report are Vietnamese. Commit and GitHub text are English. Label AI review and observed/unverified evidence honestly.
- Before locating code, use CodeGraph if `.codegraph/` exists. Do not create an index.
- For rollout identities, compare exact Git blob bytes (`git show <sha>:<path>`), never Windows CRLF working-tree hashes. Rehearse from the actual PR base. Only Compose and grants currently differ in the reviewed transition; do not broaden the allowlist to make tests pass.
- Validate stored rollout proof against the cached manifest of the release it describes. Keep historical reviewed schema pins readable; new records must use the selected release pin. Render predecessor Compose with its own accepted schema pin.
- Before migration accept the exact predecessor catalog. Same-target resume after migration may accept the complete candidate catalog; reject partial catalogs and changed immutable targets. A refused automatic fallback before service changes must permit candidate resume.
- A healthy host's read-only rollback refusal must not create recovery pending. An already interrupted host must retain its recovery requirement and original recovery target. Test both paths and a subsequent compatible deployment.
- Booking quota is business configuration; default 3 belongs only to migration/seed. Missing/invalid/unreadable runtime configuration must surface 503, never silently default. Preserve existing appointments when lowering quota. A fourth-booking test needs a distinct available slot, and must verify persisted state and side effects.
- Frontend reads, drafts, PUT payloads and recovery comparison must preserve nondefault quota. Avoid hard-coded limit text; show quota differences to admins.
- Synthetic load accounting records exactly one duration per request, including decode errors/timeouts. Report all failures and distinguish harness measurements from deployed performance.
- Use Node 24.x and the pinned npm version, plus the isolated Python environment. Inspect actual `node --version` before installing. Audit all lock roots; never renew expired exceptions without evidence. Prefer patched dependencies and remove obsolete exceptions once audit is clear.
- Before push: run Black, Ruff and Pyright; run the full related rollout unit family (not only new tests), changed frontend tests/typecheck/lint, and collect/run affected MySQL integration tests where available. Check staged diff. After push, inspect every configured workflow on the latest head, including push duplicates; a prior green SHA is not evidence for new code.
- For CI failures download actual job logs/artifacts; record the failed command/assertion and cause before editing. Never hide failures with skip, weakened assertions, global timeout increases, or advisory exceptions.
- Preserve historical RED/GREEN/mutation/load logs and PDF snapshots. Add dated supplemental evidence for follow-ups. Credentials and raw private logs remain outside tracked files.

- When changing a rehearsal predecessor, re-derive behavior assertions from that exact source. The actual PR base already supports configuration-aware availability; an older predecessor's 503 response is not its contract. Keep schema-manifest rollback compatibility checks separate from an in-process availability probe.

- GitHub checkout may be shallow. Capture reviewed baseline bytes as small hash-checked fixtures; never assume historical commits exist inside a test runner. Deadline tests should measure the ASGI operation on one event loop while preserving timeout, response and cleanup assertions.

- Rollout recovery retries must preserve the fact that a deployment already entered migration across a transient resume preflight failure. Keep a durable migration marker when starting a retry, and only accept the candidate schema when the complete candidate catalog and revision both validate. Add a sequence regression: migration succeeds, a later stage fails, first resume is refused at image/preflight, then a second resume succeeds after the transient fault clears.
- During recovery, explicit rollback must complete its read-only rollback preflight before replacing the pending operation. If preflight refuses, retain the original deploy command, target, event history, and recovery requirement so the candidate can still be resumed. Cover refused rollback followed by same-reference candidate resume, and successful rollback recovery after a passing preflight.
- For retry/recovery tests, assert persisted state and subsequent business operation, not only the refusal reason or HTTP/CLI status. A passing single retry does not prove that recovery metadata survives a second attempt.

- Resume regression tests must construct a fresh runtime with no selected overlay, not just reload the controller. Select the candidate before any schema probe, including Python argument evaluation.
- Complete read-only database identity checks before replacing a pending deploy with rollback; carry that checked identity into restore and assert refused rollback followed by candidate resume.
- Preserve the strict v1 wire encoding when migration has not started. Test persisted JSON; adding a default field is not backward reader compatibility. Post-migration marker states require the updated controller.
- Malformed JSON tests must keep the expected HTTP status so the decoder is reached. Hash identity inputs must have enforced LF; never normalize production hash comparisons or expand accepted hashes to bypass checkout differences.

- Keep manifest verification before runtime selection/rendering. Compute resume schema revisions inside preflight after verify/select, not in caller argument evaluation or an earlier unvalidated select. Test invalid-configuration refusal as well as valid fresh-runtime resume.
