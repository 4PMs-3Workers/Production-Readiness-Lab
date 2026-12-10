"""Operator CLI for approved seven-day gateway SLO evidence campaigns."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
from collections.abc import Awaitable, Callable, Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from tools.slo.ledger import compare_population_ledger
from tools.slo.loki import LokiBucket, collect_loki_bucket, validate_loki_url
from tools.slo.probe import read_probe_history
from tools.slo.protocol import BUCKET_SECONDS, CampaignProtocol, load_protocol
from tools.slo.report import build_report, count_records, verify_report, write_report
from tools.slo.store import SloStore
from tools.slo.target import CandidateIdentity, verify_candidate_attestation

IdentityVerifier = Callable[..., Awaitable[CandidateIdentity]]
BucketCollector = Callable[..., Awaitable[LokiBucket]]


def validate_private_path(path: Path, checkout: Path) -> Path:
    """Resolve a private state/evidence path and reject any path in the checkout."""
    resolved = path.expanduser().resolve()
    repository = checkout.resolve()
    in_any_checkout = any((parent / ".git").exists() for parent in (resolved, *resolved.parents))
    if resolved == repository or repository in resolved.parents or in_any_checkout:
        raise ValueError("private_campaign_evidence_must_be_outside_checkout")
    return resolved


def select_bucket_indexes(
    protocol: CampaignProtocol,
    bucket_states: list[dict[str, Any]],
    *,
    now: datetime,
    rescan: bool = False,
) -> list[int]:
    """Choose only closed buckets; normally revisit the latest for late-arriving data."""
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("collection_time_must_include_timezone")
    current = now.astimezone(UTC)
    elapsed = (min(current, protocol.window_end) - protocol.window_start).total_seconds()
    closed_count = max(0, min(protocol.bucket_count, int(elapsed // BUCKET_SECONDS)))
    retention_cutoff = current - timedelta(seconds=protocol.window_seconds)
    states = {int(row["bucket_index"]): row for row in bucket_states}
    if rescan:
        return [
            index
            for index in range(closed_count)
            if protocol.window_start + timedelta(seconds=index * BUCKET_SECONDS) > retention_cutoff
            or states.get(index, {}).get("retrieval_complete") is not True
        ]
    latest_closed = closed_count - 1
    selected = [
        index
        for index in range(closed_count)
        if (index == latest_closed or states.get(index, {}).get("retrieval_complete") is not True)
        and (
            protocol.window_start + timedelta(seconds=index * BUCKET_SECONDS) > retention_cutoff
            or states.get(index, {}).get("retrieval_complete") is not True
        )
    ]
    return selected


async def collect_campaign(
    protocol: CampaignProtocol,
    store: SloStore,
    loki_url: str,
    *,
    now: datetime | None = None,
    bearer_token: str | None = None,
    rescan: bool = False,
    verify_identity: IdentityVerifier = verify_candidate_attestation,
    bucket_collector: BucketCollector = collect_loki_bucket,
) -> dict[str, Any]:
    """Verify the selected candidate before reading Loki and record each attempt."""
    checked_at = now or datetime.now(UTC)
    if checked_at.tzinfo is None or checked_at.utcoffset() is None:
        raise ValueError("collection_time_must_include_timezone")
    identity = await verify_identity(protocol, checked_at=checked_at)
    store.record_attestation(
        checked_at=identity.checked_at,
        complete=identity.complete,
        attestation_sha256=identity.attestation_sha256,
        updated_at=identity.updated_at,
        reason=identity.reason,
    )
    if not identity.complete:
        return {
            "status": "refused",
            "reason": identity.reason or "candidate_attestation_incomplete",
            "attempted": 0,
            "complete": 0,
            "retention_limited": 0,
        }

    selected = select_bucket_indexes(protocol, store.bucket_states(), now=checked_at, rescan=rescan)
    if not selected:
        return {
            "status": "no_closed_bucket_due",
            "reason": None,
            "attempted": 0,
            "complete": 0,
            "retention_limited": 0,
        }
    completed = 0
    retention_limited = 0
    retention_cutoff = checked_at.astimezone(UTC) - timedelta(seconds=protocol.window_seconds)
    for index in selected:
        start = protocol.window_start + timedelta(seconds=index * BUCKET_SECONDS)
        end = start + timedelta(seconds=BUCKET_SECONDS)
        if start <= retention_cutoff:
            scan_id = store.begin_scan(index, checked_at)
            store.fail_scan(scan_id, "loki_retention_window_expired", finished_at=checked_at)
            retention_limited += 1
            continue
        scan_id = store.begin_scan(index, checked_at)
        try:
            result = await bucket_collector(
                loki_url,
                protocol.environment,
                start,
                end,
                bearer_token=bearer_token,
                expected_release=protocol.candidate_source_sha,
            )
            scan_complete = store.finish_scan(
                scan_id,
                result.records,
                raw_count=result.raw_count,
                reason=result.reason,
                malformed_count=result.malformed_count,
                healthcheck_count=result.healthcheck_count,
                retrieval_complete=result.complete,
                finished_at=checked_at,
            )
            if scan_complete:
                completed += 1
        except Exception:
            store.fail_scan(scan_id, "loki_collection_failed", finished_at=checked_at)
    failures = len(selected) - completed
    return {
        "status": "collected" if failures == 0 else "partial",
        "reason": None if failures == 0 else "one_or_more_bucket_scans_incomplete",
        "attempted": len(selected),
        "complete": completed,
        "retention_limited": retention_limited,
    }


def save_collection_snapshot(
    protocol: CampaignProtocol,
    store: SloStore,
    result: dict[str, Any],
    directory: Path,
    *,
    generated_at: datetime | None = None,
) -> Path:
    """Write a dated, sanitized and non-overwriting summary after every collection run."""
    generated = generated_at or datetime.now(UTC)
    timestamp = _timestamp(generated)
    states = {int(row["bucket_index"]): row for row in store.bucket_states()}
    records_by_bucket: list[list[Any]] = [[] for _ in range(protocol.bucket_count)]
    for record in store.records():
        try:
            event_at = datetime.fromisoformat(record.timestamp.replace("Z", "+00:00"))
            offset = int((event_at - protocol.window_start).total_seconds())
        except (TypeError, ValueError):
            continue
        if event_at.tzinfo is not None and 0 <= offset < protocol.window_seconds:
            records_by_bucket[offset // BUCKET_SECONDS].append(record)
    bucket_aggregates = []
    for index, records in enumerate(records_by_bucket):
        state = states.get(index)
        counts, routes, error_classes, outcomes = count_records(records)
        bucket_aggregates.append(
            {
                "bucket_index": index,
                "retrieval_complete": bool(state and state.get("retrieval_complete") is True),
                "retrieval_reason": (
                    _safe_reason(state.get("reason")) if state else "bucket_not_collected"
                ),
                "healthcheck_count": _count(state.get("healthcheck_count")) if state else 0,
                "counts": counts,
                "routes": routes,
                "error_classes": error_classes,
                "upstream_outcomes": outcomes,
            }
        )
    bucket_aggregates_sha256 = hashlib.sha256(
        json.dumps(
            bucket_aggregates, sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode("utf-8")
    ).hexdigest()
    payload = {
        "schema_version": 1,
        "generated_at": timestamp,
        "campaign_id": protocol.campaign_id,
        "target_id": protocol.target_id,
        "protocol_sha256": protocol.protocol_sha256,
        "result": {
            "status": result.get("status"),
            "reason": _safe_reason(result.get("reason")),
            "attempted": result.get("attempted", 0),
            "complete": result.get("complete", 0),
            "retention_limited": result.get("retention_limited", 0),
        },
        "bucket_aggregates_sha256": bucket_aggregates_sha256,
        "bucket_aggregates": bucket_aggregates,
        "bucket_states": [
            {
                "bucket_index": _count(state.get("bucket_index")),
                "retrieval_complete": state.get("retrieval_complete") is True,
                "reason": _safe_reason(state.get("reason")),
                "raw_count": _count(state.get("raw_count")),
                "healthcheck_count": _count(state.get("healthcheck_count")),
                "queried_at": _safe_time(state.get("queried_at")),
            }
            for state in store.bucket_states()
        ],
        "scan_attempts": [
            {
                "bucket_index": _count(attempt.get("bucket_index")),
                "started_at": _safe_time(attempt.get("started_at")),
                "finished_at": _safe_time(attempt.get("finished_at")),
                "status": "complete" if attempt.get("status") == "complete" else "incomplete",
                "reason": _safe_reason(attempt.get("reason")),
                "raw_count": _count(attempt.get("raw_count")),
                "malformed_count": _count(attempt.get("malformed_count")),
                "healthcheck_count": _count(attempt.get("healthcheck_count")),
                "new_records": _count(attempt.get("new_records")),
                "replayed_records": _count(attempt.get("replayed_records")),
                "conflicts": _count(attempt.get("conflicts")),
            }
            for attempt in store.scan_attempts()
        ],
        "candidate_attestations": [
            {
                "checked_at": _safe_time(check.get("checked_at")),
                "status": "complete" if check.get("status") == "complete" else "incomplete",
                "reason": _safe_reason(check.get("reason")),
                "attestation_sha256": check.get("attestation_sha256"),
                "updated_at": _safe_time(check.get("updated_at")),
            }
            for check in store.attestation_checks()
        ],
    }
    encoded = json.dumps(payload, sort_keys=True, indent=2, allow_nan=False) + "\n"
    digest = hashlib.sha256(encoded.encode("utf-8")).hexdigest()[:12]
    stem = f"{protocol.campaign_id}_{generated.strftime('%Y%m%dT%H%M%SZ')}_{digest}"
    path = directory / f"{stem}.json"
    suffix = 1
    while path.exists():
        path = directory / f"{stem}_{suffix:02d}.json"
        suffix += 1
    _atomic_write(path, encoded)
    return path


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="prl-slo")
    commands = parser.add_subparsers(dest="command", required=True)
    validate_parser = commands.add_parser(
        "validate", help="validate a reviewed protocol without network access"
    )
    validate_parser.add_argument("--protocol", type=Path, required=True)
    collect_parser = commands.add_parser("collect", help="collect closed five-minute Loki buckets")
    collect_parser.add_argument("--protocol", type=Path, required=True)
    collect_parser.add_argument(
        "--state", type=Path, required=True, help="private SQLite state outside the checkout"
    )
    collect_parser.add_argument("--snapshot-dir", type=Path, default=Path("build/slo-collection"))
    collect_parser.add_argument("--rescan", action="store_true", help="re-read every closed bucket")
    report_parser = commands.add_parser("report", help="build the offline campaign evidence report")
    report_parser.add_argument("--protocol", type=Path, required=True)
    report_parser.add_argument("--state", type=Path, required=True)
    report_parser.add_argument("--population-ledger", type=Path, required=True)
    report_parser.add_argument("--probe-history", type=Path, required=True)
    report_parser.add_argument("--output-dir", type=Path, default=Path("build/slo-report"))
    verify_parser = commands.add_parser("verify", help="verify a saved JSON report offline")
    verify_parser.add_argument("report", type=Path)
    args = parser.parse_args(argv)
    try:
        if args.command == "validate":
            protocol_path = validate_private_path(args.protocol, _checkout_root())
            protocol = load_protocol(protocol_path)
            _print_json(
                {
                    "status": "valid",
                    "campaign_id": protocol.campaign_id,
                    "target_id": protocol.target_id,
                    "protocol_sha256": protocol.protocol_sha256,
                    "window_seconds": protocol.window_seconds,
                    "buckets": protocol.bucket_count,
                    "routes": len(protocol.routes),
                }
            )
            return 0
        if args.command == "collect":
            return _run_collect(args)
        if args.command == "report":
            return _run_report(args)
        if args.command == "verify":
            report = verify_report(args.report)
            _print_json(
                {
                    "status": "verified",
                    "campaign_id": report["campaign"]["campaign_id"],
                    "buckets_sha256": report["buckets_sha256"],
                    "coverage_complete": report["coverage"]["complete"],
                }
            )
            return 0
    except sqlite3.Error:
        print("prl-slo: campaign_state_unavailable", file=sys.stderr)
        return 2
    except (OSError, ValueError) as exc:
        print(f"prl-slo: {exc}", file=sys.stderr)
        return 2
    return 2


def _run_collect(args: argparse.Namespace) -> int:
    checkout = _checkout_root()
    protocol_path = validate_private_path(args.protocol, checkout)
    protocol = load_protocol(protocol_path)
    state_path = validate_private_path(args.state, checkout)
    loki_url = os.environ.get("PRL_SLO_LOKI_URL", "")
    if not loki_url:
        raise ValueError("PRL_SLO_LOKI_URL_is_required")
    validate_loki_url(loki_url)
    bearer_token = os.environ.get("PRL_SLO_LOKI_BEARER_TOKEN")
    store = SloStore(state_path, protocol)
    try:
        result = asyncio.run(
            collect_campaign(
                protocol,
                store,
                loki_url,
                bearer_token=bearer_token,
                rescan=args.rescan,
            )
        )
        snapshot = save_collection_snapshot(protocol, store, result, args.snapshot_dir)
    finally:
        store.close()
    _print_json({**result, "snapshot": str(snapshot)})
    return 0 if result["status"] in {"collected", "no_closed_bucket_due"} else 2


def _run_report(args: argparse.Namespace) -> int:
    checkout = _checkout_root()
    protocol_path = validate_private_path(args.protocol, checkout)
    protocol = load_protocol(protocol_path)
    state_path = validate_private_path(args.state, checkout)
    ledger_path = validate_private_path(args.population_ledger, checkout)
    probe_path = validate_private_path(args.probe_history, checkout)
    if not state_path.is_file():
        raise ValueError("campaign_state_database_missing")
    store = SloStore(state_path, protocol)
    try:
        population = compare_population_ledger(ledger_path, protocol, store)
        probe = read_probe_history(probe_path, protocol)
        report = build_report(
            protocol,
            records=store.records(),
            bucket_states=store.bucket_states(),
            scan_attempts=store.scan_attempts(),
            attestation_checks=store.attestation_checks(),
            population=population,
            probe=probe,
        )
    finally:
        store.close()
    stamp = datetime.now(UTC)
    stem = (
        f"{protocol.campaign_id}_{stamp.strftime('%Y%m%dT%H%M%SZ')}_{report['buckets_sha256'][:12]}"
    )
    base_stem = stem
    suffix = 1
    while (args.output_dir / f"{stem}.json").exists() or (args.output_dir / f"{stem}.md").exists():
        stem = f"{base_stem}_{suffix:02d}"
        suffix += 1
    json_path = args.output_dir / f"{stem}.json"
    markdown_path = args.output_dir / f"{stem}.md"
    write_report(report, json_path, markdown_path)
    _print_json(
        {
            "status": "reported",
            "coverage_complete": report["coverage"]["complete"],
            "availability": report["aggregate"]["sli"]["availability"]["verdict"],
            "fast_success": report["aggregate"]["sli"]["fast_success"]["verdict"],
            "json_report": str(json_path),
            "markdown_report": str(markdown_path),
        }
    )
    return 0


def _checkout_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _print_json(value: dict[str, Any]) -> None:
    print(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False))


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
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        return None
    return _timestamp(parsed)


def _timestamp(value: datetime) -> str:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("timestamp_must_include_timezone")
    return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def _count(value: object) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else 0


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


if __name__ == "__main__":
    raise SystemExit(main())
