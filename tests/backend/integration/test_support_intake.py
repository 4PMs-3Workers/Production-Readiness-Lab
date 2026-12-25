"""BIZ-04 acceptance through the real API and independent MySQL transactions."""

import asyncio
from datetime import datetime, timedelta
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from sqlalchemy import func, select
from tests.backend.integration.login_setup import sign_in_for_setup
from tests.backend.integration.test_catalog_endpoints import CREDENTIALS, ORIGIN

from app.models import (
    Appointment,
    AuditEvent,
    Notification,
    Purpose,
    Room,
    RoutingSetting,
    StaffScope,
    SupportDecision,
    SupportReceipt,
    SupportRequest,
    User,
)

# These cases assert committed state/replay/ownership, not production latency.
# Explicit short-budget behavior is covered in test_support_timeouts.py.
pytestmark = [pytest.mark.mysql, pytest.mark.booking_stress]
BASE = "/api/v1/support-requests"
QUEUE = "/api/v1/admin/support-requests"
INBOX = "/api/v1/notifications"
SUBMIT = {"title": "Chọn hướng học", "description": "Trao đổi hướng học."}


async def post(client, path, data, key=None):
    return await client.post(
        path,
        json=data,
        headers={
            **ORIGIN,
            "X-CSRF-Token": client.cookies["prl_csrf"],
            "Idempotency-Key": str(key or uuid4()),
        },
    )


@pytest.fixture
async def people(booking_env):
    env, _, start = booking_env
    async with env.factory.begin() as db:
        student = await db.get(User, env.student_id)
        assert student
        for name in ["a", "b"]:
            db.add(
                User(
                    name=name,
                    email=f"{name}@example.invalid",
                    password_hash=student.password_hash,
                    role="ADMIN",
                )
            )
        for uid in [env.staff_id, env.other_staff_id]:
            staff = await db.get(User, uid)
            assert staff
            staff.password_hash = student.password_hash
    clients = []
    try:
        for name in ["student", "a", "b", "other-student", "staff", "other-staff"]:
            c = httpx.AsyncClient(
                transport=httpx.ASGITransport(app=env.app), base_url=ORIGIN["Origin"]
            )
            clients.append(c)
            original_settings = env.app.state.settings
            await sign_in_for_setup(env.app, c, {**CREDENTIALS, "email": name + "@example.invalid"})
            assert env.app.state.settings is original_settings
        yield env, start, clients
    finally:
        for c in clients:
            await c.aclose()


def classification(env, v):
    return dict(
        expected_version=v,
        staff_id=str(env.staff_id),
        purpose_id=str(env.purpose_id),
        guidance="Chọn giờ",
    )


async def submit(s):
    key = uuid4()
    r = await post(s, BASE, SUBMIT, key)
    assert r.status_code == 201, r.text
    assert (await post(s, BASE, SUBMIT, key)).json() == r.json()
    return "/" + r.json()["id"]


async def counts(env):
    async with env.factory() as db:
        return [
            await db.scalar(select(func.count()).select_from(m))
            for m in (Appointment, SupportDecision, SupportReceipt, AuditEvent, Notification)
        ]


async def test_intake_roundtrip_and_two_tabs(people):
    env, start, (s, a, b, other, staff, stranger) = people
    r = await submit(s)
    assert (await other.get(BASE + r)).status_code == 404
    assert (await a.get(QUEUE)).json()["items"][0]["version"] == 1
    n = (await a.get(INBOX)).json()["items"][0]
    assert n["support_request_id"] == r[1:] and n["appointment_id"] is None
    read = INBOX + "/" + n["id"] + "/read"
    assert (await post(b, read, {})).status_code == 404
    first = await post(a, read, {})
    assert first.status_code == 200 and first.json() == (await post(a, read, {})).json()
    assert (await a.get(INBOX + "?unread_only=true")).json()["total"] == 0
    assert (await b.get(INBOX + "?unread_only=true")).json()["total"] == 1
    assert (
        await post(
            a, QUEUE + r + "/request-information", dict(expected_version=1, question="Ngành nào?")
        )
    ).status_code == 200
    assert (
        await post(s, BASE + r + "/resubmit", dict(expected_version=2, supplement="Toán"))
    ).status_code == 200
    assert (await b.get(QUEUE + r + "/candidates?purpose_id=" + str(env.purpose_id))).json()[
        "items"
    ]
    gate = asyncio.Barrier(2)

    async def race(client, path, data, key):
        await gate.wait()
        return await post(client, path, data, key)

    decisions = await asyncio.gather(
        *(race(c, QUEUE + r + "/classify", classification(env, 3), uuid4()) for c in [a, b])
    )
    assert sorted(x.status_code for x in decisions) == [200, 409], [x.text for x in decisions]
    view = "/api/v1/staff/me/support-requests" + r
    assert set((await staff.get(view)).json()) == {"id", "state", "purpose_id"}
    assert (await stranger.get(view)).status_code == 404
    async with env.factory.begin() as db:
        policy = await db.get(RoutingSetting, 1)
        assert policy
        policy.revision += 1
    before = await counts(env)
    assert before[:3] == [0, 4, 4]
    keys = [uuid4(), uuid4()]
    intent = {"expected_version": 4, "starts_at": start.isoformat()}
    book = BASE + r + "/book"
    responses = await asyncio.gather(*(race(s, book, intent, k) for k in keys))
    assert sorted(x.status_code for x in responses) == [201, 409], [x.text for x in responses]
    i = next(i for i, x in enumerate(responses) if x.status_code == 201)
    async with env.factory.begin() as db:
        scope = await db.scalar(
            select(StaffScope).where(
                StaffScope.staff_id == env.staff_id, StaffScope.purpose_id == env.purpose_id
            )
        )
        assert scope
        scope.is_active = False
    assert (await post(s, book, intent, keys[i])).json() == responses[i].json()
    assert (await post(s, book, dict(intent, expected_version=5), keys[i])).json()["error"][
        "code"
    ] == "IDEMPOTENCY_CONFLICT"
    assert (await post(other, book, intent, keys[i])).status_code == 404
    assert [x - y for x, y in zip(await counts(env), before, strict=True)] == [1, 1, 1, 2, 2]
    async with env.factory() as db:
        row = await db.get(SupportRequest, UUID(r[1:]))
        appointment = await db.scalar(select(Appointment))
        assert (
            row
            and appointment
            and appointment.support_request_id == row.id
            and row.state == "BOOKED"
        )


