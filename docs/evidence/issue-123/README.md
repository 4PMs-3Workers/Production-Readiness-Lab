# Owned demo reset verification — 8 December 2026

Implementation started from `develop e788e318ed0f1b8bcbb1406c38592e014667bf27`, after
#122/PR #131 and #115/PR #135 were merged. The tested reset implementation source is
`4e258761d7bf8dcc640c40e91bdeef1c94960072`; the delivery also adds the
[operator runbook](../../tasks/demo-reset.md) and these evidence files.
The integration base was subsequently updated to `develop b73f6946301edb5bcc27e9ba7977ebb78f47c162`,
which merged the reviewed keyboard-menu correction in PR #136 while CI was running.
Every recorded reset-source Git blob remains identical after that rebase; the source
record separately identifies the rebased reset source and current integration base.
[Source identities](source-identities.json) record exact Git blob IDs and SHA-256
of Git blob bytes, independently of Windows checkout line endings. Runtime schema
is `20261127_1200_quota_acct_merge`; core/base/configuration/plan identities appear
in the [sanitized actual reset receipt](receipt.json).

## Isolation and observed receipt

All MySQL runs used newly created, loopback-only Docker **MySQL 8.4.11** containers,
random ephemeral credentials and per-test UUID schemas migrated by official Alembic.
The helper verifies its own Docker labels before removing its container/network.
The reset fixture verifies its generated target was absent before provisioning and
cleans only that target. A separately migrated schema acts as an unchanged sentinel.
No shared application, ordinary `prl`, production, system or externally supplied
database was reset. The recorded server/port/UUID target was disposable and removed
by fixture cleanup; this receipt is evidence, not an operator confirmation to reuse.

The final smoke receipt was captured at `2026-12-08T14:54:04.196633+00:00` from the
passing test on the source above. It records restoration of 42 users, removal of
three genuine old sessions, preservation of quota **7**, five purposes, ten service
windows and the singleton policy. The core rebuilt **39 appointments, 9 proposals,
146 notifications and 76 scenario audits** plus the retained independent owner marker.
Default quota 3 would produce a different fixture; reset used the current configuration.
No credentials, ownership secret, private owner/plan file, raw password/request hash,
database URL, session cookie or CSRF token is published.

## Commands and observed results

Local tooling: Python **3.12.14**, SQLAlchemy **2.0.44**, asyncmy **0.2.16**, Alembic
**1.16.2**, pytest **9.0.3**, Black **26.10.1**, Ruff **0.14.0**, Pyright **1.1.407**;
Node **24.18.0**, npm **12.2.0**, Prettier **3.9.10**. CI independently uses its
workflow-pinned Linux/Python 3.11 environment; local results are not a claim about CI.

| Scope                                                                | Actual local result                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend unit + non-load diagnostic tests                             | 1,876 passed in 170.75s; two skips described below.                                                                                                                                                                                                                         |
| Dedicated reset contract/CLI unit tests                              | 24 passed; repeated final run 1.36s.                                                                                                                                                                                                                                        |
| Fresh-only provisioning                                              | 2 passed, 25.22s; existing target/file unchanged, no enrollment.                                                                                                                                                                                                            |
| Preview/catalog/isolation                                            | 16 passed in the expanded run; the additional restricted-user case initially failed at fixture creation because its generated MySQL username exceeded 32 characters. The fixture was corrected and that case passed in 12.75s. No assertion or privilege guard was relaxed. |
| Atomic apply + actual CLI                                            | 10 passed, 250.21s: profile/config preservation, exact confirmation, TTL/stale-state/credential refusals, rollback at three write phases, repeated reset and no-DML retry.                                                                                                  |
| Auth/booking + ambiguous COMMIT + midnight rollback                  | 3 passed, 95.36s. Final receipt-producing auth/booking test reran on the recorded source: 2 passed, 56.86s (auth/booking plus refusal of a replacement revision view before reading it).                                                                                    |
| Existing base seed, scenarios, midnight and scenario API regressions | **57 passed, zero skipped**, 503.90s.                                                                                                                                                                                                                                       |
| MySQL load fixture lifecycle plus reset contract                     | 21 passed, zero skipped, 51.87s; includes the MySQL case skipped in the unit-only environment.                                                                                                                                                                              |
| Backend Black/Ruff workflow scope                                    | Passed; 485 Python files unchanged by Black.                                                                                                                                                                                                                                |
| Whole configured Pyright scope                                       | Zero errors, warnings or informations.                                                                                                                                                                                                                                      |
| New runbook/evidence formatting, CLI `--help`, Git diff checks       | Passed.                                                                                                                                                                                                                                                                     |

