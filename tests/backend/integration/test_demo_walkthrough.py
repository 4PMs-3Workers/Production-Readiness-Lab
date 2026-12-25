"""Author-run functional replay of DEMO-04; never an independent teammate sign-off."""

import json
import re
from collections import Counter
from contextlib import AsyncExitStack
from datetime import datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.demo.data import load_dataset, seed_id
from app.demo.loader import SCHEMA_REVISION
from app.demo.reset_apply import MAINTENANCE_ACK, apply_reset
from app.demo.reset_preview import preview_reset
from app.factory import create_app
from app.models import Appointment, AuditEvent, Notification, RoutingSetting, ServiceSetting

pytestmark = pytest.mark.mysql
ORIGIN = "http://localhost:3000"
GUIDE = Path(__file__).resolve().parents[3] / "docs/tasks/demo-walkthrough/README.md"


def headers(client):
    return {"Origin": ORIGIN, "X-CSRF-Token": client.cookies["prl_csrf"]}


async def login(client, email, password, role):
    response = await client.post(
        "/api/v1/auth/login",
        headers={"Origin": ORIGIN},
        json={"email": email, "password": password},
    )
    assert response.status_code == 200, response.text
    assert response.json()["role"] == role


async def request(client, method, path, body, status=200, key=None):
    values = headers(client)
    if key:
        values["Idempotency-Key"] = key
    response = await client.request(method, "/api/v1" + path, headers=values, json=body)
    assert response.status_code == status, response.text
    return response.json()


