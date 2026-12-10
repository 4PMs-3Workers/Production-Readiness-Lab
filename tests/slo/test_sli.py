from __future__ import annotations

from tools.slo.sli import GatewayRecord, summarize_records


def record(
    request_id: str,
    classification: str,
    duration: float,
    route: str = "/api/v1/appointments",
) -> GatewayRecord:
    return GatewayRecord(
        timestamp="2026-12-01T00:00:00Z",
        request_id=f"{request_id:0>32}",
        release="a" * 40,
        route=route,
        method="GET",
        status=200 if classification == "success" else 503,
        duration_seconds=duration,
        classification=classification,
    )


def test_slo_uses_gateway_classification_distinct_denominators_and_inclusive_500ms():
    records = [
        *(record(str(index), "success", 0.5) for index in range(190)),
        *(record(str(index), "success", 0.501) for index in range(190, 199)),
        record("199", "service_failure", 0.8),
        record("200", "excluded", 0.01),
    ]

    result = summarize_records(
        records,
        routes=("/api/v1/appointments",),
        minimum_availability_samples=200,
        minimum_fast_success_samples=199,
        minimum_requests_per_route=20,
        coverage_complete=True,
        coverage_reasons=(),
    )

    assert result["counts"] == {
        "success": 199,
        "service_failure": 1,
        "excluded": 1,
        "out_of_scope": 0,
        "unknown": 0,
    }
    assert result["sli"]["availability"] == {
        "numerator": 199,
        "denominator": 200,
        "target": 0.995,
        "ratio": 0.995,
        "verdict": "PASS",
    }
    assert result["sli"]["fast_success"] == {
        "numerator": 190,
        "denominator": 199,
        "target": 0.95,
        "ratio": 190 / 199,
        "verdict": "PASS",
    }


def test_unknown_records_and_missing_population_reconciliation_are_insufficient():
    records = [record(str(index), "success", 0.1) for index in range(100)]
    records.append(record("unknown", "unknown", 0.1))

    result = summarize_records(
        records,
        routes=("/api/v1/appointments",),
        minimum_availability_samples=20,
        minimum_fast_success_samples=20,
        minimum_requests_per_route=10,
        coverage_complete=False,
        coverage_reasons=("population_mismatch",),
    )

    assert result["counts"]["unknown"] == 1
    assert result["sli"]["availability"]["verdict"] == "INSUFFICIENT EVIDENCE"
    assert result["sli"]["fast_success"]["verdict"] == "INSUFFICIENT EVIDENCE"
    assert "population_mismatch" in result["coverage_reasons"]


def test_route_minimum_and_each_threshold_produce_separate_verdicts():
    records = [
        *(record(str(index), "success", 0.5 if index < 180 else 0.7) for index in range(199)),
        record("199", "service_failure", 0.7),
        *(record(f"other-{index}", "success", 0.7, "/api/v1/availability") for index in range(20)),
    ]
    result = summarize_records(
        records,
        routes=("/api/v1/appointments", "/api/v1/availability"),
        minimum_availability_samples=100,
        minimum_fast_success_samples=95,
        minimum_requests_per_route=10,
        coverage_complete=True,
        coverage_reasons=(),
    )

    assert result["sli"]["availability"]["verdict"] == "PASS"
    assert result["sli"]["fast_success"]["verdict"] == "FAIL"
    insufficient_route = summarize_records(
        records,
        routes=("/api/v1/appointments", "/api/v1/availability", "/api/v1/staff"),
        minimum_availability_samples=100,
        minimum_fast_success_samples=95,
        minimum_requests_per_route=10,
        coverage_complete=True,
        coverage_reasons=(),
    )
    assert insufficient_route["routes"]["/api/v1/staff"]["verdict"] == "INSUFFICIENT EVIDENCE"
    assert insufficient_route["sli"]["availability"]["verdict"] == "INSUFFICIENT EVIDENCE"


def test_gateway_record_validates_second_precision_identity_and_safe_route():
    raw = {
        "timestamp": "2026-12-01T07:00:00+07:00",
        "event": "gateway.request",
        "request_id": "1" * 32,
        "release": "a" * 40,
        "route": "/api/v1/appointments",
        "method": "GET",
        "status": 200,
        "duration_seconds": "0.500",
        "classification": "success",
    }
    row = GatewayRecord.from_mapping(raw, loki_timestamp_ns=1796083200000000000)

    assert row is not None
    assert row.timestamp == "2026-12-01T00:00:00Z"
    assert row.duration_seconds == 0.5
    assert row.classification == "success"

    for unsafe in (
        {**raw, "route": "/api/v1/appointments?student=private"},
        {**raw, "request_id": "not-an-id"},
        {**raw, "duration_seconds": "NaN"},
    ):
        try:
            GatewayRecord.from_mapping(unsafe, loki_timestamp_ns=1796083200000000000)
        except ValueError:
            pass
        else:
            raise AssertionError("unsafe or malformed gateway request was accepted")
