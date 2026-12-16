"""One authoritative eligibility rule for every new consultation decision.

Reads are previews unless the caller holds the shared service-policy lock until
commit. Every managed routing writer takes that lock exclusively first.
"""

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select, true
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from app.api.catalog_errors import catalog_error
from app.api.errors import AppError, ServiceUnavailable
from app.models import (
    Faculty,
    Major,
    Purpose,
    RoutingSetting,
    StaffFaculty,
    StaffPurpose,
    StaffScope,
    StudentAcademicProfile,
    User,
)


@dataclass(frozen=True)
class AcademicRoute:
    faculty_id: UUID
    faculty_name: str
    major_id: UUID
    major_name: str


def academic_routes():
    return (
        select(
            Faculty.id.label("faculty_id"),
            Faculty.name.label("faculty_name"),
            Major.id.label("major_id"),
            Major.name.label("major_name"),
        )
        .select_from(StudentAcademicProfile)
        .join(User, User.id == StudentAcademicProfile.user_id)
        .join(
            Major,
            (Major.id == StudentAcademicProfile.major_id)
            & (Major.faculty_id == StudentAcademicProfile.faculty_id),
        )
        .join(Faculty, Faculty.id == Major.faculty_id)
        .where(
            User.role == "STUDENT",
            User.is_active.is_(True),
            User.deleted_at.is_(None),
            Major.is_active.is_(True),
            Faculty.is_active.is_(True),
        )
    )


def academic_route_query(student_id: UUID):
    return academic_routes().where(StudentAcademicProfile.user_id == student_id)


def profile_required():
    return AppError(
        409,
        "STUDENT_ROUTING_PROFILE_REQUIRED",
        "Your academic routing profile is incomplete or inactive. Contact an administrator.",
        "business",
    )


def staff_ineligible():
    return AppError(
        409,
        "STAFF_NOT_ELIGIBLE",
        "This staff member is no longer assigned to your faculty, specialty and purpose. "
        "Refresh your selection or contact an administrator.",
        "business",
    )


async def student_route(db: AsyncSession, student_id: UUID) -> AcademicRoute:
    row = (await db.execute(academic_route_query(student_id))).one_or_none()
    if row is None:
        raise profile_required()
    return AcademicRoute(*row)


def matching_scopes(route, purpose_id: UUID | InstrumentedAttribute[UUID | None]):
    """The same SQL predicate powers listing, slot previews and locked mutations."""
    return (
        select(StaffScope)
        .join(User, User.id == StaffScope.staff_id)
        .join(
            StaffFaculty,
            (StaffFaculty.staff_id == StaffScope.staff_id)
            & (StaffFaculty.faculty_id == StaffScope.faculty_id),
        )
        .join(
            StaffPurpose,
            (StaffPurpose.staff_id == StaffScope.staff_id)
            & (StaffPurpose.purpose_id == StaffScope.purpose_id),
        )
        .join(Purpose, Purpose.id == StaffScope.purpose_id)
        .where(
            StaffScope.faculty_id == route.faculty_id,
            StaffScope.major_id == route.major_id,
            StaffScope.purpose_id == purpose_id,
            StaffScope.is_active.is_(True),
            StaffFaculty.is_active.is_(True),
            StaffPurpose.is_accepting.is_(True),
            Purpose.is_active.is_(True),
            User.role == "STAFF",
            User.is_active.is_(True),
            User.deleted_at.is_(None),
        )
    )


def accepting_staff_query(purpose_id: UUID, staff_id: UUID):
    return (
        select(User.id)
        .join(StaffPurpose, StaffPurpose.staff_id == User.id)
        .where(
            User.id == staff_id,
            User.role == "STAFF",
            User.is_active.is_(True),
            User.deleted_at.is_(None),
            StaffPurpose.purpose_id == purpose_id,
            StaffPurpose.is_accepting.is_(True),
        )
    )


@dataclass(frozen=True)
class PreviewRequirements:
    duration_minutes: int
    requires_free_text: bool


async def preview_requirements(
    db: AsyncSession, *, student_id: UUID, staff_id: UUID, purpose_id: UUID
) -> PreviewRequirements:
    """One bounded preview read using the same academic and scope predicates.

    Batch catalog validity, owner-derived profile, scope and revision checks;
    preserve the existing 404/409/503 precedence without queries per slot.
    """
    route = academic_route_query(student_id).subquery()
    eligible = matching_scopes(route.c, purpose_id).where(StaffScope.staff_id == staff_id)
    row = (
        await db.execute(
            select(
                Purpose.duration_minutes,
                Purpose.requires_free_text,
                route.c.faculty_id,
                accepting_staff_query(purpose_id, staff_id).exists(),
                eligible.correlate(route).exists(),
                select(RoutingSetting.revision).where(RoutingSetting.id == 1).scalar_subquery(),
            )
            .select_from(Purpose)
            .outerjoin(route, true())
            .where(Purpose.id == purpose_id, Purpose.is_active.is_(True))
        )
    ).one_or_none()
    if row is None or not row[3]:
        raise catalog_error("NOT_FOUND")
    if row[2] is None:
        raise profile_required()
    if not row[4]:
        raise staff_ineligible()
    if row[5] is None:
        raise ServiceUnavailable()
    return PreviewRequirements(row[0], row[1])


async def require_eligible(
    db: AsyncSession, *, student_id: UUID, staff_id: UUID, purpose_id: UUID
) -> dict:
    route = await student_route(db, student_id)
    scope = await db.scalar(
        matching_scopes(route, purpose_id).where(StaffScope.staff_id == staff_id)
    )
    if scope is None:
        raise staff_ineligible()
    revision = await db.get(RoutingSetting, 1, populate_existing=True)
    if revision is None:
        raise ServiceUnavailable()
    return {
        "policy": "BIZ-03-v1",
        "revision": revision.revision,
        "scope_id": str(scope.id),
        "faculty_id": str(route.faculty_id),
        "faculty_name": route.faculty_name,
        "major_id": str(route.major_id),
        "major_name": route.major_name,
        "staff_id": str(staff_id),
        "purpose_id": str(purpose_id),
    }