@pytest.mark.parametrize("slow_first", [False, True])
@pytest.mark.parametrize("change", ["revoke", "reclassify"])
@pytest.mark.parametrize("book_first", [True, False])
async def test_policy_and_request_lock_order(people, monkeypatch, change, book_first, slow_first):
    from app.repositories import appointments
    from app.services import support

    env, start, (s, a, b, *_) = people
    assert env.app.state.settings.request_timeout_seconds == 20
    assert env.app.state.settings.db_query_timeout_seconds == 10
    assert env.app.state.settings.db_lock_timeout_seconds == 5
    r = await submit(s)
    path = QUEUE + r + "/classify"
    assert (await post(a, path, classification(env, 1))).status_code == 200
    before = await counts(env)
    intent = {"expected_version": 2, "starts_at": start.isoformat()}
    key = uuid4()
    book = BASE + r + "/book"
    barrier = asyncio.Barrier(2)
    first_locked = asyncio.Event()
    second_started = asyncio.Event()

    async def observe_waiter():
        from sqlalchemy import text

        await second_started.wait()
        # Use a third connection so observing the waiter never releases the winner.
        query = text("""
            SELECT 1 FROM performance_schema.data_lock_waits w
            JOIN performance_schema.data_locks l
              ON l.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID AND l.ENGINE = w.ENGINE
            WHERE l.OBJECT_SCHEMA = DATABASE() AND l.LOCK_STATUS = 'WAITING'
            LIMIT 1
        """)
        async with asyncio.timeout(3), env.factory() as observer:
            while not await observer.scalar(query):
                await asyncio.sleep(0)

    original = support.apply_locked

    transition = support.transition

    async def synchronize(*args, **kwargs):
        # Both authenticated clients must finish throttling before the DB deadline starts.
        await barrier.wait()
        return await transition(*args, **kwargs)

    async def observe(db, ctx, settings, request_id, k, action, *args):
        if (action == "book") == book_first:
            result = await original(db, ctx, settings, request_id, k, action, *args)
            if slow_first:
                await asyncio.sleep(1.15)
            first_locked.set()
            await observe_waiter()
            return result
        await first_locked.wait()
        second_started.set()
        return await original(db, ctx, settings, request_id, k, action, *args)

    monkeypatch.setattr(support, "transition", synchronize)
    monkeypatch.setattr(support, "apply_locked", observe)

    async def booking():
        return await post(s, book, intent, key)

    async def update():
        if change == "reclassify":
            return await post(
                b, path, dict(classification(env, 2), staff_id=str(env.other_staff_id))
            )
        await barrier.wait()
        if book_first:
            await first_locked.wait()
        async with env.factory.begin() as db:
            if book_first:
                second_started.set()
            await appointments.lock_service_settings_for_account_change(db)
            scope = await db.scalar(
                select(StaffScope).where(
                    StaffScope.staff_id == env.staff_id, StaffScope.purpose_id == env.purpose_id
                )
            )
            assert scope
            scope.is_active = False
            await db.flush()
            if not book_first:
                first_locked.set()
                await observe_waiter()

    # Coordinate at the start of the transaction, before either participant can block.
    response, decision = await asyncio.wait_for(asyncio.gather(booking(), update()), 10)
    assert response.status_code == (201 if book_first else 409), response.text
    if decision is not None:
        assert decision.status_code == (409 if book_first else 200), decision.text
    monkeypatch.setattr(support, "transition", transition)
    if book_first:
        assert (await post(s, book, intent, key)).json() == response.json()
    delta = [x - y for x, y in zip(await counts(env), before, strict=True)]
    assert delta == (
        [1, 1, 1, 2, 2] if book_first else [0, 1, 1, 1, 1] if change == "reclassify" else [0] * 5
    )
    async with env.factory() as db:
        row = await db.get(SupportRequest, UUID(r[1:]))
        assert row and row.state == ("BOOKED" if book_first else "CLASSIFIED")
        assert await appointments.count_blocking_for_student(db, student_id=env.student_id) == int(
            book_first
        )


