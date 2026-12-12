"""BIZ-03 shared policy: correct unit AND specialty AND purpose, never fallback."""

import asyncio
from datetime import timedelta
from uuid import uuid4

import pytest
from sqlalchemy import delete, func, select
from tests.backend.integration.test_booking_service import _create, _payload
from tests.backend.integration.test_catalog_endpoints import sign_in
from tests.backend.integration.test_change_proposals import counts, create, decide, payload
from tests.backend.integration.test_student_cancellation import seed

from app.api.errors import AppError
from app.models import (
    Appointment,
    AuditEvent,
    ChangeProposal,
    Faculty,
    Major,
    Notification,
    Purpose,
    StaffFaculty,
    StaffScope,
    StudentAcademicProfile,
)
from app.repositories import catalog

pytestmark = pytest.mark.mysql


async def set_purposes(env):
    async with env.factory.begin() as db:
        thesis = await db.get(Purpose, env.purpose_id)
        career = await db.get(Purpose, env.other_purpose_id)
        assert thesis is not None and career is not None
        thesis.code, career.code = "THESIS_RESEARCH", "CAREER_INTERNSHIP"


@pytest.mark.parametrize(
    ("career", "read_delay"),
    [
        pytest.param(False, 0, id="academic"),
        pytest.param(True, 0, id="career"),
        pytest.param(True, 1.25, id="slow-catalog"),
    ],
)
@pytest.mark.parametrize(
    "mismatch",
    [
        "other_faculty",
        "other_major",
        "wrong_purpose",
        "revoked_membership",
        "revoked_scope",
        "missing_profile",
    ],
)
async def test_catalog_slots_booking_and_pending_acceptance_share_denial(
    booking_env, policy_settings, career, mismatch, read_delay, monkeypatch
):
    env, day, start = booking_env
    # HTTP and direct-service calls exercise the same correctness-test SQL budget.
    monkeypatch.setattr(env.app.state, "settings", policy_settings)
    original_page = catalog.read_staff_page

    async def delayed_page(*args, **kwargs):
        await asyncio.sleep(read_delay)
        return await original_page(*args, **kwargs)

    monkeypatch.setattr(catalog, "read_staff_page", delayed_page)
    await set_purposes(env)
    purpose_id = env.other_purpose_id if career else env.purpose_id
    original = _payload(env, start).model_copy(update={"purpose_id": purpose_id})
    receipt, _ = await _create(env, original, policy_settings, key="matrix-original")
    proposal, _ = await create(
        env, receipt.id, payload(start + timedelta(minutes=30)), policy_settings
    )
    before = await counts(env)
    async with env.factory() as db:
        row = await db.get(Appointment, receipt.id)
        assert row is not None and row.routing_snapshot is not None
        snapshot = row.routing_snapshot
    async with env.factory.begin() as db:
        profile = await db.get(StudentAcademicProfile, env.student_id)
        assert profile is not None
        if mismatch == "missing_profile":
            await db.delete(profile)
        elif mismatch in {"other_faculty", "other_major"}:
            fid, mid = (uuid4() if mismatch == "other_faculty" else profile.faculty_id), uuid4()
            if mismatch == "other_faculty":
                db.add(Faculty(id=fid, code="OTHER-F", name="Other Faculty"))
                await db.flush()
            db.add(Major(id=mid, faculty_id=fid, code="OTHER-M", name="Other Major"))
            await db.flush()
            profile.faculty_id, profile.major_id = fid, mid
        elif mismatch == "revoked_membership":
            membership = await db.get(StaffFaculty, (env.staff_id, profile.faculty_id))
            assert membership is not None
            membership.is_active = False
        else:
            scope = await db.scalar(
                select(StaffScope).where(
                    StaffScope.staff_id == env.staff_id, StaffScope.purpose_id == purpose_id
                )
            )
            assert scope is not None
            if mismatch == "wrong_purpose":
                await db.delete(scope)
            else:
                scope.is_active = False
    assert (await sign_in(env.client)).status_code == 200
    listing = await env.client.get("/api/v1/staff", params={"purpose_id": str(purpose_id)})
    expected = (
        "STUDENT_ROUTING_PROFILE_REQUIRED"
        if mismatch == "missing_profile"
        else "STAFF_NOT_ELIGIBLE"
    )
    if mismatch == "missing_profile":
        assert listing.status_code == 409 and listing.json()["error"]["code"] == expected
    else:
        assert listing.status_code == 200
        assert str(env.staff_id) not in {row["id"] for row in listing.json()["items"]}
    slots = await env.client.get(
        "/api/v1/availability",
        params={
            "purpose_id": str(purpose_id),
            "staff_id": str(env.staff_id),
            "date": day.isoformat(),
        },
    )
    assert slots.status_code == 409 and slots.json()["error"]["code"] == expected
    body = _payload(env, start + timedelta(hours=1)).model_copy(update={"purpose_id": purpose_id})
    with pytest.raises(AppError) as caught:
        await _create(env, body, policy_settings)
    assert caught.value.code == expected
    with pytest.raises(AppError) as caught:
        await decide(env, receipt.id, proposal.id, policy_settings)
    assert caught.value.code == expected and await counts(env) == before
    async with env.factory() as db:
        row = await db.get(Appointment, receipt.id)
        pending = await db.get(ChangeProposal, proposal.id)
        assert row is not None and pending is not None
        assert row.status == "CHANGE_PENDING" and row.starts_at == start
        assert row.routing_snapshot == snapshot and pending.status == "PENDING"


