"""Notification inbox orchestration and persistent read-state behavior."""

import asyncio
import logging
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.errors import AppError
from app.core.config import Settings
from app.core.errors import ServiceUnavailable
from app.core.transactions import (
    CommitOutcomeUnknown,
    commit_safely,
    read_transaction,
    rollback,
)
from app.domain.auth import AuthContext
from app.domain.reminders import REMINDER_EVENT
from app.models import Notification, User
from app.repositories import appointments, users
from app.repositories import notifications as notification_repository
from app.schemas.common import PageResponse
from app.schemas.notifications import (
    NotificationListItem,
    NotificationListQuery,
    NotificationReadResponse,
)
from app.services.admin_access import lock_active_session, require_admin

_NO_SHOW_EVENT = "APPOINTMENT_NO_SHOW"
_LOGGER = logging.getLogger(__name__)
_EVENT_SUMMARIES = {
    REMINDER_EVENT: "Nhắc lịch hẹn trước 15 phút",
    "APPOINTMENT_CREATED": "Lịch hẹn đã được tạo",
    "APPOINTMENT_LOCATION_UPDATED": "Phòng tư vấn đã được cập nhật",
    "APPOINTMENT_CANCELLED": "Lịch hẹn đã bị hủy",
    "APPOINTMENT_OUTCOME_RECORDED": "Kết quả lịch hẹn đã được cập nhật",
    _NO_SHOW_EVENT: "Lịch hẹn được ghi nhận vắng mặt",
    "CHANGE_PROPOSAL_CREATED": "Có đề xuất thay đổi lịch hẹn",
    "CHANGE_PROPOSAL_REPLACED": "Đề xuất thay đổi lịch hẹn đã được cập nhật",
    "CHANGE_PROPOSAL_ACCEPTED": "Đề xuất thay đổi lịch hẹn đã được chấp nhận",
    "CHANGE_PROPOSAL_DECLINED": "Đề xuất thay đổi lịch hẹn đã bị từ chối",
    "CHANGE_PROPOSAL_EXPIRED": "Đề xuất thay đổi lịch hẹn đã hết hạn",
}
_GENERIC_SUMMARY = "Bạn có một thông báo mới"


async def deliver_no_show_notice(
    sessions: Callable[[], AbstractAsyncContextManager[AsyncSession]],
    appointment_id: UUID,
    student_id: UUID,
) -> bool:
    """Return whether the separate write completed. Never retry an uncertain write."""
    try:
        async with asyncio.timeout(0.25):
            async with sessions() as db, db.begin():
                db.add(
                    Notification(
                        recipient_id=student_id,
                        appointment_id=appointment_id,
                        event_type=_NO_SHOW_EVENT,
                    )
                )
    except (SQLAlchemyError, TimeoutError):
        _LOGGER.warning("no_show_notice_failed")
        return False
    return True


def _not_found() -> AppError:
    return AppError(
        404,
        "NOT_FOUND",
        "Notification not found",
        "input",
        {"Cache-Control": "private, no-store"},
    )


def _require_inbox_role(context: AuthContext) -> None:
    if context.role not in {"STUDENT", "STAFF", "ADMIN"}:
        raise AppError(403, "FORBIDDEN_ROLE", "This operation is not allowed", "business")