async def test_failure_rollback_unknown_commit_and_recovery(people, monkeypatch):
    env, _, _ = people
    assert_intake_deadlines(env.app, request=20.0, query=10.0, lock=5.0)
    await exercise_rollback_and_recovery(people, monkeypatch)


async def exercise_rollback_and_recovery(people, monkeypatch):
    """Run the same failure injections and persisted-effect checks under both policies."""
    from sqlalchemy.exc import OperationalError

    from app.core.transactions import CommitOutcomeUnknown
    from app.services import support

    env, start, (s, a, *_) = people
    r = await submit(s)
    assert (await post(a, QUEUE + r + "/classify", classification(env, 1))).status_code == 200
    book = BASE + r + "/book"
    intent = {"expected_version": 2, "starts_at": start.isoformat()}
    key = uuid4()
    before = await counts(env)
    original = support.insert_locked_booking

    async def abort(*args, **kwargs):
        await original(*args, **kwargs)
        raise OperationalError(None, None, Exception("injected"))

    monkeypatch.setattr(support, "insert_locked_booking", abort)
    assert (await post(s, book, intent, key)).status_code == 503
    assert before == await counts(env)
    assert (await s.get(BASE + r)).json()["state"] == "CLASSIFIED"
    monkeypatch.setattr(support, "insert_locked_booking", original)

    # Fail after each actual flush, including late history/receipt writes.
    from sqlalchemy import event
    from sqlalchemy.orm import Session

    for model in (
        Appointment,
        AuditEvent,
        Notification,
        SupportRequest,
        SupportDecision,
        SupportReceipt,
    ):

        def after_flush(session, flush_context, target=model):
            if any(isinstance(obj, target) for obj in [*session.new, *session.dirty]):
                raise OperationalError(None, None, Exception("injected after flush"))

        event.listen(Session, "after_flush", after_flush)
        try:
            failed = await post(s, book, intent, key)
            assert failed.status_code == 503, (model, failed.text)
        finally:
            event.remove(Session, "after_flush", after_flush)
        assert before == await counts(env)
        assert (await s.get(BASE + r)).json()["state"] == "CLASSIFIED"

    async def lost(db, transaction):
        await transaction.commit()
        await db.invalidate()
        raise CommitOutcomeUnknown()

    monkeypatch.setattr(support, "commit_safely", lost)
    replay = await post(s, book, intent, key)
    assert replay.status_code == 200, replay.text
    assert (await post(s, book, intent, key)).json() == replay.json()
    assert [x - y for x, y in zip(await counts(env), before, strict=True)] == [1, 1, 1, 2, 2]


async def test_closed_private_errors_and_revoked_admin(people):
    env, _, (s, a, b, other, *_) = people
    for actor, root, action in [(s, BASE, "withdraw"), (a, QUEUE, "close")]:
        r = await submit(s)
        error = await other.get(BASE + r)
        assert error.status_code == 404 and error.headers["cache-control"] == "private, no-store"
        assert (
            await s.post(
                BASE + r + "/withdraw",
                json={"reason": "test", "expected_version": 1},
                headers={"Idempotency-Key": str(uuid4())},
            )
        ).status_code == 403
        assert (
            await post(actor, root + r + "/" + action, dict(reason=" ", expected_version=1))
        ).status_code == 422
        result = await post(
            actor, root + r + "/" + action, dict(reason="Đã xử lý", expected_version=1)
        )
        assert result.json()["state"] == "CLOSED"
        assert (await post(b, QUEUE + r + "/classify", classification(env, 2))).status_code == 409
    async with env.factory.begin() as db:
        admin = await db.scalar(select(User).where(User.email == "a@example.invalid"))
        assert admin
        admin.is_active = False
    assert (await a.get(QUEUE)).status_code in (401, 403)
    assert (await a.get(INBOX)).status_code in (401, 403)
    assert (await b.get(QUEUE)).status_code == 200


