"""One transaction for a versioned intake transition and every required effect."""

import asyncio
import json
from hashlib import sha256
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.core.errors import AppError, BusinessConflict, ServiceUnavailable
from app.core.transactions import (
    RETRYABLE_MYSQL_ERRORS,
    CommitOutcomeUnknown,
    commit_safely,
    mysql_error_code,
    read_transaction,
    rollback,
)
from app.domain.availability import AvailabilityConfigurationError, BookingDateError
from app.models import (
    AuditEvent,
    Notification,
    Purpose,
    SupportDecision,
    SupportReceipt,
    SupportRequest,
    SupportWindow,
    User,
)
from app.repositories import appointments, users
from app.schemas.appointments import AppointmentCreateRequest
from app.schemas.support import Ask, Book, Classify, Close, Reply, Submit
from app.services.admin_access import lock_active_session
from app.services.booking import insert_locked_booking
from app.services.routing_policy import require_eligible, student_route

WAIT = "AWAITING_CLASSIFICATION"
INFO = "AWAITING_INFORMATION"
READY = "CLASSIFIED"
OPEN = (WAIT, INFO, READY)
RULES = {
    "submit": ("STUDENT", Submit, (None,), WAIT, "SUPPORT_SUBMITTED"),
    "request-information": ("ADMIN", Ask, (WAIT,), INFO, "SUPPORT_INFORMATION_REQUESTED"),
    "resubmit": ("STUDENT", Reply, (INFO,), WAIT, "SUPPORT_RESUBMITTED"),
    "classify": ("ADMIN", Classify, (WAIT, READY), READY, "SUPPORT_CLASSIFIED"),
    "withdraw": ("STUDENT", Close, OPEN, "CLOSED", "SUPPORT_CLOSED"),
    "close": ("ADMIN", Close, OPEN, "CLOSED", "SUPPORT_CLOSED"),
    "book": ("STUDENT", Book, (READY,), "BOOKED", None),
}


def not_found():
    return AppError(404, "NOT_FOUND", "Request not found", "input")


def conflict(code):
    return BusinessConflict(code, "Reload and review the request")


def active(user, role):
    return user is not None and user.role == role and user.is_active and user.deleted_at is None


async def throttle(db, context, bucket, settings):
    # A separate, bounded accounting transaction also counts rejected attempts.
    maximum, period = {"submit": (5, 3600), "write": (30, 60), "read": (120, 60)}[bucket]
    try:
        async with asyncio.timeout(settings.db_query_timeout_seconds), db.begin():
            actor = await users.lock_by_id(db, context.user_id)
            if not active(actor, context.role):
                raise not_found()
            await lock_active_session(db, context, settings)
            window = await db.get(SupportWindow, (context.user_id, bucket))
            if window is None:
                window = SupportWindow(actor_id=context.user_id, bucket=bucket, hits=[])
                db.add(window)
            now = (await users.utc_now(db)).timestamp()
            recent = [t for t in window.hits if t > now - period]
            if len(recent) >= maximum:
                raise AppError(
                    429,
                    "RATE_LIMITED",
                    "Please retry later",
                    "business",
                    {"Retry-After": str(int(recent[0] + period - now) + 1)},
                )
            window.hits = [*recent, now]
    except (SQLAlchemyError, TimeoutError):
        raise ServiceUnavailable() from None


def check_owner(row, ctx):
    if not row or (ctx.role == "STUDENT" and row.owner_id != ctx.user_id):
        raise not_found()


def replay(saved, digest):
    if saved.fingerprint != digest:
        raise conflict("IDEMPOTENCY_CONFLICT")
    return saved.receipt, True


async def recover(db, ctx, key, digest, rid, settings):
    async with read_transaction(db, settings):
        saved = await db.get(SupportReceipt, (ctx.user_id, key))
        if saved is None:
            return None
        if not active(await users.lock_by_id(db, ctx.user_id), ctx.role):
            raise not_found()
        await lock_active_session(db, ctx, settings)
        if rid:
            check_owner(await db.get(SupportRequest, rid), ctx)
        return replay(saved, digest)


