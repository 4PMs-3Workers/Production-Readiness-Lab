"""Required, isolated MySQL evidence for scenario ownership and atomic replay."""

import asyncio
import json
import os
import subprocess
import sys
from collections import Counter
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import event, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.pool import NullPool
from tests.backend.integration.test_demo_seed import snapshot

from app.core.database import create_database_engine
from app.demo import scenario_loader
from app.demo.data import SeedError, load_dataset, seed_id
from app.demo.loader import load_into_engine
from app.demo.scenario_data import load_scenario_manifest
from app.demo.scenario_loader import RECEIPT_ID, load_scenarios
from app.demo.scenario_rows import scenario_id
from app.models import Appointment, AuditEvent, ChangeProposal, Notification, ServiceSetting, User

pytestmark = pytest.mark.mysql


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
    "conflict",
    [
        "unrelated",
        "orphan-identity",
        "edited-row",
        "config",
        "receipt",
        "missing-receipt",
        "business-audit",
        "extra-audit",
    ],
)
async def test_conflicts_refuse_without_writing_or_adopting(scenario_env, conflict):
    engine, _, target = scenario_env
    factory = async_sessionmaker(engine, expire_on_commit=False)
    if conflict not in {"unrelated", "orphan-identity", "business-audit"}:
        await load_scenarios(engine, target)
    async with factory.begin() as db:
        if conflict in {"business-audit", "extra-audit"}:
            db.add(
                AuditEvent(
                    id=uuid4(),
                    actor_id=None,
                    action="APPOINTMENT_CREATED",
                    entity_type="APPOINTMENT",
                    entity_id=str(scenario_id("appointment", "foreign-upcoming")),
                    request_id="unowned-business-audit",
                    event_metadata={},
                )
            )
        elif conflict in {"unrelated", "orphan-identity"}:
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
        elif conflict == "missing-receipt":
            receipt = await db.get(AuditEvent, RECEIPT_ID)
            assert receipt is not None
            await db.delete(receipt)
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


async def test_unrelated_booking_refuses_before_any_scenario_insert(scenario_env):
    engine, _, target = scenario_env
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory.begin() as db:
        # A separate booking on a base-only target must not be adopted as a fixture.
        start = datetime.now(UTC) + timedelta(days=2)
        db.add(
            Appointment(
                id=uuid4(),
                student_id=seed_id("users", "vy.pham@demo.example.invalid"),
                staff_id=seed_id("users", "truc.bui@demo.example.invalid"),
                purpose_id=seed_id("purposes", "ACADEMIC_ADVISOR"),
                starts_at=start,
                ends_at=start + timedelta(minutes=30),
                duration_minutes=30,
                creation_request_key="unrelated-booking",
                creation_request_hash=b"x" * 32,
                status="UPCOMING",
            )
        )
    before = await snapshot(engine)
    with pytest.raises(SeedError, match="unrelated business history"):
        await load_scenarios(engine, target)
    assert await snapshot(engine) == before


@pytest.mark.parametrize("defect", ["schema", "quota-capacity", "inactive-participant"])
async def test_incompatible_prerequisites_are_read_only(scenario_env, defect):
    engine, _, target = scenario_env
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory.begin() as db:
        if defect == "schema":
            await db.execute(text("UPDATE alembic_version SET version_num = 'unknown_revision'"))
        elif defect == "quota-capacity":
            setting = await db.get(ServiceSetting, 1)
            assert setting is not None
            setting.max_active_appointments = 32767
        else:
            user = await db.get(User, seed_id("users", load_scenario_manifest().personas["new"]))
            assert user is not None
            user.is_active = False
    before = await snapshot(engine)
    with pytest.raises(SeedError):
        await load_scenarios(engine, target)
    assert await snapshot(engine) == before


async def test_replay_does_not_move_an_expired_anchor_forward(scenario_env, monkeypatch):
    engine, _, target = scenario_env
    report = await load_scenarios(engine, target)
    assert isinstance(report["anchor"], str)
    next_day = datetime.fromisoformat(report["anchor"]) + timedelta(days=1)

    async def later(db):
        return next_day

    monkeypatch.setattr(scenario_loader, "utc_now", later)
    before = await snapshot(engine)
    with pytest.raises(SeedError, match="anchor expired"):
        await load_scenarios(engine, target)
    assert await snapshot(engine) == before


async def test_cli_initializes_and_replays_with_explicit_target(scenario_env):
    engine, _, target = scenario_env
    env = {
        **os.environ,
        "ENVIRONMENT": "demo",
        "PYTHONUTF8": "1",
        "DATABASE_URL": engine.url.render_as_string(hide_password=False),
    }

    async def invoke(database):
        return await asyncio.to_thread(
            subprocess.run,
            [sys.executable, "tools/scripts/seed_demo_scenarios.py", "--database", database],
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=90,
            check=False,
        )

    first = await invoke(target)
    assert first.returncode == 0, first.stderr
    report = json.loads(first.stdout)
    assert report["version"] == "core-v1" and report["replayed"] is False
    before = await snapshot(engine)
    second = await invoke(target)
    assert second.returncode == 0, second.stderr
    assert json.loads(second.stdout) == {**report, "replayed": True}
    wrong = await invoke("prl_models_test_" + uuid4().hex)
    assert wrong.returncode == 1 and wrong.stdout == ""
    assert (engine.url.password or "unreachable-password-sentinel") not in wrong.stderr
    assert await snapshot(engine) == before


async def test_actual_database_is_verified_even_if_connection_is_redirected(
    scenario_env, mysql_engine
):
    engine, _, target = scenario_env
    redirected = create_database_engine(engine.url, poolclass=NullPool)

    def redirect(dialect, connection_record, cargs, cparams):
        cparams["db"] = mysql_engine.url.database

    event.listen(redirected.sync_engine, "do_connect", redirect)
    before_demo, before_other = await snapshot(engine), await snapshot(mysql_engine)
    try:
        with pytest.raises(SeedError, match="selected database"):
            await load_scenarios(redirected, target)
    finally:
        await redirected.dispose()
    assert await snapshot(engine) == before_demo
    assert await snapshot(mysql_engine) == before_other


async def test_replay_preserves_subsequent_profile_and_password_edits(scenario_env):
    engine, _, target = scenario_env
    report = await load_scenarios(engine, target)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory.begin() as db:
        user = await db.get(User, seed_id("users", load_scenario_manifest().personas["new"]))
        assert user is not None
        user.faculty = "Khoa demo đã được admin chỉnh sửa"
        user.major = "Ngành demo đã được admin chỉnh sửa"
        user.password_hash = "application-managed-demo-hash"
    before = await snapshot(engine)
    assert await load_scenarios(engine, target) == {**report, "replayed": True}
    assert await snapshot(engine) == before