@pytest.mark.parametrize("revoked_scope", [False, True])
async def test_legacy_other_replay_proposal_and_direct_cutover(
    booking_env, policy_settings, mysql_engine, revoked_scope
):
    from tests.backend.integration.test_booking_service import _create, _payload, _seed_appointment
    from tests.backend.integration.test_change_proposals import create, decide, payload

    from app.core.errors import AppError
    from app.models import Purpose

    env, _, start = booking_env
    original = _payload(env, start, description="Fictional")
    receipt, _ = await _create(env, original, policy_settings, key="legacy")
    proposal, _ = await create(
        env, receipt.id, payload(start + timedelta(minutes=30)), policy_settings
    )
    async with env.factory.begin() as db:
        old = await db.get(Purpose, env.other_purpose_id)
        assert old
        old.code = "UNUSED"
        await db.flush()
        purpose = await db.get(Purpose, env.purpose_id)
        assert purpose
        purpose.code = "OTHER"
    from sqlalchemy import text
    from tests.backend.integration.test_routing_migration import revision

    # Historical and upcoming OTHER rows keep their stored lifecycle and quota meaning.
    for days, status in [(-3, "COMPLETED"), (-2, "CANCELLED"), (2, "UPCOMING")]:
        identifier = await _seed_appointment(
            env,
            student_id=env.student_id,
            staff_id=env.staff_id,
            purpose_id=env.purpose_id,
            starts_at=start + timedelta(days=days),
            status="UPCOMING" if status == "COMPLETED" else status,
        )
        if status == "COMPLETED":
            async with env.factory.begin() as db:
                historical = await db.get(Appointment, identifier)
                assert historical
                historical.status = status
                historical.outcome_at = start + timedelta(days=days, minutes=45)
                historical.outcome_by = env.staff_id
    await revision(mysql_engine, "downgrade", "20261211_1200_faculty_routing")

    async def inventory():
        async with mysql_engine.connect() as db:
            return [
                list((await db.execute(text(f"SELECT {columns} FROM {table} ORDER BY id"))).all())
                for table, columns in (
                    (
                        "appointments",
                        "id,status,starts_at,duration_minutes,creation_request_key,creation_request_hash",
                    ),
                    ("notifications", "id,appointment_id,event_type,read_at,recipient_id"),
                    ("audit_events", "id,actor_id,action,entity_id"),
                    ("change_proposals", "id,status,appointment_id"),
                    ("users", "id,role,deleted_at,is_active"),
                    ("service_settings", "id,max_active_appointments"),
                    ("purposes", "id,code,is_active"),
                )
            ]

    previous = await inventory()
    await revision(mysql_engine, "upgrade", "head")
    assert previous == await inventory()
    assert await _create(env, original, policy_settings, key="legacy") == (receipt, True)
    with pytest.raises(AppError) as err:
        await _create(env, original, policy_settings, key="new")
    assert err.value.code == "OTHER_INTAKE_REQUIRED"
    if revoked_scope:
        async with env.factory.begin() as db:
            scope = await db.scalar(
                select(StaffScope).where(
                    StaffScope.staff_id == env.staff_id,
                    StaffScope.purpose_id == env.purpose_id,
                )
            )
            assert scope
            scope.is_active = False
        before = await counts(env)
        with pytest.raises(AppError) as refusal:
            await decide(env, receipt.id, proposal.id, policy_settings)
        assert refusal.value.code == "STAFF_NOT_ELIGIBLE"
        assert await counts(env) == before
        from app.models import ChangeProposal

        async with env.factory() as db:
            pending = await db.get(ChangeProposal, proposal.id)
            assert pending and pending.status == "PENDING"
        return
    await decide(env, receipt.id, proposal.id, policy_settings)
    async with env.factory() as db:
        row = await db.get(Appointment, receipt.id)
        assert row and row.starts_at == start + timedelta(minutes=30)


async def test_eligible_profile_move_quota_and_storage_constraints(people, policy_settings):
    from sqlalchemy import update
    from sqlalchemy.exc import IntegrityError
    from tests.backend.integration.test_booking_service import _create, _payload

    from app.models import Major, ServiceSetting, StudentAcademicProfile
    from app.repositories import appointments

    env, start, (s, a, *_) = people
    existing, _ = await _create(env, _payload(env, start), policy_settings)
    async with env.factory.begin() as db:
        await db.execute(update(ServiceSetting).values(max_active_appointments=1))
    r = await submit(s)
    rid = UUID(r[1:])
    assert (await post(a, QUEUE + r + "/classify", classification(env, 1))).status_code == 200
    assert not (await a.get(QUEUE + "?state=CLASSIFIED")).json()["items"][0]["needs_review"]
    book = BASE + r + "/book"
    intent = {"expected_version": 2, "starts_at": (start + timedelta(minutes=30)).isoformat()}
    before = await counts(env)
    assert (await post(s, book, intent)).json()["error"]["code"] == "BOOKING_QUOTA_EXCEEDED"
    assert (await post(s, book, dict(intent, staff_id=str(env.other_staff_id)))).status_code == 422
    assert await counts(env) == before
    async with env.factory.begin() as db:
        await db.execute(update(ServiceSetting).values(max_active_appointments=2))
        profile = await db.get(StudentAcademicProfile, env.student_id)
        assert profile
        old = profile.major_id
        mid = uuid4()
        db.add(Major(id=mid, faculty_id=profile.faculty_id, code="MOVED", name="Changed"))
        await db.flush()
        profile.major_id = mid
        db.add(
            StaffScope(
                staff_id=env.staff_id,
                purpose_id=env.purpose_id,
                faculty_id=profile.faculty_id,
                major_id=mid,
            )
        )
        await db.execute(update(RoutingSetting).values(revision=RoutingSetting.revision + 1))
    assert (await post(s, book, dict(intent, starts_at=start.isoformat()))).json()["error"][
        "code"
    ] == "BOOKING_CONFLICT"
    assert await counts(env) == before
    created = await post(s, book, intent)
    assert created.status_code == 201, created.text
    async with env.factory() as db:
        request = await db.get(SupportRequest, rid)
        row = await db.get(Appointment, UUID(created.json()["appointment"]["id"]))
        assert request and request.submitted_major_id == old and request.version == 3
        assert row and row.routing_snapshot and row.routing_snapshot["major_id"] == str(mid)
        assert await appointments.count_blocking_for_student(db, student_id=env.student_id) == 2
    with pytest.raises(IntegrityError):
        async with env.factory.begin() as db:
            await db.execute(
                update(Appointment)
                .where(Appointment.id == existing.id)
                .values(support_request_id=rid)
            )
    with pytest.raises(IntegrityError):
        async with env.factory.begin() as db:
            await db.execute(
                update(SupportRequest).where(SupportRequest.id == rid).values(owner_id=uuid4())
            )


