from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

from tools.slo.protocol import CampaignProtocol
from tools.slo.sli import GatewayRecord
from tools.slo.store import SloStore


def campaign() -> CampaignProtocol:
    start = datetime(2026, 12, 1, tzinfo=UTC)
    return CampaignProtocol(
        campaign_id="rc-2026-12",
        target_id="staging-eu",
        target_origin="https://staging.example.invalid",
        environment="demo",
        candidate_source_sha="a" * 40,
        artifact_identity_sha256="b" * 64,
        configuration_sha256="c" * 64,
        window_start=start,
        window_end=start + timedelta(hours=168),
        minimum_availability_samples=1,
        minimum_fast_success_samples=1,
        minimum_requests_per_route=1,
        probe_sample_max_gap_seconds=100_000,
        routes=("/api/v1/appointments",),
        target_stream_evidence_sha256="d" * 64,
        population_source_evidence_sha256="e" * 64,
        operator="operator",
        qa_reviewer="qa",
        sli_reviewer="maintainer",
        approved_at=start - timedelta(days=1),
        protocol_sha256="f" * 64,
    )


def gateway_line(request_id: str = "1" * 32, *, status: int = 200) -> dict[str, object]:
    return {
        "timestamp": "2026-12-01T00:00:00Z",
        "event": "gateway.request",
        "request_id": request_id,
        "release": "a" * 40,
        "route": "/api/v1/appointments",
        "method": "GET",
        "status": status,
        "duration_seconds": 0.5,
        "classification": "success" if status == 200 else "service_failure",
    }


def test_population_archive_reconciles_exact_records_and_reports_source_hash(tmp_path):
    protocol = campaign()
    store = SloStore(tmp_path / "state.sqlite3", protocol)
    event = GatewayRecord.from_mapping(
        gateway_line(), loki_timestamp_ns=int(protocol.window_start.timestamp()) * 1_000_000_000
    )
    assert event is not None
    scan = store.begin_scan(0, protocol.window_start + timedelta(minutes=5))
    store.finish_scan(scan, [event], raw_count=2, healthcheck_count=1)
    ledger = tmp_path / "gateway-archive.jsonl"
    encoded = (json.dumps(gateway_line(), sort_keys=True) + "\n").encode("utf-8")
    ledger.write_bytes(encoded)

    try:
        from tools.slo.ledger import compare_population_ledger

        result = compare_population_ledger(ledger, protocol, store)

        assert result.complete is True
        assert result.unique_requests == 1
        assert result.sha256
        assert result.reasons == ()
    finally:
        store.close()


def test_population_archive_mismatch_and_malformed_lines_remain_unknown(tmp_path):
    protocol = campaign()
    store = SloStore(tmp_path / "state.sqlite3", protocol)
    ledger = tmp_path / "gateway-archive.jsonl"
    ledger.write_bytes((json.dumps(gateway_line(status=503)) + "\nnot-json\n").encode("utf-8"))

    try:
        from tools.slo.ledger import compare_population_ledger

        result = compare_population_ledger(ledger, protocol, store)

        assert result.complete is False
        assert result.malformed_records == 1
        assert "request_missing_from_loki" in result.reasons
        assert "malformed_population_record" in result.reasons
    finally:
        store.close()


def test_population_archive_rejects_duplicate_json_keys(tmp_path):
    protocol = campaign()
    store = SloStore(tmp_path / "state.sqlite3", protocol)
    ledger = tmp_path / "gateway-archive.jsonl"
    ledger.write_text(
        '{"event":"gateway.request","event":"gateway.operations"}\n', encoding="utf-8"
    )

    try:
        from tools.slo.ledger import compare_population_ledger

        result = compare_population_ledger(ledger, protocol, store)
        assert result.complete is False
        assert result.malformed_records == 1
        assert "malformed_population_record" in result.reasons
    finally:
        store.close()


def probe_snapshot(
    at: datetime, *, health: str = "healthy", stale: bool = False
) -> dict[str, object]:
    return {
        "monitor_health": health,
        "probe_health": health,
        "probe_stale": stale,
        "delivery_health": "healthy",
        "last_delivery_outcome": "delivered",
        "checks": {},
        "timestamps": {"evaluation_at": at.isoformat().replace("+00:00", "Z")},
        "counters": {"probe_attempts": 1, "evaluations": 1, "delivery_attempts": 0},
        "pending_notifications": 0,
    }


def test_offhost_status_history_requires_continuous_fresh_observations(tmp_path):
    protocol = campaign()
    path = tmp_path / "probe-history.jsonl"
    snapshots = [
        probe_snapshot(protocol.window_start + timedelta(hours=hour)) for hour in range(0, 169, 24)
    ]
    path.write_text("".join(json.dumps(item) + "\n" for item in snapshots), encoding="utf-8")

    from tools.slo.probe import read_probe_history

    result = read_probe_history(path, protocol)

    assert result.complete is True
    assert result.snapshots == len(snapshots)
    assert result.degraded_snapshots == 0
    assert result.reasons == ()


def test_offhost_status_history_gap_or_stale_state_is_incomplete(tmp_path):
    protocol = campaign()
    path = tmp_path / "probe-history.jsonl"
    snapshots = [
        probe_snapshot(protocol.window_start, health="degraded", stale=True),
        probe_snapshot(protocol.window_end, health="healthy"),
    ]
    path.write_text("".join(json.dumps(item) + "\n" for item in snapshots), encoding="utf-8")

    from tools.slo.probe import read_probe_history

    result = read_probe_history(path, protocol)

    assert result.complete is False
    assert result.degraded_snapshots == 1
    assert "probe_history_gap" in result.reasons
    assert "probe_observation_unknown" in result.reasons


def test_probe_history_malformed_nested_fields_and_duplicate_keys_stay_unknown(tmp_path):
    protocol = campaign()
    path = tmp_path / "probe-history.jsonl"
    path.write_text(
        '{"timestamps":"invalid","timestamps":{},"probe_health":"healthy",'
        '"delivery_health":"healthy","probe_stale":false}\n',
        encoding="utf-8",
    )

    from tools.slo.probe import read_probe_history

    result = read_probe_history(path, protocol)

    assert result.complete is False
    assert "malformed_probe_history_record" in result.reasons
