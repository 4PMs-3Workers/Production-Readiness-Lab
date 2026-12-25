"""MOBILE-02 contract proof, with real login, CSRF and committed response loss."""

from datetime import timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.pool import AsyncAdaptedQueuePool
from tests.backend.integration.test_admin_account_endpoints import ORIGIN, write_headers
from tests.backend.integration.test_booking_quota_configuration import (
    BOOKINGS,
    PASSWORD,
    row_count,
    sign_in_student,
)

from app.models import Appointment, AuditEvent, Notification, Purpose, ServiceSetting, User

pytestmark = pytest.mark.mysql


class DropCreated(httpx.ASGITransport):
    async def handle_async_request(self, request):
        response = await super().handle_async_request(request)
        assert response.status_code == 201
        await response.aclose()
        raise httpx.ReadError("Response lost after commit")


async def sign_in(client, username):
    response = await client.post(
        "/api/v1/auth/login",
        json={"email": f"{username}@example.invalid", "password": PASSWORD},
        headers=ORIGIN,
    )
    assert response.status_code == 200


# Use the API pool across sequential requests so the room lock budget does not
# include another TCP handshake. The setup and persistence checks stay independent.
@pytest.mark.parametrize(
    "auth_env", [pytest.param("pooled", id=pytest.HIDDEN_PARAM)], indirect=True
)
@pytest.mark.parametrize("decision", ["accept", "decline", "cancel"])
async def test_student_journey(booking_env, decision):
    env, day, start = booking_env
    pool = env.app.state.engine.pool
    assert isinstance(pool, AsyncAdaptedQueuePool)
    student = env.client
    async with env.factory.begin() as db:
        owner = await db.get(User, env.student_id)
        staff = await db.get(User, env.staff_id)
        other = await db.get(User, env.other_student_id)
        assert owner and staff and other
        staff.password_hash = owner.password_hash
        other.name = owner.name

    await sign_in_student(student)
    assert (await student.get("/api/v1/students/me")).json()["id"] == str(env.student_id)
    assert (await student.get("/api/v1/students/me/routing")).json()["is_complete"]
    purposes = (await student.get("/api/v1/purposes")).json()["items"]
    assert any(item["id"] == str(env.purpose_id) for item in purposes)
    advisors = (await student.get(f"/api/v1/staff?purpose_id={env.purpose_id}")).json()["items"]
    assert any(item["id"] == str(env.staff_id) for item in advisors)
    context = (await student.get("/api/v1/booking-context")).json()
    ids = {"purpose_id": str(env.purpose_id), "staff_id": str(env.staff_id)}
    preview = (await student.get("/api/v1/availability", params={**ids, "date": str(day)})).json()
    assert preview["configuration_revision"] == context["configuration_revision"]
    body = {**ids, "starts_at": preview["slots"][0]["starts_at"], "description": "  A  "}
    headers = {**write_headers(student), "Idempotency-Key": str(uuid4())}
    async with httpx.AsyncClient(
        transport=DropCreated(app=env.app), base_url=student.base_url, cookies=student.cookies
    ) as interrupted:
        with pytest.raises(httpx.ReadError):
            await interrupted.post(BOOKINGS, json=body, headers=headers)

    async with env.factory() as db:
        row = (await db.scalars(select(Appointment))).one()
        assert (row.student_id, row.staff_id, row.purpose_id) == (
            env.student_id,
            env.staff_id,
            env.purpose_id,
        )
        assert (row.starts_at, row.ends_at, row.duration_minutes, row.status) == (
            start,
            start + timedelta(minutes=30),
            30,
            "UPCOMING",
        )
        assert row.other_reason == body["description"]
        identifier = str(row.id)

    # Reauthenticate as the same student before the explicit recovery.
    logged_out = await student.post("/api/v1/auth/logout", headers=write_headers(student))
    assert logged_out.status_code == 204
    denied = await student.get(BOOKINGS)
    assert denied.status_code == 401
    await sign_in_student(student)
    headers = {**write_headers(student), "Idempotency-Key": headers["Idempotency-Key"]}
    replay = await student.post(BOOKINGS, json=body, headers=headers)
    assert replay.status_code == 200 and replay.json()["id"] == identifier
    conflict = await student.post(
        BOOKINGS, json=body, headers={**headers, "Idempotency-Key": str(uuid4())}
    )
    assert conflict.status_code == 409 and conflict.json()["error"]["code"] == "BOOKING_CONFLICT"
    assert await row_count(env.factory, Appointment) == 1
    assert await row_count(env.factory, AuditEvent, AuditEvent.action == "APPOINTMENT_CREATED") == 1
    assert await row_count(env.factory, Notification) == 2
    async with env.factory() as db:
        notices = (await db.scalars(select(Notification))).all()
        assert {n.recipient_id for n in notices} == {env.student_id, env.staff_id}
        assert all(
            n.event_type == "APPOINTMENT_CREATED" and n.appointment_id == UUID(identifier)
            for n in notices
        )
    detail = f"{BOOKINGS}/{identifier}"
    assert (await student.get(detail)).json()["location"] is None
    assert (await student.get(BOOKINGS)).json()["items"][0]["id"] == identifier
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=env.app), base_url=student.base_url
    ) as advisor:
        await sign_in(advisor, "staff")
        target = f"/api/v1/staff/me/appointments/{identifier}"
        proposal = await advisor.post(
            target + "/change-proposals",
            headers={**write_headers(advisor), "Idempotency-Key": str(uuid4())},
            json={
                "expected_proposal_version": 0,
                "expected_pending_proposal_id": None,
                "proposed_starts_at": (start + timedelta(minutes=30)).isoformat(),
                "proposed_location": None,
            },
        )
        assert proposal.status_code == 201
        saved = await advisor.put(
            target + "/location",
            headers=write_headers(advisor),
            json={"expected_proposal_version": 1, "expected_location": None, "location": "B204"},
        )
        assert saved.status_code == 200
        assert saved.json() == {
            "id": identifier,
            "location": "B204",
            "status": "CHANGE_PENDING",
            "proposal_version": 2,
        }
        assert pool.checkedout() == 0

    # An acceptance moves this appointment and must work at the configured limit.
    async with env.factory.begin() as db:
        policy = await db.get(ServiceSetting, 1)
        assert policy is not None
        policy.max_active_appointments = 1

    history = detail + "/change-proposals"
    current = (await student.get(history)).json()["context"]
    assert current["proposal_version"] == 2
    assert current["pending_proposal_id"] == proposal.json()["id"]
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=env.app), base_url=student.base_url
    ) as foreign:
        await sign_in(foreign, "other-student")
        for url in (detail, history):
            assert (await foreign.get(url)).status_code == 404

    url = (
        detail + "/cancel"
        if decision == "cancel"
        else f"{history}/{proposal.json()['id']}/{decision}"
    )
    result = await student.post(url, json={}, headers=write_headers(student))
    assert result.status_code == 200
    before = await row_count(env.factory, AuditEvent), await row_count(env.factory, Notification)
    action = {
        "accept": "CHANGE_PROPOSAL_ACCEPTED",
        "decline": "CHANGE_PROPOSAL_DECLINED",
        "cancel": "APPOINTMENT_CANCELLED",
    }[decision]
    assert await row_count(env.factory, AuditEvent, AuditEvent.action == action) == 1
    assert await row_count(env.factory, Notification, Notification.event_type == action) == 2
    assert await row_count(env.factory, Notification) == 7
    again = await student.post(url, json={}, headers=write_headers(student))
    assert again.status_code == 200 and again.json() == result.json()
    assert before == (
        await row_count(env.factory, AuditEvent),
        await row_count(env.factory, Notification),
    )
    expected = {"accept": "ACCEPTED", "decline": "DECLINED", "cancel": "CANCELLED"}[decision]
    assert (await student.get(history)).json()["items"][0]["status"] == expected
    latest = (await student.get(detail)).json()
    assert latest["location"] == "B204"
    assert latest["status"] == ("UPCOMING" if decision == "accept" else "CANCELLED")
    async with env.factory() as db:
        persisted = await db.get(Appointment, UUID(identifier))
        assert persisted and persisted.status == latest["status"] and persisted.location == "B204"
        assert persisted.starts_at == (
            start + timedelta(minutes=30) if decision == "accept" else start
        )
    final_replay = await student.post(BOOKINGS, json=body, headers=headers)
    assert final_replay.status_code == 200 and final_replay.json() == replay.json()
    assert pool.checkedout() == 0
    assert await row_count(env.factory, Appointment) == 1
    assert await row_count(env.factory, AuditEvent, AuditEvent.action == "APPOINTMENT_CREATED") == 1
    assert before == (
        await row_count(env.factory, AuditEvent),
        await row_count(env.factory, Notification),
    )