@pytest.mark.parametrize("outcome", ["cancel", "complete"])
async def test_link_survives_appointment_lifecycle(people, policy_settings, outcome):
    from tests.backend.integration.test_change_proposals import create, decide, payload

    from app.repositories import appointments
    from app.repositories.users import utc_now

    env, start, (student, admin, _, _, staff, _) = people
    request = await submit(student)
    classify = QUEUE + request + "/classify"
    other = dict(classification(env, 1), purpose_id=str(env.other_purpose_id))
    assert (await post(admin, classify, other)).json()["error"]["code"] == "OTHER_INTAKE_REQUIRED"
    assert (await post(admin, classify, classification(env, 1))).status_code == 200
    path = BASE + request + "/book"
    intent = {"expected_version": 2, "starts_at": start.isoformat()}
    key = uuid4()
    booked = await post(student, path, intent, key)
    assert booked.status_code == 201, booked.text
    aid = UUID(booked.json()["appointment"]["id"])
    proposal, _ = await create(env, aid, payload(start + timedelta(minutes=30)), policy_settings)
    await decide(env, aid, proposal.id, policy_settings)
    assert (await student.get(BASE + request)).json()["appointment_id"] == str(aid)
    if outcome == "cancel":
        response = await post(
            student, f"/api/v1/appointments/{aid}/cancel", {"reason": "Change of plan"}
        )
    else:
        # Move the lab appointment into the past so the real outcome endpoint is eligible.
        async with env.factory.begin() as db:
            appointment = await db.get(Appointment, aid)
            assert appointment
            appointment.ends_at = await utc_now(db) - timedelta(hours=1)
            appointment.starts_at = appointment.ends_at - timedelta(
                minutes=appointment.duration_minutes
            )
        response = await post(
            staff, f"/api/v1/staff/me/appointments/{aid}/outcome", {"status": "COMPLETED"}
        )
    assert response.status_code == 200, response.text
    before = await counts(env)
    assert (await staff.get("/api/v1/staff/me/support-requests" + request)).status_code == 404
    assert (await student.get(BASE + request)).json()["state"] == "BOOKED"
    assert (await post(student, path, intent, key)).json() == booked.json()
    assert (await post(student, path, dict(intent, expected_version=3))).status_code == 409
    assert (await post(admin, classify, classification(env, 3))).status_code == 409
    assert await counts(env) == before
    async with env.factory() as db:
        assert (
            await db.scalar(
                select(Appointment.id).where(Appointment.support_request_id == UUID(request[1:]))
            )
            == aid
        )
        assert await appointments.count_blocking_for_student(db, student_id=env.student_id) == 0


async def test_cursor_scope_rate_window_and_staff_access_revocation(people):
    env, _, (student, admin, peer, _, original, replacement) = people
    ids = []
    for index in range(5):
        payload = SUBMIT if index else {**SUBMIT, "title": "e\u0301" * 120}
        response = await post(student, BASE, payload)
        assert response.status_code == 201
        ids.append(response.json()["id"])
        if not index:
            detail = await student.get(BASE + "/" + ids[-1])
            assert detail.json()["title"] == "é" * 120
    before = await counts(env)
    limited = await post(student, BASE, SUBMIT)
    assert limited.status_code == 429 and int(limited.headers["retry-after"]) > 0
    assert await counts(env) == before
    first = (await admin.get(QUEUE, params={"limit": 2})).json()
    query = {"limit": 2, "cursor": first["next_cursor"]}
    assert (await peer.get(QUEUE, params=query)).status_code == 422
    assert (await admin.get(QUEUE, params={**query, "state": "CLOSED"})).status_code == 422
    seen = list(first["items"])
    while query["cursor"]:
        page = (await admin.get(QUEUE, params=query)).json()
        seen.extend(page["items"])
        query["cursor"] = page["next_cursor"]
        assert len(seen) <= len(ids)
    assert [item["id"] for item in seen] == ids[::-1]
    rid = "/" + ids[0]
    decision = QUEUE + rid + "/classify"
    staff_path = "/api/v1/staff/me/support-requests" + rid
    assert (await post(admin, decision, classification(env, 1))).status_code == 200
    assert (await original.get(staff_path)).status_code == 200
    changed = dict(classification(env, 2), staff_id=str(env.other_staff_id))
    assert (await post(peer, decision, changed)).status_code == 200
    assert (await original.get(staff_path)).status_code == 404
    assert (await replacement.get(staff_path)).status_code == 200
    assert (
        await post(student, BASE + rid + "/withdraw", {"expected_version": 3, "reason": "Resolved"})
    ).status_code == 200
    assert (await replacement.get(staff_path)).status_code == 404


