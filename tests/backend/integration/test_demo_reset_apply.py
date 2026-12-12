"""Real rollback and durable replay evidence for the destructive path."""

from dataclasses import replace
from datetime import timedelta
from uuid import uuid4

import pytest
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.orm import Session as SyncSession
from tests.backend.integration.test_demo_seed import snapshot

from app.demo.data import SeedError, load_dataset, seed_id
from app.demo.reset_apply import MAINTENANCE_ACK, apply_reset
from app.demo.reset_preview import preview_reset
from app.demo.scenario_loader import load_scenarios
from app.models import ServiceSetting, User

pytestmark = pytest.mark.mysql


async def apply(env, plan):
    return await apply_reset(
        env.engine, env.config, plan, confirmation=plan.confirmation, maintenance=MAINTENANCE_ACK
    )


async def test_reset_restores_profiles_preserves_quota_and_replays_without_dml(owned_demo):
    env = owned_demo
    async with async_sessionmaker(env.engine).begin() as db:
        user = await db.get(User, seed_id("users", load_dataset().accounts[0].email))
        assert user is not None
        user.name = "Edited during demo"
        user.is_active = False
        setting = await db.get(ServiceSetting, 1)
        assert setting is not None
        setting.max_active_appointments = 7
    before, other = await snapshot(env.engine), await snapshot(env.other)
    plan = await preview_reset(env.engine, env.config)
    report = await apply(env, plan)
    assert report["replayed"] is False and report["generation"] == 1
    after = await snapshot(env.engine)
    assert after["service_settings"] == before["service_settings"]
    assert (
        after["purposes"] == before["purposes"]
        and after["service_hours"] == before["service_hours"]
    )
    assert await snapshot(env.other) == other
    assert (await load_scenarios(env.engine, env.config.seed.target))["replayed"] is True
    writes = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        if (
            statement.lstrip()
            .upper()
            .startswith(("INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "TRUNCATE"))
        ):
            writes.append(statement)

    event.listen(env.engine.sync_engine, "before_cursor_execute", observe)
    try:
        assert await apply(env, plan) == {**report, "replayed": True}
    finally:
        event.remove(env.engine.sync_engine, "before_cursor_execute", observe)
    assert writes == [] and await snapshot(env.engine) == after
    next_plan = await preview_reset(env.engine, env.config)
    assert (await apply(env, next_plan))["generation"] == 2
    with pytest.raises(SeedError, match="state changed"):
        await apply(env, plan)


@pytest.mark.parametrize(
    "phase", ["DELETE FROM appointments", "UPDATE users", "INSERT INTO audit_events"]
)
async def test_mid_reset_failure_rolls_back_every_table_and_same_plan_can_resume(owned_demo, phase):
    env = owned_demo
    plan = await preview_reset(env.engine, env.config)
    before, other = await snapshot(env.engine), await snapshot(env.other)
    reached = False

    def fail(conn, cursor, statement, parameters, context, executemany):
        nonlocal reached
        if statement.startswith(phase):
            reached = True
            raise RuntimeError("injected mid-reset failure")

    event.listen(env.engine.sync_engine, "before_cursor_execute", fail)
    try:
        with pytest.raises(RuntimeError, match="injected"):
            await apply(env, plan)
    finally:
        event.remove(env.engine.sync_engine, "before_cursor_execute", fail)
    assert reached and await snapshot(env.engine) == before
    assert await snapshot(env.other) == other
    assert (await apply(env, plan))["replayed"] is False
    assert (await apply(env, plan))["replayed"] is True


@pytest.mark.parametrize(
    "conflict", ["confirmation", "maintenance", "credentials", "expired", "stale-state"]
)
async def test_invalid_confirmation_or_stale_plan_never_writes(owned_demo, conflict):
    env = owned_demo
    plan = await preview_reset(env.engine, env.config)
    confirmation, maintenance, config = plan.confirmation, MAINTENANCE_ACK, env.config
    if conflict == "confirmation":
        confirmation = "RESET:anything"
    elif conflict == "maintenance":
        maintenance = None
    elif conflict == "credentials":
        config = replace(
            config,
            seed=replace(
                config.seed,
                passwords={**config.seed.passwords, "STUDENT": "changed-external-password"},
            ),
        )
    elif conflict == "expired":
        plan = plan.model_copy(update={"anchor": plan.anchor - timedelta(minutes=6)})
        confirmation = plan.confirmation
    else:
        async with async_sessionmaker(env.engine).begin() as db:
            user = await db.scalar(select(User).limit(1))
            assert user is not None
            user.name = "Changed after preview"
    before = await snapshot(env.engine)
    with pytest.raises(SeedError):
        await apply_reset(
            env.engine, config, plan, confirmation=confirmation, maintenance=maintenance
        )
    assert await snapshot(env.engine) == before


async def test_lost_commit_acknowledgement_retries_as_durable_noop(owned_demo):
    env = owned_demo
    plan = await preview_reset(env.engine, env.config)

    def lost_ack(session):
        raise RuntimeError("simulated lost acknowledgement after COMMIT")

    event.listen(SyncSession, "after_commit", lost_ack, once=True)
    try:
        with pytest.raises(RuntimeError, match="after COMMIT"):
            await apply(env, plan)
    finally:
        event.remove(SyncSession, "after_commit", lost_ack)
    committed = await snapshot(env.engine)
    resumed = await apply(env, plan)
    assert resumed["replayed"] is True and resumed["generation"] == 1
    assert await snapshot(env.engine) == committed


async def test_business_midnight_crossing_after_writes_rolls_back(owned_demo, monkeypatch):
    from app.demo import reset_apply

    env = owned_demo
    plan = await preview_reset(env.engine, env.config)
    calls = 0

    async def clock(db):
        nonlocal calls
        calls += 1
        return plan.anchor if calls == 1 else plan.anchor + timedelta(days=1)

    before = await snapshot(env.engine)
    monkeypatch.setattr(reset_apply, "utc_now", clock)
    with pytest.raises(SeedError, match="expired"):
        await apply(env, plan)
    assert calls == 2 and await snapshot(env.engine) == before


@pytest.mark.parametrize("owned_demo", ["intake"], indirect=True)
async def test_opt_in_intake_receipts_and_reset(owned_demo):
    from app.demo.intake_demo import initialize_intake
    from app.models import SupportRequest

    env = owned_demo
    async with async_sessionmaker(env.engine).begin() as db:
        assert (await initialize_intake(db))["requests"] == 2
        original = set(await db.scalars(select(SupportRequest.id)))
        assert len(original) == 2
    plan = await preview_reset(env.engine, env.config)
    assert plan.scope["delete.support_requests"] == 2
    result = await apply(env, plan)
    inserted = result["inserted"]
    assert isinstance(inserted, dict) and inserted["support_requests"] == 2
    assert (await apply(env, plan))["replayed"]
    async with async_sessionmaker(env.engine).begin() as db:
        assert original == set(await db.scalars(select(SupportRequest.id)))
    from app.models import SupportReceipt

    async with async_sessionmaker(env.engine).begin() as db:
        receipt = await db.scalar(select(SupportReceipt).limit(1))
        assert receipt
        receipt.operation = "close"
    with pytest.raises(SeedError, match="mismatched support receipt"):
        await preview_reset(env.engine, env.config)


async def test_core_reset_clears_owned_intake_read_counters_without_examples(owned_demo):
    from app.models import SupportRequest, SupportWindow

    env = owned_demo
    async with async_sessionmaker(env.engine).begin() as db:
        owner = await db.scalar(select(User.id).where(User.role == "STUDENT").limit(1))
        assert owner
        db.add(SupportWindow(actor_id=owner, bucket="read", hits=[1.0]))
    plan = await preview_reset(env.engine, env.config)
    assert plan.scope["delete.support_windows"] == 1
    result = await apply(env, plan)
    inserted = result["inserted"]
    assert isinstance(inserted, dict) and "support_requests" not in inserted
    async with async_sessionmaker(env.engine).begin() as db:
        assert not list(await db.scalars(select(SupportWindow)))
        assert not list(await db.scalars(select(SupportRequest)))


@pytest.mark.parametrize("owned_demo", ["routing"], indirect=True)
async def test_core_reset_refuses_an_unregistered_intake_scenario(owned_demo):
    from app.demo.intake_demo import initialize_intake

    env = owned_demo
    async with async_sessionmaker(env.engine).begin() as db:
        await initialize_intake(db)
    with pytest.raises(SeedError, match="unregistered intake"):
        await preview_reset(env.engine, env.config)


@pytest.mark.parametrize("owned_demo", ["routing"], indirect=True)
async def test_owned_manual_intake_resets_without_installing_the_optional_examples(
    owned_demo, auth_settings
):
    import httpx

    from app.factory import create_app
    from app.models import StudentAcademicProfile, SupportRequest

    env = owned_demo
    async with async_sessionmaker(env.engine).begin() as db:
        email = await db.scalar(
            select(User.email)
            .join(StudentAcademicProfile, StudentAcademicProfile.user_id == User.id)
            .limit(1)
        )
        assert email
    app = create_app(auth_settings, engine_factory=lambda *args, **kwargs: env.engine)
    origin = "http://localhost:3000"
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=origin
        ) as client:
            logged_in = await client.post(
                "/api/v1/auth/login",
                json={"email": email, "password": env.config.seed.passwords["STUDENT"]},
                headers={"Origin": origin},
            )
            assert logged_in.status_code == 200, logged_in.text
            submitted = await client.post(
                "/api/v1/support-requests",
                json={"title": "Academic guidance", "description": "Fictional request"},
                headers={
                    "Origin": origin,
                    "X-CSRF-Token": client.cookies["prl_csrf"],
                    "Idempotency-Key": str(uuid4()),
                },
            )
            assert submitted.status_code == 201, submitted.text
    plan = await preview_reset(env.engine, env.config)
    assert plan.scope["delete.support_requests"] == 1
    await apply(env, plan)
    async with async_sessionmaker(env.engine).begin() as db:
        assert not list(await db.scalars(select(SupportRequest)))
