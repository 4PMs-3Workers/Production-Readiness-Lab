"""Private SQLite journal for resumable SLO collection and audit attempts."""

from __future__ import annotations

import json
import os
import sqlite3
import stat
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from tools.slo.protocol import BUCKET_SECONDS, CampaignProtocol
from tools.slo.sli import GatewayRecord


class SloStore:
    """Keep request identities and source fingerprints in a private local database."""

    def __init__(self, path: Path, protocol: CampaignProtocol) -> None:
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if os.name == "posix":
            try:
                parent_mode = stat.S_IMODE(path.parent.stat().st_mode)
            except OSError:
                raise ValueError("state_directory_unavailable") from None
            if parent_mode & 0o077:
                raise ValueError("state_directory_must_be_private")
        self.path = path
        self.protocol = protocol
        self.connection = sqlite3.connect(path, timeout=30)
        self.connection.row_factory = sqlite3.Row
        self.connection.execute("PRAGMA foreign_keys=ON")
        self.connection.execute("PRAGMA journal_mode=WAL")
        self.connection.execute("PRAGMA synchronous=FULL")
        self._initialize()
        try:
            path.chmod(0o600)
        except OSError:
            pass

    def _initialize(self) -> None:
        self.connection.executescript("""
            CREATE TABLE IF NOT EXISTS metadata (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS scans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bucket_index INTEGER NOT NULL,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                status TEXT NOT NULL,
                reason TEXT,
                raw_count INTEGER NOT NULL DEFAULT 0,
                malformed_count INTEGER NOT NULL DEFAULT 0,
                healthcheck_count INTEGER NOT NULL DEFAULT 0,
                new_records INTEGER NOT NULL DEFAULT 0,
                replayed_records INTEGER NOT NULL DEFAULT 0,
                conflicts INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS bucket_state (
                bucket_index INTEGER PRIMARY KEY,
                start_at TEXT NOT NULL,
                end_at TEXT NOT NULL,
                latest_scan_id INTEGER NOT NULL REFERENCES scans(id),
                retrieval_complete INTEGER NOT NULL,
                reason TEXT,
                raw_count INTEGER NOT NULL,
                healthcheck_count INTEGER NOT NULL DEFAULT 0,
                queried_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS events (
                request_id TEXT PRIMARY KEY,
                fingerprint TEXT NOT NULL,
                record_json TEXT NOT NULL,
                bucket_index INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS conflicts (
                request_id TEXT NOT NULL,
                existing_fingerprint TEXT NOT NULL,
                conflicting_fingerprint TEXT NOT NULL,
                bucket_index INTEGER NOT NULL,
                observed_at TEXT NOT NULL,
                existing_record_json TEXT NOT NULL,
                conflicting_record_json TEXT NOT NULL,
                PRIMARY KEY (request_id, conflicting_fingerprint)
            );
            CREATE TABLE IF NOT EXISTS attestation_checks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                checked_at TEXT NOT NULL,
                status TEXT NOT NULL,
                reason TEXT,
                attestation_sha256 TEXT,
                updated_at TEXT
            );
            """)
        scan_columns = {
            str(row["name"])
            for row in self.connection.execute("PRAGMA table_info(scans)").fetchall()
        }
        if "malformed_count" not in scan_columns:
            self.connection.execute(
                "ALTER TABLE scans ADD COLUMN malformed_count INTEGER NOT NULL DEFAULT 0"
            )
        if "healthcheck_count" not in scan_columns:
            self.connection.execute(
                "ALTER TABLE scans ADD COLUMN healthcheck_count INTEGER NOT NULL DEFAULT 0"
            )
        bucket_columns = {
            str(row["name"])
            for row in self.connection.execute("PRAGMA table_info(bucket_state)").fetchall()
        }
        if "healthcheck_count" not in bucket_columns:
            self.connection.execute(
                "ALTER TABLE bucket_state ADD COLUMN healthcheck_count INTEGER NOT NULL DEFAULT 0"
            )
        expected = {
            "campaign_id": self.protocol.campaign_id,
            "target_id": self.protocol.target_id,
            "protocol_sha256": self.protocol.protocol_sha256,
        }
        with self.connection:
            existing = dict(self.connection.execute("SELECT key, value FROM metadata"))
            if existing and existing != expected:
                raise ValueError("state_database_belongs_to_a_different_campaign_or_protocol")
            self.connection.executemany(
                "INSERT OR IGNORE INTO metadata(key, value) VALUES (?, ?)", expected.items()
            )

    def begin_scan(self, bucket_index: int, started_at: datetime) -> int:
        self._validate_bucket_index(bucket_index)
        start = self.protocol.window_start + timedelta(seconds=bucket_index * BUCKET_SECONDS)
        end = start + timedelta(seconds=BUCKET_SECONDS)
        timestamp = _utc(started_at)
        with self.connection:
            cursor = self.connection.execute(
                "INSERT INTO scans(bucket_index, started_at, status) VALUES (?, ?, 'running')",
                (bucket_index, timestamp),
            )
            if cursor.lastrowid is None:
                raise RuntimeError("sqlite_did_not_return_scan_id")
            scan_id = cursor.lastrowid
            self.connection.execute(
                """INSERT INTO bucket_state(
                    bucket_index, start_at, end_at, latest_scan_id, retrieval_complete,
                    reason, raw_count, healthcheck_count, queried_at
                ) VALUES (?, ?, ?, ?, 0, 'scan_in_progress', 0, 0, ?)
                ON CONFLICT(bucket_index) DO UPDATE SET
                    latest_scan_id=excluded.latest_scan_id,
                    retrieval_complete=0,
                    reason='scan_in_progress',
                    raw_count=0,
                    healthcheck_count=0,
                    queried_at=excluded.queried_at""",
                (bucket_index, _utc(start), _utc(end), scan_id, timestamp),
            )
        return scan_id

    def finish_scan(
        self,
        scan_id: int,
        records: list[GatewayRecord],
        *,
        raw_count: int,
        reason: str | None = None,
        malformed_count: int = 0,
        healthcheck_count: int = 0,
        retrieval_complete: bool = True,
        finished_at: datetime | None = None,
    ) -> bool:
        """Persist the scan and return its final completeness after commit."""
        scan = self.connection.execute(
            "SELECT bucket_index FROM scans WHERE id=?", (scan_id,)
        ).fetchone()
        if (
            scan is None
            or raw_count < 0
            or malformed_count < 0
            or healthcheck_count < 0
            or malformed_count > raw_count
            or healthcheck_count > raw_count - malformed_count
        ):
            raise ValueError("invalid_collection_scan")
        bucket_index = int(scan["bucket_index"])
        bucket_start = self.protocol.window_start + timedelta(seconds=bucket_index * BUCKET_SECONDS)
        bucket_end = bucket_start + timedelta(seconds=BUCKET_SECONDS)
        reasons = [reason] if reason else []
        if malformed_count:
            reasons.append("malformed_gateway_records")
        if healthcheck_count == 0:
            reasons.append("gateway_heartbeat_missing")
        inserted = 0
        replayed = 0
        conflict_total = 0
        seen: dict[str, GatewayRecord] = {}
        stamp = _utc(finished_at or datetime.now(UTC))
        with self.connection:
            for record in records:
                event_at = datetime.fromisoformat(record.timestamp.replace("Z", "+00:00"))
                if not bucket_start <= event_at < bucket_end:
                    reasons.append("gateway_event_outside_queried_bucket")
                    continue
                prior_in_scan = seen.get(record.request_id)
                if prior_in_scan is not None:
                    if prior_in_scan.fingerprint == record.fingerprint:
                        replayed += 1
                    else:
                        self._record_conflict(
                            record.request_id,
                            prior_in_scan,
                            record,
                            bucket_index,
                            stamp,
                        )
                        conflict_total += 1
                        reasons.append("gateway_request_identity_conflict")
                    continue
                seen[record.request_id] = record
                if record.release != self.protocol.candidate_source_sha:
                    reasons.append("gateway_release_mismatch")
                existing = self.connection.execute(
                    "SELECT fingerprint, record_json FROM events WHERE request_id=?",
                    (record.request_id,),
                ).fetchone()
                if existing is None:
                    self.connection.execute(
                        "INSERT INTO events(request_id, fingerprint, record_json, bucket_index) "
                        "VALUES (?, ?, ?, ?)",
                        (
                            record.request_id,
                            record.fingerprint,
                            _record_json(record),
                            bucket_index,
                        ),
                    )
                    inserted += 1
                elif existing["fingerprint"] == record.fingerprint:
                    replayed += 1
                else:
                    self._record_conflict(
                        record.request_id,
                        _record_from_json(str(existing["record_json"])),
                        record,
                        bucket_index,
                        stamp,
                    )
                    conflict_total += 1
                    reasons.append("gateway_request_identity_conflict")
            unique_reasons = sorted(set(reasons))
            complete = retrieval_complete and not unique_reasons
            reason_text = ",".join(unique_reasons) if unique_reasons else None
            self.connection.execute(
                """UPDATE scans SET finished_at=?, status=?, reason=?, raw_count=?,
                    malformed_count=?, healthcheck_count=?, new_records=?, replayed_records=?,
                    conflicts=? WHERE id=?""",
                (
                    stamp,
                    "complete" if complete else "incomplete",
                    reason_text,
                    raw_count,
                    malformed_count,
                    healthcheck_count,
                    inserted,
                    replayed,
                    conflict_total,
                    scan_id,
                ),
            )
            self.connection.execute(
                "UPDATE bucket_state SET retrieval_complete=?, reason=?, raw_count=?, "
                "healthcheck_count=?, queried_at=? WHERE bucket_index=? AND latest_scan_id=?",
                (
                    int(complete),
                    reason_text,
                    raw_count,
                    healthcheck_count,
                    stamp,
                    bucket_index,
                    scan_id,
                ),
            )

        latest_state = self.connection.execute(
            "SELECT retrieval_complete FROM bucket_state WHERE bucket_index=?",
            (bucket_index,),
        ).fetchone()
        return bool(latest_state["retrieval_complete"]) if latest_state is not None else False

    def _record_conflict(
        self,
        request_id: str,
        existing: GatewayRecord,
        conflicting: GatewayRecord,
        bucket_index: int,
        timestamp: str,
    ) -> None:
        self.connection.execute(
            """INSERT OR IGNORE INTO conflicts(
                request_id, existing_fingerprint, conflicting_fingerprint, bucket_index,
                observed_at, existing_record_json, conflicting_record_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                request_id,
                existing.fingerprint,
                conflicting.fingerprint,
                bucket_index,
                timestamp,
                _record_json(existing),
                _record_json(conflicting),
            ),
        )

    def fail_scan(self, scan_id: int, reason: str, *, finished_at: datetime | None = None) -> None:
        if not re_safe_reason(reason):
            raise ValueError("invalid_safe_failure_reason")
        stamp = _utc(finished_at or datetime.now(UTC))
        with self.connection:
            row = self.connection.execute(
                "SELECT bucket_index FROM scans WHERE id=?", (scan_id,)
            ).fetchone()
            if row is None:
                raise ValueError("invalid_collection_scan")
            self.connection.execute(
                "UPDATE scans SET finished_at=?, status='incomplete', reason=? WHERE id=?",
                (stamp, reason, scan_id),
            )
            self.connection.execute(
                "UPDATE bucket_state SET retrieval_complete=0, reason=?, queried_at=? "
                "WHERE bucket_index=? AND latest_scan_id=?",
                (reason, stamp, row["bucket_index"], scan_id),
            )

    def records(self) -> list[GatewayRecord]:
        rows = self.connection.execute(
            "SELECT fingerprint, record_json FROM events ORDER BY request_id"
        )
        records = []
        for row in rows:
            record = _record_from_json(str(row["record_json"]))
            if record.fingerprint != row["fingerprint"]:
                raise ValueError("stored_gateway_record_fingerprint_mismatch")
            records.append(record)
        return records

    def records_by_request_id(self) -> dict[str, str]:
        return {
            str(row["request_id"]): str(row["fingerprint"])
            for row in self.connection.execute("SELECT request_id, fingerprint FROM events")
        }

    def bucket_states(self) -> list[dict[str, Any]]:
        result = [
            dict(row)
            for row in self.connection.execute("SELECT * FROM bucket_state ORDER BY bucket_index")
        ]
        for row in result:
            row["retrieval_complete"] = bool(row["retrieval_complete"])
        return result

    def scan_attempts(self) -> list[dict[str, Any]]:
        return [dict(row) for row in self.connection.execute("SELECT * FROM scans ORDER BY id")]

    def conflict_count(self) -> int:
        row = self.connection.execute("SELECT count(*) AS total FROM conflicts").fetchone()
        return int(row["total"])

    def record_attestation(
        self,
        *,
        checked_at: datetime,
        complete: bool,
        attestation_sha256: str | None,
        updated_at: str | None,
        reason: str | None,
    ) -> None:
        if reason is not None and not re_safe_reason(reason):
            raise ValueError("invalid_safe_failure_reason")
        with self.connection:
            self.connection.execute(
                """INSERT INTO attestation_checks(
                    checked_at, status, reason, attestation_sha256, updated_at
                ) VALUES (?, ?, ?, ?, ?)""",
                (
                    _utc(checked_at),
                    "complete" if complete else "incomplete",
                    reason,
                    attestation_sha256,
                    updated_at,
                ),
            )

    def attestation_checks(self) -> list[dict[str, Any]]:
        return [
            dict(row)
            for row in self.connection.execute("SELECT * FROM attestation_checks ORDER BY id")
        ]

    def close(self) -> None:
        self.connection.close()

    def _validate_bucket_index(self, bucket_index: int) -> None:
        if not isinstance(bucket_index, int) or not 0 <= bucket_index < self.protocol.bucket_count:
            raise ValueError("bucket_index_outside_campaign")


def re_safe_reason(value: str) -> bool:
    return (
        bool(value)
        and len(value) <= 80
        and all(
            character.islower() or character.isdigit() or character == "_" for character in value
        )
    )


def _utc(value: datetime) -> str:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("collection timestamps must include a timezone")
    return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def _record_json(record: GatewayRecord) -> str:
    return json.dumps(
        {
            "timestamp": record.timestamp,
            "request_id": record.request_id,
            "release": record.release,
            "route": record.route,
            "method": record.method,
            "status": record.status,
            "duration_seconds": record.duration_seconds,
            "classification": record.classification,
            "error_class": record.error_class,
            "upstream_outcome": record.upstream_outcome,
        },
        sort_keys=True,
        separators=(",", ":"),
        allow_nan=False,
    )


def _record_from_json(value: str) -> GatewayRecord:
    data = json.loads(value)
    if not isinstance(data, dict) or not isinstance(data.get("timestamp"), str):
        raise ValueError("stored_gateway_record_invalid")
    try:
        timestamp = datetime.fromisoformat(data["timestamp"].replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("stored_gateway_record_invalid") from None
    if timestamp.tzinfo is None or timestamp.utcoffset() is None:
        raise ValueError("stored_gateway_record_invalid")
    timestamp_ns = int(timestamp.astimezone(UTC).timestamp()) * 1_000_000_000
    record = GatewayRecord.from_mapping(
        {"event": "gateway.request", **data}, loki_timestamp_ns=timestamp_ns
    )
    if record is None:
        raise ValueError("stored_gateway_record_invalid")
    return record
