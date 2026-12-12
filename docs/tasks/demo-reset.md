# Guarded owned-demo reset — DEMO-03 / issue #123

For the representative demo sequence and its offline reset checklist, see
[DEMO-04](demo-walkthrough/README.md) and [reset/recovery steps](demo-walkthrough/reset-and-recovery.md).

## Contract and target ownership

This is an explicit operator workflow for a disposable, exclusively owned local demo.
It is separate from the insert-only [base seed](demo-seed.md), [core initializer](demo-scenarios.md),
application startup and the operational backup/restore/drill platforms. Neither seed command
calls reset. No shared or production database was reset to deliver this issue.

Run from a reviewed repository checkout with the pinned backend dependencies installed,
including `pip install -e .`. The schema pin is `20261212_1200_support` and the
default scenario component is `core/core-v1`; fresh opt-in provisioning can also bind the separately reviewed [routing component](demo-routing.md). Existing ordinary `prl`, test, load, recovery and
system schemas are ineligible. No all-server reset, wildcard target or legacy adoption exists.

The accepted environment is explicitly `local`, `development` or `demo`. `DATABASE_URL`
must use `mysql+asyncmy`, an explicit user and exactly
`prl_demo_scenarios_<32 lowercase UUID hex>`. Only `localhost`, `127.0.0.1`, `::1` and
Compose `mysql` are accepted; the only optional URL query is `charset=utf8mb4`.
The external owner file also pins the exact host, port, database and actual MySQL
`@@server_uuid`. A matching email, UUID, prefix or scenario receipt alone grants no reset authority.

The owner and plan files must be absolute, regular, single-link files outside the
repository, in an existing private directory. On POSIX they must belong to the operator
with no group/other permission bits; writes use mode 0600. On Windows protect their
directory using an operator-only ACL before provisioning; POSIX mode checks do not
verify Windows ACLs. Do not publish these files, database URLs, password hashes, session
cookies or CSRF tokens. Duplicate JSON fields, symlinks, oversize inputs and overwrites
of existing files are refused. Keep independent copies of the owner file securely.

## Provision once, without enrolling an existing database

Supply `ENVIRONMENT`, the exact `DATABASE_URL`, and `DEMO_ADMIN_PASSWORD`,
`DEMO_STAFF_PASSWORD`, `DEMO_STUDENT_PASSWORD` through private external configuration
or the process environment. Each role password follows the seed's 12–1024 character
contract; placeholders are refused. Process values take precedence over an untracked
`.env`. Passwords never belong in command arguments or tracked files.

Choose a **new** UUID target and a **new** external ownership-file path:

```sh
python tools/scripts/provision_demo_target.py --database "$DEMO_DATABASE" --ownership-file "$DEMO_OWNER_FILE"
```

`DEMO_DATABASE`, `DEMO_OWNER_FILE` and subsequent `DEMO_PLAN_FILE` below are operator
shell variables, not implicit application configuration. The URL must already select
the exact chosen database. The provisioner reserves an incomplete private proof,
executes `CREATE DATABASE` without `IF NOT EXISTS`, runs the official Alembic migrations,
then the unchanged base seed and core initializer. Finally it commits one
`DEMO_TARGET_PROVISIONED` audit marker and atomically marks the external proof ready.

The external proof holds a random owner ID and 256-bit secret. Its matching marker
holds the secret's SHA-256, target/manifest identities and a keyed commitment of the
fresh migrated catalog. Reset checks the complete catalog against this commitment,
including columns, generated expressions, indexes, keys, referential actions and CHECKs.
Any provisioning failure leaves an incomplete target/proof for explicit operator review;
there is no automatic DROP, cleanup, enrollment or resume of an incomplete proof.
Existing #122 demo targets without this independent proof cannot be reset. Use a fresh
provisioned target; never fabricate or edit a marker/proof to adopt them.

