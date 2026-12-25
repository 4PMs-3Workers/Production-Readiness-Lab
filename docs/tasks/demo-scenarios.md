# Repeatable workflow scenarios — issue #122 (DEMO-02)

The [DEMO-04 walkthrough](demo-walkthrough/README.md) selects existing personas,
explains each expected result and separates live operations from seeded history.

## Delivery contract

`tools/scripts/seed_demo_scenarios.py --database <target>` is a separate, explicit,
insert-once initializer. Run the [base seed](demo-seed.md) first. The base command
still inserts only accounts, catalog, associations and weekly service configuration;
it neither initializes scenarios nor resets data. Core scenarios use the delivered
schema `20261212_1200_support`, with a pre-routing core manifest and no intake
features. Implementation started from `develop 4027eef0b91be3796908be7b81d71881f49d5272`,
after #112/PR #128 and the status filter PR #129 were merged.

The reviewed manifest is [`scenarios.json`](../../src/backend/app/demo/scenarios.json).
Contract version **1**, scenario version **`core-v1`**, defines 28 individually
authored fictional appointment allocations, plus policy-sized quota and occupied-window
allocations from explicitly listed fictional students. No identity/content generator
is used. Only dates, repeat allocation counts and technical IDs are computed.

With the base weekly windows and quota 3, initialization creates **35 appointments**,
9 proposal records, read/unread notifications and matching audit history. States include
`UPCOMING`, `CHANGE_PENDING`, `COMPLETED`, `CANCELLED`, `NO_SHOW`; proposal history covers
`PENDING`, `SUPERSEDED`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `CANCELLED`.

| Persona             | Login email                         | Expected initial behavior                                                                                                  |
| ------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| New student         | `nhien.nguyen@demo.example.invalid` | Complete profile; empty appointment history; can book a free interval.                                                     |
| Existing history    | `linh.tran@demo.example.invalid`    | Upcoming/completed/cancelled/no-show history; handled proposal; mixed read/unread inbox.                                   |
| Quota reached       | `minh.le@demo.example.invalid`      | Exactly the current configured quota in occupying states; a distinct free interval still returns `BOOKING_QUOTA_EXCEEDED`. |
| Other owner         | `vy.pham@demo.example.invalid`      | Owns `foreign-upcoming`; another student receives the same 404 as a missing appointment.                                   |
| Pending proposal    | `chi.dang@demo.example.invalid`     | Can accept the proposal on `pending-career`.                                                                               |
| Replacement history | `phuoc.bui@demo.example.invalid`    | One superseded proposal and one pending replacement on `pending-replacement`.                                              |

Accounts use their locally configured base-seed passwords. This document and the
scenario output contain no credentials. Fictional profile/content values are demo
examples rather than university records or institutional policy.

## Explicit target and setup

Use a new dedicated database named `prl_demo_scenarios_` followed by **32 lowercase
UUID hex characters**. Generate the suffix with `python -c "import uuid; print(uuid.uuid4().hex)"`.
A migration operator creates this empty database on an isolated local MySQL 8.4 server
and migrates it with `alembic upgrade head`. Database creation/migration is deliberately
outside the initializer. Do not substitute an existing application, test, load or drill
database. Stop API/worker traffic while preparing this demo.

Configure the following in an untracked `.env` or process environment:

| Setting                                                               | Requirement                                                                                                                |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `ENVIRONMENT`                                                         | Explicit `local`, `development` or `demo`; unset/test/load/staging/production refused.                                     |
| `DATABASE_URL`                                                        | `mysql+asyncmy` URL, explicit user and exact dedicated database; host `127.0.0.1`, `localhost`, `::1`, or Compose `mysql`. |
| URL query                                                             | Empty, or only `charset=utf8mb4`; connection redirection options refused.                                                  |
| `DEMO_SEED_DATABASE`                                                  | Same dedicated name, used only by the base command.                                                                        |
| `DEMO_ADMIN_PASSWORD`, `DEMO_STAFF_PASSWORD`, `DEMO_STUDENT_PASSWORD` | Initial role passwords required by the base seed; the scenario command does not need them.                                 |

With `DATABASE_URL` already selecting that migrated target, run from the repository root:

```sh
python tools/scripts/seed_demo.py
python tools/scripts/seed_demo_scenarios.py --database prl_demo_scenarios_<uuid_hex>
```

