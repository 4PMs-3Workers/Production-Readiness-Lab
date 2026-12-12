# Observed baseline verification — 12 December 2026

Local source: `5a5f39d3cad3a29db640514c0405385712cf5de9`. The #114 fix from
PR #152 is already included; production behavior was not changed for this run.
[verification.json](verification.json) retains input Git blobs, tool versions,
safe browser summary and the baseline CI inventory.

## Local #114 re-verification

| Check                          | Actual result                                              | Scope                                                                                                                                 |
| ------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Unavailability component suite | **16 passed**, no skips                                    | 21 → 20, valid page 22 → 21, final row 1 → 0, concurrent 41 → 19, filtered/unknown recovery; create/retry/timezone behavior retained. |
| Production API-mode build      | **Passed**                                                 | Native loopback frontend/API, repository-pinned npm and assessed application source.                                                  |
| Real API/MySQL pagination E2E  | **2 passed**, complete expected set, no retry/global error | Desktop/mobile each create 21 owned periods, delete the only page-2 row, then observe page 1, total 20 and 20 real rows.              |
| Additional real SQL guard      | **1 passed**                                               | Existing cross-day UTC unavailability replay-receipt regression.                                                                      |
| Fixture cleanup                | **Completed**                                              | Only label-verified UUID-owned disposable MySQL 8.4.11 resources removed.                                                             |

Underlying commands executed from the checkout with its venv and isolated private
`MYSQL_TEST_URL`; no database URL or credential is included here:

```sh
npm exec --yes --package=npm@12.2.0 -- npm --workspace src/frontend run test -- \
  tests/frontend/components/staff-unavailability.test.tsx

# Build environment: NEXT_PUBLIC_APP_MODE=api,
# API_UPSTREAM_URL=http://127.0.0.1:8101; activated venv for the API harness.
npm exec --yes --package=npm@12.2.0 -- npm --workspace src/frontend run build
npm exec --yes --package=npm@12.2.0 -- npm --workspace src/frontend run test:e2e:api -- \
  staff-portal.spec.ts --grep 'unavailability deletion returns to page 1'

python -m pytest \
  tests/backend/integration/test_staff_configuration.py::test_cross_day_utc_replay_precedes_conflict_and_keeps_receipt \
  --require-mysql -q
```

The private launcher ran the SQL case and browser driver in one owned MySQL
fixture. Its two-case wrapper JUnit is not two extra browser attempts. Do not add
overlapping counts. This real-API browser automation proves the pagination case;
the independent human #126 UI/operator/worker/reset run remains unverified.
Raw logs, credentials and private fixture state stay outside tracked evidence.

## Baseline CI source tracing

The [source artifact](source-identity.json) from run `48948835081` records:

- PR head: `f40f898a1ea0ef7e18dc5fd61c996f7bd7966e44`.
- Checkout: `26f1b703c5b93c224c73ab7485b6918e507b1310`, workflow ref
  `refs/pull/156/merge`; the untrusted PR record has `pr_merge_sha=null`.
- Actual later merge: `5a5f39d3cad3a29db640514c0405385712cf5de9`.
- Checkout/merge repository tree: `c72bc31a2a585eb60c9de187fcb520f48f64ab4c`.
- Inspected backend, frontend and real-API checkout logs all show `26f1b703`;
  run/head/event IDs and successful conclusions are retained in the JSON.

The baseline backend suite passed 3,151 tests, seven deselected and zero skips.
Frontend passed 687 unit/component tests, 124 mock E2E attempts and 264 real-API
desktop/mobile attempts, with zero global errors. All sixteen push/PR workflows
for that head succeeded. Intentional reusable/publish skips on PR events are not
additional executed verification.

Equal trees establish source content, not identical OCI source labels or trusted
publication. Final-candidate CI remains unverified until the final integrated
source is selected and checked under #148's effective policy. The preparation
PR's own checks belong in its description; they do not create a manifest or GO.
