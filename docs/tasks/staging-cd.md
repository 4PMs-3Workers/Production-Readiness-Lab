# Staging continuous delivery

This extends [immutable releases](immutable-releases.md) and the existing
[serialized rollout](serialized-release-rollback.md), issues #44/#45. The release
workflow builds OCI archives once, binds their digests and revision labels to the
exact reviewed commit, tests them, publishes those exact bytes, then optionally
deploys the same-run published manifest by digest. A source-only mutable tag is
not a deployment identity; same-source rebuilds remain different artifacts.

## Provisioning boundary

The PR itself cannot publish or deploy. `deploy_staging` defaults to false; only
a trusted dispatch on `develop`, successful publication, the protected `staging`
environment and `STAGING_CD_ENABLED=true` enable SSH. No GitHub environment,
credential, live checkout, service or existing EC2 override is modified by this
change. The current single-`.env` EC2 deployment is not automatically adopted.
CD staging now selects `prl-staging` explicitly and refuses `prl-demo` before
registry access or state changes. Updating the controller cannot adopt or restart
the existing application. Earlier host examples targeting the shared project
must be replaced; there is no automatic state conversion.

Before activation, an operator must provision:

1. The existing `release-publish` environment, reviewed-source controls, registry
   publisher credentials and retention roots from the immutable-release guide.
2. A `staging` GitHub environment restricted to `develop`, required independent
   reviewers, no self-review and the team's bypass policy. Set environment vars
   `STAGING_CD_ENABLED=true`, `STAGING_SSH_DESTINATION=operator@staging-host` and
   optionally `STAGING_SSH_PORT` (22 by default). The destination supports DNS or
   IPv4. Set environment secrets `STAGING_SSH_KEY` and `STAGING_KNOWN_HOSTS`.
   Obtain and verify the host key through an independent trusted channel; the
   workflow never uses `ssh-keyscan` or disables host-key verification.
3. One canonical Linux host checkout, a pinned Python environment with
   `requirements-dev.txt` and the editable project installed (the host's real
   HTTP smoke needs pinned `httpx`; runner client/authorization only need
   `requirements.txt` and the editable project), and the
   Docker/ORAS/Skopeo tools, **new staging-only** private file-secret inputs,
   pull-only registry auth,
   dedicated fictional smoke account/calendar, TLS and observability stack
   required by the rollout guide. Use `project=prl-staging`, `overlay=https`,
   `observability=false`, `PRL_HTTPS_BIND=127.0.0.1`, `PRL_HTTPS_PORT=18443` and
   `PRL_HTTPS_ORIGIN=https://localhost:18443`. A distinct operator-owned CA and
   certificate with localhost SAN verify this endpoint through
   `PRL_SMOKE_CA_FILE`. Keep the application's TLS files, gateway and DNS intact.
4. A verified managed stable release, its manifest cache and original
   `build/deploy` state. This CD path refuses bootstrap; it cannot replace an
   unmanaged application just because the SSH key works. Configure a private
   copy of `tools/deploy/staging-host.example.json`, set its canonical checkout,
   exact release repository and the bounded staging profile, then enable it.
5. A dedicated SSH key with a root-owned forced-command wrapper, no PTY,
   forwarding, agent forwarding or X11. The wrapper loads the operator-owned
   private environment, changes to the canonical checkout and executes:

   ```sh
   exec /opt/prl/venv/bin/python -m tools.deploy.release_staging host \
     --config /etc/prl/staging-host.json
   ```

   Use an authorized-keys `restrict,command="/usr/local/sbin/prl-staging-cd"`
   entry. The wrapper/config/private env must not be writable by the CI key.
   The key grants Docker deployment authority; restrict access accordingly.

   The runner also needs network reachability to SSH; a rule allowing only the
   operator's IP cannot serve a standard GitHub-hosted runner. The optional
   [OIDC ingress profile](staging-oidc-ingress.md) uses a new dedicated group and
   temporary owned runner `/32` rules while preserving existing group rules.
   It is provisioned separately and disabled by default.

The host controller stays on its operator-reviewed clean checkout. CD does not
fetch/reset source, replace the checkout, delete state or bypass its lifecycle
lock. Ordinary application releases can deploy when their public configuration
and schema are compatible with that controller. A configuration/schema/controller
upgrade that fails compatibility needs the reviewed maintenance procedure; CD
does not silently weaken the accepted catalog or transition allowlist.

## Isolation and initial preparation

The application-only staging profile has its own containers, four networks and
`prl-staging_mysql_data` volume. Its separate MySQL instance keeps the standard
`prl` schema; it does not connect to the live database. Supply fresh database
passwords and new runtime/migration/seed env files. Do not copy the live `.env`,
volumes, Docker state or `build/deploy` history into this checkout.