@pytest.mark.parametrize("career", [False, True])
async def test_valid_scope_books_snapshot_and_allows_current_proposal(
    booking_env, policy_settings, career
):
    env, _, start = booking_env
    await set_purposes(env)
    purpose_id = env.other_purpose_id if career else env.purpose_id
    body = _payload(env, start).model_copy(update={"purpose_id": purpose_id})
    receipt, _ = await _create(env, body, policy_settings, key="snapshot")
    proposal, _ = await create(
        env, receipt.id, payload(start + timedelta(minutes=30)), policy_settings
    )
    await decide(env, receipt.id, proposal.id, policy_settings)
    async with env.factory() as db:
        row = await db.get(Appointment, receipt.id)
        assert row is not None and row.routing_snapshot is not None
        original_snapshot = row.routing_snapshot
        assert original_snapshot["purpose_id"] == str(purpose_id)
        assert row.starts_at == start + timedelta(minutes=30)
        audits = (await db.scalars(select(AuditEvent))).all()
        assert len(audits) == 3
        assert all(a.event_metadata["routing"] == original_snapshot for a in audits)
    async with env.factory.begin() as db:
        scope = await db.get(StaffScope, uuid4())  # No synthetic fallback if the ID is unknown.
        assert scope is None
        await db.execute(
            delete(StudentAcademicProfile).where(StudentAcademicProfile.user_id == env.student_id)
        )
    replay, replayed = await _create(env, body, policy_settings, key="snapshot")
    assert replayed and replay == receipt
    async with env.factory() as db:
        row = await db.get(Appointment, receipt.id)
        assert row is not None and row.routing_snapshot == original_snapshot
        assert await db.scalar(select(func.count()).select_from(Notification)) == 6


async def test_revoked_pending_proposal_stays_pending_without_side_effects(
    booking_env, policy_settings
):
    env, _, start = booking_env
    identifier = await seed(env, start)
    proposal, _ = await create(
        env, identifier, payload(start + timedelta(minutes=30)), policy_settings
    )
    before = await counts(env)
    async with env.factory.begin() as db:
        scope = await db.scalar(
            select(StaffScope).where(
                StaffScope.staff_id == env.staff_id, StaffScope.purpose_id == env.purpose_id
            )
        )
        assert scope is not None
        scope.is_active = False
    with pytest.raises(AppError) as caught:
        await decide(env, identifier, proposal.id, policy_settings)
    assert caught.value.code == "STAFF_NOT_ELIGIBLE" and await counts(env) == before
    with pytest.raises(AppError) as caught:
        await create(
            env,
            identifier,
            payload(start + timedelta(hours=1), version=1, pending_id=proposal.id),
            policy_settings,
            key="revoked",
        )
    assert caught.value.code == "STAFF_NOT_ELIGIBLE" and await counts(env) == before
    async with env.factory() as db:
        row, pending = (
            await db.get(Appointment, identifier),
            await db.get(ChangeProposal, proposal.id),
        )
        assert row is not None and pending is not None
        assert row.status == "CHANGE_PENDING" and row.starts_at == start
        assert pending.status == "PENDING" and row.routing_snapshot is None
    # Historical cancellation/decline remains available under the approved policy.
    await decide(env, identifier, proposal.id, policy_settings, decision="DECLINED")


@pytest.mark.parametrize("code", ["ACADEMIC_ADVISOR", "GENERAL_ADVICE", "OTHER"])
async def test_remaining_purposes_also_require_explicit_scope(booking_env, policy_settings, code):
    env, _, start = booking_env
    purpose_id = env.other_purpose_id if code == "OTHER" else env.purpose_id
    async with env.factory.begin() as db:
        purpose = await db.get(Purpose, purpose_id)
        scope = await db.scalar(
            select(StaffScope).where(
                StaffScope.staff_id == env.staff_id, StaffScope.purpose_id == purpose_id
            )
        )
        assert purpose is not None and scope is not None
        purpose.code, purpose.requires_free_text = code, code == "OTHER"
        scope.is_active = False
    body = _payload(env, start, description="Fictional scoped consultation").model_copy(
        update={"purpose_id": purpose_id}
    )
    with pytest.raises(AppError) as caught:
        await _create(env, body, policy_settings)
    assert caught.value.code == (
        "OTHER_INTAKE_REQUIRED" if code == "OTHER" else "STAFF_NOT_ELIGIBLE"
    )
    async with env.factory.begin() as db:
        scope = await db.scalar(
            select(StaffScope).where(
                StaffScope.staff_id == env.staff_id, StaffScope.purpose_id == purpose_id
            )
        )
        assert scope is not None
        scope.is_active = True
    if code == "OTHER":
        with pytest.raises(AppError) as blocked:
            await _create(env, body, policy_settings)
        assert blocked.value.code == "OTHER_INTAKE_REQUIRED"
        return
    receipt, replayed = await _create(env, body, policy_settings)
    assert not replayed
    async with env.factory() as db:
        row = await db.get(Appointment, receipt.id)
        assert row is not None and row.routing_snapshot is not None
        assert row.routing_snapshot["purpose_id"] == str(purpose_id)