def assert_intake_deadlines(app, request, query, lock):
    from app.core.catalog_http import PrivateApiHttpMiddleware

    middleware = next(item for item in app.user_middleware if item.cls is PrivateApiHttpMiddleware)
    for settings in (app.state.settings, middleware.kwargs["settings"]):
        assert settings.request_timeout_seconds == request
        assert settings.db_query_timeout_seconds == query
        assert settings.db_lock_timeout_seconds == lock


@pytest.fixture
async def intake_runtime_url(mysql_engine):
    """Provision the deployed grants using only the administrative connection."""
    from pathlib import Path

    from sqlalchemy import text

    user = "intake_" + uuid4().hex[:16]
    password = uuid4().hex
    schema = mysql_engine.url.database
    assert schema and schema.startswith("prl_models_test_")
    grants = Path(__file__).resolve().parents[3] / "tools/deploy/mysql/grants.sql"
    async with mysql_engine.begin() as db:
        await db.execute(
            text(f"CREATE USER '{user}'@'%' IDENTIFIED BY :secret"), {"secret": password}
        )
    try:
        async with mysql_engine.begin() as db:
            for line in grants.read_text(encoding="utf-8").splitlines():
                if line.startswith("GRANT ") and "'prl_runtime'@'%'" in line:
                    line = line.replace(", 'prl_seed'@'%'", "").replace(
                        "'prl_runtime'", f"'{user}'"
                    )
                    await db.execute(text(line.replace("prl.", f"`{schema}`.")))
        yield mysql_engine.url.set(username=user, password=password)
    finally:
        async with mysql_engine.begin() as db:
            await db.execute(text(f"DROP USER '{user}'@'%'"))


async def test_intake_cold_runtime_submit_under_default_deadlines(
    people, intake_runtime_url, auth_settings
):
    from sqlalchemy import event

    from app.core.database import create_database_engine
    from app.factory import create_app

    env, _, (student, *_) = people
    connected = asyncio.Event()

    def engine_factory(_url, **options):
        runtime = create_database_engine(intake_runtime_url, **options)

        @event.listens_for(runtime.sync_engine, "first_connect")
        def first_connect(connection, record):
            connected.set()

        return runtime

    # Reuse only the student's session. The runtime app must not inherit any
    # correctness budgets from the fixture that performed the login.
    app = create_app(auth_settings, engine_factory=engine_factory)
    assert_intake_deadlines(app, request=3.0, query=1.0, lock=0.5)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url=ORIGIN["Origin"],
            cookies=student.cookies,
        ) as client,
    ):
        key = uuid4()
        assert not connected.is_set()
        created = await post(client, BASE, SUBMIT, key)
        assert created.status_code == 201, created.text
        assert connected.is_set()
        rid = UUID(created.json()["id"])
        assert created.json() == {"id": str(rid), "state": "AWAITING_CLASSIFICATION", "version": 1}
        assert await counts(env) == [0, 1, 1, 1, 2]
        replay = await post(client, BASE, SUBMIT, key)
        assert replay.status_code == 200 and replay.json() == created.json()
        assert await counts(env) == [0, 1, 1, 1, 2]
        async with env.factory() as db:
            request = (await db.scalars(select(SupportRequest))).one()
            assert request.id == rid and request.owner_id == env.student_id
            assert request.state == "AWAITING_CLASSIFICATION" and request.version == 1
            receipt = await db.get(SupportReceipt, (env.student_id, key))
            assert (
                receipt and receipt.support_request_id == rid and receipt.receipt == created.json()
            )


