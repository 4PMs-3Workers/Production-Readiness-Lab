"""Optional insert-only BIZ-03 component, registered only on fresh owned demos."""

import hashlib
from importlib.resources import files
from typing import Literal

from pydantic import Field, model_validator
from sqlalchemy import func, select

from app.demo.data import Record, SeedError, load_dataset, seed_id
from app.demo.loader import require_match
from app.demo.reset_contract import Component, canonical
from app.models import (
    AuditEvent,
    Faculty,
    Major,
    RoutingSetting,
    ServiceSetting,
    StaffFaculty,
    StaffPurpose,
    StaffScope,
    StudentAcademicProfile,
    User,
)

VERSION = "routing-v1"
RECEIPT_ID = seed_id("routing_receipt", VERSION)
CONFIGURATION = (Faculty, Major, StudentAcademicProfile, StaffFaculty, StaffScope, RoutingSetting)


class Unit(Record):
    code: str = Field(pattern=r"^[A-Z][A-Z0-9_-]{0,49}$")
    name: str = Field(min_length=1, max_length=150)


class Specialty(Unit):
    faculty_code: str


class AcademicMapping(Record):
    email: str
    faculty_code: str
    major_code: str
    expected_faculty: str
    expected_major: str


class Expertise(Record):
    staff_email: str
    faculty_code: str
    major_code: str
    purpose_code: str


class RoutingManifest(Record):
    version: Literal["routing-v1"]
    faculties: list[Unit] = Field(min_length=2, max_length=50)
    majors: list[Specialty] = Field(min_length=4, max_length=200)
    students: list[AcademicMapping] = Field(min_length=2, max_length=200)
    scopes: list[Expertise] = Field(min_length=4, max_length=200)

    @model_validator(mode="after")
    def references(self):
        base = load_dataset()
        faculties = {f.code: f for f in self.faculties}
        majors = {m.code: m for m in self.majors}
        accounts = {a.email: a for a in base.accounts}
        pairs = {(a.staff_email, a.purpose_code) for a in base.assignments}
        scope_keys = {
            (s.staff_email, s.faculty_code, s.major_code, s.purpose_code) for s in self.scopes
        }
        if (
            len(faculties) != len(self.faculties)
            or len(majors) != len(self.majors)
            or len(scope_keys) != len(self.scopes)
            or len({s.email for s in self.students}) != len(self.students)
        ):
            raise ValueError("Duplicate routing identity")
        for major in self.majors:
            if major.faculty_code not in faculties:
                raise ValueError("Unknown faculty")
        for mapping in self.students:
            account, major = accounts.get(mapping.email), majors.get(mapping.major_code)
            if (
                account is None
                or account.role != "STUDENT"
                or major is None
                or major.faculty_code != mapping.faculty_code
                or mapping.faculty_code not in faculties
                or (account.faculty, account.major)
                != (mapping.expected_faculty, mapping.expected_major)
            ):
                raise ValueError("Unreviewed student mapping")
        for scope in self.scopes:
            account, major = accounts.get(scope.staff_email), majors.get(scope.major_code)
            if (
                account is None
                or account.role != "STAFF"
                or major is None
                or major.faculty_code != scope.faculty_code
                or (scope.staff_email, scope.purpose_code) not in pairs
            ):
                raise ValueError("Unreviewed expertise mapping")
        return self

    @property
    def sha256(self):
        return hashlib.sha256(canonical(self.model_dump(mode="json"))).hexdigest()

    @property
    def component(self):
        return Component(name="routing", version=self.version, manifest_sha256=self.sha256)


def load_routing_manifest() -> RoutingManifest:
    try:
        return RoutingManifest.model_validate_json(
            files("app.demo").joinpath("routing.json").read_bytes()
        )
    except ValueError:
        raise SeedError("Routing demo: reviewed manifest is invalid") from None


def routing_batches(manifest: RoutingManifest):
    def faculty(code):
        return seed_id("routing_faculties", code)

    def major(code):
        return seed_id("routing_majors", code)

    memberships = sorted({(s.staff_email, s.faculty_code) for s in manifest.scopes})
    return (
        [
            Faculty(id=faculty(f.code), code=f.code, name=f.name, is_active=True)
            for f in manifest.faculties
        ],
        [
            Major(
                id=major(m.code),
                faculty_id=faculty(m.faculty_code),
                code=m.code,
                name=m.name,
                is_active=True,
            )
            for m in manifest.majors
        ],
        [
            StudentAcademicProfile(
                user_id=seed_id("users", s.email),
                faculty_id=faculty(s.faculty_code),
                major_id=major(s.major_code),
            )
            for s in manifest.students
        ],
        [
            StaffFaculty(staff_id=seed_id("users", email), faculty_id=faculty(code), is_active=True)
            for email, code in memberships
        ],
        [
            StaffScope(
                id=seed_id(
                    "routing_scopes",
                    f"{s.staff_email}:{s.faculty_code}:{s.major_code}:{s.purpose_code}",
                ),
                staff_id=seed_id("users", s.staff_email),
                faculty_id=faculty(s.faculty_code),
                major_id=major(s.major_code),
                purpose_id=seed_id("purposes", s.purpose_code),
                is_active=True,
            )
            for s in manifest.scopes
        ],
    )