def intent_fingerprint(action, actor_id, rid, payload):
    return sha256(
        json.dumps(
            ["support/v1", action, str(actor_id), str(rid), payload.model_dump(mode="json")],
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).digest()


async def transition(
    db, ctx, settings, request_id, key, action, payload, rid=None, *, original_key=None
):
    role, model, _, _, _ = RULES[action]
    if ctx.role != role or not isinstance(payload, model):
        raise not_found()
    # Appointment keys retain the original opaque header used by ordinary booking.
    # The intake receipt can still use its parsed UUID without changing that namespace.
    booking_key = str(key) if original_key is None else original_key
    digest = intent_fingerprint(action, ctx.user_id, rid, payload)
    prior = await recover(db, ctx, key, digest, rid, settings)
    if prior:
        return prior
    for attempt in range(settings.max_deadlock_retries + 1):
        try:
            async with asyncio.timeout(settings.db_query_timeout_seconds):
                tx = await db.begin()
                result = await apply_locked(
                    db, ctx, settings, request_id, key, action, payload, rid, digest, booking_key
                )
                await commit_safely(db, tx)
                return result
        except CommitOutcomeUnknown:
            prior = await recover(db, ctx, key, digest, rid, settings)
            if prior:
                return prior
            raise AppError(
                503, "COMMIT_UNKNOWN", "Retry with the original key", "service"
            ) from None
        except BookingDateError:
            raise conflict("BOOKING_CONFLICT") from None
        except (AvailabilityConfigurationError, TimeoutError):
            raise ServiceUnavailable() from None
        except SQLAlchemyError as exc:
            if (
                mysql_error_code(exc) not in RETRYABLE_MYSQL_ERRORS
                or attempt >= settings.max_deadlock_retries
            ):
                raise ServiceUnavailable() from None
        finally:
            await rollback(db)
    raise ServiceUnavailable()


async def apply_locked(
    db, ctx, settings, request_id, key, action, payload, rid, digest, booking_key=None
):
    _, _, allowed, target, event = RULES[action]
    booking_key = str(key) if booking_key is None else booking_key
    setting = await appointments.lock_service_settings(db)
    if setting is None:
        raise ServiceUnavailable()
    owner = ctx.user_id
    ids = {ctx.user_id}
    if rid:
        preview = await db.get(SupportRequest, rid)
        check_owner(preview, ctx)
        owner = preview.owner_id
        ids.add(owner)
        if preview.staff_id:
            ids.add(preview.staff_id)
    if isinstance(payload, Classify):
        ids.add(payload.staff_id)
    admins = []
    if action in ("submit", "resubmit"):
        admins = list(
            await db.scalars(
                select(User.id)
                .where(User.role == "ADMIN", User.is_active.is_(True), User.deleted_at.is_(None))
                .order_by(User.id)
            )
        )
        ids.update(admins)
    locked = {}
    for uid in sorted(ids, key=lambda uid: uid.bytes):
        async with asyncio.timeout(settings.db_lock_timeout_seconds):
            locked[uid] = await users.lock_by_id(db, uid)
    if not active(locked[ctx.user_id], ctx.role):
        raise not_found()
    await lock_active_session(db, ctx, settings)
    # The actor lock serializes missing keys. Receipts are append-only and
    # the runtime has no UPDATE privilege, so take a shared lock on existing rows.
    saved = await db.get(SupportReceipt, (ctx.user_id, key), with_for_update={"read": True})
    existing = (
        await appointments.find_creation_request(db, student_id=owner, key=booking_key)
        if action == "book"
        else None
    )
    row = None
    if rid:
        row = await db.get(SupportRequest, rid, with_for_update=True, populate_existing=True)
        check_owner(row, ctx)
    if saved:
        return replay(saved, digest)
    if existing:
        raise conflict("IDEMPOTENCY_CONFLICT")
    old = row.state if row else None
    if old == "BOOKED":
        raise conflict("INVALID_STATE")
    if row and (
        row.version != payload.expected_version
        or row.owner_id != owner
        or (row.staff_id and row.staff_id not in locked)
    ):
        raise conflict("STALE_VERSION")
    if old not in allowed:
        raise conflict("INVALID_STATE")
    owner_active = active(locked[owner], "STUDENT")
    if not owner_active and action != "close":
        raise conflict("STUDENT_ROUTING_PROFILE_REQUIRED")
    if row is None:
        if not isinstance(payload, Submit):
            raise not_found()
        route = await student_route(db, owner)
        row = SupportRequest(
            id=uuid4(),
            owner_id=owner,
            title=payload.title,
            description=payload.description,
            submitted_faculty_id=route.faculty_id,
            submitted_major_id=route.major_id,
            faculty_name=route.faculty_name,
            major_name=route.major_name,
            version=0,
        )
    appointment = None
    message = None
    if isinstance(payload, Classify):
        if (row.purpose_id, row.staff_id, row.guidance) == (
            payload.purpose_id,
            payload.staff_id,
            payload.guidance,
        ):
            raise conflict("INVALID_STATE")
        purpose = await db.get(Purpose, payload.purpose_id)
        if purpose and purpose.code == "OTHER":
            raise conflict("OTHER_INTAKE_REQUIRED")
        row.routing_evidence = await require_eligible(
            db, student_id=owner, staff_id=payload.staff_id, purpose_id=payload.purpose_id
        )
        row.staff_id, row.purpose_id = payload.staff_id, payload.purpose_id
        row.guidance = message = payload.guidance
    elif isinstance(payload, Ask):
        row.question = message = payload.question
    elif isinstance(payload, Reply):
        message = payload.supplement
        row.question = None
    elif isinstance(payload, Close):
        row.question = row.guidance = row.staff_id = row.purpose_id = row.routing_evidence = None
        row.close_reason = message = payload.reason
        row.closed_at = await users.utc_now(db)
    elif isinstance(payload, Book):
        if row.staff_id is None or row.purpose_id is None:
            raise conflict("INVALID_STATE")
        await require_eligible(
            db, student_id=owner, staff_id=row.staff_id, purpose_id=row.purpose_id
        )
        intent = AppointmentCreateRequest(
            staff_id=row.staff_id,
            purpose_id=row.purpose_id,
            starts_at=payload.starts_at,
            description=payload.description,
        )
        appointment = await insert_locked_booking(
            db,
            intent,
            context=ctx,
            idempotency_key=booking_key,
            request_id=request_id,
            request_hash=digest,
            setting=setting,
            locked_users=locked,
            support_request_id=row.id,
        )
    row.version += 1
    row.state = target
    db.add(row)
    audit = AuditEvent(
        id=uuid4(),
        actor_id=ctx.user_id,
        action="SUPPORT_" + action.upper().replace("-", "_"),
        entity_type="SUPPORT_REQUEST",
        entity_id=str(row.id),
        request_id=request_id,
        event_metadata={"version": row.version, "from": old, "to": target},
    )
    db.add(audit)
    await db.flush()
    db.add(
        SupportDecision(
            support_request_id=row.id,
            version=row.version,
            actor_id=ctx.user_id,
            actor_role=ctx.role,
            action=action,
            from_state=old,
            to_state=target,
            message=message,
            evidence=row.routing_evidence,
            audit_event_id=audit.id,
        )
    )
    await db.flush()
    if event:
        recipients = admins if target == WAIT else ([owner] if owner_active else [])
        for recipient in recipients:
            db.add(
                Notification(
                    recipient_id=recipient,
                    support_request_id=row.id,
                    support_version=row.version,
                    event_type=event,
                )
            )
    result = {"id": str(row.id), "version": row.version, "state": target}
    if appointment:
        result["appointment"] = appointment.model_dump(mode="json")
    db.add(
        SupportReceipt(
            actor_id=ctx.user_id,
            intent_key=key,
            operation=action,
            fingerprint=digest,
            support_request_id=row.id,
            result_version=row.version,
            receipt=result,
        )
    )
    await db.flush()
    return result, False
