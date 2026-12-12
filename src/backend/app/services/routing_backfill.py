"""Explicit reviewed student mappings; never resolve free text into authorization."""

import hashlib
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.errors import AppError, ServiceUnavailable
from app.core.config import Settings
from app.models import AuditEvent, Faculty, Major, RoutingSetting, StudentAcademicProfile, User
from app.models.base import CODE_COLLATION
from app.repositories import users
from app.services.admin_writes import write_under_policy_lock


class MappingRow(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    user_id: UUID
    expected_faculty: str = Field(min_length=1, max_length=150)
    expected_major: str = Field(min_length=1, max_length=150)
    faculty_id: UUID
    major_id: UUID


class BackfillPlan(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    expected_revision: int = Field(ge=0, le=9007199254740991, strict=True)
    review_reference: str = Field(min_length=1, max_length=128)
    mappings: list[MappingRow] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def unique_users(self):
        if len({r.user_id for r in self.mappings}) != len(self.mappings):
            raise ValueError("Duplicate mapping user")
        return self


def conflict() -> AppError:
    return AppError(
        409,
        "ROUTING_BACKFILL_CONFLICT",
        "Reviewed mapping no longer matches; reconcile before retrying",
        "business",
    )


async def legacy_report(db: AsyncSession) -> dict[str, int]:
    """Counts for operator review only: text matches NEVER select an assignment ID."""
    missing = or_(
        User.faculty.is_(None),
        User.major.is_(None),
        func.char_length(func.trim(User.faculty)) == 0,
        func.char_length(func.trim(User.major)) == 0,
    )
    candidates = (
        select(
            User.id,
            case((missing, 1), else_=0).label("missing"),
            func.count(Major.id).label("matches"),
        )
        .outerjoin(StudentAcademicProfile, StudentAcademicProfile.user_id == User.id)
        .outerjoin(
            Faculty,
            and_(
                Faculty.name.collate(CODE_COLLATION) == User.faculty.collate(CODE_COLLATION),
                Faculty.is_active.is_(True),
            ),
        )
        .outerjoin(
            Major,
            and_(
                Major.faculty_id == Faculty.id,
                Major.name.collate(CODE_COLLATION) == User.major.collate(CODE_COLLATION),
                Major.is_active.is_(True),
            ),
        )
        .where(
            User.role == "STUDENT",
            User.deleted_at.is_(None),
            StudentAcademicProfile.user_id.is_(None),
        )
        .group_by(User.id, User.faculty, User.major)
    ).subquery()
    row = (
        await db.execute(
            select(
                func.count(),
                func.sum(case((candidates.c.missing == 1, 1), else_=0)),
                func.sum(
                    case((and_(candidates.c.missing == 0, candidates.c.matches == 0), 1), else_=0)
                ),
                func.sum(case((candidates.c.matches > 1, 1), else_=0)),
                func.sum(case((candidates.c.matches == 1, 1), else_=0)),
            ).select_from(candidates)
        )
    ).one()
    return dict(
        zip(
            (
                "unmapped",
                "missing_legacy",
                "unmatched_legacy",
                "ambiguous_legacy",
                "unique_text_match_unreviewed",
            ),
            (int(value or 0) for value in row),
            strict=True,
        )
    )


async def backfill(
    db: AsyncSession, plan: BackfillPlan, *, settings: Settings, apply: bool
) -> dict:
    """One bounded all-or-nothing batch. Repeating identical mappings performs no writes.

    The operator must provide a separately reviewed plan and take a backup first.
    An uncertain commit is reconciled by previewing the same plan, never blind retry.
    """

    async def operation(_policy):
        revision = await db.get(RoutingSetting, 1, populate_existing=True)
        if revision is None:
            raise ServiceUnavailable()
        changes = []
        for row in sorted(plan.mappings, key=lambda item: item.user_id.bytes):
            user = await users.lock_by_id(db, row.user_id)
            major = await db.get(Major, row.major_id)
            faculty = await db.get(Faculty, row.faculty_id)
            if (
                user is None
                or user.role != "STUDENT"
                or user.deleted_at is not None
                or user.faculty != row.expected_faculty
                or user.major != row.expected_major
                or major is None
                or major.faculty_id != row.faculty_id
                or not major.is_active
                or faculty is None
                or not faculty.is_active
            ):
                raise conflict()
            existing = await db.get(StudentAcademicProfile, row.user_id)
            if existing is not None:
                if (existing.faculty_id, existing.major_id) != (row.faculty_id, row.major_id):
                    raise conflict()
            else:
                changes.append(row)
        if changes and revision.revision != plan.expected_revision:
            raise conflict()
        review = await legacy_report(db)
        digest = hashlib.sha256(plan.model_dump_json().encode()).hexdigest()
        result = {
            "plan_sha256": digest,
            "review_reference": plan.review_reference,
            "revision": revision.revision,
            "mapped": len(plan.mappings),
            "changes": len(changes),
            "unmapped_before": review["unmapped"],
            "legacy_review": review,
            "applied": apply,
        }
        if not apply or not changes:
            return result, False
        if revision.revision == 9007199254740991:
            raise ServiceUnavailable()
        for row in changes:
            db.add(
                StudentAcademicProfile(
                    user_id=row.user_id, faculty_id=row.faculty_id, major_id=row.major_id
                )
            )
        revision.revision += 1
        db.add(
            AuditEvent(
                actor_id=None,
                action="ROUTING_BACKFILLED",
                entity_type="ROUTING",
                entity_id="1",
                request_id="routing-backfill",
                event_metadata={
                    "plan_sha256": digest,
                    "review_reference": plan.review_reference,
                    "count": len(changes),
                    "revision": revision.revision,
                },
            )
        )
        result["revision"] = revision.revision
        return result, True

    return await write_under_policy_lock(db, operation, settings=settings)
