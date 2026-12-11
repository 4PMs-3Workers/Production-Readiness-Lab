"""One authoritative eligibility rule for every new consultation decision.

Reads are previews unless the caller holds the shared service-policy lock until
commit. Every managed routing writer takes that lock exclusively first.
"""

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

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


async def student_route(db: AsyncSession, student_id: UUID) -> AcademicRoute:
    row = (
        await db.execute(
            select(Faculty.id, Faculty.name, Major.id, Major.name)
            .select_from(StudentAcademicProfile)
            .join(User, User.id == StudentAcademicProfile.user_id)
            .join(
                Major,
                (Major.id == StudentAcademicProfile.major_id)
                & (Major.faculty_id == StudentAcademicProfile.faculty_id),
            )
            .join(Faculty, Faculty.id == Major.faculty_id)
            .where(
                StudentAcademicProfile.user_id == student_id,
                User.role == "STUDENT",
                User.is_active.is_(True),
                User.deleted_at.is_(None),
                Major.is_active.is_(True),
                Faculty.is_active.is_(True),
            )
        )
    ).one_or_none()
    if row is None:
        raise AppError(
            409,
            "STUDENT_ROUTING_PROFILE_REQUIRED",
            "Your academic routing profile is incomplete or inactive. Contact an administrator.",
            "business",
        )
    return AcademicRoute(*row)


def matching_scopes(route: AcademicRoute, purpose_id: UUID):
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


async def require_eligible(
    db: AsyncSession, *, student_id: UUID, staff_id: UUID, purpose_id: UUID
) -> dict:
    route = await student_route(db, student_id)
    scope = await db.scalar(
        matching_scopes(route, purpose_id).where(StaffScope.staff_id == staff_id)
    )
    if scope is None:
        raise AppError(
            409,
            "STAFF_NOT_ELIGIBLE",
            "This staff member is no longer assigned to your faculty, specialty and purpose. "
            "Refresh your selection or contact an administrator.",
            "business",
        )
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
