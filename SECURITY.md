# Security review guidance

Use this file with [AGENTS.md](AGENTS.md), the PR's approved requirement, and the relevant
`docs/tasks/` contract. Review changed trust boundaries and reachable abuse paths; this guidance
does not certify production security or change the review thresholds configured in Codex.

## Assets and trust boundaries

Protect credentials, sessions, student identity/profile data, consultation descriptions and
outcomes, appointments, proposals, inboxes, audit history, and operational secrets. Trace input
from the browser through Next.js/FastAPI, services, MySQL, and background workers. Review demo
commands, migration/rollout tools, CI, and telemetry when the PR changes those boundaries.

Application `ADMIN` is an account/catalog/configuration role, not an infrastructure operator or
an unrestricted reader of consultation content. Keep operational database credentials and reset,
backup, restore, and deployment capabilities outside ordinary application role permissions.

## Authentication and authorization

- Follow the [session contract](docs/tasks/session-authentication.md): validate the server-side
  session, expiry, revocation, and current active account/role. Do not trust client-supplied user
  IDs, role claims, cached identity, or the presence of a cookie alone. Preserve the documented
  recheck after acquiring locks on sensitive account mutations.
- Enforce explicit role plus ownership/assignment on every object read and write, including
  history, counts, inbox actions, and proposal IDs. Students see their own data; staff see assigned
  consultations and their own inbox; admins do not bypass those boundaries. Preserve indistinguishable
  not-found responses for foreign and nonexistent private objects where the API requires them.
- Student profiles remain read-only to students. Admin account changes need version checks,
  last-active-role and staff-appointment guards, atomic audit/session invalidation, and soft deletion
  that retains linked history. Restoring an account must not revive revoked sessions. See
  [account administration](docs/tasks/admin-account-management.md).
- For approved BIZ-03/BIZ-04 work, treat faculty/major, staff expertise, classification, and queue
  assignment as authorization inputs from trusted records. Revalidate them on writes; a student
  must not widen eligibility or book through a forged classification/assignment. Apply the linked
  specification's field-level access without granting general access to other users' inboxes.

## Cookies, CSRF, and private responses

- Keep `prl_session` HttpOnly and cookies host-only with the documented SameSite/expiry policy;
  require Secure cookies and HTTPS in demo/production. Do not move bearer tokens to local storage,
  URLs, logs, or API responses. Preserve session-bound signed `prl_csrf`/`X-CSRF-Token` validation
  for protected mutations and the documented origin check, including login's distinct CSRF contract.
- Compare parsed origin scheme, host, and effective port; use Referer only under the documented
  missing-Origin fallback. CORS or hidden UI controls do not replace CSRF or server authorization.
  Do not trust arbitrary forwarded headers or broaden origins to make a failing client work.
- Return only allowlisted fields. Protect private successes and errors with `private, no-store`;
  prevent Next.js, browser caches, logs, and stale account state from exposing another identity's
  data. Keep passwords/hashes, raw tokens, idempotency hashes, SQL details, and stack traces out of
  public responses. Preserve safe error envelopes and request IDs.

## Business integrity and resource limits

- Follow the booking/proposal invariants in [AGENTS.md](AGENTS.md). Verify quota, overlap,
  eligibility, and state transitions while holding the required locks in the same transaction.
  Test concurrent requests and the interval between a preview and a write; UI checks alone cannot
  prevent overbooking, stale decisions, or unauthorized state changes.
- Keep idempotency keys scoped to the authorized actor/object and bound to the canonical payload.
  Recheck access on replay; preserve version preconditions and immutable receipts. Cover unknown
  commit results without duplicating appointments, audit, or required notifications. Keep the
  documented best-effort VT-070 extra notice separate from required transactional side effects.
- Validate UUIDs, enums, timestamps with offsets, lengths, pagination, and writable fields at the
  boundary; derive actor, end time, and protected state server-side. Use parameterized queries and
  safe output rendering; consultation text is untrusted content, including when shown to staff.
- Preserve body-size, request/query/lock deadlines, bounded retries, and login/password-work
  admission limits on changed paths. Cancellation must roll back/release resources safely, without
  freeing an admission slot while its password worker is still running. Do not retry an uncertain
  non-idempotent operation or silently downgrade dependency failures to successful empty data.

## Data, operations, and supply chain

- Use fictional demo/test identities and disposable databases for destructive tests. Base seed
  reruns preserve existing accounts, passwords, configuration, and business history. A separate
  reset must verify the allowed environment/host/database and independent ownership before any
  write; reject production, system, and unrelated databases. Migration/restore must preserve data
  and validated schema/release identity; never loosen an allowlist to bypass a refusal.
- Real secrets stay outside tracked files and artifacts; `.env.example` contains placeholders.
  Keep credentials, raw session/CSRF data, personal details, and consultation text out of telemetry,
  audit payloads, CI logs, screenshots, and load reports. Record only the safe metadata required
  by the existing audit/observability contracts. If a secret is exposed, report it without copying it.
- Follow the [dependency policy](docs/security/dependency-policy.md) and actual
  [security workflow](.github/workflows/dependency-security.yml). Review manifest/lockfile and
  installation-script changes together. Audit `package-lock.json` and all Python lock roots,
  including runtime, development, and offhost operations requirements. Incomplete audit reports
  are failures. Do not force dependency upgrades, weaken gates, or silently renew exceptions;
  use patched releases and the documented exact, owned, evidence-backed, expiring exception process.

## Evidence and reporting

For each finding, identify the attacker/role, reachable entry point, missing or bypassed control,
affected data/state, and realistic impact; reference the smallest useful changed-line range.
Distinguish verified reproduction from static reasoning and unresolved assumptions. Prioritize
authorization bypass, private data exposure, account takeover, destructive data loss, and exploitable
integrity/resource failures according to their actual prerequisites and impact.

Use synthetic data for reproductions. Relevant tests should include foreign-object access, wrong
roles, inactive/revoked sessions, missing/invalid origin or CSRF, stale versions, and concurrent or
replayed requests as the change warrants. Check persisted state and side effects on real MySQL for
database-sensitive behavior. A passing dependency audit alone is not proof of application security.
Do not post live credentials or private consultation data in public issues or review comments.
