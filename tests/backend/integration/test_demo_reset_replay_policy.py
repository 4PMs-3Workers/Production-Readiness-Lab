"""Committed retry stays read-only after legitimate policy and session changes."""

from uuid import uuid4

import httpx
import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker
from tests.backend.integration.test_booking_quota_configuration import policy_body
from tests.backend.integration.test_demo_reset_apply import apply
from tests.backend.integration.test_demo_seed import snapshot

from app.demo.data import SeedError, load_dataset
from app.demo.loader import SCHEMA_REVISION
from app.demo.reset_preview import preview_reset
from app.factory import create_app
from app.models import AuditEvent

pytestmark = pytest.mark.mysql
ORIGIN = "http://localhost:3000"
CONFIGURATION = "/api/v1/admin/booking-configuration"


async def test_committed_replay_preserves_authorized_quota_and_subsequent_sessions(
    owned_demo, auth_settings
):
    env = owned_demo
    plan = await preview_reset(env.engine, env.config)
    report = await apply(env, plan)
    assert report["replayed"] is False
    accounts = load_dataset().accounts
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
            current = await client.get(CONFIGURATION)
            assert current.status_code == 200
            updated = await client.put(
                CONFIGURATION,
                headers={"Origin": ORIGIN, "X-CSRF-Token": client.cookies["prl_csrf"]},
                json=policy_body(current.json(), max_active_appointments=22),
            )
            assert updated.status_code == 200, updated.text
            assert updated.json()["max_active_appointments"] == 22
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
        if statement.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE")):
            writes.append(statement)

    event.listen(env.engine.sync_engine, "before_cursor_execute", observe)
    try:
        replay = await apply(env, plan)
    finally:
        event.remove(env.engine.sync_engine, "before_cursor_execute", observe)
    assert replay == {**report, "replayed": True}
    assert writes == []
    assert await snapshot(env.engine) == before and await snapshot(env.other) == other
    # New previews still need a representable replacement fixture.
    with pytest.raises(SeedError, match="Scenario capacity"):
        await preview_reset(env.engine, env.config)
    assert await snapshot(env.engine) == before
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
