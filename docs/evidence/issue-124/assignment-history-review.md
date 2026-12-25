# Staff routing assignment history review follow-up

Addresses [the inactive-history form finding](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/154#issuecomment-7643152339)
against `7b06a90c4f853ff81b2ce490d0d80c893432d937`.

The form now counts selected faculty memberships and active scopes, retaining inactive
scope rows for display. It sends only the desired active configuration. The backend's
existing replacement behavior deactivates omitted grants and retains their IDs/history;
the request limits and authorization/version checks are unchanged.

Observed locally on 12 December 2026, with Node 24.18.0/npm 12.2.0 and the pinned
Python environment:

- New real-component regressions initially failed at all four history boundaries:
  50 memberships/200 scopes disabled the action, while 49/199 still resubmitted
  inactive rows. After the fix, all **8 form regressions passed**. They also cover
  the actual active limits, releasing capacity, reactivation without duplicate
  display rows and deactivating a faculty with its scopes.
- The complete frontend unit/component suite passed **671 tests**, zero pending.
- The ADMIN routing suite passed **13 tests** on isolated Docker MySQL 8.4.11,
  zero skips. Four new parameterized cases cross 49/50 inactive memberships with
  199/200 inactive scopes, apply a new active configuration, verify original
  scope IDs/timestamps and retained rows, check current-version no-op audit counts,
  and reactivate an original scope without changing its ID or existing acceptance.
- Production build and all **6 routing E2E cases passed** against the real API/MySQL
  on desktop and mobile, with zero retries or global errors. The ADMIN flow verifies
  the actual active-only PUT, retained inactive history and same-ID reactivation.
- TypeScript, ESLint, Prettier, Black, Ruff and Pyright passed.

Regression sources: [form component](../../../tests/frontend/components/routing-staff-form.test.tsx),
[ADMIN MySQL assertions](../../../tests/backend/integration/test_admin_routing.py),
and [real API desktop/mobile routing flow](../../../tests/frontend/api-e2e/routing.spec.ts).
The browser flow inspects the actual outgoing active-only PUT, reloads inactive
history from FastAPI and verifies reactivation keeps the original scope ID.

Suites overlap; these counts are not a total of unique tests. The latest
[PR checks](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/154/checks)
bind CI results to the final head. All database fixtures are fictional and owned;
no production assignments were edited.
