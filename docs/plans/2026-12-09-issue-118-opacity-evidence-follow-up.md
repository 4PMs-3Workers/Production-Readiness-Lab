# Issue #118 — ancestor opacity and capture integrity

Review inputs: comments `7543528961` (ancestor group opacity) and `7543610765`
(capture overwrites historical evidence), both against `29082b2`.

## Baseline and scope

- Existing branch/worktree: `feature/issue-118-readability`, isolated issue-118 checkout.
- Fetch succeeded; merged `origin/develop` at `ead4c69` preserving pushed history.
  Merge commit: `6043eca`. This brings current booking/calendar and auth fixes.
- No CodeGraph index in the worktree. Main graph does not contain the new probe
  module/tests; read current worktree source directly after the attempted lookup.
  No index created. Superpowers skills remain unavailable; equivalent workflow used.
- Preserve prior screenshots, hashes, raw RED evidence and the earlier CI guards.
  No production timeout, retry, skip or business-rule changes are planned.

## Part 1 — composite opacity for both measured pixels

- Files: `tests/frontend/readability-measurement.ts`, browser probe tests.
- Compose foreground and background from the measured element through its ancestor
  groups, applying each group's opacity once after combining its child with its
  own background. Composite the resulting pixels onto the white canvas last.
- Placeholder pseudo-element opacity applies to its text before element group
  opacity. Normal element opacity must not be counted twice.
- Add Chromium controls for opaque/direct/ancestor/nested opacity, placeholders,
  alpha colors and contrasting ancestor backgrounds. Require low contrast to fail,
  including the reported parent-opacity 0.3 case; keep readable-opacity positives.
- Run the old callback to establish RED, then all probe cases and affected API E2E.
- Commit: `test(ux): composite ancestor opacity in readability measurements`.

## Part 2 — reserve a fresh evidence directory before runtime work

- Files: capture script, small output-directory helper, frontend unit tests, README.
- Default to a newly reserved directory under ignored `build/readability-captures`.
  Explicit output paths must be new; atomically refuse existing directories/files
  before launching Chromium or resetting the fixture. Print the chosen directory.
- Validate phase before creating output. Leave partial new captures available for
  diagnosis; never silently replace or remove earlier evidence.
- Verify distinct default outputs, explicit-path refusal, unchanged sentinels and
  actual CLI refusal before browser/database work. Update invocation instructions
  so each before/after invocation uses its own fresh directory.
- Commit: `fix(tooling): prevent capture from replacing historical evidence`.

## Final checks and handoff

- Use inspected Node 24.x, npm 12.2.0 and the isolated Python environment.
- Fresh dependency install/audit; format/lint/typecheck, full frontend unit/mock
  E2E and affected real-API cases. Run required backend quality checks and affected
  MySQL regressions after the base merge, preserving short deadline coverage.
- Run capture with a nondefault fictional password into a fresh default directory;
  verify original evidence hashes remain unchanged. Publish only dated sanitized
  evidence with exact Git blob identities, keeping private logs outside the repo.
- Review the complete PR diff and update existing draft PR #138. Push feature
  commits, inspect all configured workflows at the final head (push duplicates
  included), download actual failed logs before further edits. No merge/deploy.
