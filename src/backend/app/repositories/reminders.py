"""Nonlocking discovery. A scan never reserves a delivery or changes an appointment."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.domain.reminders import reminder_id
from app.models import Appointment, Notification
from app.repositories.appointments import BLOCKING_STATUSES


@dataclass(frozen=True)
class Candidate:
    id: UUID
    starts_at: datetime
    student_id: UUID
    staff_id: UUID

    def keys(self) -> dict[UUID, UUID]:
        return {
            recipient: reminder_id(self.id, recipient, self.starts_at)
            for recipient in (self.student_id, self.staff_id)
        }


async def page(
    db: AsyncSession,
    *,
    after: Candidate | None,
    until: datetime,
    limit: int,
    since: datetime | None = None,
) -> list[Candidate]:
    statement = select(
        Appointment.id, Appointment.starts_at, Appointment.student_id, Appointment.staff_id
    ).where(Appointment.status.in_(BLOCKING_STATUSES), Appointment.starts_at <= until)
    if since is not None:
        statement = statement.where(Appointment.starts_at > since)
    if after is not None:
        statement = statement.where(
            or_(
                Appointment.starts_at > after.starts_at,
                and_(Appointment.starts_at == after.starts_at, Appointment.id > after.id),
            )
        )
    rows = await db.execute(statement.order_by(Appointment.starts_at, Appointment.id).limit(limit))
    return [Candidate(*row) for row in rows]


async def existing(db: AsyncSession, candidates: list[Candidate]) -> set[UUID]:
    keys = [key for item in candidates for key in item.keys().values()]
    if not keys:
        return set()
    return set(await db.scalars(select(Notification.id).where(Notification.id.in_(keys))))
