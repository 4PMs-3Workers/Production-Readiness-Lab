from __future__ import annotations

import asyncio
import json
import os
import stat
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from typing import cast

import pytest
from tools.slo.cli import (
    collect_campaign,
    main,
    save_collection_snapshot,
    select_bucket_indexes,
    validate_private_path,
)
from tools.slo.loki import LokiBucket
from tools.slo.protocol import BUCKET_SECONDS, CampaignProtocol
from tools.slo.sli import GatewayRecord
from tools.slo.store import SloStore
from tools.slo.target import CandidateIdentity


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


def test_collector_scans_only_closed_buckets_and_rescans_latest_closed_bucket():
    protocol = campaign()
    states = [
        {"bucket_index": 0, "retrieval_complete": True},
        {"bucket_index": 1, "retrieval_complete": True},
    ]
    now = protocol.window_start + timedelta(seconds=2 * BUCKET_SECONDS + 1)

    assert select_bucket_indexes(protocol, states, now=now) == [1]
    assert select_bucket_indexes(protocol, states, now=now, rescan=True) == [0, 1]
    assert select_bucket_indexes(protocol, states, now=protocol.window_start) == []


def test_retention_boundary_refuses_old_incomplete_bucket_without_querying_it():
    protocol = campaign()
    now = protocol.window_end
    states = [
        {"bucket_index": index, "retrieval_complete": index != 0}
        for index in range(protocol.bucket_count)
    ]
    assert select_bucket_indexes(protocol, states, now=now) == [0, protocol.bucket_count - 1]

    class FakeStore:
        def __init__(self):
            self.states = states
            self.failures = []

        def bucket_states(self):
            return self.states

        def record_attestation(self, **_kwargs):
            return None

        def begin_scan(self, bucket_index, _timestamp):
            self.current_bucket = bucket_index
            return bucket_index

        def fail_scan(self, _scan_id, reason, **_kwargs):
            self.failures.append((self.current_bucket, reason))

        def finish_scan(self, _scan_id, *_args, **_kwargs):
            return True

    store = FakeStore()
    queried = []

    async def verify(_protocol, *, checked_at):
        from tools.slo.target import CandidateIdentity

        return CandidateIdentity(True, checked_at, "b" * 64, checked_at.isoformat(), None)

    async def collect(_url, _environment, start, _end, **_kwargs):
        queried.append(start)
        return LokiBucket([], 1, True, 0, None, healthcheck_count=1)

    result = asyncio.run(
        collect_campaign(
            protocol,
            cast(SloStore, store),
            "https://loki.example.invalid",
            now=now,
            verify_identity=verify,
            bucket_collector=collect,
        )
    )

    assert store.failures == [(0, "loki_retention_window_expired")]
    assert queried == [protocol.window_end - timedelta(seconds=BUCKET_SECONDS)]
    assert result["retention_limited"] == 1
    assert result["complete"] == 1


def test_private_state_and_source_evidence_must_stay_outside_checkout(tmp_path):
    checkout = tmp_path / "checkout"
    checkout.mkdir()

    try:
        validate_private_path(checkout / "state.sqlite3", checkout)
    except ValueError as exc:
        assert str(exc) == "private_campaign_evidence_must_be_outside_checkout"
    else:
        raise AssertionError("checkout-local state must be rejected")

    validate_private_path(tmp_path / "private" / "state.sqlite3", checkout)

    other_checkout = tmp_path / "another-repository"
    (other_checkout / ".git").mkdir(parents=True)
    try:
        validate_private_path(other_checkout / "state.sqlite3", checkout)
    except ValueError as exc:
        assert str(exc) == "private_campaign_evidence_must_be_outside_checkout"
    else:
        raise AssertionError("evidence inside any Git checkout must be rejected")