Replace `<uuid_hex>` with the generated suffix; it is not a literal valid target.
Process environment takes precedence over `.env`. Use separate migration credentials
for DDL. The scenario account needs SELECT on the seed tables and `alembic_version`,
SELECT/INSERT on appointments, proposals, notifications, staff unavailability,
staff-purpose associations and audits, plus table-engine metadata visibility. It needs
no UPDATE, DELETE, TRUNCATE, CREATE or ALTER privileges. The account must be able to
acquire the existing database-scoped named lifecycle lock.

The JSON result contains `version`, UTC `anchor`, `manifest_sha256`,
`configuration_sha256`, `plan_sha256`, `replayed`, counts, persona emails, scenario
key-to-appointment IDs, a free slot and occupied-window bounds. Preserve this receipt
when recording a demo. Success exits 0; configuration/conflict/schema/driver failures
exit 1 with sanitized diagnostics. A generic connection/commit failure requires
checking the target before retrying; the CLI does not claim an unacknowledged commit
was rolled back.

`manifest_sha256` hashes the validated model's UTF-8 `model_dump_json()` representation,
so JSON indentation and checkout line endings do not change the identity. Configuration
and plan hashes use sorted, compact UTF-8 JSON; row datetimes normalize to UTC with six
fractional digits, UUIDs to strings and binary request hashes to hex. Plan hashing
excludes database-generated columns. Git blob IDs in evidence separately identify
the exact reviewed source bytes.

## Calendar, lifecycle and preservation

Initialization obtains UTC time from MySQL and reads the current timezone, start step,
booking horizon, purpose durations/free-text requirements and weekly windows. It uses
the same availability and quota rules as the application. Future appointments start
on a served date from D+1 within the current horizon; historical outcomes use earlier
served dates and a simulated valid pre-appointment creation instant. Fixture history
is fictional historical business activity; account bootstrap timestamps remain intact.

Occupying states retain the original interval while a proposal is pending. Proposed
intervals do not reserve capacity and remain actionable at initialization. Accepted
history moves to the proposed interval/location. Decline and expiry cancel the
appointment with the existing service reason; expiry has no resolving actor. Student
cancellation resolves its pending proposal in the same history. Versioned proposal
creation receipts use the existing canonical request hashes. Every business event
has its corresponding audit and student/staff notification pair; staff configuration
changes have audits without invented inbox events.

Immediate simulated proposal creation/resolution events share the appointment's
creation instant. Equal timestamps are intentional: `created_version`, the appointment
proposal version and pending-ID preconditions define replacement order. No synthetic
microsecond offset may push creation/resolution through business midnight into expiry.
The existing expiry boundary and database `expires_at > created_at` CHECK remain intact;
only an `EXPIRED` proposal resolves at or after expiry.

The first served window for Huy/Career is fully occupied for that purpose's duration;
residual gaps shorter than one appointment are not bookable. Anh/General has a whole
unavailable window. Lan/General has a separate `is_accepting=false` association; the
original 16 base associations remain unchanged. Other served windows retain free slots.
No occupying appointment overlaps another for the same student or staff.

Quota is **read from `max_active_appointments`**, never reset to three or clamped.
The fixture must fit 30–50 appointments with enough explicitly authored students and
current valid windows. An unrepresentable quota, insufficient horizon/windows or
invalid policy fails before insertion. For base windows the supported quota range is
1–18 (28 fixed allocations + quota + 4 occupied appointments); other configurations
have their own capacity within the same fixture bound. This is a demo fixture capacity
limit, not a restriction on the application's valid quota configuration.

All 42 base participants and five reviewed purposes must exist and be active, with
their expected IDs/roles/eligibility pairs. Existing profile values, salted hashes,
quota, account timestamps and service configuration are never rewritten. Unrelated
accounts, associations or business/audit history cause refusal, rather than adoption or reset.

## Replay and transaction ownership

Scenario IDs are UUIDv5 via `seed_id("demo-scenarios", "core-v1/<table>/<key>")`.
The completion receipt is the deterministic `DEMO_SCENARIO_INITIALIZED` audit record
for `core-v1`. It stores the anchor and all three SHA-256 digests. Data and receipt
commit together in one InnoDB transaction. The existing schema lifecycle lock and
exclusive configuration/ordered participant locks serialize competing initializers
and application writes. The bulk CLI has a bounded 60-second operation; web deadlines
are unchanged.

