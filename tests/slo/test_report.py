from __future__ import annotations

import copy
import hashlib
import json
from datetime import UTC, datetime, timedelta

import pytest
from tools.slo.ledger import PopulationLedgerResult
from tools.slo.probe import ProbeHistory
from tools.slo.protocol import BUCKET_SECONDS, CampaignProtocol
from tools.slo.report import build_report, verify_report, verify_report_data, write_report
from tools.slo.sli import GatewayRecord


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
        minimum_availability_samples=2,
        minimum_fast_success_samples=2,
        minimum_requests_per_route=2,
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


def evidence(complete: bool = True) -> tuple[PopulationLedgerResult, ProbeHistory]:
    return (
        PopulationLedgerResult(
            complete,
            "1" * 64,
            2,
            2,
            0,
            0,
            0,
            0,
            0,
            () if complete else ("request_missing_from_loki",),
        ),
        ProbeHistory(
            complete, "2" * 64, 2, 2, 0, 0, 90, (), () if complete else ("probe_history_gap",)
        ),
    )


def bucket_states(protocol: CampaignProtocol) -> list[dict[str, object]]:
    return [
        {
            "bucket_index": index,
            "start_at": (protocol.window_start + timedelta(seconds=index * BUCKET_SECONDS))
            .isoformat()
            .replace("+00:00", "Z"),
            "end_at": (protocol.window_start + timedelta(seconds=(index + 1) * BUCKET_SECONDS))
            .isoformat()
            .replace("+00:00", "Z"),
            "retrieval_complete": True,
            "reason": None,
            "raw_count": 0,
            "healthcheck_count": 1,
        }
        for index in range(protocol.bucket_count)
    ]


def record(
    request_id: str, *, duration: float = 0.5, classification: str = "success"
) -> GatewayRecord:
    return GatewayRecord(
        timestamp="2026-12-01T00:00:00Z",
        request_id=request_id,
        release="a" * 40,
        route="/api/v1/appointments",
        method="GET",
        status=200 if classification == "success" else 503,
        duration_seconds=duration,
        classification=classification,
    )


def build(protocol: CampaignProtocol, *, complete: bool = True):
    population, probe = evidence(complete)
    checks = [
        {
            "checked_at": "2026-12-08T00:00:00Z",
            "status": "complete",
            "reason": None,
            "attestation_sha256": protocol.artifact_identity_sha256,
            "updated_at": "2026-12-08T00:00:00Z",
        }
    ]
    return build_report(
        protocol,
        records=[record("1" * 32), record("2" * 32, duration=0.501)],
        bucket_states=bucket_states(protocol),
        scan_attempts=[],
        attestation_checks=checks,
        population=population,
        probe=probe,
        generated_at=protocol.window_end + timedelta(minutes=1),
    )


def test_report_aggregates_integer_counts_and_keeps_sli_statuses_separate():
    report = build(campaign())

    assert report["coverage"]["complete"] is True
    assert report["collection"]["buckets_complete"] == 2016
    assert report["aggregate"]["counts"]["success"] == 2
    assert report["aggregate"]["counts"]["fast_success"] == 1
    assert report["aggregate"]["sli"]["availability"]["verdict"] == "PASS"
    assert report["aggregate"]["sli"]["fast_success"]["verdict"] == "FAIL"
    assert "request_id" not in json.dumps(report)
    verify_report_data(report)


def test_incomplete_bucket_or_independent_evidence_forces_insufficient():
    protocol = campaign()
    report = build(protocol, complete=False)
    report["buckets"][10]["retrieval_complete"] = False
    report["buckets"][10]["retrieval_reason"] = "loki_query_failed"
    report["collection"]["buckets_complete"] -= 1
    report["buckets_sha256"] = hashlib.sha256(
        json.dumps(
            report["buckets"], sort_keys=True, separators=(",", ":"), allow_nan=False
        ).encode()
    ).hexdigest()

    assert report["coverage"]["complete"] is False
    assert report["aggregate"]["sli"]["availability"]["verdict"] == "INSUFFICIENT EVIDENCE"
    assert report["aggregate"]["sli"]["fast_success"]["verdict"] == "INSUFFICIENT EVIDENCE"
    verify_report_data(report)


def test_offline_verifier_rejects_tampered_bucket_counts_and_hash():
    report = build(campaign())
    changed = copy.deepcopy(report)
    changed["buckets"][0]["counts"]["success"] += 1

    with pytest.raises(ValueError, match="bucket_hash_mismatch|aggregate_counts_mismatch"):
        verify_report_data(changed)


def test_report_writes_json_and_markdown_without_private_target_details(tmp_path):
    report = build(campaign())
    json_path = tmp_path / "campaign.json"
    markdown_path = tmp_path / "campaign.md"

    write_report(report, json_path, markdown_path)

    verified = verify_report(json_path)
    markdown = markdown_path.read_text(encoding="utf-8")
    assert verified["buckets_sha256"] == report["buckets_sha256"]
    assert "staging.example.invalid" not in json_path.read_text(encoding="utf-8")
    assert "staging.example.invalid" not in markdown
    assert "INSUFFICIENT" not in markdown
    with pytest.raises(FileExistsError, match="report_output_already_exists"):
        write_report(report, json_path, markdown_path)