def routing_plan_sha256(manifest: RoutingManifest) -> str:
    rows = {
        type(batch[0]).__tablename__: [
            {
                c.key: getattr(row, c.key)
                for c in row.__mapper__.column_attrs
                if c.key in row.__dict__
            }
            for row in batch
        ]
        for batch in routing_batches(manifest)
    }
    return hashlib.sha256(canonical(rows)).hexdigest()


def receipt_metadata(manifest: RoutingManifest, setting: ServiceSetting):
    configuration = {
        "policy": "BIZ-03-v1",
        "timezone": setting.timezone,
        "start_step_minutes": setting.start_step_minutes,
        "booking_horizon_days": setting.booking_horizon_days,
        "max_active_appointments": setting.max_active_appointments,
    }
    return {
        "version": VERSION,
        "manifest_sha256": manifest.sha256,
        "plan_sha256": routing_plan_sha256(manifest),
        "configuration_sha256": hashlib.sha256(canonical(configuration)).hexdigest(),
    }


async def initialize_routing(db, manifest: RoutingManifest):
    """Caller proves a fresh owned target and owns transaction/schema lock.

    No existing profile/catalog/assignment is adopted or overwritten. A replay
    verifies the exact original configuration; later Admin edits require review.
    """
    setting = await db.scalar(
        select(ServiceSetting).where(ServiceSetting.id == 1).with_for_update()
    )
    if setting is None:
        raise SeedError("Routing demo: base configuration is required")
    accounts = (await db.scalars(select(User).order_by(User.id).with_for_update())).all()
    authored = {seed_id("users", a.email): a for a in load_dataset().accounts}
    if {a.id for a in accounts} != set(authored):
        raise SeedError("Routing demo: unrelated or missing accounts")
    for account in accounts:
        require_match(
            account,
            {"email": authored[account.id].email, "role": authored[account.id].role},
            "routing participant",
        )
    for scope in manifest.scopes:
        if (
            await db.get(
                StaffPurpose,
                (seed_id("users", scope.staff_email), seed_id("purposes", scope.purpose_code)),
            )
            is None
        ):
            raise SeedError("Routing demo: reviewed staff purpose is missing")
    revision = await db.get(RoutingSetting, 1)
    if revision is None:
        raise SeedError("Routing demo: schema revision is incomplete")
    receipt = await db.get(AuditEvent, RECEIPT_ID)
    batches = routing_batches(manifest)
    if receipt is not None:
        if (
            receipt.action != "DEMO_ROUTING_INITIALIZED"
            or receipt.entity_type != "DEMO_ROUTING"
            or receipt.event_metadata != receipt_metadata(manifest, setting)
        ):
            raise SeedError("Routing demo: incompatible initialization receipt")
        for batch in batches:
            model = type(batch[0])
            if await db.scalar(select(func.count()).select_from(model)) != len(batch):
                raise SeedError("Routing demo: configuration changed; no rows overwritten")
            for expected in batch:
                key = tuple(getattr(expected, c.name) for c in expected.__mapper__.primary_key)
                row = await db.get(model, key)
                if row is None:
                    raise SeedError("Routing demo: missing reviewed configuration")
                values = {
                    c.key: getattr(expected, c.key)
                    for c in expected.__mapper__.column_attrs
                    if c.key in expected.__dict__
                }
                require_match(row, values, "routing configuration")
        return {"component": VERSION, "replayed": True, "manifest_sha256": manifest.sha256}
    if revision.revision != 0 or any(
        [
            await db.scalar(select(func.count()).select_from(model))
            for model in CONFIGURATION
            if model is not RoutingSetting
        ]
    ):
        raise SeedError("Routing demo: configuration is not a fresh component target")
    for batch in batches:
        db.add_all(batch)
        await db.flush()
    revision.revision = 1
    db.add(
        AuditEvent(
            id=RECEIPT_ID,
            actor_id=None,
            action="DEMO_ROUTING_INITIALIZED",
            entity_type="DEMO_ROUTING",
            entity_id=VERSION,
            request_id="demo-routing-v1",
            event_metadata=receipt_metadata(manifest, setting),
        )
    )
    await db.flush()
    return {
        "component": VERSION,
        "replayed": False,
        "manifest_sha256": manifest.sha256,
        "inserted": {type(b[0]).__tablename__: len(b) for b in batches},
    }
