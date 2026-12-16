# SUP-03 · ADMIN advisor pagination

14 December 2026 · [Issue #161](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/161) · [B01 handoff for #150](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/150) · [Intake T06 and T12](../../tasks/support-intake-acceptance.md)

## Before and after

The [browser regression](../../../tests/frontend/api-e2e/support-intake-advisors.spec.ts) uses a fictional request and two independent ADMIN sessions. The first selects an advisor on a page of 20. The second reads all 21 separately and removes only the final advisor's scope through the routing API. The first session follows its own saved cursor. Both builds received HTTP 200 with an empty page and no next cursor.

| Chromium | Original empty continuation            | Fixed empty continuation                        | After return                                            |
| -------- | -------------------------------------- | ----------------------------------------------- | ------------------------------------------------------- |
| Desktop  | [No return action](before-desktop.png) | [Tab to return](desktop-empty-continuation.png) | [Focus on the cleared selector](desktop-first-page.png) |
| Mobile   | [320 px](before-mobile.png)            | [320 px](mobile-empty-continuation.png)         | [390 px](mobile-first-page.png)                         |

- **Before** · The API build from develop `dda95650c47ac16c6bce8b461971f849d75299f4` showed the first-page guidance. Both [recorded failures](before-summary.json) are the missing return button at line 93 of the regression. The initial [component run](../../../tests/frontend/components/support-intake.test.tsx) also failed the empty and failed continuation cases, with 10 passing.
- **After** · Source `94db3374f509b191119ebe5420f63d673a7a4c67` includes the tested application, harness and tests. The [same two case IDs passed](after-summary.json) alongside the existing intake flows. Tab and Enter operated both page controls on desktop. The return button fit fully at 320 and 390 CSS pixels without horizontal overflow. A tap at 390 returned to page one.
- The new GET used the same request and purpose without a cursor. The same 20 advisors returned with no selection. Paging issued no support POST. After an explicit different selection and save, a fresh API read confirmed the selected advisor, purpose, CLASSIFIED state and version 2. Exactly one classification POST was observed.
- The component suite also covers distinct first-page guidance, retry on either page, returning during a pending read, a late previous-purpose result, a stale option and server rejection after eligibility changes. The [MySQL fixture test](../../../tests/backend/integration/test_frontend_catalog_harness.py) verified one eligible advisor before seeding, 21 after seeding and restoration of the original users and catalog after reset.

## Reproduce in an isolated lab

Windows, Node 24.18.0 for the API builds and focused runs, Node 24.19.0 for full Vitest, npm 12.2.0, Next 16.4.6, Playwright 1.64.0, Python 3.12.14, MySQL 8.4.11 and Alembic head `20261212_1200_support`. Use the repository dependencies and a disposable MySQL instance. Supply `MYSQL_TEST_URL` privately, set `FRONTEND_E2E_PYTHON` to the environment's Python and `PYTHONPATH=src/backend`. Build with `NEXT_PUBLIC_APP_MODE=api` and the local API upstream on port 8101. The harness creates and cleans its own schema.

For the failing browser run, build the original frontend first, then use the fixture and browser spec from the tested source against that build. Run only `support-intake-advisors.spec.ts`. Rebuild the fixed source before the combined run.

```sh
npm --workspace src/frontend run format:check
npm --workspace src/frontend run lint
npm --workspace src/frontend run typecheck
npm --workspace src/frontend run test -- support-intake.test.tsx
npm --workspace src/frontend run test -- --maxWorkers=3
npm --workspace src/frontend run build
npm --workspace src/frontend run test:e2e:api -- support-intake.spec.ts support-intake-advisors.spec.ts
python -m black --check tools/scripts/frontend_e2e_backend.py tests/backend/integration/test_frontend_catalog_harness.py
python -m ruff check tools/scripts/frontend_e2e_backend.py tests/backend/integration/test_frontend_catalog_harness.py
pyright --pythonpath .venv/Scripts/python.exe
python -m pytest tests/backend/integration/test_frontend_catalog_harness.py tests/backend/integration/test_support_intake.py tests/backend/unit/test_support_contract.py -q -ra --require-mysql
python tools/scripts/export_openapi.py --output build/issue161/openapi.yaml
```

Formatting, lint, type checks and API build passed. OpenAPI matched the checked-in file byte for byte. Vitest passed 711/711 including 17 intake tests. Pytest passed 36/36. Real API Playwright passed 14/14 across both projects with zero retries. No selected cases were skipped.

## Review boundary

Local Git merge previews against #164 at `73fe515` and #166 at `5c282ea` were conflict-free individually. These previews did not run the combined application. Check the current GitHub merge candidate, obtain independent review including keyboard and mobile behavior, and repeat B01 on the final candidate under #150. This lab run establishes no release approval.
