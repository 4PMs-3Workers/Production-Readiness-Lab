"""Strict, reviewed campaign protocol input for the seven-day gateway SLO."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast
from urllib.parse import urlsplit

WINDOW_SECONDS = 7 * 24 * 60 * 60
BUCKET_SECONDS = 5 * 60
BUCKET_COUNT = WINDOW_SECONDS // BUCKET_SECONDS
_SHA1 = re.compile(r"[0-9a-f]{40}\Z")
_SHA256 = re.compile(r"[0-9a-f]{64}\Z")
_IDENTIFIER = re.compile(r"[a-z0-9][a-z0-9-]{0,62}\Z")
_ROUTE = re.compile(r"/api/v1/[A-Za-z0-9_{}./-]{1,120}\Z")


class ProtocolError(ValueError):
    """The campaign protocol is incomplete, unsafe, or not internally consistent."""


@dataclass(frozen=True)
class CampaignProtocol:
    campaign_id: str
    target_id: str
    target_origin: str
    environment: str
    candidate_source_sha: str
    artifact_identity_sha256: str
    configuration_sha256: str
    window_start: datetime
    window_end: datetime
    minimum_availability_samples: int
    minimum_fast_success_samples: int
    minimum_requests_per_route: int
    probe_sample_max_gap_seconds: int
    routes: tuple[str, ...]
    target_stream_evidence_sha256: str
    population_source_evidence_sha256: str
    operator: str
    qa_reviewer: str
    sli_reviewer: str
    approved_at: datetime
    protocol_sha256: str

    @property
    def window_seconds(self) -> int:
        return int((self.window_end - self.window_start).total_seconds())

    @property
    def bucket_count(self) -> int:
        return self.window_seconds // BUCKET_SECONDS


def load_protocol(path: Path) -> CampaignProtocol:
    """Load and validate a JSON protocol before opening any telemetry connection."""
    try:
        raw_bytes = path.read_bytes()
        data = json.loads(raw_bytes.decode("utf-8"), object_pairs_hook=_unique_object)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError, ProtocolError):
        raise ProtocolError("Campaign protocol is not readable UTF-8 JSON") from None
    if not isinstance(data, dict):
        raise ProtocolError("Campaign protocol must be a JSON object")

    required = {
        "schema_version",
        "campaign_id",
        "target_id",
        "target_origin",
        "environment",
        "candidate_source_sha",
        "artifact_identity_sha256",
        "configuration_sha256",
        "window_start",
        "window_end",
        "minimum_samples",
        "minimum_requests_per_route",
        "probe_sample_max_gap_seconds",
        "routes",
        "target_stream_isolation",
        "population_accounting",
        "approvals",
    }
    if set(data) != required or data.get("schema_version") != 1:
        raise ProtocolError("Campaign protocol has an unsupported or incomplete schema")

    campaign_id = _identifier(data, "campaign_id")
    target_id = _identifier(data, "target_id")
    target_origin = data.get("target_origin")
    if not isinstance(target_origin, str):
        raise ProtocolError("target_origin must be an approved credential-free origin")
    try:
        parsed_origin = urlsplit(target_origin)
        _ = parsed_origin.port
    except ValueError:
        raise ProtocolError("target_origin must be a valid credential-free origin") from None
    if (
        parsed_origin.scheme not in {"http", "https"}
        or not parsed_origin.hostname
        or parsed_origin.username is not None
        or parsed_origin.password is not None
        or parsed_origin.path not in {"", "/"}
        or parsed_origin.query
        or parsed_origin.fragment
        or (
            parsed_origin.scheme != "https"
            and parsed_origin.hostname.lower() not in {"localhost", "127.0.0.1", "::1"}
        )
    ):
        raise ProtocolError(
            "target_origin must use HTTPS or a loopback lab URL without credentials"
        )
    environment = data.get("environment")
    if environment not in {"demo", "local"}:
        raise ProtocolError("environment must match a declared gateway telemetry label")
    source_sha = _digest(data, "candidate_source_sha", _SHA1)
    artifact_sha = _digest(data, "artifact_identity_sha256", _SHA256)
    config_sha = _digest(data, "configuration_sha256", _SHA256)
    start = _timestamp(data, "window_start")
    end = _timestamp(data, "window_end")
    if start.second or start.microsecond or start.minute % 5:
        raise ProtocolError("window_start must align to a five-minute UTC boundary")
    if (end - start).total_seconds() != WINDOW_SECONDS:
        raise ProtocolError("campaign window must be exactly 168 hours")
    if end.second or end.microsecond or end.minute % 5:
        raise ProtocolError("window_end must align to a five-minute UTC boundary")

    samples = data.get("minimum_samples")
    if (
        not isinstance(samples, dict)
        or set(samples) != {"availability", "fast_success"}
        or not _positive_int(samples.get("availability"))
        or not _positive_int(samples.get("fast_success"))
    ):
        raise ProtocolError("minimum_samples must set positive counts for both SLI denominators")
    per_route = data.get("minimum_requests_per_route")
    if not _positive_int(per_route):
        raise ProtocolError("minimum_requests_per_route must be a positive integer")
    probe_gap = data.get("probe_sample_max_gap_seconds")
    if not _positive_int(probe_gap):
        raise ProtocolError("probe_sample_max_gap_seconds must be approved and positive")
    routes_raw = data.get("routes")
    if (
        not isinstance(routes_raw, list)
        or not routes_raw
        or any(not isinstance(route, str) or not _ROUTE.fullmatch(route) for route in routes_raw)
        or len(routes_raw) != len(set(routes_raw))
    ):
        raise ProtocolError("routes must be a non-empty unique list of normalized published routes")

    stream = _evidence(
        data, "target_stream_isolation", {"dedicated_loki_instance", "isolated_loki_tenant"}
    )
    population = _evidence(data, "population_accounting", {"independent_gateway_log_archive"})
    approvals = data.get("approvals")
    if not isinstance(approvals, dict) or set(approvals) != {
        "operator",
        "qa_reviewer",
        "sli_reviewer",
        "approved_at",
    }:
        raise ProtocolError("approvals must identify an operator and both independent reviewers")
    names = [approvals.get(key) for key in ("operator", "qa_reviewer", "sli_reviewer")]
    if any(
        not isinstance(name, str)
        or not name.strip()
        or len(name) > 120
        or any(ord(character) < 32 or ord(character) == 127 for character in name)
        for name in names
    ):
        raise ProtocolError("approval roles must have non-empty names")
    normalized_names = [cast(str, name).strip().casefold() for name in names]
    if len(set(normalized_names)) != 3:
        raise ProtocolError("operator, QA reviewer, and SLI reviewer must be distinct people")
    approved_at = _timestamp(approvals, "approved_at")
    if approved_at >= start:
        raise ProtocolError("protocol approval must precede the official window")

    return CampaignProtocol(
        campaign_id=campaign_id,
        target_id=target_id,
        target_origin=target_origin.rstrip("/"),
        environment=environment,
        candidate_source_sha=source_sha,
        artifact_identity_sha256=artifact_sha,
        configuration_sha256=config_sha,
        window_start=start,
        window_end=end,
        minimum_availability_samples=cast(int, samples["availability"]),
        minimum_fast_success_samples=cast(int, samples["fast_success"]),
        minimum_requests_per_route=cast(int, per_route),
        probe_sample_max_gap_seconds=cast(int, probe_gap),
        routes=tuple(sorted(routes_raw)),
        target_stream_evidence_sha256=stream,
        population_source_evidence_sha256=population,
        operator=cast(str, names[0]).strip(),
        qa_reviewer=cast(str, names[1]).strip(),
        sli_reviewer=cast(str, names[2]).strip(),
        approved_at=approved_at,
        protocol_sha256=hashlib.sha256(raw_bytes).hexdigest(),
    )


def _unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ProtocolError("Campaign protocol contains duplicate JSON keys")
        result[key] = value
    return result


def _identifier(data: dict[str, Any], key: str) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not _IDENTIFIER.fullmatch(value):
        raise ProtocolError(f"{key} must be a lowercase identifier")
    return value


def _digest(data: dict[str, Any], key: str, pattern: re.Pattern[str]) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise ProtocolError(f"{key} must be a lowercase SHA digest")
    return value


def _timestamp(data: dict[str, Any], key: str) -> datetime:
    value = data.get(key)
    if not isinstance(value, str):
        raise ProtocolError(f"{key} must be an RFC3339 UTC timestamp")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise ProtocolError(f"{key} must be an RFC3339 UTC timestamp") from None
    if parsed.tzinfo is None or parsed.utcoffset() != UTC.utcoffset(parsed):
        raise ProtocolError(f"{key} must explicitly use UTC")
    return parsed.astimezone(UTC)


def _positive_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _evidence(data: dict[str, Any], key: str, methods: set[str]) -> str:
    value = data.get(key)
    if not isinstance(value, dict) or set(value) != {"method", "evidence_sha256"}:
        raise ProtocolError(f"{key} must identify its method and reviewed evidence digest")
    if value.get("method") not in methods:
        raise ProtocolError(f"{key} uses an unsupported evidence source")
    digest = value.get("evidence_sha256")
    if not isinstance(digest, str) or not _SHA256.fullmatch(digest):
        raise ProtocolError(f"{key}.evidence_sha256 must be a lowercase SHA-256 digest")
    return digest
