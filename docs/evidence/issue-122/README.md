# DEMO-02 / issue #122 verification

The [8 December midnight follow-up](midnight-followup/README.md) records the corrected
event timestamps, boundary regressions and plan-hash compatibility behavior. The
receipt and results below remain unchanged historical observations from 7 December.

Local observations recorded on **7 December 2026**. These are fresh local runs,
not a claim about a GitHub workflow that has not completed. Review current CI on
the final PR head separately.

## Identities and fixture receipt

- Integration base: `4027eef0b91be3796908be7b81d71881f49d5272` (`develop`, including #112).
- Final implementation source: `cd2444eea8c4fb370ee5a7e754d0085a44366216`.
- Schema: `20261127_1200_quota_acct_merge`; isolated MySQL **8.4.11**, InnoDB.
- [Exact source identities](source-identities.json) use Git blob bytes, not Windows
  CRLF working-file hashes. The documentation delivery does not change these files.
- [Fictional scenario receipt](receipt.json): `core-v1`, anchor
  `2026-12-07T15:14:57.780785+00:00`, timezone `Asia/Ho_Chi_Minh`, quota 3,
  step 15 minutes, horizon 7 days, base weekly windows and purpose durations.

The authenticated walkthrough generated this receipt on the final implementation
source before accepting the pending proposal. It reports **35 appointments,
9 proposals, 138 notifications and 72 audits including the initialization receipt**.
Receipt hashes identify the manifest, current configuration and concrete row plan;
they are described in the [scenario contract](../../tasks/demo-scenarios.md).
Only fictional identities and scenario UUIDs are published. Database names/URLs,
passwords, session/CSRF tokens, request hashes and raw logs are excluded.

## Observed commands and results

The Windows checkout used the repository's `.venv`, pinned development dependencies,
Black 26.10.1, Ruff 0.14.0 and Pyright 1.1.407. MySQL tests ran through an existing
untracked local Docker helper, `build/issue47-followup-migration.py`, which starts
an owned `mysql:8.4.11` container on a loopback ephemeral port, exports
`MYSQL_TEST_URL`, invokes pytest with `--require-mysql`, and cleans only that owned
container/network. The helper's historical filename does not identify the dataset.
Tests create and migrate a fresh UUID-owned schema for each case; scenario targets
use `prl_demo_scenarios_<uuid>`, independently of ordinary test/load schemas.

| Verification | Observed result |
|---|---|
| Seed/scenario unit families (`test_demo_seed_manifest.py`, `test_demo_operator.py`, four `test_demo_scenario_*.py` files) | 168 passed; one existing POSIX-umask test skipped on Windows. |
| Combined base seed + scenario + API MySQL run, implementation source `88a4984` before the additional audit-ownership refusal cases | 45 passed, zero skipped, 456.53 seconds. |
| Final `test_demo_scenarios.py`, including unrelated/extra business audits | 22 passed, zero skipped, 288.51 seconds; equivalent source committed as `cd2444e`. |
| Final authenticated `test_demo_scenario_api.py` on `cd2444e` | 1 passed, zero skipped, 18.17 seconds; receipt above captured from passing JUnit stdout. |
| Backend workflow Black/Ruff scope, including the explicit scenario CLI | 464 files unchanged by Black; Ruff passed. |
| Whole-project Pyright | 0 errors, warnings or informations. |
| Scenario CLI `--help`, real CLI initialization/replay/wrong target | Entry point passed; MySQL assertions cover JSON receipt, exit codes and unchanged persisted state. |

The broader backend unit run reported 1738 passed, one POSIX skip and one release
manifest assertion failure: three pre-existing local configuration files had CRLF
bytes despite their committed `eol=lf` attributes. Only files whose content was
otherwise byte-for-byte equal after CRLF-to-LF comparison were restored from their
exact committed blobs (`Dockerfile.backend`, `Dockerfile.frontend`, image lock).
No hash comparison, expected hash or source content was changed. The complete
`test_release_manifest.py` family then passed **61/61**. These checkout repairs
produce no tracked content diff; Linux CI remains the final whole-suite check.

Reproduce the functional commands on a dedicated local MySQL 8.4 test server:

```sh
python -m pytest tests/backend/unit/test_demo_seed_manifest.py tests/backend/unit/test_demo_operator.py tests/backend/unit/test_demo_scenario_manifest.py tests/backend/unit/test_demo_scenario_schedule.py tests/backend/unit/test_demo_scenario_rows.py tests/backend/unit/test_demo_scenario_command.py -q
python -m pytest tests/backend/integration/test_demo_seed.py tests/backend/integration/test_demo_scenarios.py tests/backend/integration/test_demo_scenario_api.py --require-mysql -q
python -m pytest tests/backend/integration/test_demo_scenario_api.py --require-mysql -q --junitxml=build/demo-scenario-api.xml -o junit_logging=system-out
```

## Acceptance observations

- Fresh targets contain every requested appointment/proposal state. The persona
  at quota has exactly the configured 1/3/7/18 active appointments in MySQL; no
  active student/staff overlaps occur and configured quota is never rewritten.
- Relative scheduling tests instantiate three anchors (including weekends around
  DST changes), three timezones and four quotas. Every original/current/proposed
  interval is checked against the existing slot generator; the occupied window
  has no remaining fitting slot. Unrepresentable configuration fails closed.
- Immediate replay executes no DML and preserves whole-table snapshots. Rerunning
  the base seed remains a no-op. Later profile/password edits are preserved by
  scenario replay. Calendar/configuration/row changes and missing/foreign receipts
  are refused without overwrites.
- Injecting failure after business inserts rolls back all scenario tables and the
  receipt; retry produces one complete dataset. Concurrent initializers produce
  one insert result and one verified replay result. Unknown schema, inactive
  participants, ordinary test/load names, wrong selected database and unrelated
  business/audit identities are refused with sanitized diagnostics.
- API walkthrough uses actual password login and signed session/CSRF cookies,
  without authentication overrides: empty history/profile for the new persona;
  history/inbox totals matching MySQL; unread filtering; foreign-owner 404 versus
  owner 200; quota 409 on a genuinely free interval with no business side effects;
  occupied/unavailable morning excluded while afternoon slots remain; stopped
  staff-purpose hidden from catalog but visible as false to its staff owner.
- The pending owner accepts through HTTP; the stored appointment moves to the
  proposal interval/location and `UPCOMING`, the proposal becomes `ACCEPTED`, and
  exactly one audit plus two recipient notifications are added. Initialization
  subsequently refuses to rewind that changed application state.

Resetting a target and future BIZ-03/04 schema/features remain outside this delivery.
The [published extension interface](../../tasks/demo-scenarios.md#extension-interface-biz-035-and-biz-048)
defines their later manifest/schema/version/receipt and verification obligations.
