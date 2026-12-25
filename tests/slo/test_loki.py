from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from tools.slo.loki import MAX_LOKI_ENTRIES_PER_QUERY, collect_loki_bucket


def entry(second: int, request_id: str = "1" * 32) -> list[str]:
    import json

    line = {
        "timestamp": datetime.fromtimestamp(second, UTC).isoformat().replace("+00:00", "Z"),
        "event": "gateway.request",
        "request_id": request_id,
        "release": "a" * 40,
        "route": "/api/v1/appointments",
        "method": "GET",
        "status": 200,
        "duration_seconds": "0.500",
        "classification": "success",
    }
    return [str(second * 1_000_000_000), json.dumps(line)]


def healthcheck_entry(second: int) -> list[str]:
    import json

    line = {
        "timestamp": datetime.fromtimestamp(second, UTC).isoformat().replace("+00:00", "Z"),
        "event": "gateway.healthcheck",
        "request_id": "9" * 32,
        "release": "a" * 40,
        "status": 200,
    }
    return [str(second * 1_000_000_000), json.dumps(line)]


class Response:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        return None

    def json(self):
        return self.payload


class Client:
    def __init__(self, response_factory):
        self.response_factory = response_factory
        self.calls = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def get(self, _url, *, params):
        self.calls.append(params)
        return Response(self.response_factory(params))


def payload(values, *, warnings=None):
    return {
        "status": "success",
        "data": {"result": [{"values": values}] if values else []},
        "warnings": warnings or [],
    }


def test_loki_splits_capped_range_and_keeps_disjoint_half_open_bounds():
    start = datetime(2026, 12, 1, tzinfo=UTC)
    start_epoch = int(start.timestamp())

    def respond(params):
        query_start = int(params["start"]) // 1_000_000_000
        if int(params["end"]) - int(params["start"]) > 200_000_000_000:
            return payload([entry(start_epoch)] * MAX_LOKI_ENTRIES_PER_QUERY)
        values = [entry(query_start)]
        if query_start == start_epoch:
            values.append(healthcheck_entry(start_epoch + 1))
        return payload(values)

    client = Client(respond)

    result = asyncio.run(
        collect_loki_bucket(
            "http://localhost:3100",
            "demo",
            start,
            start + timedelta(minutes=5),
            expected_release="a" * 40,
            client_factory=cast(Any, lambda **_kwargs: client),
        )
    )

    assert result.complete is True
    assert result.raw_count == 3
    assert result.healthcheck_count == 1
    assert len(client.calls) == 3
    assert int(client.calls[1]["end"]) + 1 == int(client.calls[2]["start"])


def test_loki_marks_unsplittable_same_second_saturation_incomplete():
    start = datetime(2026, 12, 1, tzinfo=UTC)
    start_epoch = int(start.timestamp())

    def respond(params):
        left = int(params["start"]) // 1_000_000_000
        if left == start_epoch:
            return payload([entry(start_epoch)] * MAX_LOKI_ENTRIES_PER_QUERY)
        return payload([])

    client = Client(respond)
    result = asyncio.run(
        collect_loki_bucket(
            "http://localhost:3100",
            "demo",
            start,
            start + timedelta(minutes=5),
            client_factory=cast(Any, lambda **_kwargs: client),
        )
    )

    assert result.complete is False
    assert result.reason == "loki_second_saturated"
    assert result.raw_count >= MAX_LOKI_ENTRIES_PER_QUERY


def test_loki_parse_errors_and_partial_responses_are_not_empty_successes():
    start = datetime(2026, 12, 1, tzinfo=UTC)
    client = Client(
        lambda _params: payload([[str(int(start.timestamp()) * 1_000_000_000), "not-json"]])
    )
    parsed = asyncio.run(
        collect_loki_bucket(
            "http://localhost:3100",
            "demo",
            start,
            start + timedelta(minutes=5),
            client_factory=cast(Any, lambda **_kwargs: client),
        )
    )
    assert parsed.complete is False
    assert parsed.malformed_count == 1

    partial = Client(lambda _params: payload([], warnings=["partial response"]))
    result = asyncio.run(
        collect_loki_bucket(
            "http://localhost:3100",
            "demo",
            start,
            start + timedelta(minutes=5),
            client_factory=cast(Any, lambda **_kwargs: partial),
        )
    )
    assert result.complete is False
    assert result.reason == "loki_partial_response"


def test_loki_rejects_duplicate_json_keys_as_malformed():
    start = datetime(2026, 12, 1, tzinfo=UTC)
    timestamp_ns = int(start.timestamp()) * 1_000_000_000
    line = '{"event":"gateway.request","event":"gateway.healthcheck"}'
    client = Client(lambda _params: payload([[str(timestamp_ns), line]]))

    result = asyncio.run(
        collect_loki_bucket(
            "http://localhost:3100",
            "demo",
            start,
            start + timedelta(minutes=5),
            client_factory=cast(Any, lambda **_kwargs: client),
        )
    )

    assert result.complete is False
    assert result.malformed_count == 1


def test_loki_requires_genuine_candidate_gateway_heartbeat_for_an_empty_bucket():
    start = datetime(2026, 12, 1, tzinfo=UTC)
    second = int(start.timestamp())
    heartbeat = {
        "timestamp": start.isoformat().replace("+00:00", "Z"),
        "event": "gateway.healthcheck",
        "request_id": "9" * 32,
        "release": "a" * 40,
        "status": 200,
    }
    import json

    line = [str(second * 1_000_000_000), json.dumps(heartbeat)]
    client = Client(lambda _params: payload([line]))

    result = asyncio.run(
        collect_loki_bucket(
            "http://localhost:3100",
            "demo",
            start,
            start + timedelta(minutes=5),
            expected_release="a" * 40,
            client_factory=cast(Any, lambda **_kwargs: client),
        )
    )

    assert result.complete is True
    assert result.healthcheck_count == 1
    assert result.records == []


def test_loki_empty_query_without_heartbeat_is_unknown():
    start = datetime(2026, 12, 1, tzinfo=UTC)
    client = Client(lambda _params: payload([]))
    result = asyncio.run(
        collect_loki_bucket(
            "http://localhost:3100",
            "demo",
            start,
            start + timedelta(minutes=5),
            expected_release="a" * 40,
            client_factory=cast(Any, lambda **_kwargs: client),
        )
    )

    assert result.complete is False
    assert result.reason == "gateway_heartbeat_missing"


def test_loki_candidate_healthcheck_release_mismatch_is_incomplete():
    start = datetime(2026, 12, 1, tzinfo=UTC)
    wrong_release_entry = healthcheck_entry(int(start.timestamp()))
    wrong_release_entry[1] = wrong_release_entry[1].replace("a" * 40, "b" * 40)
    client = Client(lambda _params: payload([wrong_release_entry]))

    result = asyncio.run(
        collect_loki_bucket(
            "http://localhost:3100",
            "demo",
            start,
            start + timedelta(minutes=5),
            expected_release="a" * 40,
            client_factory=cast(Any, lambda **_kwargs: client),
        )
    )

    assert result.complete is False
    assert result.healthcheck_count == 1
    assert result.reason == "gateway_release_mismatch"
