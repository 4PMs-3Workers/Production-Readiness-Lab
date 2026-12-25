# Midnight timestamp correction — 8 December 2026

Addresses the [PR #131 review comment](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/131#issuecomment-7504223608)
on reviewed head `1391d75d9583fb7ab2188c2634bfb57c89133c3b`. These are fresh local
observations; inspect GitHub checks separately on the final follow-up head.

## Correction and compatibility

At anchor `2026-12-07T16:59:59.999998Z` in `Asia/Ho_Chi_Minh`, the former synthetic
offset advanced the second replacement proposal's creation to its expiry. Production
code now uses `scheduled.created_at` for proposal creation and immediate non-expired
resolution. Expiry calculation and the database `expires_at > created_at` CHECK are
unchanged. `EXPIRED` still resolves after expiry. Appointment updates, audit timestamps
and both recipient notifications follow the selected event instant; versions and
pending-ID preconditions retain lifecycle/replacement ordering when timestamps tie.

The authored `core-v1` manifest and scenario IDs are unchanged. Timestamp derivation
changes the concrete plan hash. The [same-anchor comparison](source-and-plan-comparison.json)
records original and corrected hashes with identical anchor, manifest and configuration:

- Original plan: `a32783b0f36c6977efa9cd99bc92f177ec2c660fd8e722661c861792f89cf701`.
- Corrected plan: `dbc980a390425520dda735d47f252c4a4eb7c22b52640a042bb5c6108b6697fb`.

The published [original receipt](../receipt.json) and historical source evidence remain
unchanged. A real MySQL regression checks that this original plan identity is refused
on its original business date, so refusal is independent of anchor age. It asserts no
INSERT/UPDATE/DELETE and unchanged snapshots, including the receipt. The loader is
unchanged and does not adopt or rewrite an earlier plan. Use a fresh explicitly named
demo target following the [operator contract](../../../tasks/demo-scenarios.md).

## Observed verification

Fixed generator/unit source: `990474b13a71f53a34f4312f3c70ac8036237783`. Exact Git blob
and SHA-256 identities for that source and the additional MySQL regression test are in
the [comparison record](source-and-plan-comparison.json). Schema remains
`20261127_1200_quota_acct_merge`; MySQL tests used an owned isolated **8.4.11** container
and per-test migrated UUID targets, with no changes to a shared application database.

| Check | Result |
|---|---|
| Boundary regressions before the source fix | 12 failed as expected: the six pre-midnight cases violate expiry ordering; the remaining cases demonstrate the unwanted event offset. |
| Manifest/schedule/row/CLI unit families after the fix | 81 passed, zero skipped, 6.18 seconds. |
| Real MySQL scenario, midnight and API regression modules | 33 passed, zero skipped, 286.38 seconds. |
| Black workflow scope | 465 files unchanged. |
| Ruff workflow scope / whole-project Pyright | Passed / zero errors, warnings or informations. |

The unit matrix uses the last two microseconds before local midnight, midnight itself
and the first microsecond after it, for `Asia/Ho_Chi_Minh`, UTC and New York. It checks
strict creation-before-expiry, bounded non-expired resolution, expired resolution at
or after expiry, replacement versions/hash preconditions, aligned audit/notification
times, no event creation beyond the anchor and deterministic bundle digests.

Nine MySQL boundary cases cover the last two microseconds and midnight in those three
zones, asserting persisted times and snapshot-preserving replay. Existing transaction
failure/rollback/retry, conflict, concurrency and real CLI tests were rerun. The real
API walkthrough authenticates the authored personas and accepts a pending proposal,
asserting persisted appointment/proposal changes and exactly one audit/two notices.

The [fresh fictional receipt](receipt.json) was captured from that passing API test:
anchor `2026-12-08T07:21:38.975491+00:00`, 35 appointments, 9 proposals,
138 notifications and 72 audits. Its plan hash differs from the same-anchor comparison
because its initialization anchor is different. No credentials, connection URLs,
session/CSRF tokens or raw request hashes are published.

```sh
python -m pytest tests/backend/unit/test_demo_scenario_manifest.py tests/backend/unit/test_demo_scenario_schedule.py tests/backend/unit/test_demo_scenario_rows.py tests/backend/unit/test_demo_scenario_command.py -q
python -m pytest tests/backend/integration/test_demo_scenarios.py tests/backend/integration/test_demo_scenario_midnight.py tests/backend/integration/test_demo_scenario_api.py --require-mysql -q --junitxml=build/demo-midnight.xml -o junit_logging=system-out
```

Local MySQL execution used the existing untracked Docker helper described in the
[initial evidence](../README.md#observed-commands-and-results), with the three modules
above passed as its pytest arguments. Raw RED/GREEN JUnit logs remain in ignored
`build/issue122-followup/`; only sanitized observations and fictional receipts are saved here.