async def list_notifications(
    db: AsyncSession,
    *,
    context: AuthContext,
    query: NotificationListQuery,
    settings: Settings,
) -> PageResponse[NotificationListItem]:
    _require_inbox_role(context)
    async with read_transaction(db, settings):
        if context.role == "ADMIN":
            require_admin(await users.lock_by_id(db, context.user_id))
            await lock_active_session(db, context, settings)
        rows, total = await notification_repository.read_notification_page(
            db,
            recipient_id=context.user_id,
            role=context.role,
            page=query.page,
            page_size=query.page_size,
            unread_only=query.unread_only,
        )
        items: list[NotificationListItem] = []
        for row in rows:
            notification = row[0]
            support_summary = (
                {
                    "SUPPORT_SUBMITTED": "Có đề nghị hỗ trợ mới",
                    "SUPPORT_RESUBMITTED": "Sinh viên đã bổ sung đề nghị",
                    "SUPPORT_INFORMATION_REQUESTED": "Đề nghị cần bổ sung thông tin",
                    "SUPPORT_CLASSIFIED": "Đề nghị đã được phân loại",
                    "SUPPORT_CLOSED": "Đề nghị đã đóng",
                }.get(notification.event_type)
                if notification.support_request_id
                else None
            )
            known_event = notification.event_type in _EVENT_SUMMARIES
            if context.role == "STUDENT":
                can_view_appointment = row.appointment_student_id == context.user_id
            elif context.role == "STAFF":
                can_view_appointment = row.appointment_staff_id == context.user_id
            else:
                can_view_appointment = False
            can_link = known_event and can_view_appointment
            items.append(
                NotificationListItem(
                    id=notification.id,
                    event_type=notification.event_type,
                    support_request_id=notification.support_request_id if support_summary else None,
                    summary=support_summary
                    or (
                        _EVENT_SUMMARIES.get(notification.event_type, _GENERIC_SUMMARY)
                        if can_view_appointment
                        else _GENERIC_SUMMARY
                    ),
                    created_at=notification.created_at,
                    read_at=notification.read_at,
                    appointment_id=notification.appointment_id if can_link else None,
                    appointment_starts_at=row.appointment_starts_at if can_link else None,
                    appointment_status=row.appointment_status if can_link else None,
                    appointment_location=(
                        row.appointment_location
                        if can_link
                        and notification.event_type
                        in {REMINDER_EVENT, "APPOINTMENT_LOCATION_UPDATED", "APPOINTMENT_CREATED"}
                        else None
                    ),
                )
            )
        return PageResponse[NotificationListItem](
            items=items,
            page=query.page,
            page_size=query.page_size,
            total=total,
        )


async def mark_notification_read(
    db: AsyncSession,
    *,
    notification_id: UUID,
    context: AuthContext,
    settings: Settings,
) -> NotificationReadResponse:
    _require_inbox_role(context)

    try:
        async with asyncio.timeout(settings.db_query_timeout_seconds):
            for attempt in range(2):
                transaction = db.begin()
                await transaction.start()
                try:
                    if context.role == "ADMIN":
                        require_admin(await db.get(User, context.user_id))
                        if await appointments.lock_service_settings(db) is None:
                            raise ServiceUnavailable()
                        require_admin(await users.lock_by_id(db, context.user_id))
                        await lock_active_session(db, context, settings)
                    candidate_read_at = datetime.now(UTC)
                    (
                        found,
                        updated,
                        persisted_read_at,
                    ) = await notification_repository.mark_read_if_unread(
                        db,
                        notification_id=notification_id,
                        recipient_id=context.user_id,
                        role=context.role,
                        read_at=candidate_read_at,
                    )
                    if not found:
                        await transaction.rollback()
                        raise _not_found()
                    if not updated:
                        await transaction.rollback()
                        if persisted_read_at is None:
                            # Under concurrent first reads, the conditional
                            # UPDATE can observe the winner while the follow-up
                            # SELECT still uses a snapshot from before its
                            # commit. Retry in a fresh transaction so the
                            # idempotent path can return the committed value.
                            if attempt == 0:
                                continue
                            raise ServiceUnavailable()
                        return NotificationReadResponse(
                            id=notification_id, read_at=persisted_read_at
                        )

                    if persisted_read_at is None:
                        await transaction.rollback()
                        raise ServiceUnavailable()
                    await commit_safely(db, transaction)
                    return NotificationReadResponse(
                        id=notification_id,
                        read_at=persisted_read_at,
                    )
                except CommitOutcomeUnknown:
                    async with read_transaction(db, settings):
                        (
                            found,
                            persisted_read_at,
                        ) = await notification_repository.read_notification_state(
                            db,
                            notification_id=notification_id,
                            recipient_id=context.user_id,
                            role=context.role,
                        )
                    if not found:
                        raise _not_found() from None
                    if persisted_read_at is not None:
                        return NotificationReadResponse(
                            id=notification_id, read_at=persisted_read_at
                        )
                    if attempt == 0:
                        continue
                    raise ServiceUnavailable() from None
                except AppError:
                    raise
                except SQLAlchemyError:
                    await rollback(db)
                    raise ServiceUnavailable() from None
                except BaseException:
                    await rollback(db)
                    raise
            raise ServiceUnavailable() from None
    except TimeoutError:
        await rollback(db)
        raise ServiceUnavailable() from None
