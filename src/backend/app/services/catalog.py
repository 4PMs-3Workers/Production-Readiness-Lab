"""Catalog read transactions and explicit public DTO mapping."""

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.catalog_errors import catalog_error
from app.core.config import Settings
from app.core.transactions import read_transaction
from app.models import Purpose
from app.repositories import catalog
from app.schemas.catalog import PurposeItem, PurposeQuery, StaffItem, StaffQuery
from app.schemas.common import PageResponse
from app.services.routing_policy import student_route


def _purpose_item(row: Purpose) -> PurposeItem:
    return PurposeItem(
        id=row.id,
        code=row.code,
        name=row.name,
        duration_minutes=row.duration_minutes,
        requires_free_text=row.requires_free_text,
    )


async def list_purposes(
    db: AsyncSession, query: PurposeQuery, *, settings: Settings
) -> PageResponse[PurposeItem]:
    async with read_transaction(db, settings, consistent_snapshot=True):
        rows, total = await catalog.read_purpose_page(db, query)
        items = [_purpose_item(row) for row in rows]
    return PageResponse(items=items, page=query.page, page_size=query.page_size, total=total)


async def list_staff(
    db: AsyncSession, query: StaffQuery, *, student_id: UUID, settings: Settings
) -> PageResponse[StaffItem]:
    async with read_transaction(db, settings, consistent_snapshot=True):
        purpose = await catalog.find_active_purpose(db, query.purpose_id)
        if purpose is None:
            raise catalog_error("NOT_FOUND")
        route = await student_route(db, student_id)
        rows, total = await catalog.read_staff_page(db, query, route)
        items = [
            StaffItem(
                id=staff_id,
                name=name,
                faculty_id=route.faculty_id,
                faculty_name=route.faculty_name,
                major_id=route.major_id,
                major_name=route.major_name,
            )
            for staff_id, name in rows
        ]
    return PageResponse(items=items, page=query.page, page_size=query.page_size, total=total)
