from __future__ import annotations

import os
import stat
from datetime import UTC, datetime, timedelta

import pytest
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
        minimum_availability_samples=100,
        minimum_fast_success_samples=100,
        minimum_requests_per_route=20,
        probe_sample_max_gap_seconds=90,
        routes=("/api/v1/appointments",),
        target_stream_evidence_sha256="d" * 64,
        population_source_evidence_sha256="e" * 64,
        operator="operator",
        qa_reviewer="qa",
        sli_reviewer="maintainer",
        approved_at=start - timedelta(days=1),
        protocol_sha256="f" * 64,
    )


def event(request_id: str, release: str = "a" * 40) -> GatewayRecord:
    return GatewayRecord(
        timestamp="2026-12-01T00:00:00Z",
        request_id=request_id,
        release=release,
        route="/api/v1/appointments",
        method="GET",
        status=200,
        duration_seconds=0.2,
        classification="success",
    )


def test_store_deduplicates_replayed_scans_and_keeps_the_event_once(tmp_path):
    store = SloStore(tmp_path / "campaign.sqlite3", campaign())
    try:
        first = store.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        store.finish_scan(first, [event("1" * 32)], raw_count=2, healthcheck_count=1)
        replay = store.begin_scan(0, datetime(2026, 12, 1, 0, 10, tzinfo=UTC))
        store.finish_scan(replay, [event("1" * 32)], raw_count=2, healthcheck_count=1)

        assert len(store.records()) == 1
        assert store.bucket_states()[0]["retrieval_complete"] is True
        assert len(store.scan_attempts()) == 2
        assert store.scan_attempts()[1]["replayed_records"] == 1
    finally:
        store.close()


def test_exact_duplicate_in_one_scan_is_deduplicated_and_counted_as_replay(tmp_path):
    store = SloStore(tmp_path / "campaign.sqlite3", campaign())
    try:
        scan = store.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        store.finish_scan(
            scan,
            [event("1" * 32), event("1" * 32)],
            raw_count=3,
            healthcheck_count=1,
        )

        assert len(store.records()) == 1
        assert store.bucket_states()[0]["retrieval_complete"] is True
        assert store.scan_attempts()[0]["replayed_records"] == 1
    finally:
        store.close()


def test_malformed_gateway_line_count_is_preserved_in_attempt_history(tmp_path):
    store = SloStore(tmp_path / "campaign.sqlite3", campaign())
    try:
        scan = store.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        store.finish_scan(scan, [], raw_count=3, malformed_count=2, healthcheck_count=1)

        attempt = store.scan_attempts()[0]
        assert attempt["malformed_count"] == 2
        assert attempt["reason"] == "malformed_gateway_records"
    finally:
        store.close()


def test_empty_bucket_without_gateway_heartbeat_remains_unknown(tmp_path):
    store = SloStore(tmp_path / "campaign.sqlite3", campaign())
    try:
        scan = store.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        store.finish_scan(scan, [], raw_count=0)

        state = store.bucket_states()[0]
        assert state["retrieval_complete"] is False
        assert state["reason"] == "gateway_heartbeat_missing"
    finally:
        store.close()


def test_store_state_and_identity_survive_a_fresh_runtime(tmp_path):
    path = tmp_path / "campaign.sqlite3"
    protocol = campaign()
    store = SloStore(path, protocol)
    scan = store.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
    store.finish_scan(scan, [event("1" * 32)], raw_count=2, healthcheck_count=1)
    store.record_attestation(
        checked_at=datetime(2026, 12, 1, tzinfo=UTC),
        complete=True,
        attestation_sha256=protocol.artifact_identity_sha256,
        updated_at="2026-12-01T00:00:00Z",
        reason=None,
    )
    store.close()

    resumed = SloStore(path, protocol)
    try:
        assert len(resumed.records()) == 1
        assert resumed.bucket_states()[0]["retrieval_complete"] is True
        assert resumed.attestation_checks()[0]["status"] == "complete"
    finally:
        resumed.close()


def test_store_rejects_a_record_changed_without_its_fingerprint(tmp_path):
    store = SloStore(tmp_path / "campaign.sqlite3", campaign())
    try:
        scan = store.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        store.finish_scan(
            scan,
            [event("1" * 32)],
            raw_count=2,
            healthcheck_count=1,
        )
        store.connection.execute(
            "UPDATE events SET record_json=replace(record_json, 'appointments', 'staff')"
        )

        try:
            store.records()
        except ValueError as exc:
            assert str(exc) == "stored_gateway_record_fingerprint_mismatch"
        else:
            raise AssertionError("modified private event must fail its fingerprint check")
    finally:
        store.close()


