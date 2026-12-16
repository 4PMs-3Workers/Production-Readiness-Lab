"""Exercise the real storage, contention and restart paths without sleeping for a slot."""

import asyncio
import json
from dataclasses import replace
from datetime import time, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from sqlalchemy import select, update
from tests.backend.integration.test_booking_service import _create, _payload
from tests.backend.integration.test_cancellation_concurrency import ordered_race
from tests.backend.integration.test_change_proposals import create, decide, payload
from tests.backend.integration.test_student_cancellation import cancel, seed
from tests.backend.integration.worker.helpers import add_proposal
from tests.backend.integration.worker.test_entrypoint import invoke

from app.core.transactions import CommitOutcomeUnknown
from app.domain.reminders import LEAD, REMINDER_EVENT
from app.models import Appointment, Notification, ServiceHour, User
from app.repositories import users
from app.repositories.reminders import Candidate
from app.services import reminders
from app.worker.processing import process_candidate
from app.worker.reminders import ReminderScanner

pytestmark = pytest.mark.mysql
TICK = timedelta(microseconds=1)


def clock(monkeypatch, now):
    monkeypatch.setattr(users, "utc_now", AsyncMock(return_value=now))


async def notices(env, event=REMINDER_EVENT):
    async with env.factory() as db:
        return list(await db.scalars(select(Notification).where(Notification.event_type == event)))


async def midnight_slot(env, monkeypatch):
    # 23:55 local can still book, cancel or accept tomorrow's first slot.
    start = env.start - timedelta(hours=9)
    clock(monkeypatch, start - timedelta(minutes=5))
    async with env.factory.begin() as db:
        await db.execute(update(ServiceHour).values(opens_at=time(0)))
    return start


async def test_scan_edges_terminal_states_and_overdue_accounting(worker_env, monkeypatch):
    env = worker_env
    for status in ("CANCELLED", "COMPLETED", "NO_SHOW"):
        await seed(env, env.start, status)
    first = await seed(env, env.start)
    last = await seed(env, env.start + TICK)
    scanner = ReminderScanner(env.factory, env.settings)
    for now, expected in (
        (env.start - LEAD - TICK, []),
        (env.start - LEAD, [first]),
        (env.start, [first, last]),
    ):
        clock(monkeypatch, now)
        await scanner.scan(asyncio.Event())
        rows = await notices(env)
        assert {row.appointment_id for row in rows} == set(expected)
        assert len(rows) == len(expected) * 2
    await seed(env, env.start)
    await seed(env, env.start - TICK)
    restarted = ReminderScanner(env.factory, env.settings)
    await restarted.scan(asyncio.Event())
    assert restarted.stats.overdue == restarted.stats.skipped == 4
    assert restarted.stats.deduplicated == 2 and restarted.stats.sent == 0
    assert len(await notices(env)) == 4


@pytest.mark.parametrize("method", ["book", "accept"])
async def test_new_short_notice_slot_is_due_on_next_scan(worker_env, monkeypatch, method):
    env = worker_env
    start = await midnight_slot(env, monkeypatch)
    scanner = ReminderScanner(env.factory, env.settings)
    if method == "book":
        await _create(env, _payload(env, start), env.settings)
    else:
        identifier = await seed(env, env.start)
        proposal, _ = await create(env, identifier, payload(start), env.settings)
        await scanner.scan(asyncio.Event())
        assert not await notices(env)  # Proposed earlier slot is not effective yet.
        await decide(env, identifier, proposal.id, env.settings)
    await scanner.scan(asyncio.Event())
    await scanner.scan(asyncio.Event())
    rows = await notices(env)
    assert len(rows) == scanner.stats.sent == scanner.stats.deduplicated == 2
    assert {n.recipient_id for n in rows} == {env.student_id, env.staff_id}
    assert all(n.created_at == start - timedelta(minutes=5) for n in rows)


