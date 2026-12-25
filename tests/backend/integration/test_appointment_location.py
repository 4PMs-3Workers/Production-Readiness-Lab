"""Direct room writes preserve booking state and notify the student atomically."""

import asyncio
from dataclasses import replace
from datetime import timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from tests.backend.integration.test_change_proposals import actor, create, decide, payload
from tests.backend.integration.test_student_cancellation import seed

from app.api.errors import AppError
from app.models import Appointment, AuditEvent, ChangeProposal, Notification, User
from app.schemas.staff_appointments import StaffAppointmentLocationRequest
from app.services import appointment_location as service

pytestmark = pytest.mark.mysql


async def save(env, identifier, *, location="Phòng B204", version=0, previous=None, context=None):
    async with env.factory() as db:
        return await service.update_location(
            db,
            appointment_id=identifier,
            payload=StaffAppointmentLocationRequest(
                location=location,
                expected_proposal_version=version,
                expected_location=previous,
            ),
            context=context or actor(env),
            request_id="location-test",
            settings=env.app.state.settings,
            deadline=asyncio.get_running_loop().time() + 10,
        )


async def effects(env):
    async with env.factory() as db:
        return (
            int(await db.scalar(select(func.count()).select_from(AuditEvent)) or 0),
            int(await db.scalar(select(func.count()).select_from(Notification)) or 0),
        )


async def test_save_room_and_same_value_retry_preserve_schedule_and_notify_once(booking_env):
    env, _, start = booking_env
    start += timedelta(seconds=30, microseconds=123456)
    identifier = await seed(env, start)
    result = await save(env, identifier)
    assert (result.location, result.status, result.proposal_version) == (
        "Phòng B204",
        "UPCOMING",
        1,
    )
    await save(env, identifier)  # A lost response can safely repeat the original request.
    assert await effects(env) == (1, 1)
    async with env.factory() as db:
        row = await db.get(Appointment, identifier)
        assert row is not None
        assert (row.starts_at, row.ends_at, row.duration_minutes, row.status) == (
            start,
            start + timedelta(minutes=30),
            30,
            "UPCOMING",
        )
        assert row.cancelled_at is None
        notice = (await db.scalars(select(Notification))).one()
        assert (notice.recipient_id, notice.appointment_id, notice.event_type) == (
            env.student_id,
            identifier,
            "APPOINTMENT_LOCATION_UPDATED",
        )
        assert await db.scalar(select(func.count()).select_from(ChangeProposal)) == 0


async def test_accepting_pending_time_proposal_keeps_the_directly_saved_room(
    booking_env, policy_settings
):
    env, _, start = booking_env
    identifier = await seed(env, start)
    request = payload(start + timedelta(minutes=30), location="Old proposed room")
    proposal, _ = await create(env, identifier, request, policy_settings)
    await save(env, identifier, version=1)
    async with env.factory() as db:
        row = await db.get(Appointment, identifier)
        assert row is not None and row.status == "CHANGE_PENDING" and row.starts_at == start
        pending = await db.get(ChangeProposal, proposal.id)
        assert pending is not None and pending.proposed_location == "Old proposed room"
    replay, is_replay = await create(env, identifier, request, policy_settings)
    assert is_replay and replay == proposal
    await decide(env, identifier, proposal.id, policy_settings)
    async with env.factory() as db:
        row = await db.get(Appointment, identifier)
        assert row is not None
        assert (row.location, row.starts_at, row.status) == (
            "Phòng B204",
            start + timedelta(minutes=30),
            "UPCOMING",
        )


async def test_concurrent_room_writes_conflict_without_duplicate_notices(booking_env):
    env, _, start = booking_env
    identifier = await seed(env, start)
    results = await asyncio.gather(
        save(env, identifier, location="Room A"),
        save(env, identifier, location="Room B"),
        return_exceptions=True,
    )
    failures = [r for r in results if isinstance(r, AppError)]
    assert len(failures) == 1 and failures[0].code == "APPOINTMENT_LOCATION_CONFLICT"
    assert await effects(env) == (1, 1)


@pytest.mark.parametrize("update_room", [False, True])
async def test_legacy_pending_proposal_room_precedence(booking_env, policy_settings, update_room):
    env, _, start = booking_env
    identifier = await seed(env, start)
    proposal, _ = await create(
        env,
        identifier,
        payload(start + timedelta(minutes=30), location="Legacy room"),
        policy_settings,
    )
    async with env.factory.begin() as db:
        row = await db.get(Appointment, identifier)
        pending = await db.get(ChangeProposal, proposal.id)
        assert row is not None and pending is not None
        row.proposal_version = 0
        pending.created_version = None
        pending.creation_request_key = None
        pending.creation_request_hash = None
    if update_room:
        await save(env, identifier)
    await decide(env, identifier, proposal.id, policy_settings)
    async with env.factory() as db:
        row = await db.get(Appointment, identifier)
        assert row is not None
        assert row.location == ("Phòng B204" if update_room else "Legacy room")


async def test_failed_commit_rolls_back_room_audit_and_notification(booking_env, monkeypatch):
    env, _, start = booking_env
    identifier = await seed(env, start)

    async def fail(*args, **kwargs):
        raise SQLAlchemyError("simulated database failure")

    monkeypatch.setattr(service, "commit_safely", fail)
    with pytest.raises(AppError) as error:
        await save(env, identifier)
    assert error.value.status_code == 503
    assert await effects(env) == (0, 0)
    async with env.factory() as db:
        row = await db.get(Appointment, identifier)
        assert row is not None and row.location is None and row.proposal_version == 0


