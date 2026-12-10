"""Bounded raw gateway-log reads from Loki for campaign collection."""

from __future__ import annotations

import json
import math
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import urlsplit

import httpx
from tools.slo.protocol import BUCKET_SECONDS
from tools.slo.sli import GatewayRecord, reject_duplicate_json_keys

MAX_LOKI_ENTRIES_PER_QUERY = 5_000


@dataclass(frozen=True)
class LokiBucket:
    records: list[GatewayRecord]
    raw_count: int
    complete: bool
    malformed_count: int
    reason: str | None
    healthcheck_count: int = 0


async def collect_loki_bucket(
    loki_url: str,
    environment: str,
    start: datetime,
    end: datetime,
    *,
    bearer_token: str | None = None,
    expected_release: str | None = None,
    client_factory: Callable[..., httpx.AsyncClient] = httpx.AsyncClient,
) -> LokiBucket:
    """Read one half-open five-minute bucket, splitting saturated ranges recursively."""
    validate_loki_url(loki_url)
    if environment not in {"demo", "local"}:
        raise ValueError("campaign_environment_must_match_a_known_label")
    if expected_release is not None and not re.fullmatch(r"[0-9a-f]{40}", expected_release):
        raise ValueError("expected_release_must_be_a_source_sha")
    start_epoch = _epoch_second(start)
    end_epoch = _epoch_second(end)
    if (
        end_epoch - start_epoch != BUCKET_SECONDS
        or start_epoch % BUCKET_SECONDS
        or end_epoch % BUCKET_SECONDS
    ):
        raise ValueError("Loki collection requires one aligned five-minute bucket")
    headers = {"Authorization": f"Bearer {bearer_token}"} if bearer_token else None
    url = f"{loki_url.rstrip('/')}/loki/api/v1/query_range"
    query = f'{{service_name="gateway",deployment_environment_name="{environment}"}}'
    async with client_factory(timeout=15, headers=headers) as client:
        entries, complete, reason = await _query_interval(
            client, url, query, start_epoch, end_epoch
        )

    records: list[GatewayRecord] = []
    malformed = 0
    healthchecks = 0
    release_mismatch = False
    for timestamp_ns, line in entries:
        try:
            if len(line.encode("utf-8")) > 64 * 1024:
                raise ValueError("gateway_line_too_large")
            raw = json.loads(line, object_pairs_hook=reject_duplicate_json_keys)
            if not isinstance(raw, dict):
                raise ValueError("gateway_line_is_not_an_object")
            if raw.get("event") == "gateway.healthcheck":
                release = _parse_healthcheck(raw, timestamp_ns)
                healthchecks += 1
                release_mismatch = release_mismatch or (
                    expected_release is not None and release != expected_release
                )
                continue
            event = GatewayRecord.from_mapping(raw, loki_timestamp_ns=timestamp_ns)
        except (TypeError, ValueError, json.JSONDecodeError):
            malformed += 1
            continue
        if event is not None:
            records.append(event)
    if malformed:
        complete = False
        reason = reason or "malformed_gateway_records"
    if release_mismatch:
        complete = False
        reason = reason or "gateway_release_mismatch"
    if not healthchecks:
        complete = False
        reason = reason or "gateway_heartbeat_missing"
    return LokiBucket(
        records=records,
        raw_count=len(entries),
        complete=complete,
        malformed_count=malformed,
        reason=reason,
        healthcheck_count=healthchecks,
    )


