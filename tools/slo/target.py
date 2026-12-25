"""Read-only candidate identity checks through the gateway artifact endpoint."""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit

import httpx
from tools.deploy.evidence import validate_target_attestation
from tools.slo.protocol import CampaignProtocol

_REQUEST_ID = re.compile(r"[0-9a-f]{32}\Z")


@dataclass(frozen=True)
class CandidateIdentity:
    complete: bool
    checked_at: datetime
    attestation_sha256: str | None
    updated_at: str | None
    reason: str | None


async def verify_candidate_attestation(
    protocol: CampaignProtocol,
    *,
    client_factory: Callable[..., httpx.AsyncClient] = httpx.AsyncClient,
    checked_at: datetime | None = None,
) -> CandidateIdentity:
    """Require live source, image/config attestation and origin to match the protocol."""
    timestamp = checked_at or datetime.now(UTC)
    if timestamp.tzinfo is None or timestamp.utcoffset() is None:
        raise ValueError("checked_at must be timezone-aware")
    timestamp = timestamp.astimezone(UTC)
    try:
        async with client_factory(timeout=10, follow_redirects=False) as client:
            response = await client.get(f"{protocol.target_origin}/health/artifacts")
        if response.status_code != 200:
            return _failed(timestamp, "target_attestation_unavailable")
        try:
            attestation = validate_target_attestation(response.json())
        except (TypeError, ValueError):
            return _failed(timestamp, "target_attestation_invalid")
        cache_directives = {
            value.strip().lower() for value in response.headers.get("Cache-Control", "").split(",")
        }
        if "no-store" not in cache_directives:
            return _failed(timestamp, "target_cache_policy_missing")
        request_id = response.headers.get("X-Request-ID", "")
        if not _REQUEST_ID.fullmatch(request_id):
            return _failed(timestamp, "target_request_id_missing")
    except (httpx.HTTPError, ValueError):
        return _failed(timestamp, "target_attestation_unavailable")

    if (
        attestation["source_sha"] != protocol.candidate_source_sha
        or attestation["configuration_sha256"] != protocol.configuration_sha256
        or attestation["attestation_sha256"] != protocol.artifact_identity_sha256
        or _origin(str(attestation["target_origin"])) != _origin(protocol.target_origin)
    ):
        return CandidateIdentity(
            False,
            timestamp,
            str(attestation["attestation_sha256"]),
            str(attestation["updated_at"]),
            "candidate_identity_mismatch",
        )
    try:
        updated_at = datetime.fromisoformat(str(attestation["updated_at"]).replace("Z", "+00:00"))
    except ValueError:
        return CandidateIdentity(
            False,
            timestamp,
            str(attestation["attestation_sha256"]),
            None,
            "target_attestation_invalid",
        )
    if updated_at.astimezone(UTC) > timestamp + timedelta(seconds=60):
        return CandidateIdentity(
            False,
            timestamp,
            str(attestation["attestation_sha256"]),
            str(attestation["updated_at"]),
            "target_attestation_timestamp_future",
        )
    return CandidateIdentity(
        True,
        timestamp,
        str(attestation["attestation_sha256"]),
        str(attestation["updated_at"]),
        None,
    )


def _origin(value: str) -> str:
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError:
        return ""
    if not parsed.hostname:
        return ""
    scheme = parsed.scheme.lower()
    host = parsed.hostname.lower()
    if ":" in host:
        host = f"[{host}]"
    if port is None or (scheme == "https" and port == 443) or (scheme == "http" and port == 80):
        return f"{scheme}://{host}"
    return f"{scheme}://{host}:{port}"


def _failed(timestamp: datetime, reason: str) -> CandidateIdentity:
    return CandidateIdentity(False, timestamp, None, None, reason)
