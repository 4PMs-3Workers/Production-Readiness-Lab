"""Required, isolated MySQL evidence for scenario ownership and atomic replay."""

import asyncio
import os
from collections import Counter
from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import event, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.pool import NullPool
from tests.backend.integration.conftest import _run_alembic_upgrade
from tests.backend.integration.test_demo_seed import config_for, snapshot

from app.core.database import create_database_engine
from app.core.schema_lifecycle import migration_connection
from app.demo.data import SeedError, load_dataset, seed_id
from app.demo.loader import load_into_engine
from app.demo.scenario_data import load_scenario_manifest
from app.demo.scenario_loader import RECEIPT_ID, load_scenarios
from app.demo.scenario_rows import scenario_id
from app.models import Appointment, AuditEvent, ChangeProposal, Notification, ServiceSetting, User

pytestmark = pytest.mark.mysql


@pytest_asyncio.fixture
async def scenario_env(request):
    raw = os.getenv("MYSQL_TEST_URL")
    if not raw:
        if request.config.getoption("--require-mysql"):
            pytest.fail("MYSQL_TEST_URL is required for scenario acceptance checks")
        pytest.skip("Set MYSQL_TEST_URL to run tests against MySQL 8.4")
    # The test fixture owns only this generated database, never the URL's database.
    name = "prl_demo_scenarios_" + uuid4().hex
    admin = create_database_engine(make_url(raw).set(database=None), poolclass=NullPool)
    engine = create_database_engine(make_url(raw).set(database=name), poolclass=NullPool)
    created = False
    try:
        async with admin.begin() as connection:
            await connection.execute(
                text(f"CREATE DATABASE `{name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci")
            )
            created = True
        async with migration_connection(engine) as connection:
            await connection.run_sync(_run_alembic_upgrade)
        config = config_for(engine)
        await load_into_engine(engine, config, load_dataset())
        yield engine, config, name
    finally:
        await engine.dispose()
        if created:
            async with admin.begin() as connection:
                await connection.execute(text(f"DROP DATABASE `{name}`"))
        await admin.dispose()


@pytest.mark.parametrize("quota", [1, 3, 7, 18])
async def test_initialize_replay_and_base_seed_preserve_profiles_and_config(scenario_env, quota):
    engine, config, target = scenario_env
    factory = async_sessionmaker(engine, expire_on_commit=False)
    manifest = load_scenario_manifest()
    async with factory.begin() as db:
        setting = await db.get(ServiceSetting, 1)
        assert setting is not None
        setting.max_active_appointments = quota
        account = await db.get(User, seed_id("users", manifest.personas["new"]))
        assert account is not None
        account.faculty = "Khoa do admin cập nhật"
    before = await snapshot(engine)
    report = await load_scenarios(engine, target)
    assert report["replayed"] is False
    after = await snapshot(engine)
    assert after["users"] == before["users"]
    assert after["service_settings"] == before["service_settings"]
    async with factory() as db:
        appointments = (await db.scalars(select(Appointment))).all()
        assert 30 <= len(appointments) <= 50
        assert {"UPCOMING", "COMPLETED", "CANCELLED", "NO_SHOW", "CHANGE_PENDING"} == {
            a.status for a in appointments
        }
        active = [a for a in appointments if a.status in {"UPCOMING", "CHANGE_PENDING"}]
        quota_id = seed_id("users", manifest.personas["quota"])
        assert sum(a.student_id == quota_id for a in active) == quota
        assert not any(
            a.student_id == seed_id("users", manifest.personas["new"]) for a in appointments
        )
        assert max(Counter(a.student_id for a in active).values()) <= quota
        for index, appointment in enumerate(active):
            for other in active[index + 1 :]:
                if (
                    appointment.student_id == other.student_id
                    or appointment.staff_id == other.staff_id
                ):
                    assert (
                        appointment.ends_at <= other.starts_at
                        or other.ends_at <= appointment.starts_at
                    )
        proposals = (await db.scalars(select(ChangeProposal))).all()
        assert {"PENDING", "SUPERSEDED", "ACCEPTED", "DECLINED", "EXPIRED", "CANCELLED"} <= {
            p.status for p in proposals
        }
        notices = (await db.scalars(select(Notification))).all()
        assert any(n.read_at is None for n in notices) and any(
            n.read_at is not None for n in notices
        )
    writes = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE")):
            writes.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", observe)
    try:
        again = await load_scenarios(engine, target)
        assert again == {**report, "replayed": True}
        await load_into_engine(engine, config, load_dataset())
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", observe)
    assert writes == []
    assert await snapshot(engine) == after


async def test_failure_after_business_inserts_rolls_back_and_retry_is_complete(scenario_env):
    engine, _, target = scenario_env
    before = await snapshot(engine)
    reached = False

    def fail_audit(conn, cursor, statement, parameters, context, executemany):
        nonlocal reached
        if statement.startswith("INSERT INTO audit_events"):
            reached = True
            raise RuntimeError("injected audit failure")

    event.listen(engine.sync_engine, "before_cursor_execute", fail_audit)
    try:
        with pytest.raises(RuntimeError, match="injected"):
            await load_scenarios(engine, target)
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", fail_audit)
    assert reached
    assert await snapshot(engine) == before
    assert (await load_scenarios(engine, target))["replayed"] is False
    assert (await load_scenarios(engine, target))["replayed"] is True


@pytest.mark.parametrize(
    "conflict", ["unrelated", "orphan-identity", "edited-row", "config", "receipt"]
)
async def test_conflicts_refuse_without_writing_or_adopting(scenario_env, conflict):
    engine, _, target = scenario_env
    factory = async_sessionmaker(engine, expire_on_commit=False)
    if conflict not in {"unrelated", "orphan-identity"}:
        await load_scenarios(engine, target)
    async with factory.begin() as db:
        if conflict in {"unrelated", "orphan-identity"}:
            db.add(
                AuditEvent(
                    id=(
                        scenario_id("audit", "stopped-purpose")
                        if conflict == "orphan-identity"
                        else uuid4()
                    ),
                    actor_id=None,
                    action="PRE_EXISTING",
                    entity_type="DEMO_SCENARIO" if conflict == "unrelated" else "STAFF_PURPOSE",
                    entity_id="unowned",
                    request_id="unowned",
                    event_metadata={},
                )
            )
        elif conflict == "edited-row":
            appointment = await db.scalar(select(Appointment).limit(1))
            assert appointment is not None
            appointment.location = "Application-managed location"
        elif conflict == "config":
            setting = await db.get(ServiceSetting, 1)
            assert setting is not None
            setting.max_active_appointments = 7
        else:
            receipt = await db.get(AuditEvent, RECEIPT_ID)
            assert receipt is not None
            receipt.event_metadata = {"version": "future"}
    before = await snapshot(engine)
    with pytest.raises(SeedError):
        await load_scenarios(engine, target)
    assert await snapshot(engine) == before


async def test_concurrent_initializers_share_one_receipt(scenario_env):
    engine, _, target = scenario_env
    reports = await asyncio.gather(load_scenarios(engine, target), load_scenarios(engine, target))
    assert sum(report["replayed"] is False for report in reports) == 1
    assert sum(report["replayed"] is True for report in reports) == 1
    assert (await load_scenarios(engine, target))["replayed"] is True
