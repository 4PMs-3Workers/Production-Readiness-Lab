from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import cast

import pytest
from tools.slo.protocol import CampaignProtocol, ProtocolError, load_protocol


def protocol_payload() -> dict[str, object]:
    start = datetime(2026, 12, 1, tzinfo=UTC)
    return {
        "schema_version": 1,
        "campaign_id": "rc-2026-12",
        "target_id": "staging-eu",
        "target_origin": "https://staging.example.invalid",
        "environment": "demo",
        "candidate_source_sha": "a" * 40,
        "artifact_identity_sha256": "b" * 64,
        "configuration_sha256": "c" * 64,
        "window_start": start.isoformat().replace("+00:00", "Z"),
        "window_end": (start + timedelta(hours=168)).isoformat().replace("+00:00", "Z"),
        "minimum_samples": {"availability": 100, "fast_success": 100},
        "minimum_requests_per_route": 20,
        "probe_sample_max_gap_seconds": 90,
        "routes": ["/api/v1/appointments", "/api/v1/availability"],
        "target_stream_isolation": {
            "method": "dedicated_loki_instance",
            "evidence_sha256": "d" * 64,
        },
        "population_accounting": {
            "method": "independent_gateway_log_archive",
            "evidence_sha256": "e" * 64,
        },
        "approvals": {
            "operator": "operator",
            "qa_reviewer": "qa",
            "sli_reviewer": "maintainer",
            "approved_at": "2026-11-30T00:00:00Z",
        },
    }


def test_load_protocol_accepts_approved_exact_168_hour_window(tmp_path):
    import json

    path = tmp_path / "campaign.json"
    path.write_text(json.dumps(protocol_payload()), encoding="utf-8")

    result = load_protocol(path)

    assert isinstance(result, CampaignProtocol)
    assert result.window_seconds == 604800
    assert result.bucket_count == 2016


@pytest.mark.parametrize(
    "change",
    [
        {"window_end": "2026-12-08T00:00:01Z"},
        {"window_start": "2026-12-01T00:00:01Z"},
        {"candidate_source_sha": "not-a-source-sha"},
        {"minimum_samples": {"availability": 0, "fast_success": 100}},
        {"target_stream_isolation": {"method": "same-host-probe", "evidence_sha256": "d" * 64}},
    ],
)
def test_load_protocol_rejects_unsafe_or_ambiguous_campaign(change, tmp_path):
    import json

    payload = protocol_payload()
    payload.update(change)
    path = tmp_path / "campaign.json"
    path.write_text(json.dumps(payload), encoding="utf-8")

    with pytest.raises(ProtocolError):
        load_protocol(path)


def test_load_protocol_rejects_multiline_or_control_character_approval_names(tmp_path):
    import json

    payload = protocol_payload()
    approvals = cast(dict[str, object], payload["approvals"])
    approvals["operator"] = "operator\nforged-reviewer"
    path = tmp_path / "campaign.json"
    path.write_text(json.dumps(payload), encoding="utf-8")

    with pytest.raises(ProtocolError):
        load_protocol(path)
