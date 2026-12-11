"""Versioned routing administration and read-only managed self profiles."""

from typing import Annotated, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request

from app.api.admin_accounts import ACCOUNT_WRITE_DESCRIPTION, ACCOUNT_WRITE_OPENAPI
from app.api.admin_booking_configuration import (
    Admin,
    AdminWrite,
    Database,
    _reject_query,
    _responses,
)
from app.api.catalog_errors import catalog_error
from app.core.request_context import get_request_id
from app.core.transactions import read_transaction
from app.dependencies.auth import require_roles
from app.domain.auth import AuthContext
from app.models import User
from app.repositories import appointments, users
from app.schemas.routing import (
    CatalogQuery,
    FacultyPut,
    MajorPut,
    RoutingCatalogPage,
    RoutingWriteResult,
    StaffRoutingProfile,
    StaffRoutingPut,
    StudentRoutingProfile,
    StudentRoutingPut,
)
from app.services import admin_routing as service
from app.services.admin_access import lock_active_session

router = APIRouter(tags=["academic routing"])


def options(request, context):
    return {
        "context": context,
        "settings": request.app.state.settings,
        "request_id": get_request_id(request),
    }


@router.get("/admin/routing", response_model=RoutingCatalogPage, responses=_responses(200))
async def catalog(
    request: Request, query: Annotated[CatalogQuery, Query()], context: Admin, db: Database
):
    if len(request.query_params.multi_items()) != len(request.query_params):
        raise catalog_error("VALIDATION_ERROR")
    return await service.list_catalog(
        db, query, context=context, settings=request.app.state.settings
    )


@router.put(
    "/admin/routing/faculties/{faculty_id}",
    response_model=RoutingWriteResult,
    responses=_responses(200, 409, 413, 415),
    description=ACCOUNT_WRITE_DESCRIPTION,
    openapi_extra=ACCOUNT_WRITE_OPENAPI,
)
async def faculty(
    faculty_id: UUID, payload: FacultyPut, request: Request, context: AdminWrite, db: Database
):
    return await service.put_faculty(db, faculty_id, payload, **options(request, context))


@router.put(
    "/admin/routing/majors/{major_id}",
    response_model=RoutingWriteResult,
    responses=_responses(200, 409, 413, 415),
    description=ACCOUNT_WRITE_DESCRIPTION,
    openapi_extra=ACCOUNT_WRITE_OPENAPI,
)
async def major(
    major_id: UUID, payload: MajorPut, request: Request, context: AdminWrite, db: Database
):
    return await service.put_major(db, major_id, payload, **options(request, context))


@router.get(
    "/admin/routing/students/{user_id}",
    response_model=StudentRoutingProfile,
    responses=_responses(200, 404),
)
async def student(user_id: UUID, request: Request, context: Admin, db: Database):
    _reject_query(request)
    return await service.get_profile(
        db, user_id, staff=False, context=context, settings=request.app.state.settings
    )


@router.put(
    "/admin/routing/students/{user_id}",
    response_model=RoutingWriteResult,
    responses=_responses(200, 404, 409, 413, 415),
    description=ACCOUNT_WRITE_DESCRIPTION,
    openapi_extra=ACCOUNT_WRITE_OPENAPI,
)
async def put_student(
    user_id: UUID, payload: StudentRoutingPut, request: Request, context: AdminWrite, db: Database
):
    return await service.put_student(db, user_id, payload, **options(request, context))


@router.get(
    "/admin/routing/staff/{user_id}",
    response_model=StaffRoutingProfile,
    responses=_responses(200, 404),
)
async def staff(user_id: UUID, request: Request, context: Admin, db: Database):
    _reject_query(request)
    return await service.get_profile(
        db, user_id, staff=True, context=context, settings=request.app.state.settings
    )


@router.put(
    "/admin/routing/staff/{user_id}",
    response_model=RoutingWriteResult,
    responses=_responses(200, 404, 409, 413, 415),
    description=ACCOUNT_WRITE_DESCRIPTION,
    openapi_extra=ACCOUNT_WRITE_OPENAPI,
)
async def put_staff(
    user_id: UUID, payload: StaffRoutingPut, request: Request, context: AdminWrite, db: Database
):
    return await service.put_staff(db, user_id, payload, **options(request, context))


async def self_profile(request, context, db, *, staff):
    _reject_query(request)
    settings = request.app.state.settings
    async with read_transaction(db, settings):
        if await appointments.lock_service_settings(db) is None:
            raise service.ServiceUnavailable()
        actor: User | None = await users.lock_by_id(db, context.user_id)
        if (
            actor is None
            or not actor.is_active
            or actor.deleted_at is not None
            or actor.role != ("STAFF" if staff else "STUDENT")
        ):
            raise service.error("FORBIDDEN_ROLE", "This operation is not allowed", 403)
        await lock_active_session(db, context, settings)
        return await (
            service.staff_profile(db, context.user_id)
            if staff
            else service.student_profile(db, context.user_id)
        )


@router.get("/staff/me/routing", response_model=StaffRoutingProfile, responses=_responses(200))
async def staff_self(
    request: Request, context: Annotated[AuthContext, Depends(require_roles("STAFF"))], db: Database
) -> StaffRoutingProfile:
    return cast(StaffRoutingProfile, await self_profile(request, context, db, staff=True))


@router.get("/students/me/routing", response_model=StudentRoutingProfile, responses=_responses(200))
async def student_self(
    request: Request,
    context: Annotated[AuthContext, Depends(require_roles("STUDENT"))],
    db: Database,
) -> StudentRoutingProfile:
    return cast(StudentRoutingProfile, await self_profile(request, context, db, staff=False))