The additional `compose.staging.yaml` is included in the operator host identity.
Default `prl-demo` files, namespace and host-identity inputs remain unchanged.
Staging uses distinct subnets in `172.30.54.0/24`; preflight refuses any overlapping
foreign network. Each subnet explicitly pins its first usable address as the
gateway so inspection matches the selected layout across Docker Engine versions.
It checks the rendered project, owned volume/network names,
loopback-only gateway port, backend gateway trust and per-service CPU/memory
budgets before service changes. Other services cannot publish ports or reuse a
container namespace. Existing same-name networks must match the exact project
and logical network labels, subnet/IPAM, bridge driver and isolation properties,
even if their current subnet is disjoint. Existing database volumes need both
the project and logical-volume labels and the local-volume layout; inspection
failure is a refusal, not evidence of absence. These checks precede MySQL startup
and repeat immediately before database preparation. A retained MySQL container
must enforce the hard memory/CPU budgets in its actual Docker HostConfig, using
NanoCPUs or a bounded CFS quota. Missing/excessive limits refuse before migration;
the controller never recreates the database to correct drift. An operator must
resolve the ownership/layout/budget issue before retrying.

The profile caps the normal five-service workload at
1,664 MiB; one-off migration/schema/seed jobs have separate 256 MiB caps. Lower
CPU shares and a higher OOM score favor the existing workload under contention.
Shared-host resources still require capacity monitoring; this is not hardware
isolation or a latency/availability guarantee. A duplicate observability stack
is refused by this bounded profile; the existing operations stack is unchanged.
The operator derives read-only Nginx configuration from the reviewed base files,
changing only the fixed API socket to the staging subnet. Content-addressed
copies preserve route/privacy behavior and refuse unexpected edits; the live
gateway templates are not edited.

Before enabling SSH CD, separately publish a reviewed initial release with
`bootstrap=true`, `overlay=https`, `observability=false`, `deploy_staging=false`.
The publisher requires independent approval of the exact PR head; a merge or a
bot comment is not that approval. Prepare the new staging database, run migration
and insert-only demo seeding with the pinned published images and explicit
`--project-name prl-staging` Compose invocation under the canonical lifecycle lock.
Review the rendered plan and volume ownership before those commands. This is a
one-time operator procedure, never part of the CD request protocol. The first
managed bootstrap accepts the complete candidate catalog as well as an empty
catalog; smoke identities and routing must exist before its business probe.
Then run the normal managed controller with the explicit staging namespace:

```sh
python -m tools.deploy.rollout deploy ghcr.io/OWNER/REPO/releases@sha256:ACTUAL_DIGEST \
  --overlay https --project prl-staging
python -m tools.deploy.rollout status
```

Only after verified stable promotion should the operator enable the host config
and set `STAGING_CD_ENABLED=true`. Subsequent releases must be non-bootstrap and
name this stable digest. Preserve the canonical checkout, operator-owned inputs,
state, namespace and subnet selections. No staging command should point at
`/opt/prl/app` or use `--project-name prl-demo`.

This loopback endpoint needs no new public DNS/ingress rule and does not reload
the live gateway. Optional operator access uses an SSH tunnel and the private CA;
never bypass browser or HTTP TLS validation.

## Deploy and recovery

Dispatch **Immutable application release** on `develop`: `overlay=https`,
`bootstrap=false`, the current verified staging stable digest as `previous_stable`,
`observability=false` and `deploy_staging=true`. Required source/CI,
candidate and published-digest checks precede staging. Publication failure cannot
start staging. Staging receives only the published artifact ID from that same run;
the host verifies the requested commit, repository and predecessor again.

Deploy and **Staging rollback** share `staging-deployment` concurrency with
`cancel-in-progress=false`. GitHub may replace a pending run; it does not provide
a FIFO deployment queue. Both operations check the expected stable reference
inside the host lifecycle lock, before changing pending state or services, so a
stale queued operation fails instead of acting on a different baseline.

The rollout controller owns image/config/schema checks, migrations, readiness,
gateway login/live/ready, advancing worker scans and the real
login/read/availability/book/replay/cancel/logout smoke with exact side effects.
Only complete verified success promotes stable. The dedicated smoke account
creates and cancels one fictional appointment; deployment is not read-only.

If deployment fails, the controller performs its compatible automatic recovery.
A recovered deployment still exits 1 and stays failed in Actions; the workflow
does not issue a second rollback. Incompatible recovery remains failed with its
durable recovery intent. For an explicit rollback dispatch **Staging rollback**
on `develop`, supplying the current stable digest as `expected_stable`. It uses
retained host history, schema/data guards and the same health/business checks.

