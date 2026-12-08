"""Real MySQL coverage for midnight event instants and old receipt refusal."""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from tests.backend.integration.test_demo_seed import snapshot

from app.demo import scenario_loader
from app.demo.data import SeedError
from app.demo.scenario_loader import RECEIPT_ID, load_scenarios
from app.demo.scenario_rows import scenario_id
from app.models import Appointment, AuditEvent, ChangeProposal, ServiceSetting

pytestmark = pytest.mark.mysql


@pytest.mark.parametrize("zone", ["Asia/Ho_Chi_Minh", "UTC", "America/New_York"])
@pytest.mark.parametrize("offset", [-2, -1, 0], ids=["last-two-us", "last-us", "midnight"])
async def test_midnight_initialization_and_replay_keep_valid_persisted_times(
    scenario_env, monkeypatch, zone, offset
):
    engine, _, target = scenario_env
    anchor = (
        datetime(2026, 12, 8, tzinfo=ZoneInfo(zone)) + timedelta(microseconds=offset)
    ).astimezone(UTC)

    async def at_boundary(db):
        return anchor

    monkeypatch.setattr(scenario_loader, "utc_now", at_boundary)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory.begin() as db:
        setting = await db.get(ServiceSetting, 1)
        assert setting is not None
        setting.timezone = zone
    report = await load_scenarios(engine, target)
    assert report["anchor"] == anchor.isoformat() and report["replayed"] is False
    async with factory() as db:
        proposals = (await db.scalars(select(ChangeProposal))).all()
        assert len(proposals) == 9
        for proposal in proposals:
            assert proposal.created_at < proposal.expires_at
            if proposal.status == "PENDING":
                assert proposal.created_at == anchor and proposal.resolved_at is None
            else:
                assert proposal.resolved_at is not None
                if proposal.status == "EXPIRED":
                    assert proposal.resolved_at >= proposal.expires_at
                else:
                    assert proposal.created_at <= proposal.resolved_at < proposal.expires_at
        replacement_id = scenario_id("appointment", "pending-replacement")
        replacement = await db.get(Appointment, replacement_id)
        assert replacement is not None and replacement.proposal_version == 2
        assert replacement.created_at == replacement.updated_at == anchor
        versions = sorted(
            (p for p in proposals if p.appointment_id == replacement_id),
            key=lambda p: p.created_version or 0,
        )
        assert [p.created_version for p in versions] == [1, 2]
        assert [p.status for p in versions] == ["SUPERSEDED", "PENDING"]
        assert versions[0].created_at == versions[0].resolved_at == versions[1].created_at
    before_replay = await snapshot(engine)
    assert await load_scenarios(engine, target) == {**report, "replayed": True}
    assert await snapshot(engine) == before_replay


async def test_published_receipt_plan_is_refused_without_rewriting_rows(scenario_env, monkeypatch):
    engine, _, target = scenario_env
    # Keep the original published artifact: this is a real pre-fix plan identity,
    # checked on its original business date so refusal is not caused by anchor age.
    published = json.loads(
        (Path(__file__).resolve().parents[3] / "docs/evidence/issue-122/receipt.json").read_text(
            encoding="utf-8"
        )
    )
    anchor = datetime.fromisoformat(published["anchor"])

    async def original_date(db):
        return anchor

    monkeypatch.setattr(scenario_loader, "utc_now", original_date)
    current = await load_scenarios(engine, target)
    identity_keys = ("version", "anchor", "manifest_sha256", "configuration_sha256")
    assert all(current[key] == published[key] for key in identity_keys)
    assert current["plan_sha256"] != published["plan_sha256"]
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory.begin() as db:
        receipt = await db.get(AuditEvent, RECEIPT_ID)
        assert receipt is not None
        receipt.event_metadata = {key: published[key] for key in (*identity_keys, "plan_sha256")}
    before = await snapshot(engine)
    writes = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE")):
            writes.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", observe)
    try:
        with pytest.raises(SeedError, match="manifest or configuration differs"):
            await load_scenarios(engine, target)
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", observe)
    assert writes == []
    assert await snapshot(engine) == before