@pytest.mark.parametrize("change", ["cancel", "move", "room", "decline", "competing_scan"])
@pytest.mark.parametrize("send_first", [True, False])
async def test_locked_delivery_and_mutation_order(worker_env, monkeypatch, change, send_first):
    env = worker_env
    start = await midnight_slot(env, monkeypatch)
    identifier = await seed(env, start)
    candidate = Candidate(identifier, start, env.student_id, env.staff_id)
    target = start + timedelta(hours=1) if change == "move" else start
    proposal = None
    if change not in ("cancel", "competing_scan"):
        proposal, _ = await create(env, identifier, payload(target), env.settings)

    async def send(db):
        return await reminders.deliver(db, candidate, env.settings)

    async def mutate(db):
        if change == "cancel":
            return await cancel(env, identifier, env.settings, db=db)
        if change == "competing_scan":
            return await send(db)
        decision = "DECLINED" if change == "decline" else "ACCEPTED"
        assert proposal is not None
        return await decide(env, identifier, proposal.id, env.settings, decision=decision, db=db)

    order = (send, mutate) if send_first else (mutate, send)
    results = await ordered_race(
        env, monkeypatch, min(env.student_id, env.staff_id, key=lambda u: u.bytes), *order
    )
    assert not any(isinstance(result, Exception) for result in results)
    if change == "competing_scan":
        assert isinstance(results[0], reminders.Delivery)
        assert isinstance(results[1], reminders.Delivery)
        assert results[0].sent == 2 and results[1].deduplicated == 2
    else:
        event = {"cancel": "APPOINTMENT_CANCELLED", "decline": "CHANGE_PROPOSAL_DECLINED"}.get(
            change, "CHANGE_PROPOSAL_ACCEPTED"
        )
        assert len(await notices(env, event)) == 2
    scanner = ReminderScanner(env.factory, env.settings)
    await scanner.scan(asyncio.Event())
    original = (
        set(candidate.keys().values())
        if send_first or change in ("room", "competing_scan")
        else set()
    )
    assert {row.id for row in await notices(env)} == original
    if change == "move":
        clock(monkeypatch, target - LEAD)
        await scanner.scan(asyncio.Event())
        new = replace(candidate, starts_at=target)
        assert {row.id for row in await notices(env)} == original | set(new.keys().values())
    if change == "room":
        async with env.factory() as db:
            row = await db.get(Appointment, identifier)
            assert row.location == "Room B" and row.starts_at == start


async def test_expiry_suppresses_old_candidate(worker_env, monkeypatch):
    env = worker_env
    proposal, identifier = await add_proposal(env)
    await process_candidate(env.factory, proposal, env.settings, "expiry")
    clock(monkeypatch, env.start - LEAD)
    async with env.factory() as db:
        candidate = Candidate(identifier, env.start, env.student_id, env.staff_id)
        assert (await reminders.deliver(db, candidate, env.settings)).skipped == 2
    assert not await notices(env)
    assert len(await notices(env, "CHANGE_PROPOSAL_EXPIRED")) == 2


async def test_revalidate_identity_role_activity_and_clock_after_flush(worker_env, monkeypatch):
    env = worker_env
    identifier = await seed(env, env.start)
    candidate = Candidate(identifier, env.start, env.student_id, env.staff_id)
    monkeypatch.setattr(users, "utc_now", AsyncMock(side_effect=[env.start - TICK, env.start]))
    async with env.factory() as db:
        assert (await reminders.deliver(db, candidate, env.settings)).skipped == 2
    assert not await notices(env)
    clock(monkeypatch, env.start - LEAD)
    async with env.factory() as db:
        stale = replace(candidate, staff_id=uuid4())
        assert (await reminders.deliver(db, stale, env.settings)).skipped == 2
    async with env.factory.begin() as db:
        (await db.get(User, env.student_id)).role = "ADMIN"
        (await db.get(User, env.staff_id)).is_active = False
    scanner = ReminderScanner(env.factory, env.settings)
    await scanner.scan(asyncio.Event())
    assert not await notices(env)
    async with env.factory.begin() as db:
        (await db.get(User, env.staff_id)).is_active = True
    await scanner.scan(asyncio.Event())
    assert [n.recipient_id for n in await notices(env)] == [env.staff_id]
    async with env.factory.begin() as db:
        (await db.get(User, env.student_id)).role = "STUDENT"
    await scanner.scan(asyncio.Event())
    assert len(await notices(env)) == 2 and scanner.stats.deduplicated == 1


async def test_bounded_pages_progress_after_lost_commit_ack(worker_env, monkeypatch):
    env = worker_env
    for _ in range(3):
        await seed(env, env.start)
    clock(monkeypatch, env.start - LEAD)
    original = reminders.commit_safely

    async def lost_ack(*args):
        await original(*args)
        monkeypatch.setattr(reminders, "commit_safely", original)
        raise CommitOutcomeUnknown()

    monkeypatch.setattr(reminders, "commit_safely", lost_ack)
    settings = env.settings.model_copy(update={"worker_batch_size": 2})
    scanner = ReminderScanner(env.factory, settings)
    for _ in range(2):
        assert await scanner.scan(asyncio.Event())
        assert not await scanner.scan(asyncio.Event())
    assert scanner.stats.errors == 1 and scanner.stats.deduplicated == 6
    assert len(await notices(env)) == 6


async def test_restart_uses_persisted_identity_and_reports_only_counts(worker_env):
    env = worker_env
    identifier = await seed(env, env.now + timedelta(minutes=10))
    await seed(env, env.now - timedelta(minutes=1))
    for sent in (2, 0):
        code, output, errors = await invoke(env, "--once")
        assert code == 0, errors
        stats = json.loads(output.splitlines()[-1])["reminders"]
        assert stats["sent"] == sent and stats["deduplicated"] == 2 - sent
        assert stats["overdue"] == 2 and stats["errors"] == 0
        assert str(identifier) not in output and str(env.student_id) not in output
    assert len(await notices(env)) == 2
