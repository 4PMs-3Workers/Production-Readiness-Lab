# Issue #149: seven-day candidate gateway SLO

## Purpose and scope

This toolchain prepares and reports a staging release-candidate campaign across one exact 168-hour window, divided into 2,016 contiguous half-open five-minute buckets. It reports the existing gateway SLI contract without changing dashboard thresholds or alert rules:

- Availability: `success / (success + service_failure) >= 0.995`.
- Fast success: successful in-scope requests completed in at most 500 ms, divided by all successful in-scope requests, `>= 0.95`.

The two SLI denominators remain separate. Input/business outcomes, explicitly excluded traffic, and out-of-scope traffic are shown separately. Unknown classifications, missing buckets, incomplete retrieval, conflicting request identities, population mismatch, target identity change, and missing/stale probe evidence make the result insufficient. A ratio is never presented as PASS/FAIL when its evidence gate is incomplete or its minimum sample count is unmet.

This implementation does not launch a staging campaign, generate load, or call any staging endpoint during development. An operator may run it only after the reviewed protocol and infrastructure evidence are approved.

## Reviewed campaign protocol

Create a UTF-8 JSON file outside the checkout and obtain the operator, independent QA, and SLI maintainer approvals before the campaign start. The bytes of this file define `protocol_sha256`; preserve the file unchanged throughout the run. Replace every example digest and name with the approved values.

```json
{
  "schema_version": 1,
  "campaign_id": "rc-2027-01",
  "target_id": "staging-eu",
  "target_origin": "https://staging.example.invalid",
  "environment": "demo",
  "candidate_source_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "artifact_identity_sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "configuration_sha256": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  "window_start": "2027-01-05T00:00:00Z",
  "window_end": "2027-01-12T00:00:00Z",
  "minimum_samples": {
    "availability": 100,
    "fast_success": 100
  },
  "minimum_requests_per_route": 20,
  "probe_sample_max_gap_seconds": 90,
  "routes": ["/api/v1/appointments"],
  "target_stream_isolation": {
    "method": "isolated_loki_tenant",
    "evidence_sha256": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
  },
  "population_accounting": {
    "method": "independent_gateway_log_archive",
    "evidence_sha256": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
  },
  "approvals": {
    "operator": "release-operator",
    "qa_reviewer": "independent-qa",
    "sli_reviewer": "sli-maintainer",
    "approved_at": "2027-01-04T12:00:00Z"
  }
}
```

The target attestation digest is the `attestation_sha256` returned by the candidate's `/health/artifacts` endpoint. It binds the source SHA, four runtime image identities, target origin, and public configuration identity. Collection checks that identity before every Loki collection invocation and refuses to query Loki if it is missing or changed. It also requires the endpoint's `Cache-Control: no-store` response and a fresh gateway request ID. The attestation's `updated_at` is the deployment-manifest update time, so an unchanged candidate remains valid throughout a seven-day window; only a timestamp more than 60 seconds in the future is refused.

The Loki stream must be dedicated to this candidate or isolated in a tenant whose complete request population is proven for the full window. The collector selects by the existing gateway service and environment labels because release identity is inside each event, not an indexed Loki label. Do not add a release filter to conceal mixed-target traffic. `target_stream_isolation.evidence_sha256` identifies the reviewed tenant/stream isolation proof and selector review.

The population source is an independently captured gateway request archive. Its evidence digest must identify the source, accounting procedure, and review. The input JSONL must contain all original `gateway.request` events in the window, one complete UTF-8 JSON object per LF-terminated line. The report tool checks every line, release, request identity and fingerprint against Loki's private request journal; it reports malformed, missing, changed, duplicate and extra rows. Keep this raw archive private.

Approval must include nonzero minimum denominator counts and a minimum eligible request count for each published route. The probe maximum gap must match an approved off-host monitoring interval and its tolerances. The sample values above are illustrative, not pre-approved production thresholds.

## Tool commands

Run from the repository root with the repository's isolated Python environment and development dependencies installed. `validate` is offline and performs strict schema, exact-window, route, digest, approval and target URL validation before any network-capable command:

```sh
.venv/bin/python -m tools.slo.cli validate --protocol /private/campaign/protocol.json
```

