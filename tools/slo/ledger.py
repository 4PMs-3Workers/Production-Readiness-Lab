"""Independent population-archive comparison for request-based SLI evidence."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from tools.slo.protocol import CampaignProtocol
from tools.slo.sli import GatewayRecord, reject_duplicate_json_keys
from tools.slo.store import SloStore

MAX_LEDGER_LINE_BYTES = 64 * 1024


@dataclass(frozen=True)
class PopulationLedgerResult:
    complete: bool
    sha256: str
    lines: int
    unique_requests: int
    duplicate_records: int
    malformed_records: int
    missing_from_loki: int
    mismatched_records: int
    extra_in_loki: int
    reasons: tuple[str, ...]


def compare_population_ledger(
    path: Path, protocol: CampaignProtocol, store: SloStore
) -> PopulationLedgerResult:
    """Compare every archived gateway request with the private Loki event journal."""
    hasher = hashlib.sha256()
    line_count = unique_count = duplicates = malformed = missing = mismatched = 0
    reasons: set[str] = set()
    connection = store.connection
    connection.execute(
        "CREATE TEMP TABLE IF NOT EXISTS population_ledger "
        "(request_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL)"
    )
    connection.execute("DELETE FROM population_ledger")
    try:
        with path.open("rb") as source, connection:
            for raw_line in source:
                hasher.update(raw_line)
                line_count += 1
                if len(raw_line) > MAX_LEDGER_LINE_BYTES or not raw_line.endswith(b"\n"):
                    malformed += 1
                    reasons.add("malformed_population_record")
                    continue
                try:
                    text = raw_line[:-1].decode("utf-8")
                    raw = json.loads(text, object_pairs_hook=reject_duplicate_json_keys)
                    if not isinstance(raw, dict):
                        raise ValueError("record_not_object")
                    event = _ledger_record(raw)
                except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError):
                    malformed += 1
                    reasons.add("malformed_population_record")
                    continue
                if event is None:
                    continue
                event_at = datetime.fromisoformat(event.timestamp.replace("Z", "+00:00"))
                if not protocol.window_start <= event_at < protocol.window_end:
                    reasons.add("population_record_outside_window")
                    continue
                if event.release != protocol.candidate_source_sha:
                    reasons.add("gateway_release_mismatch")
                existing = connection.execute(
                    "SELECT fingerprint FROM population_ledger WHERE request_id=?",
                    (event.request_id,),
                ).fetchone()
                if existing is not None:
                    if existing["fingerprint"] == event.fingerprint:
                        duplicates += 1
                    else:
                        reasons.add("population_request_identity_conflict")
                    continue
                connection.execute(
                    "INSERT INTO population_ledger(request_id, fingerprint) VALUES (?, ?)",
                    (event.request_id, event.fingerprint),
                )
                unique_count += 1
                observed = connection.execute(
                    "SELECT fingerprint FROM events WHERE request_id=?", (event.request_id,)
                ).fetchone()
                if observed is None:
                    missing += 1
                    reasons.add("request_missing_from_loki")
                elif observed["fingerprint"] != event.fingerprint:
                    mismatched += 1
                    reasons.add("population_loki_record_mismatch")
        extra_row = connection.execute("""SELECT count(*) AS total FROM events AS e
               LEFT JOIN population_ledger AS p ON p.request_id=e.request_id
               WHERE p.request_id IS NULL""").fetchone()
        extra = int(extra_row["total"])
        if extra:
            reasons.add("loki_request_missing_from_population_archive")
    except OSError:
        reasons.add("population_archive_unreadable")
        extra = 0
    if line_count == 0:
        reasons.add("population_archive_empty")
    if store.conflict_count():
        reasons.add("gateway_request_identity_conflict")
    return PopulationLedgerResult(
        complete=not reasons,
        sha256=hasher.hexdigest(),
        lines=line_count,
        unique_requests=unique_count,
        duplicate_records=duplicates,
        malformed_records=malformed,
        missing_from_loki=missing,
        mismatched_records=mismatched,
        extra_in_loki=extra,
        reasons=tuple(sorted(reasons)),
    )


def _ledger_record(raw: dict[str, Any]) -> GatewayRecord | None:
    timestamp = raw.get("timestamp")
    if raw.get("event") != "gateway.request":
        return None
    if not isinstance(timestamp, str):
        raise ValueError("missing_timestamp")
    try:
        parsed = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("invalid_timestamp") from None
    if parsed.tzinfo is None or parsed.utcoffset() is None or parsed.microsecond:
        raise ValueError("invalid_timestamp_precision")
    timestamp_ns = int(parsed.astimezone(UTC).timestamp()) * 1_000_000_000
    return GatewayRecord.from_mapping(raw, loki_timestamp_ns=timestamp_ns)
