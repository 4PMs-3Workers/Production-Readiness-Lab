# Operational acceptance and release handover

Status: **proposed procedure; selected environment and operational acceptance are
UNVERIFIED**. Use the historical [source record](source-identity.json),
[latest integration identity](integration-dec24.json) and
[decision/blockers](decision.json). The coordinator owns the dossier; existing
release, backup, monitoring, workload and drill maintainers execute their work.

## Freeze, publication and promotion are separate stages

1. Reconcile mandatory engineering scope, including #125, all four
   [B01 intake follow-ups](intake-followup.md) and verified #148 merge gates,
   or retain an explicit reviewed scope change. Obtain source approval on
   the actual merged head. Select the exact source/configuration and permitted
   target, then approve the intermediate candidate/configuration freeze.
2. That freeze may enable trusted candidate publication, consumer verification
   and the #149 campaign while #150 still has a NO-GO operational decision. The
   seven-day report does not wait for final #150 closure; final GO consumes it.
3. The current publishing job accepts only a trusted dispatch on `develop`.
   Record that relationship to the release branch/main/tag; do not dispatch a
   `release/*` ref and assume it can publish. If policy must change, resolve it
   through #148/review before use. Review the two [historical publications](integration-checkpoint.md#publication-and-staging)
   and verify the effective environment policy before selecting a new source.
4. Keep the approved source fixed during dispatch. Verify the workflow's actual
   `source.json`, exact-source checks and source labels against the selected SHA.
   If develop advances or the workflow selects another source, stop/reconcile the
   freeze. Equal trees are not permission to relabel existing OCI archives.
5. After passing publication, retain `reference.txt`, `prl-release` manifest,
   candidate/published proofs, check inventory/run IDs and original artifact IDs
   before short-lived Actions artifacts expire. Preserve digest-addressed images
   and required backup roots under the existing retention contract.
6. An independent consumer retrieves and validates those exact published digests.
   Populate frontend/backend/collector manifest digests, config IDs/archive
   hashes, schema and public configuration identity from verified output. API,
   worker, migration/schema/seed and optional backup use the same backend digest.
