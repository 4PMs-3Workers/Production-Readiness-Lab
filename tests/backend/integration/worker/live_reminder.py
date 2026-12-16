"""Opt-in real-time MySQL rehearsal. Invoke this file explicitly, never change a clock."""

import asyncio
import json
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import delete, select
from tests.backend.integration.test_booking_service import _create, _payload

from app.domain.reminders import LEAD, REMINDER_EVENT
from app.models import Appointment, Notification, ServiceHour, ServiceSetting
from app.repositories import users
from app.worker.reporting import Reporter
from app.worker.runtime import Shutdown, run_worker

pytestmark = pytest.mark.mysql


async def test_real_reminder_boundary(worker_env, auth_settings):
    env = worker_env
    async with env.factory.begin() as db:
        now = await users.utc_now(db)
        # Pick a real IANA zone approaching midnight to satisfy the D+1 booking rule.
        offset = 23 - now.hour
        if offset > 12:
            offset -= 24
        zone = ZoneInfo(f"Etc/GMT{-offset:+d}" if offset else "UTC")
        tomorrow = now.astimezone(zone).date() + timedelta(days=1)
        midnight = datetime.combine(tomorrow, time(0), zone).astimezone(UTC)
        start = max(midnight, now.replace(second=0, microsecond=0) + timedelta(minutes=18))
        opening = start.astimezone(zone).time()
        setting = await db.get(ServiceSetting, 1)
        assert setting is not None
        setting.timezone = zone.key
        await db.execute(delete(ServiceHour))
        db.add(ServiceHour(weekday=tomorrow.isoweekday(), opens_at=opening, closes_at=time(2)))
    receipt, replay = await _create(env, _payload(env, start), env.settings)
    assert not replay and receipt.status == "UPCOMING"
    async with env.factory() as db:
        row = await db.get(Appointment, receipt.id)
        assert row is not None and row.starts_at == start
    due = start - LEAD
    print("Waiting for UTC boundary", due.isoformat(), "from", now.isoformat(), flush=True)
    settings = auth_settings.model_copy(
        update={
            "database_url": env.engine.url.render_as_string(hide_password=False),
            "accepted_schema_revisions_raw": env.settings.accepted_schema_revisions_raw,
        }
    )
    records = []
    shutdown = Shutdown(settings.worker_grace_seconds)
    worker = asyncio.create_task(
        run_worker(settings, shutdown=shutdown, reporter=Reporter(records.append))
    )
    before = None
    try:
        async with asyncio.timeout((due - now).total_seconds() + 65):
            while True:
                assert not worker.done()
                async with env.factory() as db:
                    rows = list(
                        await db.scalars(
                            select(Notification).where(
                                Notification.appointment_id == receipt.id,
                                Notification.event_type == REMINDER_EVENT,
                            )
                        )
                    )
                    observed = await users.utc_now(db)
                if rows:
                    break
                if observed < due:
                    before = observed
                await asyncio.sleep(min(5, max(0.5, (due - observed).total_seconds())))
    finally:
        shutdown.request_stop()
        assert await worker == 0
    stats = json.loads(records[-1])["reminders"]
    assert before is not None and len(rows) == 2
    assert {row.recipient_id for row in rows} == {env.student_id, env.staff_id}
    assert all(due <= row.created_at <= due + timedelta(seconds=60) for row in rows)
    assert stats["sent"] == 2 and stats["errors"] == 0
    print(
        "REMINDER_LIVE",
        json.dumps(
            {
                "zone": zone.key,
                "booked_at": receipt.created_at.isoformat(),
                "start": start.isoformat(),
                "due": due.isoformat(),
                "last_empty_read": before.isoformat(),
                "created": sorted(row.created_at.isoformat() for row in rows),
                "observed_by": observed.isoformat(),
                "stats": stats,
            }
        ),
    )
