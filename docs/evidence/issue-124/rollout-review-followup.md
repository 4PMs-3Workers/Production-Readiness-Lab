# Routing rollout review follow-up

Addresses both findings in [the PR review comment](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/154#issuecomment-7624181677).
The exact integration predecessor remains develop
`1e7b5cf787aa592f435261b2ddfe3918104a28c4`, schema
`20261127_1200_quota_acct_merge`.

| Finding                                                    | Change and observable assertion                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actual predecessor rejected before migration               | The CLI resolver selects `ROUTING_TRANSITION`. Hash-checked captured Git blobs prove all three supported profiles, including a rebound host; an unreviewed byte change remains refused.                                                                                                         |
| Actual merge-head recovery rejected                        | Controller preflight accepts the complete predecessor catalog and runs a routing-only downgrade from the verified candidate. MySQL tests preserve quota 7 and an unchanged soft-delete row through downgrade/re-upgrade. Populated routing or nonzero revision refuses before DDL.              |
| No interval to prepare routing before smoke                | The real CLI records nonzero `routing-preparation-required`, retaining the candidate, original stable pointer and durable recovery requirement. An ADMIN prepares reviewed data between invocations. Same-reference `--resume` must pass the full booking/replay/cancel smoke before promotion. |
| Rehearsal prepared hidden SQL inside smoke                 | Both transition rehearsals use an explicit authenticated ADMIN API step outside the smoke callback. The new actual-base rehearsal runs `rollout.main()` and its real factory/resolver/controller against OCI images and MySQL; only fixture namespace, bind and state locations are adapted.    |
| Recovery can lose its target or leave an uncertain booking | Real-CLI transport tests reopen fresh runtimes, retain migration state across a transient image preflight refusal, preserve a refused rollback's pending deploy, and resume successfully. Smoke reconciles/cancels an existing private intent before checking current routing.                  |

Observed locally on 12 December 2026 with the pinned Python environment:

- The full related rollout unit family: **220 passed**.
- Native deployment CLI plus real-factory transition regressions: **8 passed**.
- Required isolated Docker MySQL **8.4.11** migration/backfill/rollback suites:
  **13 passed**, zero skips. The runner verified ownership before cleanup.
- Pyright: **0 errors and 0 warnings** across 565 analyzed files.

These are overlapping suites, not an aggregate unique-test count. Local Windows
cannot execute the Linux-only OCI rehearsal directly. The required
`Serialized deployment and verified rollback` job runs both historical and
actual-base rehearsals without skipped prerequisites; inspect the latest
[PR checks](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/154/checks)
and its `routing-transition.json` artifact for that execution's SHA and result.
No production target or institution mapping was changed.

Relevant regression sources:

- [Exact configuration and CLI tests](../../../tests/backend/unit/test_rollout_cli.py),
  [real CLI recovery](../../../tests/backend/unit/test_rollout_cli_transition.py),
  [preparation/uncertain booking tests](../../../tests/backend/unit/test_rollout_routing_preparation.py).
- [Real MySQL native rollback](../../../tests/backend/integration/test_routing_deploy_rollback.py),
  [migration/backfill assertions](../../../tests/backend/integration/test_routing_migration.py).
- [Actual-base CLI rehearsal](../../../tests/rollout/test_routing_cli_transition.py),
  [explicit reviewed ADMIN fixture](../../../tests/rollout/routing_preparation.py).
- [Operator checkpoint and recovery procedure](../../tasks/serialized-release-rollback.md#upgrade-the-actual-develop-host-to-facultyspecialty-routing).