@pytest.mark.runtime_grants
@pytest.mark.parametrize("runtime_lock_delay", [0.0, 0.65], ids=["normal", "slow-runtime-lock"])
async def test_intake_with_deployed_runtime_grants(
    people, intake_runtime_url, monkeypatch, runtime_lock_delay
):
    from sqlalchemy import text
    from sqlalchemy.exc import DBAPIError
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

    from app.core.database import create_database_engine
    from app.repositories import users

    env, start, (student, admin, *_) = people
    assert_intake_deadlines(env.app, request=20.0, query=10.0, lock=5.0)
    runtime = create_database_engine(intake_runtime_url)
    original = env.app.state.session_factory
    try:
        env.app.state.session_factory = async_sessionmaker(runtime, expire_on_commit=False)
        lock_by_id = users.lock_by_id
        runtime_lock_calls = 0

        async def runtime_lock(db: AsyncSession, user_id: UUID) -> User | None:
            nonlocal runtime_lock_calls
            if db.bind is runtime:
                runtime_lock_calls += 1
                await asyncio.sleep(runtime_lock_delay)
            return await lock_by_id(db, user_id)

        monkeypatch.setattr(users, "lock_by_id", runtime_lock)
        async with runtime.begin() as db:
            # Receipt/history immutability remains enforced by the deployed grants.
            for statement in (
                "UPDATE support_receipts SET result_version = result_version",
                "DELETE FROM support_decisions",
                "DELETE FROM audit_events",
                "UPDATE support_requests SET owner_id = owner_id",
            ):
                with pytest.raises(DBAPIError) as denied:
                    await db.execute(text(statement))
                assert denied.value.orig is not None
                assert denied.value.orig.args[0] in (1142, 1143)
        rid = await submit(student)
        classified = await post(admin, QUEUE + rid + "/classify", classification(env, 1))
        assert classified.status_code == 200, classified.text
        intent = {"expected_version": 2, "starts_at": start.isoformat()}
        key = uuid4()
        result = await post(student, BASE + rid + "/book", intent, key)
        assert result.status_code == 201, result.text
        assert (await post(student, BASE + rid + "/book", intent, key)).json() == result.json()
        assert (await admin.get(INBOX)).json()["total"] == 1
        assert runtime_lock_calls > 0
        assert await counts(env) == [1, 3, 3, 4, 5]
        async with env.factory() as db:
            request = await db.get(SupportRequest, UUID(rid[1:]))
            appointment = await db.scalar(select(Appointment))
            assert request and request.state == "BOOKED" and request.version == 3
            assert appointment and appointment.support_request_id == request.id
            assert str(appointment.id) == result.json()["appointment"]["id"]
    finally:
        env.app.state.session_factory = original
        await runtime.dispose()


async def test_lost_http_response_recovers_only_the_committed_receipt(people):
    from app.repositories import appointments

    env, start, (student, admin, *_) = people
    request = await submit(student)
    assert (
        await post(admin, QUEUE + request + "/classify", classification(env, 1))
    ).status_code == 200
    path = BASE + request + "/book"
    key = uuid4()
    intent = {"expected_version": 2, "starts_at": start.isoformat()}
    before = await counts(env)

    async def drop_response(scope, receive, send):
        async def discard(message):
            pass

        await env.app(scope, receive, discard)
        # The complete application response has been produced after COMMIT.
        raise httpx.ReadError("Injected lost response")

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=drop_response),
        base_url=ORIGIN["Origin"],
        cookies=student.cookies,
    ) as connection:
        with pytest.raises(httpx.ReadError, match="Injected lost response"):
            await post(connection, path, intent, key)
    committed = await counts(env)
    assert [x - y for x, y in zip(committed, before, strict=True)] == [1, 1, 1, 2, 2]
    receipt = await post(student, path, intent, key)
    assert receipt.status_code == 200, receipt.text
    assert receipt.json() == (await post(student, path, intent, key)).json()
    assert await counts(env) == committed
    async with env.factory() as db:
        row = await db.get(SupportRequest, UUID(request[1:]))
        appointment = await db.scalar(
            select(Appointment).where(Appointment.support_request_id == UUID(request[1:]))
        )
        assert row and row.state == "BOOKED" and row.version == 3
        assert appointment and str(appointment.id) == receipt.json()["appointment"]["id"]
        assert await appointments.count_blocking_for_student(db, student_id=env.student_id) == 1


@pytest.mark.parametrize("slow_submit", [False, True])
@pytest.mark.parametrize("normal_first", [True, False])
async def test_booking_key_scope_keeps_original_header_text(
    people, policy_settings, normal_first, slow_submit, monkeypatch
):
    from tests.backend.integration.test_booking_service import _create, _payload

    from app.core.errors import AppError

    env, start, (student, admin, *_) = people
    if slow_submit:
        from sqlalchemy import text

        from app.services import support

        original_route = support.student_route

        async def delayed_route(db, owner):
            await db.execute(text("SELECT SLEEP(1.15)"))
            return await original_route(db, owner)

        monkeypatch.setattr(support, "student_route", delayed_route)
    rid = await submit(student)
    assert (await post(admin, QUEUE + rid + "/classify", classification(env, 1))).status_code == 200
    key = "A0000000-0000-4000-8000-000000000001"
    intent = {"expected_version": 2, "starts_at": start.isoformat()}
    regular = _payload(env, start + timedelta(minutes=30))
    if normal_first:
        await _create(env, regular, policy_settings, key=key)
        before = await counts(env)
        response = await post(student, BASE + rid + "/book", intent, key)
        assert response.status_code == 409, response.text
        assert response.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"
        detail = (await student.get(BASE + rid)).json()
        assert detail["state"] == "CLASSIFIED" and detail["version"] == 2
        assert detail.get("appointment_id") is None
    else:
        created = await post(student, BASE + rid + "/book", intent, key)
        assert created.status_code == 201, created.text
        before = await counts(env)
        with pytest.raises(AppError) as conflict:
            await _create(env, regular, policy_settings, key=key)
        assert conflict.value.code == "IDEMPOTENCY_CONFLICT"
        assert (await post(student, BASE + rid + "/book", intent, key)).json() == created.json()
    assert await counts(env) == before