async def test_representative_guide_accounts_business_flows_and_owned_reset(
    owned_demo, auth_settings
):
    env = owned_demo
    base = load_dataset()
    emails = re.findall(r"`([^`\s]+@demo\.example\.invalid)`", GUIDE.read_text(encoding="utf-8"))
    accounts = {a.email: a for a in base.accounts}
    assert len(emails) == len(set(emails)) == 8
    assert Counter(accounts[email].role for email in emails) == {
        "ADMIN": 2,
        "STAFF": 2,
        "STUDENT": 4,
    }
    factory = async_sessionmaker(env.engine, expire_on_commit=False)
    settings = auth_settings.model_copy(update={"accepted_schema_revisions_raw": SCHEMA_REVISION})
    scenario = env.report["scenario"]
    assert isinstance(scenario, dict)
    free = scenario["free_slot"]
    assert isinstance(free, dict)
    ids = scenario["appointments"]
    assert isinstance(ids, dict)
    app = create_app(settings, engine_factory=lambda *a, **kw: env.engine)
    async with app.router.lifespan_context(app), AsyncExitStack() as clients:
        actors = {}
        for email in emails:
            actor = await clients.enter_async_context(
                httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ORIGIN)
            )
            await login(
                actor, email, env.config.seed.passwords[accounts[email].role], accounts[email].role
            )
            actors[email.split("@")[0]] = actor
        admin, second = actors["khue.nguyen"], actors["bao.tran"]
        student, history, quota, other = (
            actors[n] for n in ("nhien.nguyen", "linh.tran", "minh.le", "vy.pham")
        )
        staff, foreign_staff = actors["ha.le"], actors["lan.vo"]
        assert (await student.get("/health/ready")).status_code == 200
        assert (await student.get("/api/v1/appointments")).json()["total"] == 0
        assert (await history.get("/api/v1/appointments")).json()["total"] == 5
        profile = (await student.get("/api/v1/students/me")).json()
        assert all(profile[k] for k in ("student_code", "gender", "faculty", "major"))
        assert (await student.put("/api/v1/students/me", json={})).status_code == 405
        foreign_path = f"/api/v1/appointments/{ids['foreign-upcoming']}"
        assert (await other.get(foreign_path)).status_code == 200
        assert (await student.get(foreign_path)).status_code == 404

        # Current-head S0 uses the same authorized ADMIN API as the guide, no routing SQL fixture.
        faculty, major = str(uuid4()), str(uuid4())
        revision = (await admin.get("/api/v1/admin/routing", params={"kind": "faculties"})).json()[
            "revision"
        ]
        career, thesis = (
            str(seed_id("purposes", code)) for code in ("CAREER_INTERNSHIP", "THESIS_RESEARCH")
        )
        changes = [
            (
                f"faculties/{faculty}",
                {"code": "DEMO_CORE_UNIT", "name": "Core demo unit", "is_active": True},
            ),
            (
                f"majors/{major}",
                {
                    "code": "DEMO_CORE_SPECIALTY",
                    "name": "Core demo specialty",
                    "faculty_id": faculty,
                    "is_active": True,
                },
            ),
        ]
        changes += [
            (f"students/{seed_id('users', email)}", {"faculty_id": faculty, "major_id": major})
            for email in emails
            if accounts[email].role == "STUDENT"
        ]
        for email, purpose in (
            ("ha.le@demo.example.invalid", career),
            ("lan.vo@demo.example.invalid", thesis),
        ):
            changes.append(
                (
                    f"staff/{seed_id('users', email)}",
                    {
                        "memberships": [{"faculty_id": faculty, "is_active": True}],
                        "scopes": [
                            {
                                "faculty_id": faculty,
                                "major_id": major,
                                "purpose_id": purpose,
                                "is_active": True,
                            }
                        ],
                    },
                )
            )
        for path, data in changes:
            result = await request(
                admin, "PUT", "/admin/routing/" + path, {"expected_revision": revision, **data}
            )
            assert result["revision"] == revision + 1
            revision = result["revision"]
        assert (await student.get("/api/v1/students/me")).json() == profile
        staff_id = str(seed_id("users", "ha.le@demo.example.invalid"))
        day = (
            datetime.fromisoformat(free["starts_at"])
            .astimezone(ZoneInfo("Asia/Ho_Chi_Minh"))
            .date()
            .isoformat()
        )
        slots = (
            await student.get(
                "/api/v1/availability",
                params={"date": day, "purpose_id": career, "staff_id": staff_id},
            )
        ).json()["slots"]
        assert any(
            datetime.fromisoformat(s["starts_at"]) == datetime.fromisoformat(free["starts_at"])
            for s in slots
        )
        payload = {
            "purpose_id": career,
            "staff_id": staff_id,
            "starts_at": free["starts_at"],
            "description": None,
        }

        async def counts() -> tuple[int, ...]:
            async with factory() as db:
                values = []
                for model in (Appointment, AuditEvent, Notification):
                    value = await db.scalar(select(func.count()).select_from(model))
                    assert value is not None
                    values.append(value)
                return tuple(values)

        before = await counts()
        refusal = await request(quota, "POST", "/appointments", payload, 409, "guide-quota")
        assert refusal["error"]["code"] == "BOOKING_QUOTA_EXCEEDED"
        assert await counts() == before
        receipt = await request(student, "POST", "/appointments", payload, 201, "guide-booking")
        after_booking = await counts()
        assert after_booking == tuple(
            value + delta for value, delta in zip(before, (1, 1, 2), strict=True)
        )
        assert (
            await request(student, "POST", "/appointments", payload, 200, "guide-booking")
            == receipt
        )
        assert await counts() == after_booking
        identifier = receipt["id"]
        assert (
            await foreign_staff.get(f"/api/v1/staff/me/appointments/{identifier}")
        ).status_code == 404
        proposal_path = f"/staff/me/appointments/{identifier}/change-proposals"
        original = (await student.get(f"/api/v1/appointments/{identifier}")).json()
        context = (await staff.get("/api/v1" + proposal_path)).json()["context"]
        proposed = next(
            s["starts_at"]
            for s in reversed(slots)
            if datetime.fromisoformat(s["starts_at"])
            != datetime.fromisoformat(payload["starts_at"])
        )
        proposal = await request(
            staff,
            "POST",
            proposal_path,
            {
                "expected_proposal_version": context["proposal_version"],
                "expected_pending_proposal_id": context["pending_proposal_id"],
                "proposed_starts_at": proposed,
                "proposed_location": "Fictional demo room",
            },
            201,
            "guide-proposal",
        )
        pending = (await student.get(f"/api/v1/appointments/{identifier}")).json()
        assert (
            pending["status"] == "CHANGE_PENDING" and pending["starts_at"] == original["starts_at"]
        )
        await request(
            student,
            "POST",
            f"/appointments/{identifier}/change-proposals/{proposal['id']}/accept",
            {},
        )
        accepted = (await student.get(f"/api/v1/appointments/{identifier}")).json()
        assert accepted["status"] == "UPCOMING" and accepted["location"] == "Fictional demo room"
        assert datetime.fromisoformat(accepted["starts_at"]) == datetime.fromisoformat(proposed)
        context = (await staff.get("/api/v1" + proposal_path)).json()["context"]
        replacement = await request(
            staff,
            "POST",
            proposal_path,
            {
                "expected_proposal_version": context["proposal_version"],
                "expected_pending_proposal_id": context["pending_proposal_id"],
                "proposed_starts_at": proposed,
                "proposed_location": "Second fictional room",
            },
            201,
            "guide-decline-proposal",
        )
        await request(
            student,
            "POST",
            f"/appointments/{identifier}/change-proposals/{replacement['id']}/decline",
            {},
        )
        assert (await student.get(f"/api/v1/appointments/{identifier}")).json()[
            "status"
        ] == "CANCELLED"
        second_receipt = await request(
            student, "POST", "/appointments", payload, 201, "guide-cancel-booking"
        )
        await request(student, "POST", f"/appointments/{second_receipt['id']}/cancel", {})
        unread = (await history.get("/api/v1/notifications", params={"unread_only": "true"})).json()
        assert unread["total"] > 0
        notice = unread["items"][0]["id"]
        marked = await request(history, "POST", f"/notifications/{notice}/read", {})
        assert await request(history, "POST", f"/notifications/{notice}/read", {}) == marked
        assert (await history.get("/api/v1/notifications", params={"unread_only": "true"})).json()[
            "total"
        ] == unread["total"] - 1

        # Two genuine ADMIN sessions read the same policy, then submit different states.
        policy = (await admin.get("/api/v1/admin/booking-configuration")).json()
        stale = (await second.get("/api/v1/admin/booking-configuration")).json()
        assert stale == policy
        old_revision = policy.pop("updated_at")
        current_quota = policy["max_active_appointments"]
        saved = await request(
            admin,
            "PUT",
            "/admin/booking-configuration",
            {
                **policy,
                "max_active_appointments": current_quota + 1,
                "expected_updated_at": old_revision,
            },
        )
        conflict = await request(
            second,
            "PUT",
            "/admin/booking-configuration",
            {
                **policy,
                "max_active_appointments": current_quota + 2,
                "expected_updated_at": old_revision,
            },
            409,
        )
        assert conflict["error"]["code"] == "BOOKING_CONFIGURATION_VERSION_CONFLICT"
        await request(
            admin,
            "PUT",
            "/admin/booking-configuration",
            {**policy, "expected_updated_at": saved["updated_at"]},
        )
        old_cookie = dict(student.cookies)
        assert (await student.get("/api/v1/auth/me")).status_code == 200

    # No API/worker/client pool is running during the actual guarded reset.
    plan = await preview_reset(env.engine, env.config)
    result = await apply_reset(
        env.engine, env.config, plan, confirmation=plan.confirmation, maintenance=MAINTENANCE_ACK
    )
    assert result["replayed"] is False
    async with factory() as db:
        routing = await db.get(RoutingSetting, 1)
        setting = await db.get(ServiceSetting, 1)
        assert routing is not None and routing.revision == revision
        assert setting is not None and setting.max_active_appointments == current_quota
    restarted = create_app(settings, engine_factory=lambda *a, **kw: env.engine)
    async with restarted.router.lifespan_context(restarted), AsyncExitStack() as reset_clients:
        client = await reset_clients.enter_async_context(
            httpx.AsyncClient(transport=httpx.ASGITransport(app=restarted), base_url=ORIGIN)
        )
        client.cookies.update(old_cookie)
        assert (await client.get("/api/v1/auth/me")).status_code == 401
        for email in emails:
            client.cookies.clear()
            await login(
                client,
                email,
                env.config.seed.passwords[accounts[email].role],
                accounts[email].role,
            )
        client.cookies.clear()
        await login(
            client,
            "nhien.nguyen@demo.example.invalid",
            env.config.seed.passwords["STUDENT"],
            "STUDENT",
        )
        assert (await client.get("/api/v1/appointments")).json()["total"] == 0
        advisers = await client.get("/api/v1/staff", params={"purpose_id": career})
        assert advisers.status_code == 200, advisers.text
        assert staff_id in {item["id"] for item in advisers.json()["items"]}
        assigned_staff = await reset_clients.enter_async_context(
            httpx.AsyncClient(transport=httpx.ASGITransport(app=restarted), base_url=ORIGIN)
        )
        await login(
            assigned_staff,
            "ha.le@demo.example.invalid",
            env.config.seed.passwords["STAFF"],
            "STAFF",
        )

        # R5 uses fresh availability after reset, not the pre-reset free-slot receipt.
        selected = None
        for offset in range(1, 8):
            day = (
                plan.anchor.astimezone(ZoneInfo("Asia/Ho_Chi_Minh")) + timedelta(days=offset)
            ).date()
            availability = await client.get(
                "/api/v1/availability",
                params={"date": day.isoformat(), "purpose_id": career, "staff_id": staff_id},
            )
            assert availability.status_code == 200, availability.text
            if availability.json()["slots"]:
                selected = availability.json()["slots"][0]
                break
        assert selected is not None
        reset_payload = {
            "purpose_id": career,
            "staff_id": staff_id,
            "starts_at": selected["starts_at"],
            "description": None,
        }
        reset_before = await counts()
        reset_receipt = await request(
            client, "POST", "/appointments", reset_payload, 201, "guide-post-reset-booking"
        )
        reset_after = await counts()
        assert reset_after == tuple(
            value + delta for value, delta in zip(reset_before, (1, 1, 2), strict=True)
        )
        assert (
            await request(
                client, "POST", "/appointments", reset_payload, 200, "guide-post-reset-booking"
            )
            == reset_receipt
        )
        assert await counts() == reset_after
        reset_id = reset_receipt["id"]
        reloaded = await client.get(f"/api/v1/appointments/{reset_id}")
        assert reloaded.status_code == 200, reloaded.text
        detail = reloaded.json()
        assert detail["id"] == reset_id and detail["status"] == "UPCOMING"
        assert detail["staff_id"] == staff_id
        assert datetime.fromisoformat(detail["starts_at"]) == datetime.fromisoformat(
            selected["starts_at"]
        )
        listing = await client.get("/api/v1/appointments")
        assert listing.status_code == 200, listing.text
        assert listing.json()["total"] == 1
        assert [item["id"] for item in listing.json()["items"]] == [reset_id]
        assigned = await assigned_staff.get(f"/api/v1/staff/me/appointments/{reset_id}")
        assert assigned.status_code == 200, assigned.text
        assert assigned.json()["id"] == reset_id and assigned.json()["status"] == "UPCOMING"
        student_id = seed_id("users", "nhien.nguyen@demo.example.invalid")
        assert assigned.json()["student_id"] == str(student_id)
        for participant in (client, assigned_staff):
            inbox = await participant.get(
                "/api/v1/notifications", params={"unread_only": "true", "page_size": 100}
            )
            assert inbox.status_code == 200, inbox.text
            notices = [item for item in inbox.json()["items"] if item["appointment_id"] == reset_id]
            assert len(notices) == 1
            assert notices[0]["event_type"] == "APPOINTMENT_CREATED"
            assert notices[0]["appointment_status"] == "UPCOMING"
        async with factory() as db:
            row = await db.get(Appointment, UUID(reset_id))
            assert row is not None and row.status == "UPCOMING"
            assert row.student_id == student_id and row.staff_id == UUID(staff_id)
            audits = (
                await db.scalars(
                    select(AuditEvent).where(
                        AuditEvent.entity_type == "APPOINTMENT", AuditEvent.entity_id == reset_id
                    )
                )
            ).all()
            assert len(audits) == 1 and audits[0].action == "APPOINTMENT_CREATED"
            assert audits[0].actor_id == student_id
            notices = (
                await db.scalars(
                    select(Notification).where(Notification.appointment_id == UUID(reset_id))
                )
            ).all()
            assert len(notices) == 2
            assert {notice.recipient_id for notice in notices} == {student_id, UUID(staff_id)}
            assert all(notice.event_type == "APPOINTMENT_CREATED" for notice in notices)
        assert await counts() == reset_after
    print(
        "DEMO_WALKTHROUGH_EVIDENCE "
        + json.dumps(
            {
                "personas": 8,
                "all_roles_login_before_and_after_reset": True,
                "manual_admin_routing_without_optional_component": True,
                "booking_replay_quota_owner_proposal_accept_decline_cancel_inbox": True,
                "booking_replay_preserves_persisted_counts": True,
                "concurrent_admin_conflict": True,
                "owned_reset_revokes_sessions": True,
                "routing_and_quota_preserved": True,
                "post_reset_booking_replay_and_both_participant_inboxes": True,
                "schema_revision": SCHEMA_REVISION,
                "scenario_identity": {
                    name: scenario[name]
                    for name in (
                        "version",
                        "anchor",
                        "manifest_sha256",
                        "configuration_sha256",
                        "plan_sha256",
                    )
                },
                "verification_kind": (
                    "author-run isolated MySQL/ASGI lab; not teammate or deployment acceptance"
                ),
            },
            sort_keys=True,
        )
    )