@pytest.mark.parametrize("committed", [False, True])
@pytest.mark.parametrize("deactivate", ["purpose", "staff"])
async def test_recovery_not_found_is_definitive_after_catalog_deactivation(
    booking_env, committed, deactivate
):
    env, _, start = booking_env
    client = env.client
    await sign_in_student(client)
    body = dict(
        purpose_id=str(env.purpose_id),
        staff_id=str(env.staff_id),
        starts_at=start.isoformat(),
        description="Synthetic recovery regression",
    )
    headers = {**write_headers(client), "Idempotency-Key": str(uuid4())}
    receipt = None
    if committed:
        created = await client.post(BOOKINGS, json=body, headers=headers)
        assert created.status_code == 201
        receipt = created.json()
    async with env.factory.begin() as db:
        target = await db.get(
            Purpose if deactivate == "purpose" else User,
            env.purpose_id if deactivate == "purpose" else env.staff_id,
        )
        assert target is not None
        target.is_active = False
    replay = await client.post(BOOKINGS, json=body, headers=headers)
    if committed:
        assert replay.status_code == 200 and replay.json() == receipt
    else:
        assert replay.status_code == 404 and replay.json()["error"]["code"] == "NOT_FOUND"
    assert await row_count(env.factory, Appointment) == int(committed)
    assert await row_count(
        env.factory, AuditEvent, AuditEvent.action == "APPOINTMENT_CREATED"
    ) == int(committed)
    assert await row_count(
        env.factory, Notification, Notification.event_type == "APPOINTMENT_CREATED"
    ) == 2 * int(committed)
