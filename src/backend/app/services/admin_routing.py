"""Administrator-owned routing writes under the shared booking-policy fence."""

import asyncio
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.errors import AppError, ServiceUnavailable
from app.core.config import Settings
from app.core.transactions import read_transaction
from app.domain.auth import AuthContext
from app.models import (
    AuditEvent,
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
from app.repositories import appointments, users
from app.schemas.routing import (
    CatalogQuery,
    FacultyPut,
    MajorPut,
    ManagedMembership,
    ManagedScope,
    RoutingCatalogItem,
    RoutingCatalogPage,
    RoutingWriteResult,
    StaffRoutingProfile,
    StaffRoutingPut,
    StudentRoutingProfile,
    StudentRoutingPut,
)
from app.services.admin_access import lock_active_session, read_under_policy_lock, require_admin
from app.services.admin_writes import write_under_policy_lock


def error(
    code="ROUTING_ASSIGNMENT_INVALID",
    message="Select active catalog entries and a current account of the required role.",
    status=409,
):
    return AppError(status, code, message, "business")


async def revision_row(db):
    row = await db.get(RoutingSetting, 1, populate_existing=True)
    if row is None:
        raise ServiceUnavailable()
    return row


async def list_catalog(
    db: AsyncSession, query: CatalogQuery, *, context: AuthContext, settings: Settings
):
    async with read_under_policy_lock(db, context, settings):
        revision = (await revision_row(db)).revision
        model = Faculty if query.kind == "faculties" else Major
        total = int(await db.scalar(select(func.count()).select_from(model)) or 0)
        offset = (query.page - 1) * query.page_size
        rows = (
            []
            if offset >= total
            else (
                await db.scalars(
                    select(model)
                    .order_by(model.code, model.id)
                    .offset(offset)
                    .limit(query.page_size)
                )
            ).all()
        )
        items = [
            RoutingCatalogItem(
                id=r.id,
                code=r.code,
                name=r.name,
                is_active=r.is_active,
                faculty_id=r.faculty_id if isinstance(r, Major) else None,
            )
            for r in rows
        ]
        return RoutingCatalogPage(
            revision=revision, items=items, total=total, page=query.page, page_size=query.page_size
        )


async def _write(db, payload, *, context, settings, request_id, entity_id, target_id, role, mutate):
    async def operation(_policy):
        accounts = {}
        for identifier in sorted(
            {context.user_id, target_id} if target_id else {context.user_id}, key=lambda i: i.bytes
        ):
            async with asyncio.timeout(settings.db_lock_timeout_seconds):
                accounts[identifier] = await users.lock_by_id(db, identifier)
        require_admin(accounts[context.user_id])
        await lock_active_session(db, context, settings)
        if target_id:
            target = accounts[target_id]
            if target is None or target.role != role or target.deleted_at is not None:
                raise error(status=404)
        version = await revision_row(db)
        if version.revision != payload.expected_revision:
            raise error("ROUTING_VERSION_CONFLICT", "Routing changed. Reload before saving.")
        if version.revision == 9007199254740991:
            raise ServiceUnavailable()
        changed, detail = await mutate()
        if changed:
            version.revision += 1
            db.add(
                AuditEvent(
                    actor_id=context.user_id,
                    action="ROUTING_UPDATED",
                    entity_type="ROUTING",
                    entity_id=entity_id,
                    request_id=request_id,
                    event_metadata={"revision": version.revision, **detail},
                )
            )
        return RoutingWriteResult(revision=version.revision), changed

    return await write_under_policy_lock(
        db,
        operation,
        settings=settings,
        duplicate_error=error("ROUTING_CODE_CONFLICT", "The stable catalog code already exists."),
    )


async def _active_pair(db, faculty_id, major_id):
    faculty, major = await db.get(Faculty, faculty_id), await db.get(Major, major_id)
    if (
        faculty is None
        or major is None
        or not faculty.is_active
        or not major.is_active
        or major.faculty_id != faculty_id
    ):
        raise error()


async def put_faculty(db: AsyncSession, identifier: UUID, payload: FacultyPut, **kw):
    async def mutate():
        row = await db.get(Faculty, identifier)
        if row is None:
            db.add(
                Faculty(
                    id=identifier, code=payload.code, name=payload.name, is_active=payload.is_active
                )
            )
            changed = True
        else:
            if row.code != payload.code:
                raise error("ROUTING_ID_IMMUTABLE", "Stable catalog codes cannot change.")
            changed = (row.name, row.is_active) != (payload.name, payload.is_active)
            row.name, row.is_active = payload.name, payload.is_active
        return changed, {"kind": "faculty", "id": str(identifier)}

    return await _write(
        db, payload, entity_id=str(identifier), target_id=None, role=None, mutate=mutate, **kw
    )


async def put_major(db: AsyncSession, identifier: UUID, payload: MajorPut, **kw):
    async def mutate():
        faculty = await db.get(Faculty, payload.faculty_id)
        if faculty is None or (payload.is_active and not faculty.is_active):
            raise error()
        row = await db.get(Major, identifier)
        if row is None:
            db.add(
                Major(
                    id=identifier,
                    faculty_id=payload.faculty_id,
                    code=payload.code,
                    name=payload.name,
                    is_active=payload.is_active,
                )
            )
            changed = True
        else:
            if (row.code, row.faculty_id) != (payload.code, payload.faculty_id):
                raise error("ROUTING_ID_IMMUTABLE", "Stable major code and faculty cannot change.")
            changed = (row.name, row.is_active) != (payload.name, payload.is_active)
            row.name, row.is_active = payload.name, payload.is_active
        return changed, {"kind": "major", "id": str(identifier)}

    return await _write(
        db, payload, entity_id=str(identifier), target_id=None, role=None, mutate=mutate, **kw
    )


async def put_student(db: AsyncSession, identifier: UUID, payload: StudentRoutingPut, **kw):
    async def mutate():
        row = await db.get(StudentAcademicProfile, identifier)
        changed = False
        if payload.faculty_id is None:
            if row is not None:
                await db.delete(row)
                changed = True
        else:
            assert payload.major_id is not None
            await _active_pair(db, payload.faculty_id, payload.major_id)
            if row is None:
                db.add(
                    StudentAcademicProfile(
                        user_id=identifier, faculty_id=payload.faculty_id, major_id=payload.major_id
                    )
                )
                changed = True
            else:
                changed = (row.faculty_id, row.major_id) != (payload.faculty_id, payload.major_id)
                row.faculty_id, row.major_id = payload.faculty_id, payload.major_id
        return changed, {
            "kind": "student",
            "user_id": str(identifier),
            "faculty_id": str(payload.faculty_id) if payload.faculty_id else None,
            "major_id": str(payload.major_id) if payload.major_id else None,
        }

    return await _write(
        db,
        payload,
        entity_id=str(identifier),
        target_id=identifier,
        role="STUDENT",
        mutate=mutate,
        **kw,
    )


async def put_staff(db: AsyncSession, identifier: UUID, payload: StaffRoutingPut, **kw):
    async def mutate():
        memberships = {
            m.faculty_id: m
            for m in (
                await db.scalars(select(StaffFaculty).where(StaffFaculty.staff_id == identifier))
            ).all()
        }
        scopes = {
            (s.faculty_id, s.major_id, s.purpose_id): s
            for s in (
                await db.scalars(select(StaffScope).where(StaffScope.staff_id == identifier))
            ).all()
        }
        wanted_memberships = {m.faculty_id: m for m in payload.memberships}
        wanted_scopes = {(s.faculty_id, s.major_id, s.purpose_id): s for s in payload.scopes}
        for membership in payload.memberships:
            faculty = await db.get(Faculty, membership.faculty_id)
            previous_membership = memberships.get(membership.faculty_id)
            retained = previous_membership is not None and previous_membership.is_active
            if faculty is None or (membership.is_active and not faculty.is_active and not retained):
                raise error()
        for scope in payload.scopes:
            purpose = await db.get(Purpose, scope.purpose_id)
            if purpose is None:
                raise error()
            if scope.is_active:
                if not wanted_memberships[scope.faculty_id].is_active:
                    raise error()
                previous = scopes.get((scope.faculty_id, scope.major_id, scope.purpose_id))
                membership_before = memberships.get(scope.faculty_id)
                retained = (
                    previous is not None
                    and previous.is_active
                    and membership_before is not None
                    and membership_before.is_active
                )
                # Catalog deactivation makes an existing grant dormant. Keeping
                # that exact grant cannot broaden eligibility, and must not block
                # an unrelated edit. New/reactivated grants need active catalogs.
                if not retained:
                    await _active_pair(db, scope.faculty_id, scope.major_id)
                    if not purpose.is_active:
                        raise error()
            else:
                major = await db.get(Major, scope.major_id)
                if major is None or major.faculty_id != scope.faculty_id:
                    raise error()
        changed = False
        for key, row in memberships.items():
            active = wanted_memberships[key].is_active if key in wanted_memberships else False
            changed |= row.is_active != active
            row.is_active = active
        for key, item in wanted_memberships.items():
            if key not in memberships:
                db.add(StaffFaculty(staff_id=identifier, faculty_id=key, is_active=item.is_active))
                changed = True
        await db.flush()
        for key, row in scopes.items():
            active = wanted_scopes[key].is_active if key in wanted_scopes else False
            changed |= row.is_active != active
            row.is_active = active
        for key, item in wanted_scopes.items():
            if key not in scopes:
                if await db.get(StaffPurpose, (identifier, item.purpose_id)) is None:
                    db.add(
                        StaffPurpose(
                            staff_id=identifier, purpose_id=item.purpose_id, is_accepting=False
                        )
                    )
                    await db.flush()
                db.add(
                    StaffScope(
                        staff_id=identifier,
                        faculty_id=item.faculty_id,
                        major_id=item.major_id,
                        purpose_id=item.purpose_id,
                        is_active=item.is_active,
                    )
                )
                changed = True
        return changed, {
            "kind": "staff",
            "user_id": str(identifier),
            "memberships": len(payload.memberships),
            "scopes": len(payload.scopes),
            "replace_assignments": True,
            "requested": payload.model_dump(mode="json", exclude={"expected_revision"}),
        }

    return await _write(
        db,
        payload,
        entity_id=str(identifier),
        target_id=identifier,
        role="STAFF",
        mutate=mutate,
        **kw,
    )


async def student_profile(db, identifier):
    revision = (await revision_row(db)).revision
    row = (
        await db.execute(
            select(StudentAcademicProfile, Faculty, Major)
            .join(Faculty, Faculty.id == StudentAcademicProfile.faculty_id)
            .join(Major, Major.id == StudentAcademicProfile.major_id)
            .where(StudentAcademicProfile.user_id == identifier)
        )
    ).one_or_none()
    if row is None:
        return StudentRoutingProfile(
            revision=revision,
            user_id=identifier,
            faculty_id=None,
            faculty_name=None,
            major_id=None,
            major_name=None,
            is_complete=False,
        )
    profile, faculty, major = row
    return StudentRoutingProfile(
        revision=revision,
        user_id=identifier,
        faculty_id=faculty.id,
        faculty_name=faculty.name,
        major_id=major.id,
        major_name=major.name,
        is_complete=faculty.is_active and major.is_active,
    )


async def staff_profile(db, identifier):
    memberships = (
        await db.execute(
            select(StaffFaculty, Faculty)
            .join(Faculty, Faculty.id == StaffFaculty.faculty_id)
            .where(StaffFaculty.staff_id == identifier)
            .order_by(Faculty.code)
            .limit(501)
        )
    ).all()
    scopes = (
        await db.execute(
            select(StaffScope, Faculty, Major, Purpose, StaffPurpose)
            .join(Faculty, Faculty.id == StaffScope.faculty_id)
            .join(Major, Major.id == StaffScope.major_id)
            .join(Purpose, Purpose.id == StaffScope.purpose_id)
            .join(
                StaffPurpose,
                (StaffPurpose.staff_id == StaffScope.staff_id)
                & (StaffPurpose.purpose_id == StaffScope.purpose_id),
            )
            .where(StaffScope.staff_id == identifier)
            .order_by(Faculty.code, Major.code, Purpose.code)
            .limit(1001)
        )
    ).all()
    if len(memberships) > 500 or len(scopes) > 1000:
        raise ServiceUnavailable()
    return StaffRoutingProfile(
        revision=(await revision_row(db)).revision,
        user_id=identifier,
        memberships=[
            ManagedMembership(
                faculty_id=f.id,
                faculty_name=f.name,
                faculty_active=f.is_active,
                is_active=m.is_active,
            )
            for m, f in memberships
        ],
        scopes=[
            ManagedScope(
                id=s.id,
                faculty_id=f.id,
                faculty_name=f.name,
                major_id=m.id,
                major_name=m.name,
                purpose_id=p.id,
                purpose_name=p.name,
                is_active=s.is_active,
                catalog_active=f.is_active and m.is_active and p.is_active,
                is_accepting=sp.is_accepting,
            )
            for s, f, m, p, sp in scopes
        ],
    )


async def get_profile(db, identifier, *, staff, context, settings):
    async with read_under_policy_lock(db, context, settings):
        target = await db.get(User, identifier)
        if (
            target is None
            or target.role != ("STAFF" if staff else "STUDENT")
            or target.deleted_at is not None
        ):
            raise error(status=404)
        return await (staff_profile(db, identifier) if staff else student_profile(db, identifier))


async def get_self_profile(
    db: AsyncSession, *, context: AuthContext, settings: Settings, staff: bool
):
    async with read_transaction(db, settings):
        async with asyncio.timeout(settings.db_lock_timeout_seconds):
            policy = await appointments.lock_service_settings(db)
        if policy is None:
            raise ServiceUnavailable()
        async with asyncio.timeout(settings.db_lock_timeout_seconds):
            actor = await users.lock_by_id(db, context.user_id)
        if (
            actor is None
            or not actor.is_active
            or actor.deleted_at is not None
            or actor.role != ("STAFF" if staff else "STUDENT")
        ):
            raise error("FORBIDDEN_ROLE", "This operation is not allowed", 403)
        await lock_active_session(db, context, settings)
        return await (
            staff_profile(db, context.user_id) if staff else student_profile(db, context.user_id)
        )
