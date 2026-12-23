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
   Docker/ORAS/Skopeo tools, private file-secret inputs, pull-only registry auth,
   dedicated fictional smoke account/calendar, TLS and observability stack
   required by the rollout guide. Provisioning and migration from the existing
   EC2 single-`.env` mode require their own maintenance/adoption plan.
4. A verified managed stable release, its manifest cache and original
   `build/deploy` state. This CD path refuses bootstrap; it cannot replace an
   unmanaged application just because the SSH key works. Configure a private
   copy of `tools/deploy/staging-host.example.json`, set its canonical checkout,
   exact release repository and approved observability profile, then enable it.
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

The host controller stays on its operator-reviewed clean checkout. CD does not
fetch/reset source, replace the checkout, delete state or bypass its lifecycle
lock. Ordinary application releases can deploy when their public configuration
and schema are compatible with that controller. A configuration/schema/controller
upgrade that fails compatibility needs the reviewed maintenance procedure; CD
does not silently weaken the accepted catalog or transition allowlist.

## Deploy and recovery

Dispatch **Immutable application release** on `develop`: `overlay=https`,
`bootstrap=false`, the current verified stable digest as `previous_stable`, the
provisioned observability profile and `deploy_staging=true`. Required source/CI,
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

PR CI cannot demonstrate protected-environment approvals, installed SSH
forced-command restrictions or real GHCR publication. Those remain activation
acceptance on the provisioned target. This single-host controller has a service
interruption; no zero-downtime, HA or long-term availability claim is made.

Workflow semantics follow GitHub's [deployment controls](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments)
and [environment protection rules](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).
