# Serialized deployment and verified rollback — issue #45

`python -m tools.deploy.rollout` consumes the delivered `prl-release` v1 contract
from [immutable releases](immutable-releases.md). It never builds an application
image or chooses a mutable tag. Frontend, API and worker change together; API and
worker select the same backend digest. This is a single-host procedure with a
service interruption, not a zero-downtime or HA deployment.

## Prepare the operator host

Use Linux, Docker/Compose with `!reset` support, Python with the locked repository
dependencies, Skopeo and ORAS. Use a clean checkout whose public configuration
matches the selected manifest. Keep **one canonical deployment checkout** for
`prl-demo` and run every lifecycle command from it. Preserve its `build/deploy`
directory across source updates; do not copy a release into a second checkout to
operate the same host. The OS lock and authoritative stable history live there.
Protect the checkout and state directory with operator-only filesystem access.

Prepare the existing external inputs described in the
[deployment foundation](../../tools/deploy/compose.yaml):

- `PRL_DB_ENV_FILE`, `PRL_RUNTIME_ENV_FILE`, `PRL_MIGRATION_ENV_FILE` and
  `PRL_SEED_ENV_FILE`: absolute paths to private files, even when no seed runs.
- HTTPS: `PRL_TLS_CERT_FILE`, `PRL_TLS_KEY_FILE`, `PRL_HTTPS_ORIGIN` and the existing
  bind/port settings. Runtime origin, Secure cookies and gateway settings must
  agree. `local` uses `http://localhost:${PRL_HTTP_PORT:-8080}` for a local lab.
- `--observability` requires the existing operations TLS, Grafana credential-file,
  origin and CIDR inputs and an independently provisioned observability stack.
  The controller replaces application services and gateway; it does not bootstrap
  or assess the availability of every telemetry service.
- Protected registry pull authentication: `REGISTRY_AUTH_FILE` for Skopeo/ORAS,
  and Docker's normal matching credentials. Never put credentials in references.
- `PRL_SMOKE_CREDENTIALS_FILE`: an absolute path to a private JSON file shaped
  like [the nonsecret example](../../tools/deploy/rollout-smoke.example.json).
  Replace the placeholders outside Git. Supply a dedicated student lab account,
  an assigned purpose with `requires_free_text=false`, and a bookable calendar.
  Optional `staff_id` restricts the search to one staff UUID. The smoke creates
  and cancels a real appointment; reserve capacity for it and keep consultation
  text out of the fixture. Accounts, assignments and calendars must already exist;
  deployment does not run seed. For the first routing upgrade, use the reviewed
  preparation checkpoint below to configure the new normalized assignments.
- Optional `PRL_SMOKE_CA_FILE`: absolute path to the private lab CA used to verify
  HTTPS. Certificate verification is enabled, including without this override.

The manifest's configuration hash covers allowlisted public files/profile. The
host binding additionally records the foundation's public host configuration
identity. Neither hash includes credentials. A changed host binding requires a
reviewed transition. Preserve the state and investigate any unexpected mismatch.

## Deploy, inspect and roll back

Use an actual retained manifest digest from the trusted publishing workflow:

```bash
python -m tools.deploy.rollout deploy \
  ghcr.io/owner/repo/releases@sha256:ACTUAL_64_HEX_DIGEST --overlay https
python -m tools.deploy.rollout status
python -m tools.deploy.rollout rollback --overlay https
```

Add `--observability` consistently with the manifest when applicable. The existing
entrypoint also accepts `python tools/deploy/demo.py deploy ...`, `rollback ...`
and `release-status`. `--plain-http` belongs before the subcommand and is only
for the owned loopback registry rehearsal, not a production registry.

The first manifest must explicitly declare bootstrap. Every later manifest must
name the current verified stable reference as `previous_stable`. The controller
fetches the strict manifest, verifies its immutable identity, image/config/source
identities, profile and schema compatibility, and checks the complete Compose
plan before changing running application services. All application builds are
removed from the generated final overlay; Compose uses `--no-build --pull never`.

### Upgrade the actual develop host to faculty/specialty routing

The reviewed BIZ-03 predecessor is develop
`1e7b5cf787aa592f435261b2ddfe3918104a28c4`, schema
`20261127_1200_quota_acct_merge`. `ROUTING_TRANSITION` pins its exact Compose,
grants and gateway route-map bytes for local, HTTPS and HTTPS with observability.
Other file/host-selection changes remain refused. Keep the same canonical
checkout, private inputs, project and host selections and retain the predecessor
manifest/state before updating source. Take and verify the owned pre-upgrade
backup and reconcile quota, account lifecycle and consultation history.