The unit-only run lacked `MYSQL_TEST_URL` for the load schema acceptance test; it
was rerun successfully with required MySQL as shown above. The other skip is the
existing POSIX umask test, explicitly unavailable on Windows. Its Linux result
must be read from current-head CI. Existing httpx per-request-cookie deprecation
warnings in the load test family were observed without changing their behavior.

The reset family contains **33 distinct real-MySQL cases**, exercised across the
scoped runs above. Negative coverage includes wrong actual server/marker/component,
foreign accounts/audits, extra tables/columns, triggers/routines/events, incoming
cross-database references and incomplete metadata privileges. Before/after snapshots
prove refusal does not write business rows or modify the sentinel. Preview is also
observed through SQL events to issue no DML/DDL. Competing confirmed operators cannot
advance the same plan beyond one generation; explicit shutdown remains required.

Injected exceptions after deletions, account updates and before audit inserts prove
all tables and the owner marker roll back together, then the same plan succeeds.
An ORM `after_commit` exception simulates a lost reply after the database committed:
retry returns the durable receipt without changing any row. A clock boundary after
writes proves the final freshness check rolls everything back at business midnight.

The auth smoke uses real cookies, CSRF, role passwords and current availability,
without auth overrides. All three old role sessions return 401; replaced passwords
fail and new passwords authenticate. Booking creates one persisted appointment,
one audit and two notices; idempotent retry adds nothing. Replaying the completed
reset preserves this new booking and new sessions. Only a newly previewed/confirmed
reset clears them. The existing base seed remains insert-only and preserves quota 7.

Reproduction on an independently provisioned test server, with private `MYSQL_TEST_URL`:

```sh
python -m pytest tests/backend/unit tests/load -m 'not load' -q
python -m pytest tests/backend/integration/test_demo_reset_provision.py tests/backend/integration/test_demo_reset_preview.py tests/backend/integration/test_demo_reset_apply.py tests/backend/integration/test_demo_reset_cli.py tests/backend/integration/test_demo_reset_isolation.py tests/backend/integration/test_demo_reset_smoke.py --require-mysql -q
python -m pytest tests/backend/integration/test_demo_seed.py tests/backend/integration/test_demo_scenarios.py tests/backend/integration/test_demo_scenario_midnight.py tests/backend/integration/test_demo_scenario_api.py --require-mysql -q
```

Local execution used the existing ignored `build/issue47-followup-migration.py`
helper with those pytest modules as arguments. It creates and removes only its
UUID-labelled isolated lab server and injects its private test URL. Raw JUnit runs,
including intermediate failures, remain ignored under `build/issue123/`; only sanitized
observations and the fictional receipt are committed. Inspect every GitHub workflow
on the final PR head separately; no test skips, global deadline increases, weakened
assertions or security exceptions were added to obtain green.

## CI-discovered responsive keyboard race

The initial delivery head `4c9cfa0ba3d7466b6fb8744cd612304e081a0d76` passed both
Backend models workflows (PR run: 2,895 tests passed with zero skips) and its entire
204-case real-API frontend PR suite. Its Frontend push workflow failed the staff-profile
keyboard-menu case twice: [attempt 1, line 66](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48087318150/attempts/1)
and [attempt 2, line 70](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48087318150/attempts/2).
The first failure was investigated and the same original test passed eight isolated
local repetitions before that single unchanged rerun. The second failure prompted a
deterministic regression rather than further unchanged reruns.

The pre-existing shared navigation listener unconditionally closed the menu when a
queued media-query change arrived. Chromium may already expose the mobile layout
and accept the user's Enter before delivering that callback, so it closed the menu
the user had just opened. A component test reproduces that precise ordering: the
original code fails with `aria-expanded=false` after the delayed event. The fix records
the breakpoint observed by the user action; a late notification for that same state
cannot override the newer action. Unobserved breakpoint transitions still close the
menu and restore keyboard focus in both directions; Escape behavior is preserved.

Local results after the fix: both regression tests pass; all **564 frontend unit/component
tests pass**, lint and TypeScript pass, the production API-mode build passes, and the
unchanged real-API profile test passes eight repetitions against an owned MySQL 8.4.11
container. Original E2E assertions, retries and timeouts are unchanged. Exact Git blob
identities for this small frontend follow-up are in [its source record](frontend-ci-followup.json).
Backend reset source/receipt identities above remain unchanged. Final-head workflows
must run again after this correction; earlier greens are historical evidence only.

PR [#136](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/136) then merged
the same race correction into `develop`. This delivery adopts that exact reviewed
component and its existing regression tests, removes the duplicate local frontend
change, and rebases the reset work onto the updated base. There is no additional
frontend source/test diff in #123 relative to this base. Full frontend unit/component
and repeated real-API profile verification were rerun on the adopted implementation.