def _parse_healthcheck(raw: dict[str, object], loki_timestamp_ns: int) -> str:
    timestamp = raw.get("timestamp")
    request_id = raw.get("request_id")
    release = raw.get("release")
    status = raw.get("status")
    if not isinstance(timestamp, str):
        raise ValueError("gateway_healthcheck_timestamp_invalid")
    try:
        parsed = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("gateway_healthcheck_timestamp_invalid") from None
    if (
        parsed.tzinfo is None
        or parsed.utcoffset() is None
        or parsed.microsecond
        or int(parsed.astimezone(UTC).timestamp()) != loki_timestamp_ns // 1_000_000_000
    ):
        raise ValueError("gateway_healthcheck_timestamp_invalid")
    if not isinstance(request_id, str) or not re.fullmatch(r"[0-9a-f]{32}", request_id):
        raise ValueError("gateway_healthcheck_request_id_invalid")
    if not isinstance(release, str) or not re.fullmatch(r"[0-9a-f]{40}", release):
        raise ValueError("gateway_healthcheck_release_invalid")
    if isinstance(status, bool) or not isinstance(status, int) or not 100 <= status <= 599:
        raise ValueError("gateway_healthcheck_status_invalid")
    return release


async def _query_interval(
    client: httpx.AsyncClient,
    url: str,
    query: str,
    start_epoch: int,
    end_epoch: int,
) -> tuple[list[tuple[int, str]], bool, str | None]:
    params = {
        "query": query,
        "start": str(start_epoch * 1_000_000_000),
        "end": str(end_epoch * 1_000_000_000 - 1),
        "direction": "forward",
        "limit": str(MAX_LOKI_ENTRIES_PER_QUERY),
    }
    try:
        response = await client.get(url, params=params)
        response.raise_for_status()
        payload = response.json()
    except (httpx.HTTPError, ValueError, TypeError):
        return [], False, "loki_http_or_decode_error"
    entries, valid = _extract_entries(payload)
    if not valid:
        return entries, False, "loki_response_invalid"
    if isinstance(payload.get("warnings"), list) and payload["warnings"]:
        return entries, False, "loki_partial_response"
    if len(entries) < MAX_LOKI_ENTRIES_PER_QUERY:
        return entries, True, None
    if end_epoch - start_epoch <= 1:
        return entries, False, "loki_second_saturated"

    middle = start_epoch + (end_epoch - start_epoch) // 2
    left, left_complete, left_reason = await _query_interval(
        client, url, query, start_epoch, middle
    )
    right, right_complete, right_reason = await _query_interval(
        client, url, query, middle, end_epoch
    )
    reason = left_reason or right_reason
    return left + right, left_complete and right_complete, reason


def _extract_entries(payload: object) -> tuple[list[tuple[int, str]], bool]:
    if not isinstance(payload, dict) or payload.get("status") != "success":
        return [], False
    data = payload.get("data")
    if not isinstance(data, dict) or not isinstance(data.get("result"), list):
        return [], False
    entries: list[tuple[int, str]] = []
    for stream in data["result"]:
        if not isinstance(stream, dict) or not isinstance(stream.get("values"), list):
            return entries, False
        for value in stream["values"]:
            if (
                not isinstance(value, list)
                or len(value) != 2
                or not isinstance(value[0], str)
                or not value[0].isdigit()
                or not isinstance(value[1], str)
            ):
                return entries, False
            entries.append((int(value[0]), value[1]))
    return entries, True


def validate_loki_url(value: str) -> None:
    parsed = urlsplit(value)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("Loki URL must be a credential-free service origin")
    if parsed.scheme != "https" and parsed.hostname.lower() not in {
        "localhost",
        "127.0.0.1",
        "::1",
    }:
        raise ValueError("non-loopback Loki endpoints must use HTTPS")
    if parsed.port is not None and not 1 <= parsed.port <= 65535:
        raise ValueError("Loki URL port is invalid")


def _epoch_second(value: datetime) -> int:
    if value.tzinfo is None or value.utcoffset() is None or value.microsecond:
        raise ValueError("Loki times must be timezone-aware whole seconds")
    timestamp = value.astimezone(UTC).timestamp()
    if not math.isfinite(timestamp) or not timestamp.is_integer():
        raise ValueError("Loki times must align to UTC seconds")
    return int(timestamp)
