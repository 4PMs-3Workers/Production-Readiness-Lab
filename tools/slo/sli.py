"""Gateway event parsing and seven-day SLI aggregation."""

from __future__ import annotations

import hashlib
import json
import math
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

_REQUEST_ID = re.compile(r"[0-9a-f]{32}\Z")
_RELEASE_SHA = re.compile(r"[0-9a-f]{40}\Z")
_ROUTE = re.compile(r"/api/v1/[A-Za-z0-9_{}./-]{1,120}\Z")
_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD", "OTHER"})
_CLASSIFICATIONS = frozenset({"success", "service_failure", "excluded", "out_of_scope"})
_ERROR_CLASSES = frozenset({"input", "business", "service", "unknown"})
_OUTCOMES = frozenset(
    {
        "success",
        "service_error",
        "gateway_capacity",
        "upstream_timeout",
        "route_mismatch",
        "capacity_or_unclassified_429",
        "api_login_throttled",
        "input",
        "business",
        "client_disconnect",
        "canonical_redirect",
        "gateway_input",
        "gateway_login_throttled",
        "unknown",
    }
)


def reject_duplicate_json_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    """Make duplicate JSON object keys a parse error instead of trusting the last value."""
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate_json_object_key")
        result[key] = value
    return result


@dataclass(frozen=True)
class GatewayRecord:
    timestamp: str
    request_id: str
    release: str
    route: str
    method: str
    status: int
    duration_seconds: float
    classification: str
    error_class: str = "unknown"
    upstream_outcome: str = "unknown"

    @classmethod
    def from_mapping(cls, raw: dict[str, Any], *, loki_timestamp_ns: int) -> GatewayRecord | None:
        """Parse a structured gateway line and verify its whole-second source time."""
        if raw.get("event") != "gateway.request":
            return None
        timestamp = raw.get("timestamp")
        if not isinstance(timestamp, str):
            raise ValueError("missing_gateway_timestamp")
        try:
            parsed = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
        except ValueError:
            raise ValueError("invalid_gateway_timestamp") from None
        if parsed.tzinfo is None or parsed.utcoffset() is None or parsed.microsecond:
            raise ValueError("gateway_timestamp_must_have_utc_second_precision")
        parsed = parsed.astimezone(UTC)
        if int(parsed.timestamp()) != loki_timestamp_ns // 1_000_000_000:
            raise ValueError("gateway_source_timestamp_mismatch")

        request_id = raw.get("request_id")
        release = raw.get("release")
        route = raw.get("route")
        method = raw.get("method")
        status = raw.get("status")
        duration = raw.get("duration_seconds")
        classification = raw.get("classification")
        if not isinstance(request_id, str) or not _REQUEST_ID.fullmatch(request_id):
            raise ValueError("invalid_gateway_request_id")
        if not isinstance(release, str) or not _RELEASE_SHA.fullmatch(release):
            raise ValueError("invalid_gateway_release_identity")
        if not isinstance(route, str) or not (route == "__unmatched__" or _ROUTE.fullmatch(route)):
            raise ValueError("invalid_or_unsafe_gateway_route")
        if not isinstance(method, str) or method not in _METHODS:
            raise ValueError("invalid_gateway_method")
        if isinstance(status, bool) or not isinstance(status, int) or not 100 <= status <= 599:
            raise ValueError("invalid_gateway_status")
        if isinstance(duration, str):
            try:
                duration = float(duration)
            except ValueError:
                raise ValueError("invalid_gateway_duration") from None
        if (
            isinstance(duration, bool)
            or not isinstance(duration, (int, float))
            or not math.isfinite(duration)
            or duration < 0
        ):
            raise ValueError("invalid_gateway_duration")
        if not isinstance(classification, str):
            raise ValueError("invalid_gateway_classification")
        normalized_classification = (
            classification if classification in _CLASSIFICATIONS else "unknown"
        )
        error_class = raw.get("error_class", "unknown")
        upstream_outcome = raw.get("upstream_outcome", "unknown")
        if not isinstance(error_class, str) or error_class not in _ERROR_CLASSES:
            error_class = "unknown"
        if not isinstance(upstream_outcome, str) or upstream_outcome not in _OUTCOMES:
            upstream_outcome = "unknown"
        return cls(
            timestamp=parsed.isoformat(timespec="seconds").replace("+00:00", "Z"),
            request_id=request_id,
            release=release,
            route=route,
            method=method,
            status=status,
            duration_seconds=float(duration),
            classification=normalized_classification,
            error_class=error_class,
            upstream_outcome=upstream_outcome,
        )

    @property
    def fingerprint(self) -> str:
        canonical = json.dumps(
            {
                "timestamp": self.timestamp,
                "request_id": self.request_id,
                "release": self.release,
                "route": self.route,
                "method": self.method,
                "status": self.status,
                "duration_seconds": self.duration_seconds,
                "classification": self.classification,
                "error_class": self.error_class,
                "upstream_outcome": self.upstream_outcome,
            },
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")
        return hashlib.sha256(canonical).hexdigest()


def summarize_records(
    records: list[GatewayRecord],
    *,
    routes: tuple[str, ...],
    minimum_availability_samples: int,
    minimum_fast_success_samples: int,
    minimum_requests_per_route: int,
    coverage_complete: bool,
    coverage_reasons: tuple[str, ...],
) -> dict[str, Any]:
    """Compute request ratios from integer counts and preserve insufficient evidence."""
    counts = {
        name: 0 for name in ("success", "service_failure", "excluded", "out_of_scope", "unknown")
    }
    route_counts: dict[str, dict[str, int]] = {}
    error_classes: dict[str, int] = {}
    outcomes: dict[str, int] = {}
    for record in records:
        classification = record.classification
        if classification not in counts:
            classification = "unknown"
        counts[classification] += 1
        if record.route != "__unmatched__":
            per_route = route_counts.setdefault(
                record.route,
                {
                    name: 0
                    for name in (
                        "success",
                        "service_failure",
                        "excluded",
                        "out_of_scope",
                        "unknown",
                        "fast_success",
                    )
                },
            )
            per_route[classification] += 1
            if classification == "success" and record.duration_seconds <= 0.500:
                per_route["fast_success"] += 1
        if classification == "service_failure":
            error_classes[record.error_class] = error_classes.get(record.error_class, 0) + 1
            outcomes[record.upstream_outcome] = outcomes.get(record.upstream_outcome, 0) + 1

    success = counts["success"]
    service_failure = counts["service_failure"]
    availability_denominator = success + service_failure
    fast_count = sum(
        record.classification == "success" and record.duration_seconds <= 0.500
        for record in records
    )
    reasons = list(dict.fromkeys(coverage_reasons))
    if counts["unknown"]:
        reasons.append("unknown_classification")
    if any(
        route_counts.get(route, {}).get("success", 0)
        + route_counts.get(route, {}).get("service_failure", 0)
        < minimum_requests_per_route
        for route in routes
    ):
        reasons.append("route_minimum_not_met")
    usable = coverage_complete and not reasons
    availability = _ratio(
        success,
        availability_denominator,
        minimum_availability_samples,
        0.995,
        usable,
    )
    fast_success = _ratio(
        fast_count,
        success,
        minimum_fast_success_samples,
        0.95,
        usable,
    )
    per_route = {}
    for route in sorted(set(routes) | set(route_counts)):
        values = route_counts.get(
            route,
            {
                name: 0
                for name in (
                    "success",
                    "service_failure",
                    "excluded",
                    "out_of_scope",
                    "unknown",
                    "fast_success",
                )
            },
        )
        denominator = values["success"] + values["service_failure"]
        per_route[route] = {
            **values,
            "eligible_requests": denominator,
            "verdict": (
                "INSUFFICIENT EVIDENCE"
                if not usable or denominator < minimum_requests_per_route
                else "MEASURED"
            ),
        }
    return {
        "counts": counts,
        "error_classes": dict(sorted(error_classes.items())),
        "upstream_outcomes": dict(sorted(outcomes.items())),
        "sli": {"availability": availability, "fast_success": fast_success},
        "routes": per_route,
        "coverage_reasons": sorted(set(reasons)),
    }


def _ratio(
    numerator: int,
    denominator: int,
    minimum_samples: int,
    target: float,
    usable: bool,
) -> dict[str, int | float | str | None]:
    if not usable or denominator < minimum_samples:
        verdict = "INSUFFICIENT EVIDENCE"
        ratio = None
    else:
        ratio = numerator / denominator
        verdict = "PASS" if ratio >= target else "FAIL"
    return {
        "numerator": numerator,
        "denominator": denominator,
        "target": target,
        "ratio": ratio,
        "verdict": verdict,
    }
