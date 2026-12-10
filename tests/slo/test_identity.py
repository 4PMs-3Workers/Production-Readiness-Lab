from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any, cast

import httpx
from tools.deploy.evidence import create_target_attestation, create_v2, validate
from tools.slo.protocol import CampaignProtocol
from tools.slo.target import verify_candidate_attestation


def manifest(updated_at: str | None = None):
    value = create_v2(
        "a" * 40,
        "https",
        False,
        "e" * 64,
        "evidence",
        "passed",
        {
            name: {"id": "sha256:" + digest * 64, "digests": []}
            for name, digest in (("api", "a"), ("frontend", "b"), ("worker", "c"), ("gateway", "d"))
        },
        deployment_state="active",
        target_origin="https://staging.example.invalid",
    )
    if updated_at:
        value["updated_at"] = updated_at
        return validate(value)
    return value


def protocol(attestation_sha: str) -> CampaignProtocol:
    start = datetime(2026, 12, 1, tzinfo=UTC)
    return CampaignProtocol(
        campaign_id="rc-2026-12",
        target_id="staging-eu",
        target_origin="https://staging.example.invalid",
        environment="demo",
        candidate_source_sha="a" * 40,
        artifact_identity_sha256=attestation_sha,
        configuration_sha256="e" * 64,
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


class Client:
    def __init__(self, payload, *, request_id="2" * 32, status_code=200):
        self.payload = payload
        self.request_id = request_id
        self.status_code = status_code
        self.url = None

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return None

    async def get(self, url):
        self.url = url
        return httpx.Response(
            self.status_code,
            json=self.payload,
            headers=(
                {
                    "X-Request-ID": self.request_id,
                    "Cache-Control": "no-store",
                }
                if self.request_id
                else {"Cache-Control": "no-store"}
            ),
        )


def test_candidate_attestation_must_match_source_configuration_and_artifact_identity():
    attestation = create_target_attestation(manifest())
    config = protocol(attestation["attestation_sha256"])
    client = Client(attestation)

    result = asyncio.run(
        verify_candidate_attestation(
            config,
            client_factory=cast(Any, lambda **_kwargs: client),
            checked_at=datetime.now(UTC),
        )
    )

    assert result.complete is True
    assert result.attestation_sha256 == attestation["attestation_sha256"]
    assert client.url == "https://staging.example.invalid/health/artifacts"


def test_candidate_attestation_mismatch_is_refused_but_old_deployment_time_is_valid():
    attestation = create_target_attestation(manifest())
    config = protocol("f" * 64)
    mismatch = asyncio.run(
        verify_candidate_attestation(
            config,
            client_factory=cast(Any, lambda **_kwargs: Client(attestation)),
            checked_at=datetime.now(UTC),
        )
    )
    assert mismatch.complete is False
    assert mismatch.reason == "candidate_identity_mismatch"

    old_attestation = create_target_attestation(
        manifest((datetime.now(UTC) - timedelta(hours=1)).isoformat().replace("+00:00", "Z"))
    )
    old_deployment = asyncio.run(
        verify_candidate_attestation(
            protocol(old_attestation["attestation_sha256"]),
            client_factory=cast(Any, lambda **_kwargs: Client(old_attestation)),
            checked_at=datetime.now(UTC),
        )
    )
    assert old_deployment.complete is True


def test_candidate_attestation_with_future_deployment_time_is_refused():
    future_attestation = create_target_attestation(
        manifest((datetime.now(UTC) + timedelta(hours=1)).isoformat().replace("+00:00", "Z"))
    )
    result = asyncio.run(
        verify_candidate_attestation(
            protocol(future_attestation["attestation_sha256"]),
            client_factory=cast(Any, lambda **_kwargs: Client(future_attestation)),
            checked_at=datetime.now(UTC),
        )
    )
    assert result.complete is False
    assert result.reason == "target_attestation_timestamp_future"


def test_candidate_attestation_requires_no_store_cache_policy():
    attestation = create_target_attestation(manifest())

    class CachedClient(Client):
        async def get(self, url):
            self.url = url
            return httpx.Response(
                self.status_code,
                json=self.payload,
                headers={"X-Request-ID": self.request_id, "Cache-Control": "private"},
            )

    result = asyncio.run(
        verify_candidate_attestation(
            protocol(attestation["attestation_sha256"]),
            client_factory=cast(Any, lambda **_kwargs: CachedClient(attestation)),
            checked_at=datetime.now(UTC),
        )
    )
    assert result.complete is False
    assert result.reason == "target_cache_policy_missing"


def test_candidate_attestation_requires_request_id_and_follows_no_redirects():
    attestation = create_target_attestation(manifest())
    config = protocol(attestation["attestation_sha256"])
    client = Client(attestation, request_id="")
    client_options = {}

    def client_factory(**kwargs):
        client_options.update(kwargs)
        return client

    result = asyncio.run(
        verify_candidate_attestation(
            config,
            client_factory=cast(Any, client_factory),
            checked_at=datetime.now(UTC),
        )
    )

    assert result.complete is False
    assert result.reason == "target_request_id_missing"
    assert client_options["follow_redirects"] is False
