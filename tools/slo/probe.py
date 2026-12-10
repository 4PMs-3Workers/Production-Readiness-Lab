"""Coverage and outage summaries from captured off-host probe status snapshots."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

from tools.slo.protocol import CampaignProtocol
from tools.slo.sli import reject_duplicate_json_keys

_HEALTH = {"healthy", "degraded", "unknown"}


@dataclass(frozen=True)
class ProbeHistory:
    complete: bool
    sha256: str
    snapshots: int
    healthy_snapshots: int
    degraded_snapshots: int
    unknown_snapshots: int
    max_observed_gap_seconds: int | None
    degraded_intervals: tuple[dict[str, str], ...]
    reasons: tuple[str, ...]


def read_probe_history(path: Path, protocol: CampaignProtocol) -> ProbeHistory:
    """Validate a JSONL capture of `offhost-probe status` output across the campaign."""
    hasher = hashlib.sha256()
    snapshots: dict[datetime, tuple[str, str, bool]] = {}
    reasons: set[str] = set()
    try:
        with path.open("rb") as source:
            for raw_line in source:
                hasher.update(raw_line)
                if not raw_line.endswith(b"\n") or len(raw_line) > 64 * 1024:
                    reasons.add("malformed_probe_history_record")
                    continue
                try:
                    value = json.loads(
                        raw_line[:-1].decode("utf-8"),
                        object_pairs_hook=reject_duplicate_json_keys,
                    )
                    if not isinstance(value, dict):
                        raise ValueError
                    timestamps = value.get("timestamps")
                    timestamp_raw = (
                        timestamps.get("evaluation_at") if isinstance(timestamps, dict) else None
                    )
                    timestamp = _parse_time(timestamp_raw)
                    probe_health = value.get("probe_health")
                    delivery_health = value.get("delivery_health")
                    stale = value.get("probe_stale")
                    if (
                        probe_health not in _HEALTH
                        or delivery_health not in _HEALTH
                        or not isinstance(stale, bool)
                    ):
                        raise ValueError
                except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError):
                    reasons.add("malformed_probe_history_record")
                    continue
                state = (probe_health, delivery_health, stale)
                prior = snapshots.get(timestamp)
                if prior is not None and prior != state:
                    reasons.add("probe_timestamp_conflict")
                snapshots[timestamp] = state
    except OSError:
        reasons.add("probe_history_unreadable")

    ordered = sorted(snapshots.items())
    if not ordered:
        reasons.add("probe_history_missing")
    gap_limit = protocol.probe_sample_max_gap_seconds
    if ordered:
        if ordered[0][0] > protocol.window_start + timedelta(seconds=gap_limit):
            reasons.add("probe_history_gap")
        if ordered[-1][0] < protocol.window_end - timedelta(seconds=gap_limit):
            reasons.add("probe_history_gap")
    gaps = [
        int((right[0] - left[0]).total_seconds())
        for left, right in zip(ordered, ordered[1:], strict=False)
    ]
    if gaps and max(gaps) > gap_limit:
        reasons.add("probe_history_gap")

    healthy = degraded = unknown = 0
    intervals: list[dict[str, str]] = []
    active_degraded: datetime | None = None
    for timestamp, (probe_health, delivery_health, stale) in ordered:
        if timestamp < protocol.window_start or timestamp > protocol.window_end:
            continue
        is_unknown = stale or "unknown" in {probe_health, delivery_health}
        if is_unknown:
            unknown += 1
            reasons.add("probe_observation_unknown")
        if "degraded" in {probe_health, delivery_health}:
            degraded += 1
            if active_degraded is None:
                active_degraded = timestamp
        elif not is_unknown:
            healthy += 1
            if active_degraded is not None:
                intervals.append(_interval(active_degraded, timestamp))
                active_degraded = None
    if active_degraded is not None:
        intervals.append(_interval(active_degraded, protocol.window_end))

    return ProbeHistory(
        complete=not reasons,
        sha256=hasher.hexdigest(),
        snapshots=len(ordered),
        healthy_snapshots=healthy,
        degraded_snapshots=degraded,
        unknown_snapshots=unknown,
        max_observed_gap_seconds=max(gaps) if gaps else None,
        degraded_intervals=tuple(intervals),
        reasons=tuple(sorted(reasons)),
    )


def _parse_time(value: object) -> datetime:
    if not isinstance(value, str):
        raise ValueError("timestamp_missing")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("timestamp_invalid") from None
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("timestamp_must_include_timezone")
    return parsed.astimezone(UTC)


def _interval(start: datetime, end: datetime) -> dict[str, str]:
    return {
        "start": start.isoformat(timespec="seconds").replace("+00:00", "Z"),
        "end": end.isoformat(timespec="seconds").replace("+00:00", "Z"),
    }
