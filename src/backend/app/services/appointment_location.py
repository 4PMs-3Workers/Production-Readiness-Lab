"""Direct, versioned room updates with an atomic student notification."""

import asyncio
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.errors import AppError, ServiceUnavailable
from app.core.config import Settings
from app.core.transactions import (
    RETRYABLE_MYSQL_ERRORS,
    CommitOutcomeUnknown,
    commit_safely,
    mysql_error_code,
    rollback,
)
from app.domain.auth import AuthContext
from app.models import AuditEvent, Notification
from app.repositories import appointments, users
from app.schemas.change_proposals import MAX_PROPOSAL_VERSION
from app.schemas.staff_appointments import (
    StaffAppointmentLocationRequest,
    StaffAppointmentLocationResponse,
)


def conflict(code):
    return AppError(409, code, "Room update conflicts with the current appointment", "business")


async def _attempt(db, *, appointment_id, payload, context, request_id, settings):
    transaction = await db.begin()
    try:
        async with asyncio.timeout(settings.db_lock_timeout_seconds):
            policy = await appointments.lock_service_settings_for_account_change(db)
            if policy is None:
                raise ServiceUnavailable()
            identities = await appointments.find_staff_appointment_accounts(
                db, appointment_id=appointment_id, staff_id=context.user_id
            )
            if identities is None:
                raise AppError(404, "NOT_FOUND", "Appointment not found", "input")
            accounts = {}
            for identifier in sorted(
                {identities.student_id, identities.staff_id}, key=lambda item: item.bytes
            ):
                accounts[identifier] = await users.lock_by_id(db, identifier)
            row = await appointments.lock_appointment(db, appointment_id)
            actor = accounts.get(context.user_id)
            if (
                row is None
                or row.staff_id != context.user_id
                or row.student_id != identities.student_id
                or actor is None
                or actor.role != "STAFF"
                or not actor.is_active
                or actor.deleted_at is not None
            ):
                raise AppError(404, "NOT_FOUND", "Appointment not found", "input")
            pending = await appointments.lock_pending_proposal(db, appointment_id)
        if (row.status == "CHANGE_PENDING") != (pending is not None):
            raise ServiceUnavailable()
        if row.status not in appointments.BLOCKING_STATUSES:
            raise conflict("APPOINTMENT_STATE_CONFLICT")
        if await users.utc_now(db) >= row.starts_at:
            raise conflict("APPOINTMENT_ALREADY_STARTED")
        # A repeated same-value request never emits another notification.
        if row.location == payload.location:
            result = StaffAppointmentLocationResponse(
                id=row.id,
                location=payload.location,
                status=row.status,
                proposal_version=row.proposal_version,
            )
            await rollback(db)
            return result
        if (
            row.proposal_version != payload.expected_proposal_version
            or row.location != payload.expected_location
        ):
            raise conflict("APPOINTMENT_LOCATION_CONFLICT")
        if row.proposal_version >= MAX_PROPOSAL_VERSION:
            raise ServiceUnavailable()
        if await appointments.room_occupied(db, row, payload.location):
            raise conflict("ROOM_OCCUPIED")
        row.location = payload.location
        row.proposal_version += 1
        db.add_all(
            [
                AuditEvent(
                    actor_id=context.user_id,
                    action="APPOINTMENT_LOCATION_UPDATED",
                    entity_type="APPOINTMENT",
                    entity_id=str(row.id),
                    request_id=request_id,
                    event_metadata={
                        "proposal_version": row.proposal_version,
                    },
                ),
                Notification(
                    recipient_id=row.student_id,
                    appointment_id=row.id,
                    event_type="APPOINTMENT_LOCATION_UPDATED",
                ),
            ]
        )
        await db.flush()
        result = StaffAppointmentLocationResponse(
            id=row.id,
            location=payload.location,
            status=row.status,
            proposal_version=row.proposal_version,
        )
        await commit_safely(db, transaction)
        return result
    except BaseException:
        await rollback(db)
        raise


async def update_location(
    db: AsyncSession,
    *,
    appointment_id: UUID,
    payload: StaffAppointmentLocationRequest,
    context: AuthContext,
    request_id: str,
    settings: Settings,
    deadline: float,
) -> StaffAppointmentLocationResponse:
    if context.role != "STAFF":
        raise AppError(403, "FORBIDDEN_ROLE", "This operation is not allowed", "business")
    try:
        async with asyncio.timeout_at(deadline):
            for attempt in range(settings.max_deadlock_retries + 1):
                try:
                    async with asyncio.timeout(settings.db_query_timeout_seconds):
                        return await _attempt(
                            db,
                            appointment_id=appointment_id,
                            payload=payload,
                            context=context,
                            request_id=request_id,
                            settings=settings,
                        )
                except SQLAlchemyError as error:
                    if (
                        mysql_error_code(error) not in RETRYABLE_MYSQL_ERRORS
                        or attempt >= settings.max_deadlock_retries
                    ):
                        raise ServiceUnavailable() from None
                    delay = min(
                        0.01 * 2**attempt, max(0.0, deadline - asyncio.get_running_loop().time())
                    )
                    if delay <= 0:
                        raise ServiceUnavailable() from None
                    await asyncio.sleep(delay)
            raise ServiceUnavailable()
    except (SQLAlchemyError, TimeoutError, CommitOutcomeUnknown):
        await rollback(db)
        raise ServiceUnavailable() from None
    except asyncio.CancelledError:
        await rollback(db)
        raise