7. Execute final-target role/demo/load/drill acceptance, then follow the
   [target and measurement sequence](#target-and-measurement-sequence) before the
   approved seven-day protocol. Record actual evidence against this identity.
   The dossier revision is separate from the selected build source; never infer
   image source from the currently checked-out branch.
8. Obtain accountable QA/business/operations GO, approved exceptions if any and
   completed handover before production promotion or closing #150. Record the
   reviewed `release/*` → `main` PR, actual merge/tag relationship and deployed
   manifest separately. This preparation does not create a branch/tag/release or
   promote/deploy main.

Trusted publishing uses [the existing workflow](../../../.github/workflows/release.yml)
and [release contract](../../tasks/immutable-releases.md). A repository administrator
must verify the `release-publish` reviewer/ref/bypass policy and protected registry
credentials, with pull-only consumer access. The [24 December check](integration-checkpoint.md#hosted-controls)
returned branch restrictions only. Obtain evidence of independent review before
another dispatch. For an uncertain deployment, first reconcile the staging host
journal and actual running digests using the [staging runbook](../../tasks/staging-cd.md).
A failed job can also represent a recovered deployment.

The integrated #155 contract emits **Required merge CI** and **Immutable candidate
verified** on the actual PR merge checkout. Follow
[the delivered gate handoff](../../tasks/ci-merge-gates.md) for fetched base-tip,
ordered H/B/M parents, suite applicability/source outputs and fresh verdicts after
push/retarget. The [current policy record](integration-checkpoint.md#hosted-controls) lists both checks on develop. Complete the main bootstrap, review bypass actors and verify hosted behavior.
The workflows also subscribe to PR `edited` events; metadata/description edits can
start another pair. Verify the latest applicable event rather than treating an
older successful pair as its result.

After prerequisites and approvals, use the existing dispatch procedure with the
reviewed overlay/observability inputs and either the actual previous stable
reference or the separately approved bootstrap choice. Do not guess a digest,
silently set bootstrap or expose a token to a feature-branch job.

## Independent consumer receipt

Run from the manifest's reviewed checkout on the authorized consumer. The Linux
operator supplies private auth/configuration files through the existing contract;
the public reference is digest-addressed. Example variable names below hold real
approved values, not fabricated completion evidence:

```sh
python -m tools.deploy.release fetch "$RELEASE_REFERENCE" --output "$PRIVATE_RELEASE_FILE"
python -m tools.deploy.release validate "$PRIVATE_RELEASE_FILE"
python -m tools.deploy.release verify-images "$PRIVATE_RELEASE_FILE" --pull
python -m tools.deploy.release render-compose "$PRIVATE_RELEASE_FILE" \
  --output "$PRIVATE_RELEASE_OVERLAY"
python -m tools.deploy.release retention-check "$PRIVATE_RELEASE_FILE" \
  --roots "$PRIVATE_RETENTION_ROOTS"
```

Receipt must identify executor/time, source and manifest digest, exact remote
image/config/layer identities, source labels, schema/configuration match and
exit/results. Keep auth files, resolved env, raw application responses and private
backup manifests outside Git. Rendered deployment uses the verified source
configuration and release overlay last, with `--no-build`; follow the serialized
controller for migration/deploy/recovery rather than switching images manually.

## Runtime and resource budget

Proposed operational profile: **HTTPS + observability, one API process and one
worker process**, subject to operator/QA approval and target capacity. This is not
a selected deployment. Its assessed public template hash is
`93385cc2704c71c7deff8b509492f68dcd0dbf5bedcad09be3254329d2c79c6c`
at `cc88ac3`, with schema `20261212_1200_support`.
Local HTTP is a loopback lab profile and cannot establish deployed TLS/SLO proof.

| Template input        | Observed source default / cap                                                                                                                                         | Final runtime evidence required                                                                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API, worker, frontend | Each 512 MiB / 1 CPU                                                                                                                                                  | Actual replicas/processes, configured caps, measured headroom and target identity                                                                                                                                                         |
| MySQL                 | 1 GiB / 1 CPU                                                                                                                                                         | Effective max connections, resource/volume capacity, migration and runtime privileges                                                                                                                                                     |
| Gateway               | 128 MiB / 0.5 CPU                                                                                                                                                     | Approved TLS hostname/CA, origin/cookie checks and gateway smoke from outside the container                                                                                                                                               |
| Observability         | Rotator 128 MiB/0.25 CPU; collector/Prometheus/Tempo/Grafana 512 MiB/1 CPU each; Loki 768 MiB/1 CPU; Alertmanager/local receiver/backup exporter 128 MiB/0.5 CPU each | Resolve enabled profiles/options; total steady/transient caps, storage/retention and OS reserve. Caps are not measured usage.                                                                                                             |
| Connection pools      | API and worker each default to pool 5 + overflow 5                                                                                                                    | With one process each, pool ceilings alone total 20; add migration/schema, backup/recovery, health/admin/other clients and reserve. Record all effective values; do not assume the database limit or that a service has only one process. |
| Public configuration  | Three template hashes reverified in integration-dec24.json. The earlier baseline is in source-identity.json.                                                          | Approved chosen profile plus reviewed nonsecret runtime configuration/attestation. Template identity excludes private env.                                                                                                                |

The coordinator must retain the actual approved budget, not copy this proposal
into a PASS. Preserve production deadlines/admission/security settings; capacity
or SLO failures need evidence/remediation rather than blanket timeout increases.

## Operational access, monitoring and backup custody

| Handover item     | Required record / verification                                                                                                                                                                          | Current status / accountable role                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Access            | Named release operator, independent consumer, least-privilege runtime/migration/backup/monitoring roles; protected credential-store identifiers and recovery access test                                | UNVERIFIED — coordinator / independent operations maintainers |
| Alerts/probe      | Target and independent failure domain, alert owner/receiver, firing vs actual delivery/resolution timeline and maintenance contact; confirm worker scans advance in the same container                  | UNVERIFIED — monitoring maintainer / #54                      |
| Backup scheduling | One selected timer/wrapper, no overlapping local jobs; observed start/success/failure/freshness, environment/store identity and total bounded runtime                                                   | UNVERIFIED — backup maintainer                                |
| Remote store      | Approved S3-compatible HTTPS store/config identity, certificate verification and independently retrievable completed encrypted point                                                                    | UNVERIFIED — backup/recovery maintainer                       |
| Key custody       | Separately accessible age private identity and recovery custodian; uploader only needs the public recipient. Verify access without publishing key material                                              | UNVERIFIED — independent recovery custodian                   |
| Retention         | Operator-selected schedule/RPO, age/count rules, last verified point, local/remote policy, image/manifest/backup roots and ownership; preserve prior stable and rollback/recovery artifacts             | UNVERIFIED — backup/release maintainers                       |
| Recovery          | Empty owned target, original schema/images, complete verified package, service provisioning/readiness, booking/replay/cancel/data checks and advancing worker; report actual RPO/RTO and chosen targets | UNVERIFIED — #54 / independent recovery maintainer            |

Reuse [local backup](../../tasks/mysql-backup-restore.md),
[recovery runbook](../../tasks/mysql-recovery-runbook.md),
[encrypted off-host transport](../../tasks/offhost-backup.md) and
[observability](../../tasks/observability-runbook.md). Sample daily timers,
retention values and short CI timings are not approved production RPO/RTOs.
Restore/import alone is not application recovery; a stopped container is not a
whole-host outage. Store actual acknowledgements and redacted evidence, not secrets.

## Previous stable or explicit bootstrap

The second [publication](integration-dec24.json) names the first as previous
stable. Independent availability and compatibility remain **UNVERIFIED**.
Verify the original images, schema, retention roots and the actual rollback
and forward-recovery paths. Preserve the host journal and receipts through
the investigation of the failed staging steps.

If this is truly the first release, the coordinator/release and recovery reviewers
must approve explicit bootstrap and record its recovery/rehearsal baseline before
dispatch. Follow [serialized rollback](../../tasks/serialized-release-rollback.md):
retain durable state/journals, respect routing-preparation checkpoints and guarded
schema compatibility, and preserve forward recovery when destructive downgrade is
refused. No blanket migration downgrade or erased recovery marker is authorized.

The integrated #125 delivery adds the support schema and changes Compose, grants
and gateway routing. Follow the existing
[intake cutover runbook](../../tasks/support-intake-runbook.md#chuyển-tiếp-other-và-xử-lý-sự-cố):
retain the reviewed OTHER appointment/proposal/receipt/audit/inbox inventory and
verified backup, fence and drain old writers, migrate from the actual predecessor,
apply grants, then verify every API/worker schema and reader before enabling
writes. Existing OTHER history/replay/proposals keep their contracted behavior;
new OTHER bookings/classifications are refused. Populated support history refuses
destructive downgrade. Verify retained stable-reader/schema compatibility or
approved bootstrap/recovery explicitly; an older routing-only release is not an
assumed rollback target. No cutover has been executed by this dossier.

## Target and measurement sequence

The [completed demo campaign](slo-review.md) covers dda9565 only. For a new campaign,
the coordinator and #53/#54/#149 owners must record the permitted target IDs,
their roles and evidence locations before execution. No target, campaign window
or protocol has been approved in this dossier. Follow the existing
[#149 protocol](../../tasks/issue-149-seven-day-slo.md#reviewed-campaign-protocol),
including operator, independent QA and SLI maintainer approval before the start.

**One shared target:** complete role/demo/reset acceptance, #53 workload and
post-load consistency, and #54 guarded fault/recovery acceptance first. Record
each attempt's source, images, schema, configuration, target, commands and results.
Remove injected faults and temporary workload/test state through the existing
owned cleanup procedures; restore the reviewed runtime and retain cleanup,
recovery and data-consistency evidence. Confirm gateway/business readiness,
actual API/worker progress and alert resolution. A failed cleanup remains a
blocker, not a healthy measurement baseline.

Before the pre-approved window starts, reverify the approved candidate source,
manifest/image digests, schema, public configuration, runtime inputs and target
identity against the freeze. Verify the artifact attestation, isolated telemetry
stream and heartbeat, independent population archive, off-host probe, retention
and collection ownership required by #149. Record these checks and the cleanup
completion time before the declared start. If prerequisites miss that start,
retain the original protocol and attempt; obtain a separate, prospectively
approved protocol/window rather than moving the old window retrospectively.
This sequencing does not replace the protocol's approved representative traffic
during measurement with an idle window.

**Separate lab and measurement targets:** record each authorized target ID and
its source/schema/image/configuration/runtime identity, executor, times and
evidence links. Attribute load/drill reports to the lab target and the SLO
protocol, population, probes and reports to the measurement target. Independently
verify measurement-target identity, readiness and telemetry before its start.
Record the reviewed applicability/transfer assessment for lab results; they do
not establish final-target workload/recovery acceptance automatically. Any
unverified final-target requirement remains a NO-GO blocker.

Once a declared window starts, retain its **full 168 hours** and all 2,016
five-minute buckets. Preserve adverse intervals, injected faults, cleanup or
other interventions, telemetry/probe gaps, identity/configuration changes and
every failed collection/report attempt within that window. Do not trim intervals,
exclude unexpected failures or retrospectively shift/restart the window to obtain
a passing report. A changed identity or incomplete evidence remains insufficient
under #149; preserve that campaign and its verdict. Any later campaign requires
its own advance approvals and links to the retained earlier attempts. Independent
QA recomputes the two separate SLOs from the preserved protocol and source data.

## Evidence required for final GO

Complete the [role matrix](acceptance.md), independent #126 I1/I2, #53 consistency,
#54 fault/recovery and separate #140 export decision on the final identity. For
#149, retain approved protocol, all 2,016 five-minute buckets over 168 hours,
population/probe reconciliation, adverse intervals, independent recomputation and
separate availability/fast-success verdicts using the existing SLI exclusions.
An empty/gapped/changed-target series is insufficient, not 100% availability.

Each QA/business/operations decision must include actual person/role, UTC time,
release version/source/digests/configuration, evidence links, GO or NO-GO and any
approved exception's ticket/owner/impact. Resolve every blocker in decision.json,
retain superseded/failed evidence, agree operational handover and only then allow
GO/closure. No signature is inferred from an implementation ticket being closed.