An immediate rerun reuses the stored anchor, validates current configuration and every
owned row, and executes no INSERT/UPDATE/DELETE. It does not duplicate side effects or
overwrite profile/password changes. A missing/altered receipt, changed manifest/policy,
partial inventory, modified scenario state or a later business date is refused.
This deliberately avoids reporting a stale fixture as a fresh current-workflow demo.
After a walkthrough changes data, use another explicitly provisioned target for a
new initial state. Automatic resetting, refreshing an old anchor and deleting the
previous demo use the separate [guarded reset workflow (DEMO-03/#123)](demo-reset.md).
It requires independent ownership established at fresh provisioning; this insert-only
initializer does not enroll an existing target or authorize its reset.

The 8 December 2026 midnight correction preserves the `core-v1` manifest, scenario IDs
and expiry policy, while changing generated event timestamps and therefore `plan_sha256`.
Source and plan digests identify this generator correction. Receipts from the earlier
generator are intentionally incompatible even on their original business date: replay
refuses them without modifying any row or receipt. Provision a fresh dedicated target;
do not edit timestamps/digests or loosen verification to adopt the earlier plan. The
[dated follow-up evidence](../evidence/issue-122/midnight-followup/README.md) records the
old/new plan comparison and new initialization/API results. The original evidence is
preserved as historical proof.

## Extension interface: BIZ-03.5 and BIZ-04.8

The core is runnable now. Future acceptance-phase PRs must follow this interface:

1. Publish a separately reviewed manifest/component version and phase (`BIZ-03.5`
   or `BIZ-04.8`), exact schema requirement and source/config identities. Do not
   mutate the published `core-v1` identities or silently change its meaning.
2. Resolve participants through existing deterministic base IDs. Reuse the current
   `ScenarioContext` policy/anchor and `ScenarioSchedule` intervals as read-only inputs.
   Describe any additional eligibility/support classification explicitly in that
   phase's manifest; no support request may be treated as a capacity reservation.
3. Build new owned rows and their required audit/notification effects before writes.
   Give the extension its own versioned UUID namespace, configuration/plan digests
   and ownership receipt. Declare links to core scenario keys rather than guessing
   email ownership or modifying someone else's appointment.
4. Validate the complete phase schema and prerequisites before mutation; append the
   extension in one guarded transaction with its receipt. Default core initialization
   remains independent. Add an explicit phase selector/entry point only in that PR;
   this command does not load arbitrary extensions or execute manifest code.
5. Prove init/replay/conflict/rollback and real authorized API behavior on isolated
   MySQL for the new phase. Changed core semantics require a new core version and
   fresh target; resetting an existing target remains a separate reviewed operation.

## Verification and evidence

Run with the pinned backend dependencies and a local MySQL 8.4 test operator; tests
create/drop only their UUID-owned schemas. `MYSQL_TEST_URL` is a test server connection,
not the demo application's URL. The scenario fixture creates its own demo-prefixed
target on that isolated server and never seeds the supplied test database itself.

```sh
python -m pytest tests/backend/unit/test_demo_scenario_manifest.py tests/backend/unit/test_demo_scenario_schedule.py tests/backend/unit/test_demo_scenario_rows.py tests/backend/unit/test_demo_scenario_command.py -q
python -m pytest tests/backend/integration/test_demo_seed.py tests/backend/integration/test_demo_scenarios.py tests/backend/integration/test_demo_scenario_midnight.py tests/backend/integration/test_demo_scenario_api.py --require-mysql -q
```

Coverage includes multiple anchors, weekends and DST timezones; quota 1/3/7/18;
real CLI init/replay; snapshot preservation; no-DML replay; wrong actual database;
schema/config/account conflicts; orphaned ownership; rollback after business inserts;
concurrent initialization; stale anchors; authenticated persona reads, quota/ownership
refusals, inbox read filters, staff availability/preferences and pending-proposal
acceptance with persisted audit/notification checks.
Midnight regressions cover the final two microseconds, midnight itself and the first
microsecond after it in Ho Chi Minh City, UTC and New York. MySQL boundary tests verify
initialization/replay with persisted proposal times; a published pre-correction receipt
is refused without DML or snapshot changes.

Fresh source identities, commands, results and sanitized fictional receipt are recorded
in the [issue #122 evidence](../evidence/issue-122/README.md). Local evidence describes
the local run; current GitHub checks must be read on the final PR head.

## Optional normalized routing

BIZ-03 is registered separately as `routing-v1` on fresh opt-in targets. See [demo-routing.md](demo-routing.md). Core seed/reset and historical consultations remain independently runnable; new booking/proposal decisions use the current approved routing policy and need an explicit Admin assignment or that optional fixture.

## Optional intake walkthrough

Use [the BIZ-04 runbook](support-intake-runbook.md) for a fresh owned lab with `--with-intake`. This registers routing and two fictional requests in different faculties. Keep core-only labs independent.