@pytest.mark.parametrize("status", ["CANCELLED", "COMPLETED", "NO_SHOW"])
async def test_terminal_appointments_cannot_change_room(booking_env, status):
    env, _, start = booking_env
    identifier = await seed(env, start, status)
    with pytest.raises(AppError) as error:
        await save(env, identifier)
    assert error.value.code == "APPOINTMENT_STATE_CONFLICT"
    assert await effects(env) == (0, 0)


async def test_started_and_stale_room_updates_are_rejected(booking_env):
    env, _, start = booking_env
    identifier = await seed(env, start)
    with pytest.raises(AppError) as error:
        await save(env, identifier, version=1)
    assert error.value.code == "APPOINTMENT_LOCATION_CONFLICT"
    async with env.factory.begin() as db:
        row = await db.get(Appointment, identifier)
        assert row is not None
        from app.repositories.users import utc_now

        row.starts_at = await utc_now(db) - timedelta(minutes=1)
        row.ends_at = row.starts_at + timedelta(minutes=30)
    with pytest.raises(AppError) as error:
        await save(env, identifier)
    assert error.value.code == "APPOINTMENT_ALREADY_STARTED"
    assert await effects(env) == (0, 0)


async def login(env, email):
    async with env.factory.begin() as db:
        student = await db.get(User, env.student_id)
        user = await db.scalar(select(User).where(User.email == email))
        assert user is not None and student is not None
        user.password_hash = student.password_hash
    env.client.cookies.clear()
    response = await env.client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "  Good-password!  "},
        headers={"Origin": "http://localhost:3000"},
    )
    assert response.status_code == 200
    csrf = (await env.client.get("/api/v1/auth/csrf")).json()["csrf_token"]
    return {"Origin": "http://localhost:3000", "X-CSRF-Token": csrf}


async def test_http_auth_validation_and_student_inbox_room(booking_env):
    env, _, start = booking_env
    identifier = await seed(env, start)
    path = f"/api/v1/staff/me/appointments/{identifier}/location"
    body = {"location": "Phòng B204", "expected_location": None, "expected_proposal_version": 0}
    headers = await login(env, "student@example.invalid")
    assert (await env.client.put(path, json=body, headers=headers)).status_code == 403
    headers = await login(env, "other-staff@example.invalid")
    assert (await env.client.put(path, json=body, headers=headers)).status_code == 404
    headers = await login(env, "staff@example.invalid")
    assert (await env.client.put(path, json=body)).status_code == 403
    for value in (None, " ", "x" * 501):
        assert (
            await env.client.put(path, json={**body, "location": value}, headers=headers)
        ).status_code == 422
    response = await env.client.put(path, json=body, headers=headers)
    assert response.status_code == 200 and response.json()["location"] == "Phòng B204"
    assert response.headers["cache-control"] == "private, no-store"
    await login(env, "student@example.invalid")
    inbox = (await env.client.get("/api/v1/notifications")).json()["items"]
    notice = next(n for n in inbox if n["event_type"] == "APPOINTMENT_LOCATION_UPDATED")
    assert notice["appointment_location"] == "Phòng B204"
    assert notice["appointment_status"] == "UPCOMING"


async def test_room_race_and_adjacent_slot(booking_env):
    env, _, start = booking_env
    first = await seed(env, start)
    other = replace(env, staff_id=env.other_staff_id, student_id=env.other_student_id)
    second = await seed(other, start + timedelta(minutes=10))
    results = await asyncio.gather(
        save(env, first), save(other, second, location="phòng b 204"), return_exceptions=True
    )
    assert [e.code for e in results if isinstance(e, AppError)] == ["ROOM_OCCUPIED"]
    assert await effects(env) == (1, 1)
    offset = 40 if isinstance(results[0], AppError) else 30
    adjacent = await seed(env, start + timedelta(minutes=offset))
    await save(env, adjacent)
    assert await effects(env) == (2, 2)


async def test_accept_checks_effective_room_at_new_time(booking_env, policy_settings):
    env, _, start = booking_env
    other = replace(env, staff_id=env.other_staff_id, student_id=env.other_student_id)
    identifier = await seed(env, start)
    target = start + timedelta(minutes=30)
    proposal, _ = await create(env, identifier, payload(target), policy_settings)
    await save(env, identifier, version=1)
    await save(other, await seed(other, target))
    with pytest.raises(AppError) as error:
        await decide(env, identifier, proposal.id, policy_settings)
    assert error.value.code == "ROOM_OCCUPIED"
    async with env.factory() as db:
        row = await db.get(Appointment, identifier)
        assert row and row.starts_at == start and row.status == "CHANGE_PENDING"


async def test_room_catalog_access_and_in_use_protection(booking_env):
    env, _, start = booking_env
    admin_path = "/api/v1/admin/rooms"
    staff_path = "/api/v1/staff/me/rooms"
    await login(env, "student@example.invalid")
    assert (await env.client.get(staff_path)).status_code == 403
    await login(env, "staff@example.invalid")
    assert (await env.client.get(admin_path)).status_code == 403
    async with env.factory.begin() as db:
        admin = await db.get(User, env.other_staff_id)
        assert admin
        admin.role = "ADMIN"
    headers = await login(env, "other-staff@example.invalid")
    created = await env.client.post(admin_path, json={"name": "Phòng B204"}, headers=headers)
    assert created.status_code == 200
    await save(env, await seed(env, start))
    for name in (None, "B205"):
        response = await env.client.post(
            admin_path,
            json={"id": created.json()["id"], "expected_name": "Phòng B204", "name": name},
            headers=headers,
        )
        assert response.status_code == 409 and "ROOM_IN_USE" in response.text
    await login(env, "staff@example.invalid")
    response = await env.client.get(staff_path)
    assert response.json() == [created.json()]
    assert response.headers["cache-control"] == "private, no-store"
