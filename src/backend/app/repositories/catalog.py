"""Bounded, read-only database queries for the student catalog."""

from typing import cast
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Purpose, StaffPurpose, User
from app.schemas.catalog import PurposeQuery, StaffQuery
from app.schemas.common import PaginationParams
from app.services.routing_policy import AcademicRoute, matching_scopes


async def find_active_purpose(db: AsyncSession, purpose_id: UUID) -> Purpose | None:
    statement = select(Purpose).where(Purpose.id == purpose_id, Purpose.is_active.is_(True))
    return await db.scalar(statement)


async def find_accepting_staff(db: AsyncSession, purpose_id: UUID, staff_id: UUID) -> UUID | None:
    statement = (
        select(User.id)
        .join(StaffPurpose, StaffPurpose.staff_id == User.id)
        .where(
            User.id == staff_id,
            User.role == "STAFF",
            User.is_active.is_(True),
            StaffPurpose.purpose_id == purpose_id,
            StaffPurpose.is_accepting.is_(True),
        )
    )
    return cast(UUID | None, await db.scalar(statement))


async def read_purpose_page(
    db: AsyncSession, query: PurposeQuery
) -> tuple[tuple[Purpose, ...], int]:
    return await read_purpose_listing(db, query, is_active=True)


async def read_purpose_listing(
    db: AsyncSession, query: PaginationParams, *, is_active: bool | None
) -> tuple[tuple[Purpose, ...], int]:
    conditions = () if is_active is None else (Purpose.is_active.is_(is_active),)
    total = await db.scalar(select(func.count()).select_from(Purpose).where(*conditions))
    total_count = int(total or 0)
    offset = (query.page - 1) * query.page_size
    if offset >= total_count:
        return (), total_count
    statement = (
        select(Purpose)
        .where(*conditions)
        .order_by(Purpose.code.asc(), Purpose.id.asc())
        .offset(offset)
        .limit(query.page_size)
    )
    rows = tuple((await db.scalars(statement)).all())
    return rows, total_count


async def find_purpose_by_code(db: AsyncSession, code: str) -> Purpose | None:
    return await db.scalar(
        select(Purpose).where(Purpose.code == code).execution_options(populate_existing=True)
    )


async def read_staff_page(
    db: AsyncSession, query: StaffQuery, route: AcademicRoute
) -> tuple[tuple[tuple[UUID, str], ...], int]:
    statement = matching_scopes(route, query.purpose_id).with_only_columns(User.id, User.name)
    total_count = int(await db.scalar(select(func.count()).select_from(statement.subquery())) or 0)
    offset = (query.page - 1) * query.page_size
    if offset >= total_count:
        return (), total_count
    rows = await db.execute(
        statement.order_by(User.name.asc(), User.id.asc()).offset(offset).limit(query.page_size)
    )
    return tuple((cast(UUID, staff_id), name) for staff_id, name in rows), total_count
