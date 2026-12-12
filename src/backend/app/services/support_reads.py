"""Role-scoped projections. Never serialize an ORM request as a public response."""

import base64
import hmac
import json
from datetime import datetime
from uuid import UUID

from sqlalchemy import and_, or_, select

from app.core.errors import AppError
from app.models import Appointment, Purpose, StaffScope, StudentAcademicProfile, User
from app.models import SupportDecision as D
from app.models import SupportRequest as R
from app.services.routing_policy import (
    academic_routes,
    matching_scopes,
    require_eligible,
    student_route,
)
from app.services.support import READY, check_owner, conflict, not_found


def cursor_codec(settings, ctx, filters):
    secret = settings.cookie_secret.get_secret_value().encode()

    def sign(data):
        return hmac.digest(
            secret, f"support:{ctx.user_id}:{ctx.role}:{filters}:{data}".encode(), "sha256"
        ).hex()

    def encode(values):
        data = base64.urlsafe_b64encode(json.dumps(values).encode()).decode()
        return data + "." + sign(data)

    def decode(token):
        try:
            data, mac = token.split(".")
            if not hmac.compare_digest(sign(data), mac):
                raise ValueError
            return json.loads(base64.urlsafe_b64decode(data))
        except (ValueError, TypeError):
            raise AppError(422, "VALIDATION_ERROR", "Invalid cursor", "input") from None

    return encode, decode


def summary(row):
    return dict(
        id=row.id,
        title=row.title,
        state=row.state,
        version=row.version,
        created_at=row.created_at,
        faculty_name=row.faculty_name,
        major_name=row.major_name,
    )


async def valid_assignment(db, row):
    if row.state != READY:
        return True
    try:
        await require_eligible(
            db, student_id=row.owner_id, staff_id=row.staff_id, purpose_id=row.purpose_id
        )
        return True
    except AppError as exc:
        if exc.status_code != 409:
            raise
        return False


async def page(db, ctx, settings, q):
    stmt = select(R)
    if ctx.role == "STUDENT":
        if q.faculty_id or q.major_id:
            raise AppError(422, "VALIDATION_ERROR", "Invalid filter", "input")
        stmt = stmt.where(R.owner_id == ctx.user_id)
    if q.state:
        stmt = stmt.where(R.state == q.state)
    if q.faculty_id:
        stmt = stmt.where(R.submitted_faculty_id == q.faculty_id)
    if q.major_id:
        stmt = stmt.where(R.submitted_major_id == q.major_id)
    encode, decode = cursor_codec(settings, ctx, q.model_dump_json(exclude={"cursor"}))
    if q.cursor:
        stamp, last = decode(q.cursor)
        t = datetime.fromisoformat(stamp)
        stmt = stmt.where(or_(R.created_at < t, and_(R.created_at == t, R.id < UUID(last))))
    rows = (
        await db.scalars(stmt.order_by(R.created_at.desc(), R.id.desc()).limit(q.limit + 1))
    ).all()
    # Batch the same route and scope predicates for the bounded queue page.
    classified = [r.id for r in rows[: q.limit] if r.state == READY]
    valid = set()
    if classified:
        routes = academic_routes().add_columns(StudentAcademicProfile.user_id).subquery()
        eligible = (
            matching_scopes(routes.c, R.purpose_id)
            .where(StaffScope.staff_id == R.staff_id)
            .correlate(R, routes)
        )
        valid = set(
            await db.scalars(
                select(R.id)
                .join(routes, routes.c.user_id == R.owner_id)
                .where(R.id.in_(classified), eligible.exists())
            )
        )
    items = [
        summary(r) | {"needs_review": r.state == READY and r.id not in valid}
        for r in rows[: q.limit]
    ]
    last = rows[q.limit - 1] if len(rows) > q.limit else None
    return dict(
        items=items,
        next_cursor=encode([last.created_at.isoformat(), str(last.id)]) if last else None,
    )


async def history(db, ctx, row, before=None, limit=20):
    stmt = select(D).where(D.support_request_id == row.id)
    if before:
        stmt = stmt.where(D.version < before)
    decisions = (await db.scalars(stmt.order_by(D.version.desc()).limit(limit))).all()
    return [
        dict(
            version=d.version,
            action=d.action,
            state=d.to_state,
            message=d.message,
            created_at=d.created_at,
            **({"actor_id": d.actor_id} if ctx.role == "ADMIN" else {}),
        )
        for d in decisions
    ]


async def detail(db, ctx, rid):
    row = await db.get(R, rid)
    check_owner(row, ctx)
    if ctx.role == "STAFF":
        if row.staff_id != ctx.user_id or row.state not in (READY, "BOOKED"):
            raise not_found()
        if row.state == "BOOKED" and not await db.scalar(
            select(Appointment.id).where(
                Appointment.support_request_id == rid,
                Appointment.staff_id == ctx.user_id,
                Appointment.status.in_(("UPCOMING", "CHANGE_PENDING")),
            )
        ):
            raise not_found()
        if not await valid_assignment(db, row):
            raise not_found()
        return dict(id=row.id, state=row.state, purpose_id=row.purpose_id)
    result = summary(row) | dict(
        description=row.description,
        question=row.question,
        guidance=row.guidance,
        close_reason=row.close_reason,
        history=await history(db, ctx, row),
        needs_review=not await valid_assignment(db, row),
        faculty_id=row.submitted_faculty_id,
        major_id=row.submitted_major_id,
    )
    if row.staff_id:
        staff = await db.get(User, row.staff_id)
        purpose = await db.get(Purpose, row.purpose_id)
        result.update(
            staff_id=row.staff_id,
            staff_name=staff.name,
            purpose_id=row.purpose_id,
            purpose_name=purpose.name,
            duration_minutes=purpose.duration_minutes,
            requires_free_text=purpose.requires_free_text,
        )
    if ctx.role == "ADMIN":
        result["owner_name"] = await db.scalar(select(User.name).where(User.id == row.owner_id))
        try:
            result["current_profile"] = await student_route(db, row.owner_id)
        except AppError as exc:
            if exc.status_code != 409:
                raise
            result["current_profile"] = None
    elif row.state == "BOOKED":
        result["appointment_id"] = await db.scalar(
            select(Appointment.id).where(Appointment.support_request_id == rid)
        )
    return result


async def candidates(db, ctx, settings, rid, purpose_id, limit, cursor):
    row = await db.get(R, rid)
    check_owner(row, ctx)
    if row.state not in ("AWAITING_CLASSIFICATION", READY):
        raise conflict("INVALID_STATE")
    purpose = await db.get(Purpose, purpose_id)
    if not purpose or purpose.code == "OTHER" or not purpose.is_active:
        raise not_found()
    route = await student_route(db, row.owner_id)
    eligible = matching_scopes(route, purpose_id).with_only_columns(StaffScope.staff_id)
    stmt = select(User).where(User.id.in_(eligible)).order_by(User.id)
    encode, decode = cursor_codec(settings, ctx, f"{rid}:{row.version}:{purpose_id}")
    if cursor:
        stmt = stmt.where(User.id > UUID(decode(cursor)))
    rows = (await db.scalars(stmt.limit(limit + 1))).all()
    return dict(
        items=[dict(id=u.id, name=u.name) for u in rows[:limit]],
        next_cursor=encode(str(rows[limit - 1].id)) if len(rows) > limit else None,
    )