def test_validate_subcommand_is_offline(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("tools.slo.cli.load_protocol", lambda _path: campaign())

    status = main(["validate", "--protocol", str(tmp_path / "approved-protocol.json")])

    assert status == 0
    output = json.loads(capsys.readouterr().out)
    assert output["status"] == "valid"
    assert output["buckets"] == 2016


def test_failed_candidate_identity_is_saved_and_loki_is_not_queried(tmp_path):
    protocol = campaign()
    store = SloStore(tmp_path / "state.sqlite3", protocol)
    loki_calls = []

    async def reject_identity(_protocol, *, checked_at):
        from tools.slo.target import CandidateIdentity

        return CandidateIdentity(False, checked_at, None, None, "candidate_identity_mismatch")

    async def should_not_query(*_args, **_kwargs):
        loki_calls.append(True)
        raise AssertionError("Loki must not be queried after identity refusal")

    try:
        result = asyncio.run(
            collect_campaign(
                protocol,
                store,
                "https://loki.example.invalid",
                now=protocol.window_start + timedelta(minutes=10),
                verify_identity=reject_identity,
                bucket_collector=should_not_query,
            )
        )

        assert result["status"] == "refused"
        assert result["reason"] == "candidate_identity_mismatch"
        assert store.attestation_checks()[0]["status"] == "incomplete"
        assert loki_calls == []
    finally:
        store.close()


@pytest.mark.parametrize(
    ("release", "exit_code", "status", "complete", "reason"),
    [
        ("b" * 40, 2, "partial", 0, "gateway_release_mismatch"),
        ("a" * 40, 0, "collected", 1, None),
    ],
)
def test_collect_exit_code_matches_committed_scan(
    tmp_path, monkeypatch, capsys, release, exit_code, status, complete, reason
):
    protocol = campaign()
    state = tmp_path / "journal.sqlite3"
    now = protocol.window_start + timedelta(minutes=5)

    async def identity(protocol, *, checked_at):
        return CandidateIdentity(True, checked_at, protocol.artifact_identity_sha256, None, None)

    async def bucket(_url, _environment, start, _end, **kwargs):
        assert kwargs["expected_release"] == protocol.candidate_source_sha
        record = GatewayRecord(
            timestamp=start.isoformat().replace("+00:00", "Z"),
            request_id="1" * 32,
            release=release,
            route=protocol.routes[0],
            method="GET",
            status=200,
            duration_seconds=0.1,
            classification="success",
        )
        return LokiBucket([record], 2, True, 0, None, healthcheck_count=1)

    monkeypatch.setenv("PRL_SLO_LOKI_URL", "https://example.invalid")
    monkeypatch.setattr("tools.slo.cli.load_protocol", lambda _path: protocol)
    monkeypatch.setattr(
        "tools.slo.cli.collect_campaign",
        partial(collect_campaign, now=now, verify_identity=identity, bucket_collector=bucket),
    )
    result = main(
        [
            "collect",
            "--protocol",
            str(tmp_path / "protocol.json"),
            "--state",
            str(state),
            "--snapshot-dir",
            str(tmp_path / "snapshots"),
        ]
    )
    output = json.loads(capsys.readouterr().out)
    snapshot = json.loads(Path(output["snapshot"]).read_text(encoding="utf-8"))
    store = SloStore(state, protocol)
    try:
        assert store.bucket_states()[0]["retrieval_complete"] is bool(complete)
        assert store.scan_attempts()[0]["reason"] == reason
    finally:
        store.close()
    assert result == exit_code
    assert output["status"] == snapshot["result"]["status"] == status
    assert output["complete"] == snapshot["result"]["complete"] == complete


def test_collection_snapshot_keeps_bucket_aggregates_without_request_ids(tmp_path):
    protocol = campaign()
    store = SloStore(tmp_path / "state.sqlite3", protocol)
    request_id = "9" * 32
    row = GatewayRecord(
        timestamp="2026-12-01T00:00:00Z",
        request_id=request_id,
        release=protocol.candidate_source_sha,
        route="/api/v1/appointments",
        method="GET",
        status=200,
        duration_seconds=0.2,
        classification="success",
    )
    scan = store.begin_scan(0, protocol.window_start + timedelta(minutes=5))
    store.finish_scan(scan, [row], raw_count=2, healthcheck_count=1)

    try:
        snapshot = save_collection_snapshot(
            protocol,
            store,
            {"status": "collected", "attempted": 1, "complete": 1},
            tmp_path / "snapshots",
            generated_at=protocol.window_start + timedelta(minutes=6),
        )
        second_snapshot = save_collection_snapshot(
            protocol,
            store,
            {"status": "collected", "attempted": 1, "complete": 1},
            tmp_path / "snapshots",
            generated_at=protocol.window_start + timedelta(minutes=6),
        )
    finally:
        store.close()

    payload = json.loads(snapshot.read_text(encoding="utf-8"))
    assert second_snapshot != snapshot
    encoded = json.dumps(payload)
    assert payload["bucket_aggregates"][0]["counts"]["success"] == 1
    assert payload["bucket_aggregates"][0]["retrieval_complete"] is True
    assert payload["bucket_aggregates_sha256"]
    assert request_id not in encoded
    assert "request_id" not in encoded


@pytest.mark.skipif(os.name != "posix", reason="POSIX directory mode bits are required")
def test_report_refuses_shared_state_parent_without_changing_permissions(
    tmp_path, monkeypatch, capsys
):
    protocol = campaign()
    parent = tmp_path / "shared-campaign"
    parent.mkdir(mode=0o700)
    state = parent / "state.sqlite3"
    store = SloStore(state, protocol)
    store.close()
    parent.chmod(0o750)

    monkeypatch.setattr("tools.slo.cli.validate_private_path", lambda path, _checkout: path)
    monkeypatch.setattr("tools.slo.cli.load_protocol", lambda _path: protocol)
    status = main(
        [
            "report",
            "--protocol",
            str(tmp_path / "protocol.json"),
            "--state",
            str(state),
            "--population-ledger",
            str(tmp_path / "population.jsonl"),
            "--probe-history",
            str(tmp_path / "probe.jsonl"),
            "--output-dir",
            str(tmp_path / "reports"),
        ]
    )
    captured = capsys.readouterr()

    assert status == 2
    assert "state_directory_must_be_private" in captured.err
    assert stat.S_IMODE(parent.stat().st_mode) == 0o750
    assert not (tmp_path / "reports").exists()