@pytest.mark.parametrize("required", [True, False])
async def test_support_slots_refresh_requirements_and_preserve_public_contract(people, required):
    env, start, (s, a, *_rest) = people
    r = await submit(s)
    assert (await post(a, QUEUE + r + "/classify", classification(env, 1))).status_code == 200
    async with env.factory.begin() as db:
        purpose = await db.get(Purpose, env.purpose_id)
        purpose.requires_free_text = not required
    detail = await s.get(BASE + r)
    assert detail.status_code == 200
    assert detail.json()["requires_free_text"] is not required
    async with env.factory.begin() as db:
        purpose = await db.get(Purpose, env.purpose_id)
        purpose.duration_minutes = 45
        purpose.requires_free_text = required
    day = start.astimezone(ZoneInfo("Asia/Ho_Chi_Minh")).date().isoformat()
    params = {"expected_version": 2, "date": day}
    response = await s.get(BASE + r + "/slots", params=params)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["requires_free_text"] is required
    assert data["duration_minutes"] == 45
    assert data["slots"]

    for slot in data["slots"]:
        assert datetime.fromisoformat(slot["ends_at"]) - datetime.fromisoformat(
            slot["starts_at"]
        ) == timedelta(minutes=45)
    generic = await s.get(
        "/api/v1/availability",
        params={"date": day, "staff_id": str(env.staff_id), "purpose_id": str(env.purpose_id)},
    )
    assert generic.status_code == 200, generic.text
    assert "duration_minutes" not in generic.json()
    assert "requires_free_text" not in generic.json()
    before = await counts(env)
    intent = {"expected_version": 2, "starts_at": data["slots"][0]["starts_at"]}
    if required:
        assert (await post(s, BASE + r + "/book", intent)).status_code == 422
        assert await counts(env) == before
        intent["description"] = "Discuss academic options"
    key = uuid4()
    booked = await post(s, BASE + r + "/book", intent, key)
    assert booked.status_code == 201, booked.text
    after = await counts(env)
    assert (await post(s, BASE + r + "/book", intent, key)).json() == booked.json()
    assert await counts(env) == after
    async with env.factory() as db:
        appointment = await db.scalar(select(Appointment))
        assert appointment.duration_minutes == 45
        assert appointment.ends_at - appointment.starts_at == timedelta(minutes=45)


async def test_support_empty_day_still_has_requirements_and_commit_rechecks_policy(people):
    from app.models import ServiceHour

    env, start, (s, a, *_rest) = people
    r = await submit(s)
    assert (await post(a, QUEUE + r + "/classify", classification(env, 1))).status_code == 200
    day = start.astimezone(ZoneInfo("Asia/Ho_Chi_Minh")).date().isoformat()
    params = {"expected_version": 2, "date": day}
    async with env.factory.begin() as db:
        purpose = await db.get(Purpose, env.purpose_id)
        purpose.requires_free_text = False
    preview = await s.get(BASE + r + "/slots", params=params)
    assert preview.status_code == 200, preview.text
    before = await counts(env)
    async with env.factory.begin() as db:
        purpose = await db.get(Purpose, env.purpose_id)
        purpose.requires_free_text = True
    rejected = await post(
        s,
        BASE + r + "/book",
        {"expected_version": 2, "starts_at": preview.json()["slots"][0]["starts_at"]},
    )
    assert rejected.status_code == 422, rejected.text
    assert await counts(env) == before
    from sqlalchemy import delete

    async with env.factory.begin() as db:
        await db.execute(delete(ServiceHour))
    empty = await s.get(BASE + r + "/slots", params=params)
    assert empty.status_code == 200, empty.text
    assert empty.json()["slots"] == []
    assert empty.json()["requires_free_text"] is True
    assert empty.json()["duration_minutes"] > 0


async def test_support_booking_uses_current_duration_after_preview(people):
    env, start, (s, a, *_rest) = people
    r = await submit(s)
    assert (await post(a, QUEUE + r + "/classify", classification(env, 1))).status_code == 200
    day = start.astimezone(ZoneInfo("Asia/Ho_Chi_Minh")).date().isoformat()
    preview = await s.get(BASE + r + "/slots", params={"expected_version": 2, "date": day})
    assert preview.status_code == 200, preview.text
    async with env.factory.begin() as db:
        purpose = await db.get(Purpose, env.purpose_id)
        purpose.duration_minutes = 45
        db.add(Room(name="B202", name_key="b202"))
    intent = {
        "expected_version": 2,
        "starts_at": preview.json()["slots"][0]["starts_at"],
        "description": "Discuss academic choices",
    }
    booked = await post(s, BASE + r + "/book", intent)
    assert booked.status_code == 201, booked.text
    async with env.factory() as db:
        appointment = await db.scalar(select(Appointment))
        assert appointment.location == "B202"
        assert appointment.duration_minutes == 45
        assert appointment.ends_at - appointment.starts_at == timedelta(minutes=45)