Store the SQLite journal, raw archive and probe history outside the checkout on access-controlled storage. The SQLite journal contains request IDs for deduplication and must be treated as private evidence. The `build/slo-collection` snapshots contain aggregate counts only and are git-ignored. Supply Loki origin and an optional bearer credential through the approved secret environment; never put credentials in the protocol, command arguments, logs, reports or shell history:

```sh
export PRL_SLO_LOKI_URL=https://loki.example.invalid
# Inject PRL_SLO_LOKI_BEARER_TOKEN from the approved secret store when required.
.venv/bin/python -m tools.slo.cli collect \
  --protocol /private/campaign/protocol.json \
  --state /private/campaign/loki-state.sqlite3
```

Run `collect` at least daily during the campaign so each bucket is journaled before Loki's configured 168-hour retention expires. Each run retrieves uncollected/incomplete closed buckets plus the latest closed bucket to discover late arrivals. It records every attempt, including failures, and writes a dated aggregate snapshot that retains all bucket counts before source retention. Use `--rescan` only to repeat still-retained closed buckets. At or past the retention boundary, an uncollected bucket is explicitly marked incomplete and is not queried as if an empty response proved zero traffic. Existing successful SQLite snapshots are preserved. A campaign that missed a source bucket cannot pass by querying after retention.

The collector recursively splits Loki ranges capped at 5,000 lines. Every bucket also needs a valid candidate `gateway.healthcheck` event from the existing gateway log stream; it is pipeline-freshness evidence only and is never a request denominator. If the bucket has no heartbeat, Loki returns a warning, a one-second interval remains saturated, or a malformed gateway record, partial response or HTTP/decode failure occurs, that bucket remains incomplete. It sends no high-volume replay and does not convert an empty query into proof of a healthy application.

Capture `offhost-probe status --config <approved-config>` output as a separate JSONL history on the independent probe host at a cadence within the approved maximum gap, including observations through the window end. Retain every output line. Probe state and degraded intervals are correlation context; they never contribute to request counts. Missing/stale probe evidence leaves the campaign insufficient.

After the full window, provide the private population archive and probe history to the offline report command. Reports use unique timestamped names and never overwrite prior campaign evidence:

```sh
.venv/bin/python -m tools.slo.cli report \
  --protocol /private/campaign/protocol.json \
  --state /private/campaign/loki-state.sqlite3 \
  --population-ledger /private/campaign/gateway-archive.jsonl \
  --probe-history /private/campaign/probe-status.jsonl
REPORT_JSON=/path/to/the/printed/campaign-report.json
.venv/bin/python -m tools.slo.cli verify "$REPORT_JSON"
```

Give the sanitized JSON and Markdown reports plus source artifacts to an independent QA reviewer. The offline verifier checks all 2,016 bucket boundaries, the canonical bucket digest, integer conservation, route counts, evidence gates, and both numerator/denominator calculations. QA must independently recompute the report from the preserved protocol, full population archive, and probe history before signing; the verifier is an arithmetic/integrity check, not a cryptographic signature.

## Evidence interpretation

The report includes every collection attempt and latest bucket retrieval status, exact input source hashes, candidate identity check history, probe health/degraded intervals, normalized route totals, finite error-class and upstream-outcome counts, and separate SLI verdicts. It omits request IDs, raw log lines, source file paths, the full target origin, Loki URL, credentials and response bodies.

`PASS` and `FAIL` are available only when the whole evidence window is usable and the corresponding denominator reaches its approved minimum. `INSUFFICIENT EVIDENCE` covers gaps, incomplete population reconciliation, unknown classification, changed identity, route minimum failure, incomplete probe coverage, or too few samples. A missing series, empty archive, expired Loki range, telemetry outage or undefined denominator is unknown, not zero.

No output from synthetic load, short acceptance runs, dashboard panels, or the Issue #48 probe substitutes for the seven-day request denominator. Do not describe local harness results as deployed staging performance.

## Release and QA handoff

Before starting the campaign, the release operator records the exact candidate source, artifact and public configuration identities; validates all route groups and the Loki isolation proof; confirms retention and daily collection ownership; and obtains the three distinct approvals. After the campaign, independent QA verifies source hashes and reconciliation, recomputes both SLOs from the same 168-hour window, reviews every incomplete attempt and confirms the sanitized output has no raw identifiers. Preserve the protocol, private source evidence, aggregate snapshots, final reports and QA sign-off under the approved retention policy; never check private evidence into Git.