Use a separate operator identity on the isolated lab server. Provisioning needs CREATE,
official migration DDL and seed/scenario DML privileges. Preview needs SELECT on the
selected schema, named-lock access and **direct global SELECT, PROCESS, TRIGGER and
EVENT visibility** (or direct global ALL PRIVILEGES). Apply additionally needs
UPDATE on users/audits, DELETE on the declared reset tables and INSERT for the rebuilt
rows. Role-only grants and partial revokes are unsupported and refused. Global SELECT
is needed to see incoming cross-schema foreign keys and routines; TRIGGER/EVENT have
separate metadata visibility rules ([MySQL triggers](https://dev.mysql.com/doc/refman/8.4/en/information-schema-triggers-table.html),
[routine visibility](https://dev.mysql.com/doc/refman/8.4/en/information-schema-routines-table.html)).
These are operator privileges, never grants to the application runtime account.
At this revision, the operator also needs INSERT and DELETE on
`support_requests`, `support_decisions` and `support_receipts`, plus DELETE on
`support_windows`. These tables are included in the reviewed reset inventory even
when the optional intake starter examples are absent. Participant, decision,
receipt and private ownership checks apply in both modes.
Apply takes shared locking reads on preserved `service_settings`, `purposes` and
`service_hours` and all normalized routing configuration/revision tables, including the initial policy lock; it retains exclusive locking reads
on all rows that it will mutate. On MySQL 8.4, shared locking reads require SELECT,
so no UPDATE, DELETE or LOCK TABLES grant is needed on those preserved configuration
tables ([locking-read privileges](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html)).

## Exclusive maintenance and read-only preview

1. Identify the exact demo deployment, source revision and private configuration.
   Confirm its runtime URL selects the owned UUID database; normal Compose defaults
   select `prl` and are deliberately ineligible. Record the target/server/schema/component
   identities without credentials. Do not point a normal/shared deployment at a reset target.
2. Close public ingress and pause the demo. Stop **every API replica and worker**,
   including native processes, sidecars and scheduled workers. Drain requests and worker
   transactions; disable supervisors, rollout jobs, auto-restarts and scaling during the
   entire operation. Close operator consoles and idle connection pools on this database.
   Leave MySQL running. A paused browser/frontend alone is insufficient.
3. For a Compose-managed demo, use the exact same reviewed project, env-file and overlays
   as its start command to stop `gateway frontend api worker`; verify they remain stopped
   with `compose ps`. Do not use `down -v`, stop MySQL or invoke seed/migrate as a reset.
   This command intentionally does not stop services or modify orchestration state for you.
4. Keep one operator. Preview and apply reject any other connection currently selecting
   the target, hold its schema lifecycle lock and apply takes configuration/ordered-user
   locks. These checks **do not fence a process that reconnects later**: the shutdown and
   restart prevention above remain mandatory until verification completes.
5. Choose a new external `DEMO_PLAN_FILE` and run:

```sh
python tools/scripts/reset_demo.py preview --database "$DEMO_DATABASE" --ownership-file "$DEMO_OWNER_FILE" --plan-file "$DEMO_PLAN_FILE"
```

Preview uses a read-only repeatable-read snapshot and issues no business DML or DDL.
It prints the exact host/port/database/server UUID, core version and manifest/schema
identities, fixed UTC anchor, current quota, row scope, plan digest and
`required_confirmation`. The private plan additionally binds the full current row
snapshot and supplied role credentials using HMAC-SHA256 keyed by the owner secret;
no raw passwords or password hashes are printed. A changed credential, row, policy,
marker or manifest invalidates an uncommitted plan. Review it, including the scope below.
Uncommitted plans expire after five minutes or at business midnight, whichever comes first.

## Exact mutation scope and confirmation

All 42 reviewed user IDs **and emails** and all five purpose IDs **and codes** must match.
Missing or foreign participants/catalog rows, unknown audit actions/components, malformed
links, extra tables/views, non-InnoDB tables, triggers/routines/events and cross-database
foreign keys are refused before mutation. Rows are bounded to 50,000 per table. Known
participants may have new demo appointments/proposals/sessions and mutable profile,
acceptance or lifecycle edits; the independently owned whole-database contract explicitly
authorizes clearing these activities. Unknown data is never inferred to be owned from IDs alone.

| Preview scope                                                                                                                                       | Action inside the single transaction                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `delete.audit_events`                                                                                                                               | Delete all reviewed demo history/initialization receipts except the independent owner marker.                                                                                                                                                                                               |
| `delete.notifications`, `delete.change_proposals`, `delete.sessions`, `delete.staff_unavailability`, `delete.appointments`, `delete.staff_purposes` | Delete in foreign-key order, then rebuild the reviewed base associations and core fixture. Staff-purpose parents referenced by preserved routing scopes are retained and their core acceptance values restored; retained non-core pairs become not accepting. Every old session is removed. |
| `restore.users`                                                                                                                                     | Restore reviewed name, role, profile and active/nondeleted state; hash supplied role passwords using the normal Argon2id policy. Retain IDs, emails and original `created_at`; set `updated_at` to the approved anchor.                                                                     |
| `preserve.purposes`, `preserve.service_settings`, `preserve.service_hours`                                                                          | Preserve current valid catalog attributes and every valid service window/policy field, including the configured `max_active_appointments`. Three is only the base default.                                                                                                                  |
| `retain.owner_markers`                                                                                                                              | Keep the one independent ownership identity and catalog commitment; atomically advance its generation and durable last-result receipt.                                                                                                                                                      |

For preview and an uncommitted reset, core schedule capacity still applies.
Inactive purposes, invalid policy, overlapping/absent
windows or a quota/window combination that cannot fit the reviewed fixture fail before
writing. Reset does not silently repair business configuration or clamp quota. Fix the
configuration through its existing authorized workflow, stop services again and review
a new preview. Core rows/audits/notices and their initialization receipt are rebuilt
together; `seed_demo_scenarios.py` can immediately verify that receipt unchanged.

Copy the **complete exact** `required_confirmation` value from the reviewed preview into
`DEMO_RESET_CONFIRMATION`, then explicitly acknowledge the enforced maintenance state:

```sh
python tools/scripts/reset_demo.py apply --database "$DEMO_DATABASE" --ownership-file "$DEMO_OWNER_FILE" --plan-file "$DEMO_PLAN_FILE" --confirm "$DEMO_RESET_CONFIRMATION" --maintenance API_AND_WORKER_STOPPED_AND_DRAINED
```

Confirmation is `RESET:<exact database>:<exact plan SHA-256>`, case sensitive and bound
to the target and scope. There is no default apply, force flag, wildcard or prompt bypass.
Apply rechecks ownership/catalog/inventory and the complete snapshot while locked before
DELETE/UPDATE/INSERT. It never runs DROP, TRUNCATE, schema DDL or disables foreign keys.
Data, session revocation and completion receipt commit in one InnoDB transaction.
The bulk operation is bounded to 120 seconds; ordinary application deadlines are unchanged.

## Failure, replay and recovery

Success prints sanitized JSON and exits 0. Refusal or an operational failure exits 1;
argument misuse exits 2. Do not infer rollback from a lost connection/timeout/COMMIT reply.

| Outcome                                                             | Required action with API/worker still stopped                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong target/owner, unknown data/schema or incomplete proof         | No reset DML occurred. Stop and investigate. Never edit the proof/receipt, expand the allowlist or delete foreign data to force acceptance. Use a fresh owned demo when ownership is uncertain.                                                                                                                                                                              |
| Confirmed transaction failure before COMMIT                         | MySQL rolls back all deletions, account/password edits, scenario inserts and marker changes. The tests verify full-table equality. Retry the same plan/credentials/confirmation while fresh and unchanged; otherwise review a new preview after verifying rollback.                                                                                                          |
| Response lost after COMMIT, or commit result unknown                | Retain the original private plan, owner proof and credential configuration. Retry the **same** confirmed plan. The durable marker resolves a committed operation as `replayed=true` with no DML; an uncommitted unchanged fresh plan may execute once. An expired uncommitted plan refuses. If the server is unavailable, remain in maintenance until its state is verified. |
| Latest plan already committed                                       | The same plan is a no-op even after its five-minute TTL and preserves later legitimate demo bookings/sessions. Full ownership/foreign-data guards still run. Do not use replay as a second reset. A deliberate next reset requires a new preview/confirmation and advances generation.                                                                                       |
| Superseded plan or changed snapshot                                 | Refuse. Inspect the latest receipt/current state and review a new plan; do not replay an older plan to rewind a newer reset.                                                                                                                                                                                                                                                 |
| Process cancellation or business midnight crossed before completion | Transaction rolls back; keep services stopped, inspect state and use the same recovery rules. The final date/age check occurs after writes but before COMMIT.                                                                                                                                                                                                                |

After ownership, catalog identity and foreign-data validation, committed replay resolves the
receipt without building a replacement fixture. It preserves later valid quota changes,
including a quota above the core fixture's capacity, and purpose deactivation performed
through the administration API. Reviewed purpose IDs and codes remain mandatory before
replay. A new preview or uncommitted apply still requires active purposes and validates
that the current policy can accommodate the fixture.

The owner file is immutable across resets; the database receipt is the atomic authority
for completion. There is no distributed DB/file state update or automatic compensating
purge. This workflow does not implement backups. If recovery needs an existing backup
platform, use that platform's independently reviewed target rules, then provision a new
owned demo when identity cannot be proved.

## Post-reset verification and restart

While still offline, inspect the successful target/generation/plan/config/scenario hashes
and optionally run the insert-only core initializer to verify its same-day receipt.
Only then start API/worker for **this exact owned target**, behind the paused ingress.
Old session cookies must return 401; clearing browser caches alone is not revocation.
Log in ADMIN, STAFF and STUDENT with the separately supplied role credentials, inspect
the restored student profile/current quota and book a genuinely free slot through current
availability with CSRF and an idempotency key. Verify the saved appointment, one audit
and two notices; retrying the booking must not duplicate them. These smoke activities
intentionally change the pristine fixture. Reopen ingress only after smoke succeeds;
otherwise keep maintenance and investigate. Never apply another reset while services run.

## Later reviewed BIZ components

`reset_manifest.CoreManifest` is the current explicit component boundary. Its component
tuple binds each name/version/digest to the independent proof and every reset plan.
Unknown versions, tables and audit components fail closed; JSON cannot name executable
code, tables to purge or an extension import path. Current core reset has no BIZ dependency.

BIZ-03 now registers `routing/routing-v1` only through fresh `--with-routing` provisioning. Its normalized configuration/revision and initialization receipt are preserved and bound into reset preview. See [the routing lab contract](demo-routing.md). Default core provisioning remains independent.

A future BIZ-04.8 PR must register its reviewed component in code, define its
schema/catalog pin, complete inventory/action/link validators, ordered deletion/build
batches and atomic receipt behavior, and test foreign data/rollback/replay plus authorized
API smoke. Reuse the current policy/anchor and reviewed scenario keys. New ownership
must be established by fresh provisioning with that reviewed component set; do not adopt
an existing target or silently broaden core ownership. See the [scenario extension contract](demo-scenarios.md#extension-interface-biz-035-and-biz-048).

Fresh commands/results and exact source identities are recorded in the
[issue #123 evidence](../evidence/issue-123/README.md); local evidence and GitHub checks
at the final PR head are separate observations.