def test_store_preserves_conflicts_and_failed_attempts_as_incomplete(tmp_path):
    store = SloStore(tmp_path / "campaign.sqlite3", campaign())
    try:
        first = store.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        store.finish_scan(first, [event("1" * 32)], raw_count=2, healthcheck_count=1)
        conflict = store.begin_scan(0, datetime(2026, 12, 1, 0, 10, tzinfo=UTC))
        store.finish_scan(
            conflict,
            [event("1" * 32, "b" * 40)],
            raw_count=2,
            healthcheck_count=1,
        )
        failed = store.begin_scan(1, datetime(2026, 12, 1, 0, 15, tzinfo=UTC))
        store.fail_scan(failed, "loki_query_failed")

        assert store.conflict_count() == 1
        assert store.bucket_states()[0]["retrieval_complete"] is False
        assert store.bucket_states()[1]["reason"] == "loki_query_failed"
        assert [row["status"] for row in store.scan_attempts()] == [
            "complete",
            "incomplete",
            "incomplete",
        ]
    finally:
        store.close()


def test_late_older_success_does_not_replace_newer_failed_scan(tmp_path):
    path = tmp_path / "campaign.sqlite3"
    protocol = campaign()
    older = SloStore(path, protocol)
    newer = SloStore(path, protocol)
    try:
        older_scan = older.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        newer_scan = newer.begin_scan(0, datetime(2026, 12, 1, 0, 10, tzinfo=UTC))
        newer.fail_scan(newer_scan, "loki_query_failed")

        older_complete = older.finish_scan(older_scan, [], raw_count=1, healthcheck_count=1)

        state = older.bucket_states()[0]
        assert state["latest_scan_id"] == newer_scan
        assert state["retrieval_complete"] is False
        assert state["reason"] == "loki_query_failed"
        assert older_complete is False
        assert [row["status"] for row in older.scan_attempts()] == ["complete", "incomplete"]
    finally:
        older.close()
        newer.close()


def test_late_older_failure_does_not_replace_newer_complete_scan(tmp_path):
    path = tmp_path / "campaign.sqlite3"
    protocol = campaign()
    older = SloStore(path, protocol)
    newer = SloStore(path, protocol)
    try:
        older_scan = older.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        newer_scan = newer.begin_scan(0, datetime(2026, 12, 1, 0, 10, tzinfo=UTC))
        assert newer.finish_scan(newer_scan, [], raw_count=1, healthcheck_count=1) is True

        older.fail_scan(older_scan, "older_loki_query_failed")

        state = older.bucket_states()[0]
        assert state["latest_scan_id"] == newer_scan
        assert state["retrieval_complete"] is True
        assert state["reason"] is None
        assert [row["status"] for row in older.scan_attempts()] == ["incomplete", "complete"]
    finally:
        older.close()
        newer.close()


def test_late_conflicting_scan_keeps_conflict_history_without_replacing_latest_state(tmp_path):
    path = tmp_path / "campaign.sqlite3"
    protocol = campaign()
    older = SloStore(path, protocol)
    newer = SloStore(path, protocol)
    try:
        older_scan = older.begin_scan(0, datetime(2026, 12, 1, 0, 5, tzinfo=UTC))
        newer_scan = newer.begin_scan(0, datetime(2026, 12, 1, 0, 10, tzinfo=UTC))
        newer.finish_scan(newer_scan, [event("1" * 32)], raw_count=2, healthcheck_count=1)
        conflicting = GatewayRecord(
            timestamp="2026-12-01T00:00:00Z",
            request_id="1" * 32,
            release="a" * 40,
            route="/api/v1/appointments",
            method="GET",
            status=503,
            duration_seconds=0.2,
            classification="service_failure",
        )

        older.finish_scan(older_scan, [conflicting], raw_count=2, healthcheck_count=1)

        state = older.bucket_states()[0]
        assert state["latest_scan_id"] == newer_scan
        assert state["retrieval_complete"] is True
        assert older.conflict_count() == 1
        assert [row["status"] for row in older.scan_attempts()] == ["incomplete", "complete"]
    finally:
        older.close()
        newer.close()


@pytest.mark.skipif(os.name != "posix", reason="POSIX directory mode bits are required")
def test_store_creates_missing_parent_with_private_permissions(tmp_path):
    parent = tmp_path / "new-private-campaign"
    store = SloStore(parent / "campaign.sqlite3", campaign())
    try:
        assert stat.S_IMODE(parent.stat().st_mode) & 0o077 == 0
    finally:
        store.close()


@pytest.mark.skipif(os.name != "posix", reason="POSIX directory mode bits are required")
def test_store_refuses_shared_parent_without_changing_permissions(tmp_path):
    parent = tmp_path / "shared-campaign"
    parent.mkdir(mode=0o700)
    path = parent / "campaign.sqlite3"
    store = SloStore(path, campaign())
    store.close()
    sibling = parent / "unrelated.txt"
    sibling.write_text("preserve me", encoding="utf-8")
    parent.chmod(0o750)

    reopened = None
    error = None
    try:
        reopened = SloStore(path, campaign())
    except ValueError as exc:
        error = exc
    finally:
        if reopened is not None:
            reopened.close()

    assert stat.S_IMODE(parent.stat().st_mode) == 0o750
    assert sibling.read_text(encoding="utf-8") == "preserve me"
    assert error is not None
    assert str(error) == "state_directory_must_be_private"
