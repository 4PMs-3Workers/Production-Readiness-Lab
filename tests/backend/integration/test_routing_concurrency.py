"""Real InnoDB fencing: routing revocation versus booking/proposal acceptance."""

import asyncio
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select
from tests.backend.integration.test_booking_service import _context, _create, _payload
from tests.backend.integration.test_change_proposals import create, decide, payload
from tests.backend.integration.test_student_cancellation import seed

from app.api.errors import AppError
from app.models import Appointment, Session, StaffScope, StudentAcademicProfile, User
from app.schemas.routing import MembershipInput, ScopeInput, StaffRoutingPut
from app.services import admin_routing, booking, change_proposals

pytestmark = pytest.mark.mysql


@pytest.mark.parametrize("operation", ["booking", "acceptance"])
@pytest.mark.parametrize("winner", ["admin", "consultation"])
async def test_routing_change_and_consultation_serialize(
    booking_env, policy_settings, monkeypatch, operation, winner
):
    env, _, start = booking_env
    admin_id, session_id = uuid4(), uuid4()
    async with env.factory.begin() as db:
        db.add(
            User(
                id=admin_id,
                email="routing-admin@example.invalid",
                name="Routing Admin",
                role="ADMIN",
                password_hash="unused",
            )
        )
        await db.flush()
        db.add(
            Session(
                id=session_id,
                user_id=admin_id,
                token_hash=uuid4().bytes * 2,
                expires_at=datetime.now(UTC) + timedelta(hours=1),
            )
        )
        profile = await db.get(StudentAcademicProfile, env.student_id)
        assert profile is not None
        faculty_id, major_id = profile.faculty_id, profile.major_id
    context = replace(_context(admin_id), role="ADMIN", session_id=session_id)
    identifier = proposal = None
    if operation == "acceptance":
        identifier = await seed(env, start)
        proposal, _ = await create(
            env, identifier, payload(start + timedelta(minutes=30)), policy_settings
        )

    async def consultation():
        if operation == "booking":
            return await _create(env, _payload(env, start), policy_settings)
        assert proposal is not None and identifier is not None
        return await decide(env, identifier, proposal.id, policy_settings)

    async def revoke():
        body = StaffRoutingPut(
            expected_revision=0,
            memberships=[MembershipInput(faculty_id=faculty_id, is_active=True)],
            scopes=[
                ScopeInput(
                    faculty_id=faculty_id,
                    major_id=major_id,
                    purpose_id=env.purpose_id,
                    is_active=False,
                )
            ],
        )
        async with env.factory() as db:
            return await admin_routing.put_staff(
                db,
                env.staff_id,
                body,
                context=context,
                settings=policy_settings,
                request_id="race-revocation",
            )

    entered, release = asyncio.Event(), asyncio.Event()
    if winner == "admin":
        real = admin_routing.users.lock_by_id

        async def gate(db, value):
            row = await real(db, value)
            if asyncio.current_task() is first and not entered.is_set():
                entered.set()
                await release.wait()
            return row

        monkeypatch.setattr(admin_routing.users, "lock_by_id", gate)
        first = asyncio.create_task(revoke())
        await asyncio.wait_for(entered.wait(), 5)
        second = asyncio.create_task(consultation())
    else:
        module = booking if operation == "booking" else change_proposals
        real_policy = module.require_eligible

        async def policy_gate(*args, **kwargs):
            result = await real_policy(*args, **kwargs)
            entered.set()
            await release.wait()
            return result

        monkeypatch.setattr(module, "require_eligible", policy_gate)
        first = asyncio.create_task(consultation())
        await asyncio.wait_for(entered.wait(), 5)
        second = asyncio.create_task(revoke())
    try:
        done, _ = await asyncio.wait({second}, timeout=0.1)
        assert not done, "The opposite transaction crossed the held service-policy fence"
    finally:
        release.set()
    await first
    if winner == "admin":
        with pytest.raises(AppError) as caught:
            await second
        assert caught.value.code == "STAFF_NOT_ELIGIBLE"
    else:
        await second
    async with env.factory() as db:
        scope = await db.scalar(
            select(StaffScope).where(
                StaffScope.staff_id == env.staff_id, StaffScope.purpose_id == env.purpose_id
            )
        )
        assert scope is not None and not scope.is_active
        rows = (await db.scalars(select(Appointment))).all()
        if operation == "booking":
            assert len(rows) == (0 if winner == "admin" else 1)
            if rows:
                assert rows[0].status == "UPCOMING" and rows[0].routing_snapshot is not None
                assert rows[0].routing_snapshot["revision"] == 0
        else:
            assert len(rows) == 1
            assert rows[0].status == ("CHANGE_PENDING" if winner == "admin" else "UPCOMING")
            assert rows[0].starts_at == start + (
                timedelta() if winner == "admin" else timedelta(minutes=30)
            )
