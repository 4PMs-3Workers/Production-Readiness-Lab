"""Actual auth/CSRF/booking paths across a completely stopped demo reset."""

import json
import secrets
from dataclasses import replace
from datetime import timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from tests.backend.integration.test_demo_reset_apply import apply
from tests.backend.integration.test_demo_seed import snapshot

from app.demo.data import load_dataset
from app.demo.loader import SCHEMA_REVISION, load_into_engine
from app.demo.reset_preview import preview_reset
from app.demo.scenario_data import load_scenario_manifest
from app.factory import create_app
from app.models import Appointment, AuditEvent, Notification, ServiceSetting, Session, User
from app.repositories.users import utc_now

pytestmark = pytest.mark.mysql
ORIGIN = "http://localhost:3000"


async def test_reset_revokes_old_sessions_all_roles_login_and_booking_replay_succeeds(
    owned_demo, auth_settings
):
    env = owned_demo
    base, manifest = load_dataset(), load_scenario_manifest()
    settings = auth_settings.model_copy(
        update={
            "accepted_schema_revisions_raw": SCHEMA_REVISION,
            "login_ip_attempts": 100,
            "login_email_attempts": 100,
        }
    )
    factory = async_sessionmaker(env.engine, expire_on_commit=False)
    emails = {
        role: next(a.email for a in base.accounts if a.role == role) for role in ("ADMIN", "STAFF")
    }
    emails["STUDENT"] = manifest.personas["new"]
    old_cookies = {}

    async def login(client, email, password, role):
        client.cookies.clear()
        response = await client.post(
            "/api/v1/auth/login",
            headers={"Origin": ORIGIN},
            json={"email": email, "password": password},
        )
        assert response.status_code == 200, response.text
        assert response.json()["role"] == role

    app = create_app(settings, engine_factory=lambda *args, **kwargs: env.engine)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=ORIGIN
        ) as client:
            for role, email in emails.items():
                await login(client, email, env.config.seed.passwords[role], role)
                old_cookies[role] = dict(client.cookies)
                assert (await client.get("/api/v1/auth/me")).status_code == 200
    # Lifespan closed: no API or worker is running during reset.
    async with factory.begin() as db:
        assert await db.scalar(select(func.count()).select_from(Session)) == 3
        setting = await db.get(ServiceSetting, 1)
        assert setting is not None
        setting.max_active_appointments = 7
        student = await db.scalar(select(User).where(User.email == emails["STUDENT"]))
        assert student is not None
        student.is_active = False
        student.deleted_at = await utc_now(db)
        student.is_active_before_delete = True
        student.faculty = "Edited during demo"
    passwords = {role: secrets.token_urlsafe(24) for role in emails}
    config = replace(env.config, seed=replace(env.config.seed, passwords=passwords))
    reset_env = replace(env, config=config)
    plan = await preview_reset(env.engine, config)
    assert plan.scope["delete.sessions"] == 3 and plan.quota == 7
    report = await apply(reset_env, plan)
    print(
        "RESET_EVIDENCE "
        + json.dumps(
            {
                **report,
                "schema_revision": plan.schema_revision,
                "base_sha256": plan.base_sha256,
                "components": [component.model_dump(mode="json") for component in plan.components],
                "quota": plan.quota,
            },
            ensure_ascii=False,
            sort_keys=True,
        )
    )
    async with factory() as db:
        assert await db.scalar(select(func.count()).select_from(Session)) == 0
        student = await db.scalar(select(User).where(User.email == emails["STUDENT"]))
        assert student is not None and student.is_active and student.deleted_at is None
        assert student.faculty == next(
            a.faculty for a in base.accounts if a.email == emails["STUDENT"]
        )
    # Base seed remains insert-only and preserves the configured nondefault quota.
    before_seed = await snapshot(env.engine)
    assert all(
        r["inserted"] == 0 for r in (await load_into_engine(env.engine, config.seed, base)).values()
    )
    assert await snapshot(env.engine) == before_seed
    next_app = create_app(settings, engine_factory=lambda *args, **kwargs: env.engine)
    async with next_app.router.lifespan_context(next_app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=next_app), base_url=ORIGIN
        ) as client:
            for role, email in emails.items():
                client.cookies.clear()
                client.cookies.update(old_cookies[role])
                assert (await client.get("/api/v1/auth/me")).status_code == 401
                client.cookies.clear()
                wrong = await client.post(
                    "/api/v1/auth/login",
                    headers={"Origin": ORIGIN},
                    json={"email": email, "password": env.config.seed.passwords[role]},
                )
                assert wrong.status_code == 401
                await login(client, email, passwords[role], role)
                assert (await client.get("/api/v1/auth/me")).status_code == 200
                if role == "ADMIN":
                    # Core remains independent of the optional routing component.
                    # Under BIZ-03, the current ADMIN explicitly configures this
                    # positive booking case through the real versioned API.
                    from app.demo.data import seed_id

                    faculty_id = str(seed_id("test_core_faculty", "accepted"))
                    major_id = str(seed_id("test_core_major", "accepted"))
                    student_id = str(seed_id("users", emails["STUDENT"]))
                    staff_id = str(seed_id("users", manifest.quota.staff))
                    purpose_id = str(seed_id("purposes", manifest.quota.purpose))
                    changes = [
                        (
                            f"faculties/{faculty_id}",
                            {
                                "code": "CORE_TEST",
                                "name": "Core acceptance faculty",
                                "is_active": True,
                            },
                        ),
                        (
                            f"majors/{major_id}",
                            {
                                "code": "CORE_TEST_MAJOR",
                                "name": "Core acceptance specialty",
                                "faculty_id": faculty_id,
                                "is_active": True,
                            },
                        ),
                        (
                            f"students/{student_id}",
                            {"faculty_id": faculty_id, "major_id": major_id},
                        ),
                        (
                            f"staff/{staff_id}",
                            {
                                "memberships": [{"faculty_id": faculty_id, "is_active": True}],
                                "scopes": [
                                    {
                                        "faculty_id": faculty_id,
                                        "major_id": major_id,
                                        "purpose_id": purpose_id,
                                        "is_active": True,
                                    }
                                ],
                            },
                        ),
                    ]
                    revision = 0
                    for suffix, payload in changes:
                        token = (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]
                        response = await client.put(
                            "/api/v1/admin/routing/" + suffix,
                            headers={"Origin": ORIGIN, "X-CSRF-Token": token},
                            json={"expected_revision": revision, **payload},
                        )
                        assert response.status_code == 200, response.json()
                        revision = response.json()["revision"]
            # Student is logged in last; use current real availability, never a fabricated slot.
            from app.demo.data import seed_id

            selected = None
            for offset in range(1, 8):
                day = (
                    plan.anchor.astimezone(ZoneInfo("Asia/Ho_Chi_Minh")) + timedelta(days=offset)
                ).date()
                availability = await client.get(
                    "/api/v1/availability",
                    params={
                        "staff_id": str(seed_id("users", manifest.quota.staff)),
                        "purpose_id": str(seed_id("purposes", manifest.quota.purpose)),
                        "date": day.isoformat(),
                    },
                )
                assert availability.status_code == 200, availability.text
                if availability.json()["slots"]:
                    selected = availability.json()["slots"][0]
                    break
            assert selected is not None
            payload = {
                "staff_id": str(seed_id("users", manifest.quota.staff)),
                "purpose_id": str(seed_id("purposes", manifest.quota.purpose)),
                "starts_at": selected["starts_at"],
                "description": None,
            }
            headers = {
                "Origin": ORIGIN,
                "X-CSRF-Token": client.cookies["prl_csrf"],
                "Idempotency-Key": "reset-booking-smoke",
            }
            before_booking = await snapshot(env.engine)
            created = await client.post("/api/v1/appointments", headers=headers, json=payload)
            assert created.status_code == 201, created.text
            identifier = UUID(created.json()["id"])
            after_booking = await snapshot(env.engine)
            assert len(after_booking["appointments"]) == len(before_booking["appointments"]) + 1
            assert len(after_booking["audit_events"]) == len(before_booking["audit_events"]) + 1
            assert len(after_booking["notifications"]) == len(before_booking["notifications"]) + 2
            replay = await client.post("/api/v1/appointments", headers=headers, json=payload)
            assert replay.status_code == 200 and replay.json()["id"] == str(identifier)
            assert await snapshot(env.engine) == after_booking
            async with factory() as db:
                appointment = await db.get(Appointment, identifier)
                assert appointment is not None and appointment.status == "UPCOMING"
                assert (
                    await db.scalar(
                        select(func.count())
                        .select_from(Notification)
                        .where(Notification.appointment_id == identifier)
                    )
                    == 2
                )
                assert (
                    await db.scalar(
                        select(func.count())
                        .select_from(AuditEvent)
                        .where(AuditEvent.entity_id == str(identifier))
                    )
                    == 1
                )
    # Retry after a successful reset must preserve the fresh booking AND new sessions.
    changed = await snapshot(env.engine)
    assert (await apply(reset_env, plan))["replayed"] is True
    assert await snapshot(env.engine) == changed
    # A NEW reviewed preview is required to deliberately clear subsequent demo activity.
    new_plan = await preview_reset(env.engine, config)
    assert (await apply(reset_env, new_plan))["generation"] == 2
    async with factory() as db:
        assert await db.get(Appointment, identifier) is None
        assert await db.scalar(select(func.count()).select_from(Session)) == 0
