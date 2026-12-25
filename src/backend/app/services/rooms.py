"""Read the room catalog and serialize changes with appointment assignments."""

from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.errors import AppError
from app.core.transactions import read_transaction
from app.models import Appointment, AuditEvent, ChangeProposal, Room, ServiceSetting
from app.repositories.appointments import BLOCKING_STATUSES
from app.services.admin_access import lock_admin
from app.services.admin_writes import write_under_policy_lock


class RoomItem(BaseModel):
    id: UUID
    name: str


class RoomChange(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: UUID | None = None
    expected_name: str | None = Field(default=None, min_length=1, max_length=150)
    name: str | None = Field(min_length=1, max_length=150)

    @model_validator(mode="after")
    def valid_change(self):
        if (self.id is None) != (self.expected_name is None) or (
            self.id is None and self.name is None
        ):
            raise ValueError("Provide a name to create or an ID and prior name to update")
        return self


async def list_rooms(db: AsyncSession, settings) -> list[RoomItem]:
    async with read_transaction(db, settings):
        rows = await db.scalars(select(Room).order_by(Room.name))
        return [RoomItem(id=r.id, name=r.name) for r in rows]


async def change_room(
    db: AsyncSession, body: RoomChange, context, settings, request_id: str
) -> RoomItem:
    duplicate = AppError(409, "ROOM_DUPLICATE", "Room already exists", "business")

    async def operation(_: ServiceSetting) -> tuple[RoomItem, bool]:
        await lock_admin(db, context, settings)
        key = "".join((body.name or "").lower().split())
        if body.id is None:
            assert body.name is not None
            room = Room(id=uuid4(), name=body.name, name_key=key)
            db.add(room)
            action = "ROOM_CREATED"
        else:
            room = await db.get(Room, body.id)
            if room is None or room.name != body.expected_name:
                raise AppError(409, "ROOM_CHANGED", "Refresh the catalog", "business")
            if room.name == body.name:
                return RoomItem(id=room.id, name=room.name), False
            active = (
                select(Appointment.id)
                .where(
                    Appointment.status.in_(BLOCKING_STATUSES),
                    func.lower(func.regexp_replace(Appointment.location, "[[:space:]]+", ""))
                    == room.name_key,
                )
                .limit(1)
            )
            pending = (
                select(ChangeProposal.id)
                .where(
                    ChangeProposal.status == "PENDING",
                    func.lower(
                        func.regexp_replace(ChangeProposal.proposed_location, "[[:space:]]+", "")
                    )
                    == room.name_key,
                )
                .limit(1)
            )
            if await db.scalar(active) or await db.scalar(pending):
                raise AppError(
                    409, "ROOM_IN_USE", "Room is assigned to an active booking", "business"
                )
            if body.name is None:
                await db.delete(room)
                action = "ROOM_DELETED"
            else:
                room.name, room.name_key = body.name, key
                action = "ROOM_RENAMED"
        db.add(
            AuditEvent(
                actor_id=context.user_id,
                action=action,
                entity_type="ROOM",
                entity_id=str(room.id),
                request_id=request_id,
                event_metadata={},
            )
        )
        return RoomItem(id=room.id, name=room.name), True

    return await write_under_policy_lock(
        db, operation, settings=settings, duplicate_error=duplicate
    )
