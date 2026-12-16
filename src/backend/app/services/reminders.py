"""Serialize reminder creation with booking, assignment, cancellation and rescheduling."""

import asyncio
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import ServiceUnavailable
from app.core.transactions import commit_safely, rollback
from app.domain.reminders import LEAD, REMINDER_EVENT, due
from app.models import Notification
from app.repositories import appointments, reminders, users
from app.worker.resources import validate_schema


@dataclass(frozen=True)
class Delivery:
    sent: int = 0
    deduplicated: int = 0
    skipped: int = 0
    lag_seconds: float = 0.0


async def deliver(db: AsyncSession, candidate: reminders.Candidate, settings: Settings) -> Delivery:
    """One fresh transaction per appointment. A failed/unknown commit is left for rediscovery."""
    async with asyncio.timeout(settings.db_query_timeout_seconds):
        transaction = await db.begin()
        try:
            await validate_schema(db, settings)
            accounts = {}
            async with asyncio.timeout(settings.db_lock_timeout_seconds):
                if await appointments.lock_service_settings(db) is None:
                    raise ServiceUnavailable()
                for identifier in sorted(
                    {candidate.student_id, candidate.staff_id}, key=lambda u: u.bytes
                ):
                    accounts[identifier] = await users.lock_by_id(db, identifier)
                row = await appointments.lock_appointment(db, candidate.id)
            if (
                row is None
                or row.status not in appointments.BLOCKING_STATUSES
                or row.starts_at != candidate.starts_at
                or row.student_id != candidate.student_id
                or row.staff_id != candidate.staff_id
                or row.student_id == row.staff_id
            ):
                return Delivery(skipped=2)

            # This is a current read after the appointment lock (READ COMMITTED).
            existing = await reminders.existing(db, [candidate])
            keys = candidate.keys()
            pending = []
            for recipient, role in ((row.student_id, "STUDENT"), (row.staff_id, "STAFF")):
                user = accounts[recipient]
                if (
                    keys[recipient] not in existing
                    and user is not None
                    and user.role == role
                    and user.is_active
                    and user.deleted_at is None
                ):
                    pending.append(recipient)
            now = await users.utc_now(db)
            if not pending or not due(row.starts_at, now):
                return Delivery(deduplicated=len(existing), skipped=2 - len(existing))
            db.add_all(
                Notification(
                    id=keys[recipient],
                    appointment_id=row.id,
                    recipient_id=recipient,
                    event_type=REMINDER_EVENT,
                    created_at=now,
                )
                for recipient in pending
            )
            await db.flush()
            # Do not commit inserts that waited across the start boundary.
            if not due(row.starts_at, await users.utc_now(db)):
                return Delivery(deduplicated=len(existing), skipped=2 - len(existing))
            lag = (now - (row.starts_at - LEAD)).total_seconds()
            await commit_safely(db, transaction)
            return Delivery(len(pending), len(existing), 2 - len(existing) - len(pending), lag)
        finally:
            if transaction.is_active:
                await rollback(db)
