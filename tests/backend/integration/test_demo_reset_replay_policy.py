"""Committed retry stays read-only after legitimate policy and session changes."""

from uuid import uuid4

import httpx
import pytest
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from tests.backend.integration.test_admin_booking_configuration import purpose_body
from tests.backend.integration.test_booking_quota_configuration import policy_body
from tests.backend.integration.test_demo_reset_apply import apply
from tests.backend.integration.test_demo_seed import snapshot

from app.demo.data import SeedError, load_dataset, seed_id
from app.demo.loader import SCHEMA_REVISION
from app.demo.reset_preview import preview_reset
from app.factory import create_app
from app.models import AuditEvent, Purpose

pytestmark = pytest.mark.mysql
ORIGIN = "http://localhost:3000"
CONFIGURATION = "/api/v1/admin/booking-configuration"


@pytest.mark.parametrize("change", ["quota", "purpose"])
async def test_committed_replay_preserves_authorized_configuration_and_subsequent_sessions(
    owned_demo, auth_settings, change
):
    env = owned_demo
    plan = await preview_reset(env.engine, env.config)
    report = await apply(env, plan)
    assert report["replayed"] is False
    assert await apply(env, plan) == {**report, "replayed": True}
    uncommitted = await preview_reset(env.engine, env.config)
    base = load_dataset()
    accounts = base.accounts
    purpose_id = seed_id("purposes", base.purposes[0].code)
    settings = auth_settings.model_copy(update={"accepted_schema_revisions_raw": SCHEMA_REVISION})
    app = create_app(settings, engine_factory=lambda *args, **kwargs: env.engine)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=ORIGIN
        ) as client:
            admin = next(a for a in accounts if a.role == "ADMIN")
            login = await client.post(
                "/api/v1/auth/login",
                headers={"Origin": ORIGIN},
                json={"email": admin.email, "password": env.config.seed.passwords["ADMIN"]},
            )
            assert login.status_code == 200
            path = CONFIGURATION if change == "quota" else f"/api/v1/admin/purposes/{purpose_id}"
            current = await client.get(path)
            assert current.status_code == 200
            payload = (
                policy_body(current.json(), max_active_appointments=22)
                if change == "quota"
                else purpose_body(current.json(), is_active=False)
            )
            updated = await client.put(
                path,
                headers={"Origin": ORIGIN, "X-CSRF-Token": client.cookies["prl_csrf"]},
                json=payload,
            )
            assert updated.status_code == 200, updated.text
            if change == "quota":
                assert updated.json()["max_active_appointments"] == 22
            else:
                assert updated.json()["is_active"] is False
                assert updated.json()["code"] == base.purposes[0].code
            client.cookies.clear()
            student = next(a for a in accounts if a.role == "STUDENT")
            login = await client.post(
                "/api/v1/auth/login",
                headers={"Origin": ORIGIN},
                json={"email": student.email, "password": env.config.seed.passwords["STUDENT"]},
            )
            assert login.status_code == 200
    before, other = await snapshot(env.engine), await snapshot(env.other)
    assert len(before["sessions"]) == 2
    writes = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        if (
            statement.lstrip()
            .upper()
            .startswith(
                ("INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP", "TRUNCATE", "RENAME")
            )
        ):
            writes.append(statement)

    event.listen(env.engine.sync_engine, "before_cursor_execute", observe)
    try:
        replay = await apply(env, plan)
    finally:
        event.remove(env.engine.sync_engine, "before_cursor_execute", observe)
    assert replay == {**report, "replayed": True}
    assert writes == []
    assert await snapshot(env.engine) == before and await snapshot(env.other) == other
    # Preview and uncommitted apply still enforce every replacement prerequisite.
    failure = "Scenario capacity" if change == "quota" else "inactive purposes"
    event.listen(env.engine.sync_engine, "before_cursor_execute", observe)
    try:
        with pytest.raises(SeedError, match=failure):
            await preview_reset(env.engine, env.config)
        with pytest.raises(SeedError, match=failure):
            await apply(env, uncommitted)
    finally:
        event.remove(env.engine.sync_engine, "before_cursor_execute", observe)
    assert writes == []
    assert await snapshot(env.engine) == before
    if change == "purpose":
        # Activation is mutable; reviewed ID/code ownership is still mandatory.
        async with async_sessionmaker(env.engine).begin() as db:
            purpose = await db.get(Purpose, purpose_id)
            assert purpose is not None
            purpose.code = "UNREVIEWED_CODE"
        renamed = await snapshot(env.engine)
        with pytest.raises(SeedError, match="unknown, missing.*renamed"):
            await apply(env, plan)
        assert await snapshot(env.engine) == renamed and await snapshot(env.other) == other
        async with async_sessionmaker(env.engine).begin() as db:
            purpose = await db.scalar(select(Purpose).where(Purpose.id == purpose_id))
            assert purpose is not None
            purpose.code = base.purposes[0].code
    # A committed receipt never bypasses foreign-data/ownership checks.
    async with async_sessionmaker(env.engine).begin() as db:
        db.add(
            AuditEvent(
                id=uuid4(),
                actor_id=None,
                action="UNKNOWN",
                entity_type="BIZ_EXTENSION",
                entity_id="foreign",
                request_id="negative-test",
                event_metadata={},
            )
        )
    foreign = await snapshot(env.engine)
    with pytest.raises(SeedError, match="unknown audit action or component"):
        await apply(env, plan)
    assert await snapshot(env.engine) == foreign and await snapshot(env.other) == other
