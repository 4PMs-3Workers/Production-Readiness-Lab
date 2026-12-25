"""Sanitized seven-day campaign report and offline arithmetic verifier."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast

from tools.slo.ledger import PopulationLedgerResult
from tools.slo.probe import ProbeHistory
from tools.slo.protocol import BUCKET_SECONDS, CampaignProtocol
from tools.slo.sli import GatewayRecord, summarize_records

_COUNT_KEYS = (
    "success",
    "service_failure",
    "excluded",
    "out_of_scope",
    "unknown",
    "fast_success",
)


def build_report(
    protocol: CampaignProtocol,
    *,
    records: list[GatewayRecord],
    bucket_states: list[dict[str, Any]],
    scan_attempts: list[dict[str, Any]],
    attestation_checks: list[dict[str, Any]],
    population: PopulationLedgerResult,
    probe: ProbeHistory,
    generated_at: datetime | None = None,
) -> dict[str, Any]:
    """Compose public evidence without request IDs, raw lines, paths, or credentials."""
    generated = _timestamp(generated_at or datetime.now(UTC))
    states = {int(row["bucket_index"]): row for row in bucket_states}
    by_bucket: list[list[GatewayRecord]] = [[] for _ in range(protocol.bucket_count)]
    in_window_records: list[GatewayRecord] = []
    reasons: set[str] = set()
    for record in records:
        try:
            event_at = datetime.fromisoformat(record.timestamp.replace("Z", "+00:00"))
            offset = int((event_at - protocol.window_start).total_seconds())
        except (TypeError, ValueError):
            reasons.add("invalid_stored_event_timestamp")
            continue
        if event_at.tzinfo is None or not 0 <= offset < protocol.window_seconds:
            reasons.add("gateway_event_outside_campaign_window")
            continue
        index = offset // BUCKET_SECONDS
        in_window_records.append(record)
        if record.release != protocol.candidate_source_sha:
            reasons.add("gateway_release_mismatch")
        by_bucket[index].append(record)

    buckets: list[dict[str, Any]] = []
    complete_bucket_count = 0
    for index, bucket_records in enumerate(by_bucket):
        start = protocol.window_start + timedelta(seconds=index * BUCKET_SECONDS)
        end = start + timedelta(seconds=BUCKET_SECONDS)
        state = states.get(index)
        retrieval_complete = bool(state and state.get("retrieval_complete") is True)
        retrieval_reason = _safe_reason(state.get("reason")) if state else "bucket_not_collected"
        healthcheck_count = _nonnegative_int(state.get("healthcheck_count")) if state else 0
        if retrieval_complete:
            complete_bucket_count += 1
        else:
            reasons.add("bucket_coverage_incomplete")
            if retrieval_reason:
                reasons.add(retrieval_reason)
        if healthcheck_count == 0:
            reasons.add("gateway_heartbeat_missing")
        counts, routes, error_classes, outcomes = count_records(bucket_records)
        buckets.append(
            {
                "index": index,
                "start": _timestamp(start),
                "end": _timestamp(end),
                "retrieval_complete": retrieval_complete,
                "retrieval_reason": retrieval_reason,
                "raw_entries": _nonnegative_int(state.get("raw_count")) if state else 0,
                "healthcheck_count": healthcheck_count,
                "counts": counts,
                "routes": routes,
                "error_classes": error_classes,
                "upstream_outcomes": outcomes,
            }
        )
    if len(states) != protocol.bucket_count or any(
        index not in states for index in range(protocol.bucket_count)
    ):
        reasons.add("bucket_set_incomplete")

    if not population.complete:
        reasons.update(population.reasons or ("population_archive_incomplete",))
    if not probe.complete:
        reasons.update(probe.reasons or ("probe_history_incomplete",))
    if not attestation_checks:
        reasons.add("candidate_attestation_missing")
    for check in attestation_checks:
        if check.get("status") != "complete":
            reasons.add(_safe_reason(check.get("reason")) or "candidate_attestation_incomplete")
        if check.get("attestation_sha256") != protocol.artifact_identity_sha256:
            reasons.add("candidate_identity_mismatch")

    attempt_rows = [_safe_attempt(row) for row in scan_attempts]
    if any(row["conflicts"] for row in attempt_rows):
        reasons.add("gateway_request_identity_conflict")

    summary = summarize_records(
        in_window_records,
        routes=protocol.routes,
        minimum_availability_samples=protocol.minimum_availability_samples,
        minimum_fast_success_samples=protocol.minimum_fast_success_samples,
        minimum_requests_per_route=protocol.minimum_requests_per_route,
        coverage_complete=not reasons,
        coverage_reasons=tuple(sorted(reasons)),
    )
    reasons.update(summary["coverage_reasons"])
    coverage_complete = not reasons
    summary = summarize_records(
        in_window_records,
        routes=protocol.routes,
        minimum_availability_samples=protocol.minimum_availability_samples,
        minimum_fast_success_samples=protocol.minimum_fast_success_samples,
        minimum_requests_per_route=protocol.minimum_requests_per_route,
        coverage_complete=coverage_complete,
        coverage_reasons=tuple(sorted(reasons)),
    )
    if not coverage_complete:
        for sli in summary["sli"].values():
            sli["verdict"] = "INSUFFICIENT EVIDENCE"
            sli["ratio"] = None

    aggregate_counts, aggregate_routes, error_classes, outcomes = count_records(in_window_records)
    report = {
        "schema_version": 1,
        "generated_at": generated,
        "campaign": {
            "campaign_id": protocol.campaign_id,
            "target_id": protocol.target_id,
            "environment": protocol.environment,
            "candidate_source_sha": protocol.candidate_source_sha,
            "artifact_identity_sha256": protocol.artifact_identity_sha256,
            "configuration_sha256": protocol.configuration_sha256,
            "protocol_sha256": protocol.protocol_sha256,
            "window_start": _timestamp(protocol.window_start),
            "window_end": _timestamp(protocol.window_end),
            "bucket_seconds": BUCKET_SECONDS,
            "minimum_samples": {
                "availability": protocol.minimum_availability_samples,
                "fast_success": protocol.minimum_fast_success_samples,
            },
            "minimum_requests_per_route": protocol.minimum_requests_per_route,
            "routes": list(protocol.routes),
            "approvals": {
                "operator": protocol.operator,
                "qa_reviewer": protocol.qa_reviewer,
                "sli_reviewer": protocol.sli_reviewer,
                "approved_at": _timestamp(protocol.approved_at),
            },
        },
        "coverage": {"complete": coverage_complete, "reasons": sorted(reasons)},
        "collection": {
            "buckets_total": protocol.bucket_count,
            "buckets_complete": complete_bucket_count,
            "healthchecks_total": sum(bucket["healthcheck_count"] for bucket in buckets),
            "scan_attempts": attempt_rows,
        },
        "candidate_identity": {
            "expected_attestation_sha256": protocol.artifact_identity_sha256,
            "checks": [
                {
                    "checked_at": _safe_time(row.get("checked_at")),
                    "status": "complete" if row.get("status") == "complete" else "incomplete",
                    "reason": _safe_reason(row.get("reason")),
                    "attestation_sha256": _safe_digest(row.get("attestation_sha256")),
                    "updated_at": _safe_time(row.get("updated_at")),
                }
                for row in attestation_checks
            ],
        },
        "population_archive": {
            "complete": population.complete,
            "sha256": population.sha256,
            "lines": population.lines,
            "unique_requests": population.unique_requests,
            "duplicate_records": population.duplicate_records,
            "malformed_records": population.malformed_records,
            "missing_from_loki": population.missing_from_loki,
            "mismatched_records": population.mismatched_records,
            "extra_in_loki": population.extra_in_loki,
            "reasons": list(population.reasons),
        },
        "probe": {
            "complete": probe.complete,
            "sha256": probe.sha256,
            "snapshots": probe.snapshots,
            "healthy_snapshots": probe.healthy_snapshots,
            "degraded_snapshots": probe.degraded_snapshots,
            "unknown_snapshots": probe.unknown_snapshots,
            "max_observed_gap_seconds": probe.max_observed_gap_seconds,
            "degraded_intervals": list(probe.degraded_intervals),
            "reasons": list(probe.reasons),
        },
        "aggregate": {
            "counts": aggregate_counts,
            "routes": aggregate_routes,
            "error_classes": error_classes,
            "upstream_outcomes": outcomes,
            "sli": summary["sli"],
            "formulas": {
                "availability": "success / (success + service_failure) >= 0.995",
                "fast_success": "success <= 500ms / success >= 0.95",
                "window": "all values use this exact 168-hour campaign window",
            },
        },
        "buckets": buckets,
    }
    report["buckets_sha256"] = _canonical_hash(buckets)
    verify_report_data(report)
    return report


def verify_report(path: Path) -> dict[str, Any]:
    """Read and independently recheck a saved JSON report without telemetry access."""
    try:
        report = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        raise ValueError("report_is_not_readable_json") from None
    verify_report_data(report)
    return report


def verify_report_data(report: object) -> None:
    """Verify bucket identity, integer conservation, evidence gates, and both ratios."""
    if not isinstance(report, dict) or report.get("schema_version") != 1:
        raise ValueError("unsupported_report_schema")
    campaign = report.get("campaign")
    buckets = report.get("buckets")
    if not isinstance(campaign, dict) or not isinstance(buckets, list):
        raise ValueError("report_campaign_or_buckets_missing")
    if not _is_digest(campaign.get("candidate_source_sha"), 40) or any(
        not _is_digest(campaign.get(key), 64)
        for key in (
            "artifact_identity_sha256",
            "configuration_sha256",
            "protocol_sha256",
        )
    ):
        raise ValueError("report_campaign_identity_invalid")
    _parse_timestamp(report.get("generated_at"))
    if campaign.get("bucket_seconds") != BUCKET_SECONDS:
        raise ValueError("invalid_bucket_duration")
    start = _parse_timestamp(campaign.get("window_start"))
    end = _parse_timestamp(campaign.get("window_end"))
    window_seconds = (end - start).total_seconds()
    if window_seconds != 7 * 24 * 60 * 60 or start.second or start.microsecond or start.minute % 5:
        raise ValueError("report_window_must_be_aligned_168_hours")
    expected_total = int(window_seconds) // BUCKET_SECONDS
    if len(buckets) != expected_total or expected_total != 2016:
        raise ValueError("report_must_contain_exactly_2016_buckets")
    if report.get("buckets_sha256") != _canonical_hash(buckets):
        raise ValueError("bucket_hash_mismatch")

    totals = {key: 0 for key in _COUNT_KEYS}
    route_totals: dict[str, dict[str, int]] = {}
    error_totals: dict[str, int] = {}
    outcome_totals: dict[str, int] = {}
    for index, bucket in enumerate(buckets):
        if not isinstance(bucket, dict) or bucket.get("index") != index:
            raise ValueError("bucket_index_mismatch")
        expected_start = start + timedelta(seconds=index * BUCKET_SECONDS)
        expected_end = expected_start + timedelta(seconds=BUCKET_SECONDS)
        if bucket.get("start") != _timestamp(expected_start) or bucket.get("end") != _timestamp(
            expected_end
        ):
            raise ValueError("bucket_window_mismatch")
        counts = bucket.get("counts")
        if not isinstance(counts, dict) or set(counts) != set(_COUNT_KEYS):
            raise ValueError("bucket_counts_invalid")
        for key in _COUNT_KEYS:
            value = counts[key]
            if not _is_nonnegative_int(value):
                raise ValueError("bucket_count_must_be_nonnegative_integer")
            totals[key] += value
        if counts["fast_success"] > counts["success"]:
            raise ValueError("fast_success_exceeds_success")
        if not isinstance(bucket.get("retrieval_complete"), bool):
            raise ValueError("bucket_retrieval_status_invalid")
        if not _is_nonnegative_int(bucket.get("raw_entries")):
            raise ValueError("bucket_raw_count_invalid")
        if not _is_nonnegative_int(bucket.get("healthcheck_count")):
            raise ValueError("bucket_healthcheck_count_invalid")
        routes = bucket.get("routes")
        if not isinstance(routes, dict):
            raise ValueError("bucket_routes_invalid")
        for route, values in routes.items():
            if not isinstance(route, str) or not isinstance(values, dict):
                raise ValueError("bucket_route_count_invalid")
            current = route_totals.setdefault(route, {key: 0 for key in _COUNT_KEYS})
            if set(values) != set(_COUNT_KEYS):
                raise ValueError("bucket_route_count_invalid")
            for key in _COUNT_KEYS:
                if not _is_nonnegative_int(values[key]):
                    raise ValueError("bucket_route_count_invalid")
                current[key] += values[key]
            if values["fast_success"] > values["success"]:
                raise ValueError("route_fast_success_exceeds_success")
        for field, totals_by_name in (
            ("error_classes", error_totals),
            ("upstream_outcomes", outcome_totals),
        ):
            values = bucket.get(field)
            if not isinstance(values, dict):
                raise ValueError("bucket_failure_breakdown_invalid")
            for name, count in values.items():
                if not isinstance(name, str) or not _is_nonnegative_int(count):
                    raise ValueError("bucket_failure_breakdown_invalid")
                totals_by_name[name] = totals_by_name.get(name, 0) + count

    collection = report.get("collection")
    if (
        not isinstance(collection, dict)
        or collection.get("buckets_total") != expected_total
        or collection.get("buckets_complete")
        != sum(bucket["retrieval_complete"] is True for bucket in buckets)
        or collection.get("healthchecks_total")
        != sum(bucket["healthcheck_count"] for bucket in buckets)
        or not isinstance(collection.get("scan_attempts"), list)
    ):
        raise ValueError("report_collection_summary_mismatch")

    aggregate = report.get("aggregate")
    if not isinstance(aggregate, dict):
        raise ValueError("report_aggregate_missing")
    aggregate_counts = aggregate.get("counts")
    if not isinstance(aggregate_counts, dict) or aggregate_counts != totals:
        raise ValueError("aggregate_counts_mismatch")
    aggregate_routes = aggregate.get("routes")
    if not isinstance(aggregate_routes, dict) or aggregate_routes != route_totals:
        raise ValueError("aggregate_route_counts_mismatch")
    aggregate_errors = aggregate.get("error_classes")
    aggregate_outcomes = aggregate.get("upstream_outcomes")
    if not isinstance(aggregate_errors, dict) or aggregate_errors != error_totals:
        raise ValueError("aggregate_error_class_counts_mismatch")
    if not isinstance(aggregate_outcomes, dict) or aggregate_outcomes != outcome_totals:
        raise ValueError("aggregate_upstream_outcome_counts_mismatch")
    if any(
        sum(route_counts[key] for route_counts in route_totals.values()) != totals[key]
        for key in _COUNT_KEYS
    ):
        raise ValueError("route_and_aggregate_counts_disagree")

    coverage = report.get("coverage")
    if not isinstance(coverage, dict) or not isinstance(coverage.get("complete"), bool):
        raise ValueError("report_coverage_invalid")
    reasons = coverage.get("reasons")
    if not isinstance(reasons, list) or any(not isinstance(reason, str) for reason in reasons):
        raise ValueError("report_coverage_reasons_invalid")
    if reasons != sorted(set(reasons)) or (not coverage["complete"] and not reasons):
        raise ValueError("report_coverage_reason_set_invalid")
    components = (report.get("population_archive"), report.get("probe"))
    identity = report.get("candidate_identity")
    if not isinstance(identity, dict) or not isinstance(identity.get("checks"), list):
        raise ValueError("report_candidate_identity_invalid")
    if identity.get("expected_attestation_sha256") != campaign.get("artifact_identity_sha256"):
        raise ValueError("report_candidate_identity_digest_mismatch")
    component_complete = all(
        isinstance(component, dict) and component.get("complete") is True
        for component in components
    )
    identity_complete = (
        bool(identity["checks"])
        and all(
            check.get("status") == "complete"
            and check.get("attestation_sha256") == identity.get("expected_attestation_sha256")
            for check in identity["checks"]
            if isinstance(check, dict)
        )
        and all(isinstance(check, dict) for check in identity["checks"])
    )
    bucket_complete = all(bucket["retrieval_complete"] for bucket in buckets)
    heartbeat_complete = all(bucket["healthcheck_count"] > 0 for bucket in buckets)
    if coverage["complete"] and (
        reasons
        or not component_complete
        or not identity_complete
        or not bucket_complete
        or not heartbeat_complete
    ):
        raise ValueError("coverage_claim_conflicts_with_evidence")
    population = report.get("population_archive")
    probe = report.get("probe")
    if (
        not isinstance(population, dict)
        or not _is_digest(population.get("sha256"), 64)
        or not isinstance(probe, dict)
        or not _is_digest(probe.get("sha256"), 64)
    ):
        raise ValueError("report_source_evidence_hash_invalid")

    sli = aggregate.get("sli")
    if not isinstance(sli, dict):
        raise ValueError("report_sli_missing")
    minimums = campaign.get("minimum_samples")
    if not isinstance(minimums, dict):
        raise ValueError("report_minimum_samples_missing")
    minimum_per_route = campaign.get("minimum_requests_per_route")
    routes_value = campaign.get("routes")
    if (
        not isinstance(minimum_per_route, int)
        or isinstance(minimum_per_route, bool)
        or minimum_per_route <= 0
        or not isinstance(routes_value, list)
        or any(not isinstance(route, str) for route in routes_value)
    ):
        raise ValueError("report_route_minimum_invalid")
    routes = cast(list[str], routes_value)
    if aggregate_counts["unknown"] or any(
        route_totals.get(route, {}).get("success", 0)
        + route_totals.get(route, {}).get("service_failure", 0)
        < minimum_per_route
        for route in routes
    ):
        if coverage["complete"]:
            raise ValueError("coverage_claim_conflicts_with_sample_minimum")
    expected_availability = _ratio_result(
        totals["success"],
        totals["success"] + totals["service_failure"],
        minimums.get("availability"),
        0.995,
        coverage["complete"],
    )
    expected_fast = _ratio_result(
        totals["fast_success"],
        totals["success"],
        minimums.get("fast_success"),
        0.95,
        coverage["complete"],
    )
    if sli.get("availability") != expected_availability:
        raise ValueError("availability_arithmetic_or_verdict_mismatch")
    if sli.get("fast_success") != expected_fast:
        raise ValueError("fast_success_arithmetic_or_verdict_mismatch")


def write_report(report: dict[str, Any], json_path: Path, markdown_path: Path) -> None:
    """Atomically write JSON and a concise human-readable report."""
    verify_report_data(report)
    if json_path.exists() or markdown_path.exists():
        raise FileExistsError("report_output_already_exists")
    _atomic_write(json_path, json.dumps(report, sort_keys=True, indent=2, allow_nan=False) + "\n")
    _atomic_write(markdown_path, render_markdown(report))


def render_markdown(report: dict[str, Any]) -> str:
    campaign = report["campaign"]
    aggregate = report["aggregate"]
    coverage = report["coverage"]
    lines = [
        f"# Seven-day SLO campaign: {campaign['campaign_id']}",
        "",
        f"- Target: `{campaign['target_id']}` ({campaign['environment']})",
        f"- Candidate source: `{campaign['candidate_source_sha']}`",
        f"- Window: `{campaign['window_start']}` through `{campaign['window_end']}` (168 hours)",
        f"- Coverage: **{'COMPLETE' if coverage['complete'] else 'INSUFFICIENT'}**",
        f"- Buckets: {report['collection']['buckets_complete']}/2016 complete; "
        f"{len(report['collection']['scan_attempts'])} collection attempts; "
        f"{report['collection']['healthchecks_total']} gateway healthchecks",
        f"- Population archive SHA-256: `{report['population_archive']['sha256']}`",
        f"- Probe history SHA-256: `{report['probe']['sha256']}`",
        f"- Aggregate bucket SHA-256: `{report['buckets_sha256']}`",
        "",
        "## SLI results",
        "",
        "| SLI | Numerator | Denominator | Result | Verdict |",
        "|---|---:|---:|---:|---|",
    ]
    for name, value in aggregate["sli"].items():
        ratio = "unknown" if value["ratio"] is None else f"{value['ratio']:.4%}"
        lines.append(
            f"| {name} | {value['numerator']} | {value['denominator']} | "
            f"{ratio} | {value['verdict']} |"
        )
    lines.extend(
        [
            "",
            "Availability = success / (success + service failures), target 99.5%.",
            "Fast success = successful requests completed within 500 ms / all successful "
            "requests, target 95%.",
            "Both ratios use the same exact 168-hour window and retain separate denominators.",
            "",
            "## Request counts",
            "",
            "| Classification | Count |",
            "|---|---:|",
        ]
    )
    for name, value in aggregate["counts"].items():
        lines.append(f"| {name} | {value} |")
    lines.extend(
        [
            "",
            "## Service failure breakdown",
            "",
            "| Error class | Count |",
            "|---|---:|",
        ]
    )
    for name, value in sorted(aggregate["error_classes"].items()):
        lines.append(f"| {name} | {value} |")
    if not aggregate["error_classes"]:
        lines.append("| none | 0 |")
    lines.extend(["", "| Upstream outcome | Count |", "|---|---:|"])
    for name, value in sorted(aggregate["upstream_outcomes"].items()):
        lines.append(f"| {name} | {value} |")
    if not aggregate["upstream_outcomes"]:
        lines.append("| none | 0 |")
    lines.extend(
        [
            "",
            "## Route coverage",
            "",
            "| Route | Eligible requests | Fast successes |",
            "|---|---:|---:|",
        ]
    )
    for route, values in sorted(aggregate["routes"].items()):
        eligible = values["success"] + values["service_failure"]
        lines.append(f"| `{route}` | {eligible} | {values['fast_success']} |")
    lines.extend(["", "## Coverage gaps", ""])
    if coverage["reasons"]:
        lines.extend(f"- `{reason}`" for reason in coverage["reasons"])
    else:
        lines.append(
            "No collection, population, target identity, or probe coverage gaps were found."
        )
    lines.extend(
        [
            "",
            "## Off-host probe context",
            "",
            f"{report['probe']['healthy_snapshots']} healthy, "
            f"{report['probe']['degraded_snapshots']} degraded, and "
            f"{report['probe']['unknown_snapshots']} unknown snapshots; "
            f"maximum observed sample gap: {report['probe']['max_observed_gap_seconds']} seconds.",
            "Probe observations are correlated context and are not request denominators.",
            "",
            "Independent QA should recompute this report with `prl-slo verify` and compare "
            "the source evidence hashes.",
            "",
        ]
    )
    return "\n".join(lines)


def count_records(
    records: list[GatewayRecord],
) -> tuple[dict[str, int], dict[str, dict[str, int]], dict[str, int], dict[str, int]]:
    counts = {key: 0 for key in _COUNT_KEYS}
    routes: dict[str, dict[str, int]] = {}
    errors: dict[str, int] = {}
    outcomes: dict[str, int] = {}
    for record in records:
        classification = record.classification if record.classification in counts else "unknown"
        counts[classification] += 1
        if classification == "success" and record.duration_seconds <= 0.500:
            counts["fast_success"] += 1
        per_route = routes.setdefault(record.route, {key: 0 for key in _COUNT_KEYS})
        per_route[classification] += 1
        if classification == "success" and record.duration_seconds <= 0.500:
            per_route["fast_success"] += 1
        if classification == "service_failure":
            errors[record.error_class] = errors.get(record.error_class, 0) + 1
            outcomes[record.upstream_outcome] = outcomes.get(record.upstream_outcome, 0) + 1
    return (
        counts,
        dict(sorted(routes.items())),
        dict(sorted(errors.items())),
        dict(sorted(outcomes.items())),
    )


def _ratio_result(
    numerator: int, denominator: int, minimum: object, target: float, usable: bool
) -> dict[str, int | float | str | None]:
    if not _is_nonnegative_int(minimum) or minimum == 0:
        raise ValueError("report_minimum_sample_count_invalid")
    if not usable or denominator < cast(int, minimum):
        return {
            "numerator": numerator,
            "denominator": denominator,
            "target": target,
            "ratio": None,
            "verdict": "INSUFFICIENT EVIDENCE",
        }
    ratio = numerator / denominator
    return {
        "numerator": numerator,
        "denominator": denominator,
        "target": target,
        "ratio": ratio,
        "verdict": "PASS" if ratio >= target else "FAIL",
    }


def _safe_attempt(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "bucket_index": _nonnegative_int(row.get("bucket_index")),
        "started_at": _safe_time(row.get("started_at")),
        "finished_at": _safe_time(row.get("finished_at")),
        "status": "complete" if row.get("status") == "complete" else "incomplete",
        "reason": _safe_reason(row.get("reason")),
        "raw_count": _nonnegative_int(row.get("raw_count")),
        "malformed_count": _nonnegative_int(row.get("malformed_count")),
        "healthcheck_count": _nonnegative_int(row.get("healthcheck_count")),
        "new_records": _nonnegative_int(row.get("new_records")),
        "replayed_records": _nonnegative_int(row.get("replayed_records")),
        "conflicts": _nonnegative_int(row.get("conflicts")),
    }


def _safe_reason(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    pieces = value.split(",")
    if any(
        not piece
        or len(piece) > 80
        or not all(c.islower() or c.isdigit() or c == "_" for c in piece)
        for piece in pieces
    ):
        return "unsafe_evidence_reason_redacted"
    return value


def _safe_time(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        return _timestamp(_parse_timestamp(value))
    except ValueError:
        return None


def _safe_digest(value: object) -> str | None:
    if isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value):
        return value
    return None


def _parse_timestamp(value: object) -> datetime:
    if not isinstance(value, str):
        raise ValueError("invalid_timestamp")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("invalid_timestamp") from None
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("invalid_timestamp")
    return parsed.astimezone(UTC)


def _timestamp(value: datetime) -> str:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("timestamp_must_include_timezone")
    return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def _nonnegative_int(value: object) -> int:
    return cast(int, value) if _is_nonnegative_int(value) else 0


def _is_nonnegative_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def _is_digest(value: object, length: int) -> bool:
    return (
        isinstance(value, str)
        and len(value) == length
        and all(character in "0123456789abcdef" for character in value)
    )


def _canonical_hash(value: object) -> str:
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode(
        "utf-8"
    )
    return hashlib.sha256(encoded).hexdigest()


def _atomic_write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as destination:
            destination.write(content)
            destination.flush()
            os.fsync(destination.fileno())
        os.replace(temporary, path)
    except BaseException:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise
