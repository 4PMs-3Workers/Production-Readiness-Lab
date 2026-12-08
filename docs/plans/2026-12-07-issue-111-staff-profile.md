# Issue #111: read-only current-staff profile

Baseline: e4da7fa6cab4d3cc44fdcf100d3c4f97dfaf9e03 (origin/develop).
Branch: feature/issue-111-staff-profile.

## Design and acceptance

Use only the authenticated STAFF identity already verified by ApiProvider through auth/me.
The staff layout owns loading/error/retry/anonymous/wrong-role guards and hides private UI
while focus revalidation runs. The page must not cache a second identity or query students/me,
accept an account ID, display credentials or invent faculty/specialty metadata. No backend,
schema or edit operation changes. Preserve PortalNavigation compact disclosure and keyboard behavior.
Add profile to the staff section, menu, breadcrumb and both safe login return-path contracts.
UX-07/BIZ-03.4 handoff: profile is a staff section at /staff/profile; only verified identity fields
are rendered. Future enrichment needs a separate data contract and must retain these guards.

## Commit 1 — feat(staff): add read-only current-user profile

- Add staff route and session-derived card with responsive wrapping.
- Integrate profile section, active navigation, breadcrumb and safe return path.
- Tests first: fields/read-only/no student request; loading/error/retry; anonymous/wrong roles;
  expiry, focus revalidation/account switch and return paths with the real provider.
- Run targeted component/session/layout/guard suites, formatting, lint and typecheck.

## Commit 2 — test(staff): verify profile navigation and session isolation

- Add real API E2E for direct reload, expiry/login return, wrong roles/account switching,
  keyboard navigation, desktop and 320/390px overflow and screenshots.
- Run frontend suite/build, affected API E2E and MySQL tests when available; audit lock roots;
  run required Python Black/Ruff/Pyright and rollout family. Record exact observed limitations.
- Add dated verification/handoff and demo instructions. Preserve historical evidence.

## Delivery

Review staged and full base diff; push feature branch; create/update draft PR to develop.
Inspect all configured workflows on latest head and download failing job logs before fixes.
Issue requires merge before closing; use Refs #111 while PR remains unmerged.
No merge/deploy. Existing root .gitignore change remains untouched.

## Environment observations

Superpowers skills were not found in the available skill catalog or local skill roots;
using equivalent design, plan, test-first, debugging and verification steps.
Main CodeGraph reflects an older checkout; compared changed files and read worktree source
for the newer compact menu. No index created. Actual initial Node is 26.13.1/npm 11.20.0;
use isolated pinned Node 24.19.0/npm 12.2.0 for project checks.

## Plan adjustment and review

Fresh audit found GHSA-3924-r96c-gp9w in the base minimatch 11.0.8 pin.
A separate logical commit patches only minimatch to 11.0.10; npm and all Python
lock-root reports then pass the existing gate with zero findings/exceptions.
This adds a dependency repair commit between feature implementation and E2E handoff.

Review is an AI self-review using the actual base diff, session/provider call paths,
tests, browser screenshots and Git staging checks. No independent human review or
Superpowers reviewer tool is claimed. PR remains draft for team review and merge.
