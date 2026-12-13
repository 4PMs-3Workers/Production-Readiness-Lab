"""Support intake routes with session-bound, role-specific commands."""

from datetime import UTC, date, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from pydantic import UUID4

from app.api.admin_booking_configuration import Database
from app.api.catalog_errors import catalog_error
from app.api.notifications import EXPECTED_OWNER_PARAMETERS, check_expected_notification_owner
from app.core.request_context import get_request_id
from app.core.transactions import read_transaction
from app.dependencies.auth import check_csrf, require_roles
from app.domain.auth import AuthContext
from app.models import SupportRequest
from app.schemas.availability import AvailabilityQuery
from app.schemas.common import ErrorResponse
from app.schemas.support import (
    AdminDecision,
    AdminDetail,
    Ask,
    Book,
    Candidates,
    Classify,
    Close,
    Decision,
    ListQuery,
    OwnerDetail,
    Receipt,
    Reply,
    StaffDetail,
    Submit,
    SupportPage,
    SupportSlotsResponse,
)
from app.services import availability, support, support_reads

router = APIRouter(
    tags=["support requests"],
    responses={n: {"model": ErrorResponse} for n in (401, 403, 404, 409, 422, 429, 503)},
)
Student = Annotated[AuthContext, Depends(require_roles("STUDENT"))]
Admin = Annotated[AuthContext, Depends(require_roles("ADMIN"))]
Staff = Annotated[AuthContext, Depends(require_roles("STAFF"))]
Key = Annotated[UUID4, Header(alias="Idempotency-Key")]
READ = {"parameters": EXPECTED_OWNER_PARAMETERS}
WRITE = {
    "parameters": [
        *EXPECTED_OWNER_PARAMETERS,
        {"name": "X-CSRF-Token", "in": "header", "required": True, "schema": {"type": "string"}},
    ]
}


async def prepare(request, db, ctx, bucket="read"):
    check_expected_notification_owner(request, ctx)
    if len(request.query_params) != len(request.query_params.multi_items()):
        raise catalog_error("VALIDATION_ERROR")
    if bucket != "read":
        check_csrf(request, ctx)
        if request.query_params or len(request.headers.getlist("idempotency-key")) != 1:
            raise catalog_error("VALIDATION_ERROR")
    settings = request.app.state.settings
    await support.throttle(db, ctx, bucket, settings)
    return settings


async def mutate(request, response, db, ctx, key, action, payload, rid=None):
    settings = await prepare(request, db, ctx, "submit" if action == "submit" else "write")
    result, replayed = await support.transition(
        db,
        ctx,
        settings,
        get_request_id(request),
        key,
        action,
        payload,
        rid,
        original_key=request.headers["idempotency-key"],
    )
    if replayed:
        response.status_code = 200
    return result