SSH timeout, runner cancellation or an unreadable response is an uncertain
outcome, never a reason to retry or mark success automatically. Inspect the
canonical host's `python -m tools.deploy.rollout status`; follow the existing
same-reference resume or explicit recovery procedure. Do not delete or edit
state. The shared lock is crash-released; durable recovery markers remain.

## Evidence and limits

Unit tests cover source/repository/predecessor refusal, stale queued requests,
pending-state preservation, disabled endpoints, pinned SSH options, strict
receipts and failure exit codes. The required Linux rollback rehearsal exercises
the staging operation boundary for a healthy forward deployment and a bad API
release, then checks compatible recovery, database volume, committed records and
replay/audit/notification invariants. It uses a UUID-owned local registry and
simulated review metadata, never real registry publication or the live EC2 app.
The loopback SSH test uses a private daemon/key/port with StrictModes and a forced
command, verifies a valid pinned host key and rejects a mismatched key. Its rollout
state is an in-memory fixture, separate from the real MySQL rehearsal above.
An additional required Compose/MySQL 8.4 test creates two UUID-owned stacks,
checks independent data/volume/container identities and rejects unsafe rendered
plans. Removing the staging fixture must preserve the protected fixture's
physical database identity and committed data. It never targets the live
`prl-demo` namespace and is separate from the actual deployment/rollback rehearsal.
Negative Docker regressions also exercise same-name/disjoint networks, foreign
or unmanaged volumes, and retained MySQL memory/CPU drift through controller
preflight. They assert persisted refusal, no startup/migration/recreation,
unchanged foreign volume identity/content and protected MySQL data/identity.
Their review/provenance metadata is synthetic; Docker inspection and MySQL are
real. Fresh resources and operator-corrected caps still pass resource preflight.

PR CI cannot demonstrate protected-environment approvals, installed SSH
forced-command restrictions or real GHCR publication. Those remain activation
acceptance on the provisioned target. This single-host controller has a service
interruption; no zero-downtime, HA or long-term availability claim is made.

Workflow semantics follow GitHub's [deployment controls](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments)
and [environment protection rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).

## Automatic staging after a reviewed develop merge

Leave the **repository** variable `STAGING_AUTO_DEPLOY_ENABLED` unset until activation.
The source job evaluates it before entering any environment. Manual release and rollback
remain available independently. No main deployment, public gateway, production credentials
or production database are selected by this trigger.

1. Provision the reviewed status-capable forced command in the isolated staging checkout.
   Keep the pinned SSH host key, staging environment, dedicated OIDC group and staging-only
   credentials. Require `STAGING_CD_ENABLED=true` and `STAGING_SSH_INGRESS_MODE=aws-oidc`.
   Environment reviewer rules still apply to both staging jobs.
2. Check the current stable release and the actual staging MySQL catalog. A host still at
   `20261212_1200_support` requires a separately reviewed manual transition to
   `20261224_1200_rooms`. Back up staging, rehearse migration and rollback on a copy,
   verify preserved records and health, and establish a verified stable release before
   enabling automation. Never bootstrap over an existing volume or edit lifecycle history.
3. Set the repository variable to `true`. Merge an independently approved PR into
   `develop`. Inspect Immutable application release for the merge SHA. Direct pushes
   without matching review evidence fail authorization. The baseline job checks the
   staging project, lifecycle state, schema pin and live catalog under the operation lock.
   It exports only the stable manifest reference. The tested candidate and final SSH
   operation use that same predecessor. Each SSH job removes its own temporary /32 rule.
4. Verify the published artifact, successful staging receipt, deployment health checks,
   unchanged demo records and ingress cleanup. A newer develop head at either guard,
   changed predecessor, pending recovery or incompatible schema requires investigation.
   Run the full workflow again on the latest reviewed merge after resolving the cause.
   For rollback use the existing authorized staging rollback workflow.

To pause new automatic runs set the repository variable to `false`. This does not stop
a running deployment. Wait for the controller and ingress cleanup before intervening.

### Verify the automatic trigger with a documentation-only PR

1. Before merging, record the staging stable digest and a private snapshot of existing
   demo appointments. Record the production container IDs and HTTPS response status.
2. Obtain independent approval on the final PR commit and merge into `develop`.
   In [Immutable application release](../../.github/workflows/release.yml), find the
   `push` run for the resulting merge SHA. A manual dispatch cannot verify this trigger.
3. Check that `baseline`, `candidate`, `publish` and `staging` all succeeded. Match the
   published manifest's predecessor to the recorded digest and the staging receipt's
   stable source to the merge SHA. A skipped deployment does not count as a pass.
4. Compare the original appointments by ID and content. Smoke checks may add a
   cancelled appointment, so a total count alone cannot establish preservation.
   Verify both temporary SSH rules were removed and recheck production health and
   container IDs. Record the run URL and results without publishing private snapshots.
