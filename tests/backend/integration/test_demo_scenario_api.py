"""Authenticate authored personas and exercise existing HTTP contracts without auth overrides."""

import json
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from tests.backend.integration.routing_fixtures import assign_test_routing
from tests.backend.integration.test_demo_seed import snapshot

from app.demo.data import SeedError, seed_id
from app.demo.loader import SCHEMA_REVISION
from app.demo.scenario_data import load_scenario_manifest
from app.demo.scenario_loader import load_scenarios
from app.demo.scenario_rows import scenario_id
from app.factory import create_app
from app.models import Appointment, AuditEvent, ChangeProposal, Notification, StaffPurpose, User

pytestmark = pytest.mark.mysql
ORIGIN = "http://localhost:3000"


async def test_real_api_persona_walkthrough_matches_mysql(scenario_env, auth_settings):
    engine, config, target = scenario_env
    report = await load_scenarios(engine, target)
    assert (await load_scenarios(engine, target))["replayed"] is True
    print("SCENARIO_EVIDENCE " + json.dumps(report, sort_keys=True, ensure_ascii=False))
    manifest = load_scenario_manifest()
    factory = async_sessionmaker(engine, expire_on_commit=False)
    # Keep the pre-BIZ scenario component independent. This owned API fixture
    # explicitly configures its synthetic accounts through normalized records.
    async with factory.begin() as db:
        await assign_test_routing(
            db,
            students=list(await db.scalars(select(User.id).where(User.role == "STUDENT"))),
            staff_purposes=list(
                await db.execute(select(StaffPurpose.staff_id, StaffPurpose.purpose_id))
            ),
        )
    settings = auth_settings.model_copy(
        update={
            "accepted_schema_revisions_raw": SCHEMA_REVISION,
            "login_ip_attempts": 100,
            "login_email_attempts": 100,
        }
    )
    app = create_app(settings, engine_factory=lambda *args, **kwargs: engine)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=ORIGIN
        ) as client:

            async def login(email, role="STUDENT"):
                client.cookies.clear()
                response = await client.post(
                    "/api/v1/auth/login",
                    headers={"Origin": ORIGIN},
                    json={"email": email, "password": config.passwords[role]},
                )
                assert response.status_code == 200, response.text
                assert response.json()["role"] == role
                return {
                    "Origin": ORIGIN,
                    "X-CSRF-Token": client.cookies["prl_csrf"],
                    "Idempotency-Key": "scenario-walkthrough",
                }

            # Empty and foreign-owner personas work with genuine sessions.
            await login(manifest.personas["new"])
            response = await client.get("/api/v1/appointments?page_size=100")
            assert response.status_code == 200 and response.json()["total"] == 0
            profile = await client.get("/api/v1/students/me")
            assert profile.status_code == 200
            assert all(
                profile.json()[key] for key in ("student_code", "faculty", "major", "gender")
            )
            foreign_path = f"/api/v1/appointments/{scenario_id('appointment', 'foreign-upcoming')}"
            assert (await client.get(foreign_path)).status_code == 404

            # A fully occupied morning and an absent staff member exclude those windows.
            async with factory() as db:
                occupied = await db.get(Appointment, scenario_id("appointment", "occupied-1"))
                assert occupied is not None
                day = occupied.starts_at.astimezone(ZoneInfo("Asia/Ho_Chi_Minh")).date().isoformat()
            for allocation in (manifest.occupied_window, manifest.unavailability):
                availability = await client.get(
                    "/api/v1/availability",
                    params={
                        "staff_id": str(seed_id("users", allocation.staff)),
                        "purpose_id": str(seed_id("purposes", allocation.purpose)),
                        "date": day,
                    },
                )
                assert availability.status_code == 200, availability.text
                slots = availability.json()["slots"]
                assert slots  # Afternoon is still served and free.
                assert all(
                    datetime.fromisoformat(slot["starts_at"])
                    .astimezone(ZoneInfo("Asia/Ho_Chi_Minh"))
                    .hour
                    >= 13
                    for slot in slots
                )
            stopped = await client.get(
                "/api/v1/staff",
                params={
                    "purpose_id": str(seed_id("purposes", manifest.stopped_purpose.purpose)),
                    "page_size": 100,
                },
            )
            assert stopped.status_code == 200
            assert str(seed_id("users", manifest.stopped_purpose.staff)) not in {
                item["id"] for item in stopped.json()["items"]
            }

            # The quota error uses a distinct, genuinely free staff/student interval.
            free = report["free_slot"]
            assert isinstance(free, dict)
            free_preview = await client.get(
                "/api/v1/availability",
                params={
                    "staff_id": str(seed_id("users", manifest.quota.staff)),
                    "purpose_id": str(seed_id("purposes", manifest.quota.purpose)),
                    "date": datetime.fromisoformat(free["starts_at"])
                    .astimezone(ZoneInfo("Asia/Ho_Chi_Minh"))
                    .date()
                    .isoformat(),
                },
            )
            assert free_preview.status_code == 200
            assert any(
                datetime.fromisoformat(item["starts_at"])
                == datetime.fromisoformat(free["starts_at"])
                for item in free_preview.json()["slots"]
            )
            headers = await login(manifest.personas["quota"])
            before = await snapshot(engine)
            refused = await client.post(
                "/api/v1/appointments",
                headers=headers,
                json={
                    "staff_id": str(seed_id("users", manifest.quota.staff)),
                    "purpose_id": str(seed_id("purposes", manifest.quota.purpose)),
                    "starts_at": free["starts_at"],
                    "description": None,
                },
            )
            assert (
                refused.status_code == 409
                and refused.json()["error"]["code"] == "BOOKING_QUOTA_EXCEEDED"
            ), refused.text
            after = await snapshot(engine)
            for table in ("appointments", "change_proposals", "notifications", "audit_events"):
                assert after[table] == before[table]

            await login(manifest.personas["history"])
            history = await client.get("/api/v1/appointments?page_size=100")
            assert history.status_code == 200
            async with factory() as db:
                expected = (
                    await db.scalars(
                        select(Appointment).where(
                            Appointment.student_id == seed_id("users", manifest.personas["history"])
                        )
                    )
                ).all()
                notices = (
                    await db.scalars(
                        select(Notification).where(
                            Notification.recipient_id
                            == seed_id("users", manifest.personas["history"])
                        )
                    )
                ).all()
            assert {item["id"] for item in history.json()["items"]} == {
                str(item.id) for item in expected
            }
            assert {item["status"] for item in history.json()["items"]} == {
                "UPCOMING",
                "COMPLETED",
                "NO_SHOW",
                "CANCELLED",
            }
            inbox = await client.get("/api/v1/notifications?page_size=100")
            assert inbox.status_code == 200 and inbox.json()["total"] == len(notices)
            unread = await client.get("/api/v1/notifications?unread_only=true&page_size=100")
            assert unread.status_code == 200 and unread.json()["total"] == sum(
                n.read_at is None for n in notices
            )
            for key, state in (("history-research", "ACCEPTED"),):
                handled = await client.get(
                    f"/api/v1/appointments/{scenario_id('appointment', key)}/change-proposals"
                )
                assert handled.status_code == 200 and handled.json()["items"][0]["status"] == state

            await login(manifest.personas["other_owner"])
            assert (await client.get(foreign_path)).status_code == 200
            await login(manifest.stopped_purpose.staff, "STAFF")
            preferences = await client.get("/api/v1/staff/me/purposes?page_size=100")
            assert preferences.status_code == 200
            assert any(
                item["id"] == str(seed_id("purposes", manifest.stopped_purpose.purpose))
                and item["is_accepting"] is False
                for item in preferences.json()["items"]
            )

            # A seeded pending proposal can be accepted by its owner through the real API.
            pending = next(a for a in manifest.appointments if a.key == "pending-career")
            headers = await login(pending.student)
            path = (
                f"/api/v1/appointments/{scenario_id('appointment', pending.key)}/change-proposals"
            )
            listing = await client.get(path)
            assert listing.status_code == 200
            proposal_id = listing.json()["context"]["pending_proposal_id"]
            async with factory() as db:
                before_audits = await db.scalar(select(func.count()).select_from(AuditEvent))
                before_notices = await db.scalar(select(func.count()).select_from(Notification))
                assert before_audits is not None and before_notices is not None
            accepted = await client.post(f"{path}/{proposal_id}/accept", headers=headers, json={})
            assert accepted.status_code == 200, accepted.text
            assert accepted.json()["status"] == "ACCEPTED"
            async with factory() as db:
                proposal = await db.get(ChangeProposal, UUID(proposal_id))
                appointment = await db.get(Appointment, scenario_id("appointment", pending.key))
                assert proposal is not None and appointment is not None
                assert proposal.status == "ACCEPTED" and appointment.status == "UPCOMING"
                assert appointment.starts_at == proposal.proposed_starts_at
                assert appointment.location == proposal.proposed_location
                assert proposal.resolved_by == appointment.student_id
                assert (
                    await db.scalar(select(func.count()).select_from(AuditEvent))
                    == before_audits + 1
                )
                assert (
                    await db.scalar(select(func.count()).select_from(Notification))
                    == before_notices + 2
                )
    changed = await snapshot(engine)
    with pytest.raises(SeedError, match="persisted rows changed"):
        await load_scenarios(engine, target)
    assert await snapshot(engine) == changed