@router.get(
    "/support-requests/{request_id}",
    response_model=OwnerDetail,
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def student_detail(request_id: UUID, request: Request, db: Database, ctx: Student):
    settings = await prepare(request, db, ctx)
    async with read_transaction(db, settings, consistent_snapshot=True):
        return await support_reads.detail(db, ctx, request_id)


@router.get(
    "/support-requests",
    response_model=SupportPage,
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def student_requests(
    request: Request, db: Database, ctx: Student, query: Annotated[ListQuery, Query()]
):
    settings = await prepare(request, db, ctx)
    async with read_transaction(db, settings, consistent_snapshot=True):
        return await support_reads.page(db, ctx, settings, query)


@router.get(
    "/support-requests/{request_id}/history",
    response_model=list[Decision],
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def student_history(
    request_id: UUID,
    request: Request,
    db: Database,
    ctx: Student,
    before_version: int | None = Query(None, ge=1),
    limit: int = Query(20, ge=1, le=50),
):
    settings = await prepare(request, db, ctx)
    async with read_transaction(db, settings, consistent_snapshot=True):
        row = await db.get(SupportRequest, request_id)
        support.check_owner(row, ctx)
        return await support_reads.history(db, ctx, row, before_version, limit)


@router.post(
    "/support-requests",
    response_model=Receipt,
    response_model_exclude_none=True,
    openapi_extra=WRITE,
    status_code=201,
    responses={200: {"model": Receipt}},
)
async def submit(
    request: Request, response: Response, db: Database, ctx: Student, key: Key, payload: Submit
):
    return await mutate(request, response, db, ctx, key, "submit", payload)


@router.post(
    "/support-requests/{request_id}/resubmit",
    response_model=Receipt,
    response_model_exclude_none=True,
    openapi_extra=WRITE,
)
async def resubmit(
    request_id: UUID,
    request: Request,
    response: Response,
    db: Database,
    ctx: Student,
    key: Key,
    payload: Reply,
):
    return await mutate(request, response, db, ctx, key, "resubmit", payload, request_id)


@router.post(
    "/support-requests/{request_id}/withdraw",
    response_model=Receipt,
    response_model_exclude_none=True,
    openapi_extra=WRITE,
)
async def withdraw(
    request_id: UUID,
    request: Request,
    response: Response,
    db: Database,
    ctx: Student,
    key: Key,
    payload: Close,
):
    return await mutate(request, response, db, ctx, key, "withdraw", payload, request_id)


@router.post(
    "/support-requests/{request_id}/book",
    response_model=Receipt,
    response_model_exclude_none=True,
    openapi_extra=WRITE,
    status_code=201,
    responses={200: {"model": Receipt}},
)
async def book(
    request_id: UUID,
    request: Request,
    response: Response,
    db: Database,
    ctx: Student,
    key: Key,
    payload: Book,
):
    return await mutate(request, response, db, ctx, key, "book", payload, request_id)


@router.get(
    "/admin/support-requests/{request_id}",
    response_model=AdminDetail,
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def admin_detail(request_id: UUID, request: Request, db: Database, ctx: Admin):
    settings = await prepare(request, db, ctx)
    async with read_transaction(db, settings, consistent_snapshot=True):
        return await support_reads.detail(db, ctx, request_id)


@router.get(
    "/admin/support-requests",
    response_model=SupportPage,
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def admin_requests(
    request: Request, db: Database, ctx: Admin, query: Annotated[ListQuery, Query()]
):
    settings = await prepare(request, db, ctx)
    async with read_transaction(db, settings, consistent_snapshot=True):
        return await support_reads.page(db, ctx, settings, query)


@router.get(
    "/admin/support-requests/{request_id}/history",
    response_model=list[AdminDecision],
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def admin_history(
    request_id: UUID,
    request: Request,
    db: Database,
    ctx: Admin,
    before_version: int | None = Query(None, ge=1),
    limit: int = Query(20, ge=1, le=50),
):
    settings = await prepare(request, db, ctx)
    async with read_transaction(db, settings, consistent_snapshot=True):
        row = await db.get(SupportRequest, request_id)
        support.check_owner(row, ctx)
        return await support_reads.history(db, ctx, row, before_version, limit)


@router.post(
    "/admin/support-requests/{request_id}/request-information",
    response_model=Receipt,
    response_model_exclude_none=True,
    openapi_extra=WRITE,
)
async def request_information(
    request_id: UUID,
    request: Request,
    response: Response,
    db: Database,
    ctx: Admin,
    key: Key,
    payload: Ask,
):
    return await mutate(request, response, db, ctx, key, "request-information", payload, request_id)


@router.post(
    "/admin/support-requests/{request_id}/classify",
    response_model=Receipt,
    response_model_exclude_none=True,
    openapi_extra=WRITE,
)
async def classify(
    request_id: UUID,
    request: Request,
    response: Response,
    db: Database,
    ctx: Admin,
    key: Key,
    payload: Classify,
):
    return await mutate(request, response, db, ctx, key, "classify", payload, request_id)


@router.post(
    "/admin/support-requests/{request_id}/close",
    response_model=Receipt,
    response_model_exclude_none=True,
    openapi_extra=WRITE,
)
async def close(
    request_id: UUID,
    request: Request,
    response: Response,
    db: Database,
    ctx: Admin,
    key: Key,
    payload: Close,
):
    return await mutate(request, response, db, ctx, key, "close", payload, request_id)


@router.get(
    "/staff/me/support-requests/{request_id}",
    response_model=StaffDetail,
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def staff_detail(request_id: UUID, request: Request, db: Database, ctx: Staff):
    settings = await prepare(request, db, ctx)
    async with read_transaction(db, settings, consistent_snapshot=True):
        return await support_reads.detail(db, ctx, request_id)


@router.get(
    "/admin/support-requests/{request_id}/candidates",
    response_model=Candidates,
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def candidates(
    request_id: UUID,
    purpose_id: UUID,
    request: Request,
    ctx: Admin,
    db: Database,
    limit: int = Query(20, ge=1, le=50),
    cursor: str | None = Query(None, max_length=1024),
):
    settings = await prepare(request, db, ctx)
    async with read_transaction(db, settings, consistent_snapshot=True):
        return await support_reads.candidates(
            db, ctx, settings, request_id, purpose_id, limit, cursor
        )


@router.get(
    "/support-requests/{request_id}/slots",
    response_model=SupportSlotsResponse,
    openapi_extra=READ,
    response_model_exclude_unset=True,
)
async def slots(
    request_id: UUID,
    expected_version: int,
    request: Request,
    ctx: Student,
    db: Database,
    day: Annotated[date, Query(alias="date")],
):
    settings = await prepare(request, db, ctx)
    if set(request.query_params) != {"date", "expected_version"}:
        raise catalog_error("VALIDATION_ERROR")
    async with read_transaction(db, settings):
        row = await db.get(SupportRequest, request_id)
        support.check_owner(row, ctx)
        if row is None or not row.staff_id or not row.purpose_id or row.state != support.READY:
            raise support.conflict("INVALID_STATE")
        if row.version != expected_version:
            raise support.conflict("STALE_VERSION")
        query = AvailabilityQuery(staff_id=row.staff_id, purpose_id=row.purpose_id, date=day)
    return await availability.get_support_availability(
        db, query, student_id=ctx.user_id, settings=settings, clock=lambda: datetime.now(UTC)
    )
