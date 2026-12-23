# Issue #182 — logout and role-aware login destinations

## Behavior

An explicit successful logout replaces the current URL with `/login`, including
logout from the login screen itself. Mounted student, staff and admin gates use
the explicit logout reason to avoid restoring the previous `returnTo` value.
Automatic session loss still preserves a supported destination for reauthentication.

Login uses the authenticated account's existing role-specific return-path helper.
The student helper now accepts only student pages. Unsupported or cross-role
destinations fall back to the role's landing page:

| Role    | Landing page          |
| ------- | --------------------- |
| STUDENT | `/home`               |
| STAFF   | `/staff/appointments` |
| ADMIN   | `/admin/accounts`     |

Valid destinations within the same portal keep their existing behavior. For
example, a student can return to `/notifications?page=2`, while a student signing
in with `returnTo=/staff/profile` goes to `/home`.

The logout confirmation, private-state cleanup, session identity checks, unknown
outcome recovery and server-side permissions retain their existing contracts.
An already invalid session during explicit logout also returns to clean login.
There are no API, database, dependency or deployment changes.

## Regression coverage

- Component tests distinguish explicit logout from automatic session loss for all
  three roles, including logout on the login screen and session loss during logout.
- Login component tests assert each role's destination and signed-in portal link
  with missing, same-role and cross-role return paths.
- Browser tests switch accounts in all six cross-role directions and exercise the
  nine role/return-portal combinations on desktop and mobile against the real API.
- Existing logout browser tests require the exact `/login` URL after success and
  retain their persisted revocation, old-cookie replay and Back-navigation checks.
- Four existing provider test fixtures supply a router because the provider now
  navigates after explicit logout, even when there is no protected-page gate.

## Local verification

On 2026-12-23, Node 24.19.0 and npm 12.2.0 installed the unchanged lockfile.
The original implementation failed six focused regression cases: three student
cross-role returns and explicit logout for each of the three roles.

After the fix, the final login/logout component files passed 52 tests, and the
four updated provider fixtures passed 23 tests. Formatting, lint, typecheck and
the production API-mode build passed. Full-suite and real MySQL 8.4.11 E2E results
are recorded in the associated PR. Local lab results do not certify the deployed
website; rollout is separate from this change.
