"""The UI harness resets all catalog/policy state only inside its owned schema."""

import argparse
from datetime import UTC, date, datetime
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from tools.scripts import frontend_e2e_backend as harness

from app.models import Purpose, ServiceHour, ServiceSetting, StaffPurpose, User
from app.schemas.availability import AvailabilityQuery
from app.services import availability, booking_context
from app.services.routing_policy import matching_scopes, student_route

pytestmark = pytest.mark.mysql


@pytest.fixture
async def owned_catalog(mysql_engine, tmp_path, monkeypatch):
    del mysql_engine  # Enforce the shared --require-mysql prerequisite policy first.
    monkeypatch.setattr(harness, "RUNTIME", tmp_path)
    for name, filename in (
        ("FIXTURE", "fixture.json"),
        ("SETTINGS_SNAPSHOT", "outage.json"),
        ("LOSS", "loss"),
        ("HOLD", "hold"),
        ("HELD", "held"),
    ):
        monkeypatch.setattr(harness, name, tmp_path / filename)
    fixture = await harness.prepare()
    engine = harness.engine_for(fixture)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield fixture, factory
    finally:
        await engine.dispose()
        await harness.cleanup(fixture)


async def test_reset_refreshes_booking_date_after_business_midnight(
    mysql_engine, tmp_path, monkeypatch
):
    del mysql_engine
    monkeypatch.setattr(harness, "RUNTIME", tmp_path)
    for name, filename in (
        ("FIXTURE", "fixture.json"),
        ("SETTINGS_SNAPSHOT", "outage.json"),
        ("LOSS", "loss"),
        ("HOLD", "hold"),
        ("HELD", "held"),
    ):
        monkeypatch.setattr(harness, name, tmp_path / filename)
    now = datetime(2026, 12, 31, 16, 59, 59, tzinfo=UTC)

    async def clock(_db):
        return now

    monkeypatch.setattr(harness.users, "utc_now", clock)
    fixture = await harness.prepare()
    engine = harness.engine_for(fixture)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        assert fixture["date"] == "2027-01-01"
        async with factory.begin() as db:
            setting = await db.get(ServiceSetting, 1)
            assert setting is not None
            setting.timezone = "UTC"
        now = datetime(2026, 12, 31, 17, 0, tzinfo=UTC)
        await harness.operate(argparse.Namespace(action="reset"))
        refreshed = harness.read_fixture()
        assert refreshed == {**fixture, "date": "2027-01-02"}
        async with factory() as db:
            context = await booking_context.get_booking_context(
                db, settings=harness.settings_for(refreshed), clock=lambda: now
            )
            assert context.timezone == "Asia/Ho_Chi_Minh"
            assert context.min_booking_date == date.fromisoformat(refreshed["date"])
            slots = await availability.get_availability(
                db,
                AvailabilityQuery(
                    date=context.min_booking_date,
                    purpose_id=UUID(refreshed["purpose"]),
                    staff_id=UUID(refreshed["staff"]),
                ),
                student_id=UUID(refreshed["student"]),
                settings=harness.settings_for(refreshed),
                clock=lambda: now,
            )
            assert slots.slots
        # A second reset on the same business day must preserve the refreshed date.
        await harness.operate(argparse.Namespace(action="reset"))
        assert harness.read_fixture() == refreshed
    finally:
        await engine.dispose()
        await harness.cleanup(fixture)


async def test_catalog_reset_restores_values_revisions_links_and_windows(owned_catalog):
    fixture, factory = owned_catalog
    async with factory.begin() as db:
        purpose = await db.get(Purpose, UUID(fixture["purpose"]))
        setting = await db.get(ServiceSetting, 1)
        assert purpose is not None and setting is not None
        purpose.code = "CHANGED"
        purpose.name = "Changed fixture"
        purpose.duration_minutes = 17
        purpose.requires_free_text = False
        purpose.is_active = False
        setting.timezone = "UTC"
        setting.start_step_minutes = 17
        setting.booking_horizon_days = 11
        await db.execute(delete(ServiceHour))
        extra = Purpose(id=uuid4(), code="EXTRA", name="Extra", duration_minutes=1)
        db.add(extra)
        await db.flush()
        db.add(StaffPurpose(staff_id=UUID(fixture["staff"]), purpose_id=extra.id))
    for _ in range(2):
        await harness.operate(argparse.Namespace(action="reset"))
        async with factory.begin() as db:
            assert await harness.catalog_snapshot(db, fixture) == fixture["catalog_baseline"]
            assert await db.scalar(select(func.count()).select_from(Purpose)) == 1
            assert await db.scalar(select(func.count()).select_from(StaffPurpose)) == 2


async def test_advisor_page_adds_one_tail_and_reset_restores_only_baseline(owned_catalog):
    fixture, factory = owned_catalog

    async def eligible_ids():
        async with factory.begin() as db:
            route = await student_route(db, UUID(fixture["student"]))
            scopes = matching_scopes(route, UUID(fixture["purpose"]))
            return {scope.staff_id for scope in await db.scalars(scopes)}

    baseline = {UUID(fixture["staff"])}
    assert await eligible_ids() == baseline
    await harness.operate(argparse.Namespace(action="seed-advisor-page"))
    eligible = await eligible_ids()
    assert len(eligible) == 21
    assert baseline < eligible
    await harness.operate(argparse.Namespace(action="reset"))
    assert await eligible_ids() == baseline
    async with factory.begin() as db:
        assert await db.scalar(select(func.count()).select_from(User)) == len(harness.BASE_ACCOUNTS)
        assert await harness.catalog_snapshot(db, fixture) == fixture["catalog_baseline"]