1. Deploy the candidate normally. The CLI verifies the complete predecessor
   catalog, migrates to `20261212_1200_support`, applies grants, starts the
   candidate and verifies readiness. Migration creates no guessed affiliations.
2. If the smoke student's profile or eligible staff assignment is missing, the
   command exits **1** with `routing-preparation-required`. `status` records a
   failed operation requiring recovery, with no successful verification and the
   original stable pointer retained. The candidate is running, so keep the
   planned maintenance window open; the stable pointer is not a health assertion.
   No new smoke appointment is posted. An earlier uncertain smoke intent is
   reconciled/cancelled first, even if its assignment has since been revoked.
3. With the lock released, an authenticated ADMIN reviews and writes stable
   faculty/major IDs, the smoke student's normalized profile, staff faculty
   memberships and matching major/purpose scopes using the versioned routing UI
   or API. Use the [reviewed backfill procedure](faculty-specialty-routing.md#operator-procedure-migration-and-reviewed-backfill)
   for existing student batches. Preserve missing/unknown values until verified.
   Confirm staff acceptance and an available calendar; new staff-purpose links
   start not accepting. Reconcile all intended users before opening bookings.
   Deployment neither imports a demo profile nor grants permissions itself.
4. Resume the **same immutable candidate** with the same overlay/observability:

   ```bash
   python -m tools.deploy.rollout deploy \
     ghcr.io/owner/repo/releases@sha256:ACTUAL_64_HEX_DIGEST --overlay https --resume
   ```

   A fresh CLI rechecks the manifest, host binding, database identity and complete
   schema. It reruns readiness and the full real booking/replay/cancel smoke with
   exact audit/notification counts before promoting stable. A missing profile or
   empty eligible list is never smoke success. Other HTTP/contract errors retain
   their failure classification. A transient resume preflight refusal preserves
   the migration marker and same-target recovery requirement.

Before routing is configured, failure recovery can run the verified candidate's
`python -m app.deploy rollback-routing` job to retreat only to the merge head.
Read-only preflight checks routing tables, revision and booking snapshots before
service changes; the migration repeats its data-loss guards under the exclusive
schema lifecycle lock before DDL. Quota may remain nondefault and soft-deleted
accounts remain intact because that target already supports both. The controller
then verifies the predecessor with its own schema pin and full business smoke.
Direct migration jobs do not replace controller state/readiness verification.

Once any normalized configuration, routing revision history or booking snapshot
exists, rollback to the merge head is `rollback-incompatible`; no records are
deleted to force it. A refused rollback preserves the pending deploy's target,
history and recovery requirement. Correct the cause and resume that candidate.
A healthy host's read-only refusal preserves its successful operation and allows
a subsequent compatible forward deployment. A partial MySQL DDL catalog is
refused; use inspected backup recovery rather than a blind resume.

`tests/rollout/test_routing_cli_transition.py` runs the production CLI factory,
resolver, controller, OCI verification, migration and HTTP smoke against actual
predecessor images and MySQL 8.4. Only its Docker namespace/bind/state locations
are adapted to a UUID-owned fixture. ADMIN preparation runs between separate CLI
invocations. The lab also exercises automatic recovery, interruption/resume,
rollback refusal and forward deployment while preserving quota 7, a tombstone,
an existing appointment and database identity. Its allowlisted report is
`build/rollback-review/routing-transition.json`; it is isolated lab evidence,
not a production deployment or trusted release publication.

### Historical account lifecycle transition

Finish any pending operation on the predecessor checkout first. Deploy the new
manifest with the existing stable digest in `previous_stable`. Keep the same
Compose project, profile, ports, and origins. The reviewed transition pins the
old and new Compose and gateway route-map digests, the retained release manifest,
and the original host binding. The host accepts verification records from the
predecessor release.

Before migration, deployment requires the exact schema catalog declared by the
retained stable manifest: `20261019_1200_proposal_replay`,
`20261113_1200_booking_quota`, or `20261114_1200_soft_delete`. The delivered
schema is `20261127_1200_quota_acct_merge`, a merge of the unchanged quota and
account lifecycle migrations.
After the guarded `app.deploy` migration and grants, it requires the delivered
revision before starting the candidate. Only initial bootstrap accepts an empty
schema. Each revision requires its expected table and column inventory, InnoDB,
and no unsupported views, triggers, routines, or events. Unknown and partial
schemas are refused. MySQL DDL commits implicitly; the two migration branches
are not one transaction. If the process stops between a table change and its Alembic revision
commit, the controller reports the layout or revision mismatch. Leave the
application stopped during recovery and have the database operator verify the
table definition, check constraint, index and revision against this migration
before reconciling the revision and retrying the release operation.

After migration, every candidate check requires the complete delivered catalog
and revision. A same-candidate resume may accept that complete catalog only when
the persisted operation already entered migration. Unknown, multiple-head and
partial states are refused. Adding a future migration requires a separately
reviewed compatibility contract; accepting a revision stamp alone is insufficient.

Rollback to the reviewed `20261019_1200_proposal_replay` predecessor can remove
both branches only when quota is 3 and no user
retains soft-delete lifecycle data. Read-only preflight checks these conditions
before replacing a pending operation, checks them again after draining API
writers, and the migration job checks both before issuing any downgrade DDL.
Rollback to either intermediate branch is refused; candidate resume remains the
recovery path when automatic fallback refuses before service replacement.

The reviewed configuration sources are the original PR base `12a74f7` and the
integrated develop head `8e34f99`. Hosts on the older CSV source `aed6c68` must
first upgrade through the reviewed develop release; its route-map identity is
not accepted directly by this controller.

Predecessor rollback also checks saved service hours and local midnights using
the retained backend's timezone rules. The check covers the booking horizon
and recurring weekday rules over a Gregorian cycle. An incompatible policy
returns `rollback-incompatible`. The controller rechecks the policy after draining
the API and resumes the original API container if preflight fails. The Linux
rehearsal uses the actual predecessor images and database revision, injects a
readiness failure after migration, and checks that the restored release sees the
committed appointment in the same MySQL volume.

## Lock, state and recovery decisions

`build/deploy/.lifecycle.lock` is one kernel lock shared with legacy demo lifecycle
commands, held through preflight, migration, rollout, readiness, smoke and final
state persistence. A competing deploy/rollback fails with `operation-locked`.
Once managed release state exists, legacy build/migrate/seed/up/stop/down commands
are refused so they cannot bypass stable verification. The migration/backup DB
guard remains a separate existing database-level safety mechanism.

`release-state.json` is the authoritative atomic state. Manifest cache and prior
operation snapshots are retained in the same private directory. Stable promotion
requires complete image, database-volume, schema, advancing worker and business
proofs; writing a pending phase never promotes a release. Legacy deployment
evidence v1/v2 remains readable and is not converted into release proof.

Retirement snapshots use `operations/<operation-id>/<canonical-state-sha256>.json`.
They are immutable observations prepared before replacing authoritative state.
If that replacement fails, the same operation may still receive a refusal or an
interruption marker; its next retirement writes a distinct snapshot. An existing
prepared snapshot never forces equality with a subsequently updated authoritative
record. Older flat `operations/<operation-id>.json` archives are retained and remain
non-authoritative.

| Situation                                                   | Behavior and operator action                                                                                                                                                                                                              |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Normal deploy                                               | `preflight → migration → rollout → readiness → smoke → succeeded`; only the final verified write promotes stable and retains the old stable.                                                                                              |
| Routing data needs reviewed preparation                     | Exit 1 with `routing-preparation-required`; keep the candidate running, old stable pointer and recovery marker. Apply reviewed ADMIN configuration, then deploy the same reference with `--resume`; the complete smoke remains mandatory. |
| Rollout, readiness or smoke fails with a stable baseline    | The same operation and lock enter `rollback_preflight → rollback_rollout → rollback_readiness → rollback_smoke → rolled_back`. The original trigger remains recorded.                                                                     |
| Failure before replacement, or bootstrap without a baseline | Record failure without promotion. Resolve the bounded reason and retry; schema safety checks still apply.                                                                                                                                 |
| Explicit rollback after a successful deploy                 | Reverify the retained previous stable manifest and recover to it. A missing target is `rollback-unavailable`.                                                                                                                             |
| Failed/interrupted deploy needing recovery                  | `rollback` restores the current known stable. An interrupted explicit rollback retries its recorded target.                                                                                                                               |
| Process exits or host restarts mid-operation                | The OS releases the lock. The next lifecycle attempt marks pending state `interrupted`; stable remains unchanged. Inspect state before recovery.                                                                                          |
| Retry an interrupted deploy before a rollback decision      | `deploy SAME_REFERENCE --overlay https --resume` reruns all checks. A different reference or a prior automatic rollback decision is refused; use `rollback` for recovery.                                                                 |
| Rollback fails or exceeds its budget                        | Record `failed`, its original trigger and the final bounded reason; retain the existing stable reference. Correct the cause and explicitly retry rollback. A stable pointer alone does not assert a healthy running stack.                |

`status` reads the last persisted state; it performs no live health check. Preserve
the state and manifest cache for investigation. Do not edit or delete pointers to
force success. A completed explicit rollback clears `previous_stable`, preventing
an accidental second rollback from selecting the release just rejected. Missing
images and configuration/schema incompatibility refuse the target before replacing
the applications.

An unresolved recovery intent survives preflight failures. For example, after
verified A → B and an interrupted C, rollback selects B. If B's image pull fails,
the next rollback retries **B**, including on a newly started controller; it does
not fall back again to A or report no target. Failed `deploy --resume` preflight
likewise retains the original selection and resume restrictions. Only complete
verified recovery clears `recovery_pending`.

CLI exit status is zero for a successful deploy or explicit rollback. A failed
deploy whose automatic recovery succeeds still exits **1**, with outcome
`rolled_back`: recovery does not make the attempted release successful. Failed
rollback also exits 1. Errors use allowlisted reason codes, without raw subprocess
output, account data, cookies or response payloads.

## Live verification

Readiness verifies selected frontend/API/worker image references, source labels
and local identities; API, frontend and gateway health; gateway live/ready/login;
and two advancing scan counters from the same worker container. An unchanged
heartbeat counter cannot satisfy worker progress.

Business smoke pages through the active catalog to find its configured purpose.
It searches at most the first 367 allowed booking dates and stops at
the first eligible slot. The school's configured horizon can extend beyond that
search window.

With observability enabled, replacement stops the gateway log rotator before its
namespace owner, recreates the gateway, then recreates the rotator. Readiness also
requires the pinned rotator image to be running in both PID and network namespaces
of the current gateway container. A process attached to a retired gateway cannot
satisfy verification. This applies to deployment and rollback alike.

Business smoke uses the gateway, real session cookies and signed CSRF. It covers
login, history/detail, purpose/staff/availability reads, booking, replay with the
same key and exact receipt, cancellation/replay, logout and subsequent protected
request rejection. Read-only database checks require exactly one appointment,
one audit and two notifications after book/replay, and one appointment, two audits
and four notifications after cancel/replay. No smoke payload is public evidence.
Cancellation additionally requires the strict response's correct identity,
`CANCELLED` status and timestamp, a matching persisted detail read, and an independent
read-only database status check. Equal responses and row counts alone cannot prove
cancellation.

## Private smoke transaction recovery

Host commands keep `build/deploy/private/smoke-transaction.json` separately from
public operation evidence. This bounded, atomic, mode-0600 file contains the
original idempotency key, non-free-text booking input and minimal creation receipt.
Its parent is private; no password, cookie or CSRF token is stored. The journal is
bound to the gateway origin and dedicated account identity. Preserve it across
source updates and process restarts along with the canonical host state. Do not
upload it, include it in CI artifacts, or delete it to bypass recovery.

Intent is durable before sending a booking request. If a response is lost or the
process exits after commit, recovery replays the original key and input to resolve
the receipt. If detail/effects/replay later fails, smoke first attempts to cancel
and verify its own transaction. An unhealthy candidate may not serve cancellation;
in that case the journal remains pending and automatic rollback performs cleanup
through the restored release **before any fresh smoke booking**. Previously
committed application bookings are never used as cleanup targets.

Use the original dedicated account credentials when retrying recovery. Cleanup
must verify cancellation, replay effects and persisted status before clearing the
journal. If cleanup cannot be established, the operation reports
`smoke-cleanup-failed`, keeps its private intent and creates no additional booking.
Correct the gateway/account/database cause and retry the recorded rollback target;
the stable pointer remains unchanged on failure. Bootstrap without a known stable
release may require reviewed operator intervention; retain its private transaction
evidence rather than discarding an unresolved booking.

## Recovery clock and identities

The rollback budget is **300 seconds from the persisted rollback decision** to
complete readiness and business smoke, including registry, Compose and HTTP work.
Normal deployment has a separate 600-second budget. Every rollback stage shares
the same remaining deadline; individual timeouts do not restart the clock. UTC
phase timestamps accompany monotonic elapsed measurements. A crash interrupts
that measurement; a retry records a new decision instead of claiming continuous
timing across a reboot.

Selections record source SHA, manifest reference/payload hash, configuration hash,
image references and OCI config digests. Manifest `image_id` remains the OCI config
digest on every Docker version. Classic Docker local IDs match it directly; when
Docker exposes a selected single-manifest digest as its local ID, verification
also requires the exact descriptor digest/media type already checked against the
remote config. An index ID or unrelated descriptor cannot substitute for it.

## Required isolated Linux rehearsal

Run from a clean Linux checkout with locked dependencies, Git, Docker/Compose,
Buildx, Skopeo and ORAS available. Missing prerequisites fail; there is no skip:

```bash
RUN_ROLLOUT_REHEARSAL=1 NEXT_TELEMETRY_DISABLED=1 \
  python -m pytest tests/rollout -q --tb=short --junitxml=build/rollback-tests.xml
# Equivalent callable entrypoint for a later incident-drill harness:
python -m tools.deploy.rollout_rehearsal
```

Python callers can use `rehearse(Path("build/rollback-review"))` from
`tools.deploy.rollout_rehearsal`. It returns the validated report and also writes
`rehearsal.json`; failure writes sanitized `failure.json` when state is available.

The harness owns a UUID registry, builder, project, network and data volume. It
builds source-labelled OCI images once, publishes a stable fixture plus a known
bad backend whose real readiness/login/booking/replay work while detail and
cancellation return errors, and uses the real controller for automatic recovery.
The candidate therefore commits a real smoke booking which only the restored
release can cancel and verify before its own smoke. One real booking commits before
deployment and one during its rollout phase, before graceful quiescence. The
same actor session reads/replays both after recovery and verifies exact audit/
notification counts. A separate process attempts a competing rollback during
deployment; real missing-image and configuration-drift preflights must also fail
without changing stable or its running containers. Cleanup verifies ownership
and preserves any existing `prl-demo` resources.

The required suite also holds MySQL inside bootstrap to verify its health boundary
and runs a pinned-Nginx component scenario which replaces the gateway twice,
verifies the rotator's new namespaces, and observes actual log rotation/reopening.
Each fixture owns its project/storage and verifies ownership before cleanup; none
uses the host deployment's MySQL volume.

`prl-rollback-lab` v1 requires an outcome, exact checkout/PR-head SHA, artifact and
configuration identities, decision/readiness/smoke times, recovery duration and
all preservation/replay/contention assertions. **Fixture review/publication
metadata is simulated** and explicitly marked. This automated Linux Compose lab
proof is not a trusted registry publication, actual host deployment measurement,
production RTO/SLO, or independent outside-host probe result.

The [rollback workflow](../../.github/workflows/release-rollback.yml) requires this
rehearsal for PRs and produces only the strict allowlisted report. Trusted manual
release publication additionally waits for this reusable check. Private env files,
credentials, registry archives, application responses and raw logs are not uploaded.

Affected local checks:

```bash
python -m black --check tools/deploy/rollout*.py tests/rollout \
  tests/backend/unit/test_rollout*.py tests/backend/unit/rollout_fixtures.py \
  tests/backend/unit/smoke_fixtures.py
python -m ruff check tools/deploy/rollout*.py tests/rollout \
  tests/backend/unit/test_rollout*.py tests/backend/unit/rollout_fixtures.py \
  tests/backend/unit/smoke_fixtures.py
pyright
python -m pytest tests/backend/unit -q
```

Backend MySQL, existing container/recovery, immutable-release candidate, frontend
and security checks remain required independently. Keep the issue open until
review, merge and acceptance are complete.

## BIZ-04 intake transition

The intake predecessor is develop `05b7c6fe8ae343d282dd82c19922980df1f193f2`
with schema `20261211_1200_faculty_routing`. `INTAKE_TRANSITION` pins the exact
previous Compose, grants and gateway bytes. The candidate requires
`20261212_1200_support` throughout the API, workers, schema gate and release manifest.

Follow the [intake cutover runbook](support-intake-runbook.md), including the OTHER
inventory and reader compatibility checks. Preserve the host project, inputs and
retained release evidence. Verify the owned backup before migration. Runtime
privileges keep submission snapshots, decision history and receipts immutable.
A populated intake schema refuses destructive downgrade. Rollback still requires
a retained release whose accepted schema includes the current catalog.
