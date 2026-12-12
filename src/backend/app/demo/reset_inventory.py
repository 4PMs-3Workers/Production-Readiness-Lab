"""Closed, reviewed core inventory: matching participant IDs alone never confer ownership."""

from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.demo.data import Consultation, SeedError, Window, overlaps, seed_id
from app.demo.loader import SCHEMA_REVISION
from app.demo.reset_contract import OwnerProof
from app.demo.reset_manifest import CoreManifest
from app.demo.reset_provision import OWNER_ACTION, OWNER_TYPE
from app.demo.reset_schema import require_offline, schema_catalog
from app.demo.routing_demo import CONFIGURATION, routing_plan_sha256
from app.demo.routing_demo import RECEIPT_ID as ROUTING_RECEIPT_ID
from app.demo.scenario_data import VERSION
from app.demo.scenario_loader import RECEIPT_ID
from app.demo.scenario_rows import ScenarioBundle
from app.demo.scenario_schedule import ScenarioContext
from app.domain.availability import AvailabilityPolicy, ServiceWindow
from app.models import (
    Appointment,
    AuditEvent,
    Base,
    ChangeProposal,
    Faculty,
    Major,
    Notification,
    Purpose,
    RoutingSetting,
    ServiceHour,
    ServiceSetting,
    Session,
    StaffFaculty,
    StaffPurpose,
    StaffScope,
    StaffUnavailability,
    StudentAcademicProfile,
    User,
)

MODELS = (
    User,
    Purpose,
    ServiceSetting,
    ServiceHour,
    StaffPurpose,
    Appointment,
    ChangeProposal,
    Notification,
    Session,
    StaffUnavailability,
    AuditEvent,
    *CONFIGURATION,
)
PURGE = (Notification, ChangeProposal, Session, StaffUnavailability, Appointment, StaffPurpose)
PRESERVED_CONFIGURATION = (Purpose, ServiceSetting, ServiceHour, *CONFIGURATION)
AUDIT_ACTIONS = {
    "ROUTING": {"ROUTING_UPDATED", "ROUTING_BACKFILLED"},
    "USER": {
        "ACCOUNT_CREATED",
        "ACCOUNT_UPDATED",
        "ACCOUNT_PASSWORD_RESET",
        "ACCOUNT_SOFT_DELETED",
        "ACCOUNT_RESTORED",
    },
    "PURPOSE": {"PURPOSE_CREATED", "PURPOSE_UPDATED"},
    "SERVICE_SETTINGS": {"BOOKING_CONFIGURATION_UPDATED"},
    "STAFF_PURPOSE": {"STAFF_PURPOSE_SET"},
    "STAFF_UNAVAILABILITY": {"STAFF_UNAVAILABILITY_CREATED", "STAFF_UNAVAILABILITY_DELETED"},
    "APPOINTMENT": {"APPOINTMENT_CREATED", "APPOINTMENT_CANCELLED", "APPOINTMENT_OUTCOME_RECORDED"},
    "CHANGE_PROPOSAL": {
        f"CHANGE_PROPOSAL_{verb}"
        for verb in ("CREATED", "REPLACED", "ACCEPTED", "DECLINED", "EXPIRED")
    },
}
NOTICE_ACTIONS = (
    AUDIT_ACTIONS["APPOINTMENT"] | AUDIT_ACTIONS["CHANGE_PROPOSAL"] | {"APPOINTMENT_NO_SHOW"}
)


def refuse(condition: bool, reason: str) -> None:
    if condition:
        raise SeedError(f"Demo inventory: {reason}")


@dataclass
class Inventory:
    rows: dict[type[Base], list[Any]]
    marker: AuditEvent
    context: ScenarioContext

    def replacement_bundle(self, manifest: CoreManifest) -> ScenarioBundle:
        # Activation is a prerequisite for rebuilding, not for recovering a receipt.
        refuse(
            any(not purpose.is_active for purpose in self.rows[Purpose]),
            "inactive purposes cannot build a replacement fixture",
        )
        return manifest.bundle(self.context)

    def state(self) -> dict[str, object]:
        from app.demo.scenario_rows import row_values

        return {
            model.__tablename__: [row_values(row) for row in rows]
            for model, rows in self.rows.items()
        }

    def scope(self) -> dict[str, int]:
        retained_pairs = {(s.staff_id, s.purpose_id) for s in self.rows[StaffScope]}
        routing_receipts = sum(a.id == ROUTING_RECEIPT_ID for a in self.rows[AuditEvent])
        return {
            **{f"delete.{model.__tablename__}": len(self.rows[model]) for model in PURGE},
            "delete.audit_events": len(self.rows[AuditEvent]) - 1 - routing_receipts,
            "delete.staff_purposes": sum(
                (p.staff_id, p.purpose_id) not in retained_pairs for p in self.rows[StaffPurpose]
            ),
            "retain.routing_receipts": routing_receipts,
            **{f"preserve.{model.__tablename__}": len(self.rows[model]) for model in CONFIGURATION},
            "restore.users": len(self.rows[User]),
            "retain.owner_markers": 1,
            "preserve.purposes": len(self.rows[Purpose]),
            "preserve.service_settings": 1,
            "preserve.service_hours": len(self.rows[ServiceHour]),
        }


async def inspect_inventory(
    db: AsyncSession,
    proof: OwnerProof,
    manifest: CoreManifest,
    anchor: datetime,
    *,
    lock: bool = False,
) -> Inventory:
    manifest.require_owner(proof)
    refuse(proof.schema_revision != SCHEMA_REVISION, "unsupported schema revision")
    actual_server = await db.scalar(text("SELECT @@server_uuid"))
    refuse(str(proof.target.server_uuid) != actual_server, "server identity differs from ownership")
    catalog = await schema_catalog(db, proof.target.database)
    await require_offline(db)
    if lock:
        # Lock order matches business services. Preserved configuration needs only
        # SELECT privileges; shared locks still fence concurrent configuration writes.
        await db.scalar(
            select(ServiceSetting).where(ServiceSetting.id == 1).with_for_update(read=True)
        )
        await db.scalars(select(User).order_by(User.id).with_for_update())
    rows: dict[type[Base], list[Any]] = {}
    for model in MODELS:
        statement = select(model).order_by(*model.__mapper__.primary_key).limit(50001)
        if lock:
            statement = statement.with_for_update(read=model in PRESERVED_CONFIGURATION)
        rows[model] = list((await db.scalars(statement)).all())
        refuse(len(rows[model]) > 50000, "inventory exceeds the bounded demo limit")
    markers = [a for a in rows[AuditEvent] if a.entity_type == OWNER_TYPE]
    refuse(len(markers) != 1, "exactly one independent ownership marker is required")
    marker: AuditEvent = markers[0]
    refuse(
        marker.id != proof.owner_id
        or marker.actor_id is not None
        or marker.action != OWNER_ACTION
        or marker.entity_id != proof.target.database
        or marker.request_id != f"demo-provision-{proof.owner_id}",
        "ownership marker mismatch",
    )
    metadata = marker.event_metadata
    refuse(
        set(metadata)
        != {"identity", "schema_commitment", "generation", "last_plan_sha256", "last_result"}
        or metadata.get("identity") != proof.marker_identity()
        or metadata.get("schema_commitment") != proof.commitment(catalog),
        "ownership or schema proof mismatch",
    )
    generation = metadata.get("generation")
    if type(generation) is not int or generation < 0:
        raise SeedError("Demo inventory: invalid ownership generation")
    refuse(
        (
            generation == 0
            and (metadata["last_plan_sha256"] is not None or metadata["last_result"] is not None)
        )
        or (
            generation > 0
            and (
                not isinstance(metadata["last_plan_sha256"], str)
                or not isinstance(metadata["last_result"], dict)
            )
        ),
        "invalid reset receipt",
    )
    expected = {seed_id("users", a.email): a for a in manifest.base.accounts}
    users = {u.id: u for u in rows[User]}
    refuse(
        set(users) != set(expected) or any(u.email != expected[u.id].email for u in users.values()),
        "unknown, missing or renamed accounts",
    )
    staff = {key for key, a in expected.items() if a.role == "STAFF"}
    students = {key for key, a in expected.items() if a.role == "STUDENT"}
    purposes = {p.id: p for p in rows[Purpose]}
    refuse(
        set(purposes) != {seed_id("purposes", p.code) for p in manifest.base.purposes}
        or any(p.id != seed_id("purposes", p.code) for p in purposes.values()),
        "unknown, missing or renamed purposes",
    )
    refuse(
        any(p.staff_id not in staff or p.purpose_id not in purposes for p in rows[StaffPurpose]),
        "unknown assignment participant",
    )
    faculties = {f.id: f for f in rows[Faculty]}
    majors = {m.id: m for m in rows[Major]}
    refuse(any(m.faculty_id not in faculties for m in majors.values()), "unknown major faculty")
    refuse(
        any(
            p.user_id not in students
            or p.major_id not in majors
            or majors[p.major_id].faculty_id != p.faculty_id
            for p in rows[StudentAcademicProfile]
        ),
        "unknown academic profile scope",
    )
    memberships = {(m.staff_id, m.faculty_id) for m in rows[StaffFaculty]}
    refuse(
        any(s not in staff or f not in faculties for s, f in memberships),
        "unknown faculty membership",
    )
    refuse(
        any(
            s.staff_id not in staff
            or s.purpose_id not in purposes
            or (s.staff_id, s.faculty_id) not in memberships
            or s.major_id not in majors
            or majors[s.major_id].faculty_id != s.faculty_id
            for s in rows[StaffScope]
        ),
        "unknown expertise scope",
    )
    refuse(
        len(rows[RoutingSetting]) != 1 or rows[RoutingSetting][0].id != 1,
        "routing revision singleton required",
    )
    routing_receipts = [
        a for a in rows[AuditEvent] if a.entity_type == "DEMO_ROUTING" or a.id == ROUTING_RECEIPT_ID
    ]
    if manifest.routing is None:
        refuse(bool(routing_receipts), "unregistered routing component")
    else:
        refuse(
            len(routing_receipts) != 1
            or routing_receipts[0].id != ROUTING_RECEIPT_ID
            or routing_receipts[0].action != "DEMO_ROUTING_INITIALIZED"
            or routing_receipts[0].entity_type != "DEMO_ROUTING"
            or routing_receipts[0].actor_id is not None
            or routing_receipts[0].entity_id != manifest.routing.version
            or set(routing_receipts[0].event_metadata)
            != {"version", "manifest_sha256", "configuration_sha256", "plan_sha256"}
            or routing_receipts[0].event_metadata.get("version") != manifest.routing.version
            or routing_receipts[0].event_metadata.get("manifest_sha256") != manifest.routing.sha256
            or routing_receipts[0].event_metadata.get("plan_sha256")
            != routing_plan_sha256(manifest.routing)
            or not isinstance(routing_receipts[0].event_metadata.get("configuration_sha256"), str)
            or len(routing_receipts[0].event_metadata.get("configuration_sha256", "")) != 64
            or any(
                c not in "0123456789abcdef"
                for c in routing_receipts[0].event_metadata.get("configuration_sha256", "")
            ),
            "incompatible routing component receipt",
        )
    appointments = {a.id: a for a in rows[Appointment]}
    refuse(
        any(
            a.student_id not in students
            or a.staff_id not in staff
            or a.purpose_id not in purposes
            or any(
                actor is not None and actor not in users for actor in (a.cancelled_by, a.outcome_by)
            )
            for a in appointments.values()
        ),
        "unknown appointment participant",
    )
    proposals = {p.id: p for p in rows[ChangeProposal]}
    refuse(
        any(
            p.appointment_id not in appointments
            or p.created_by not in staff
            or (p.resolved_by is not None and p.resolved_by not in users)
            for p in proposals.values()
        ),
        "unknown proposal participant",
    )
    refuse(any(s.user_id not in users for s in rows[Session]), "unknown session participant")
    refuse(
        any(u.staff_id not in staff for u in rows[StaffUnavailability]), "unknown unavailable staff"
    )
    refuse(
        any(
            n.appointment_id not in appointments
            or n.event_type not in NOTICE_ACTIONS
            or n.recipient_id
            not in (
                appointments[n.appointment_id].student_id,
                appointments[n.appointment_id].staff_id,
            )
            for n in rows[Notification]
        ),
        "unknown notification scope",
    )
    receipts = [a for a in rows[AuditEvent] if a.entity_type == "DEMO_SCENARIO"]
    refuse(
        len(receipts) != 1
        or receipts[0].id != RECEIPT_ID
        or receipts[0].action != "DEMO_SCENARIO_INITIALIZED"
        or receipts[0].actor_id is not None
        or receipts[0].entity_id != VERSION
        or receipts[0].event_metadata.get("manifest_sha256") != manifest.scenarios.sha256,
        "missing or incompatible core scenario receipt",
    )
    allowed_entities = {
        "ROUTING": {"1"}
        | {str(key) for key in users}
        | {str(key) for key in faculties}
        | {str(key) for key in majors},
        "USER": {str(key) for key in users},
        "PURPOSE": {str(key) for key in purposes},
        "APPOINTMENT": {str(key) for key in appointments},
        "CHANGE_PROPOSAL": {str(key) for key in proposals},
        "SERVICE_SETTINGS": {"1"},
        "STAFF_PURPOSE": {f"{s}:{p}" for s in staff for p in purposes},
    }
    for audit in rows[AuditEvent]:
        if audit is marker or audit is receipts[0] or audit in routing_receipts:
            continue
        refuse(audit.actor_id is not None and audit.actor_id not in users, "unknown audit actor")
        refuse(
            audit.action not in AUDIT_ACTIONS.get(audit.entity_type, set()),
            "unknown audit action or component",
        )
        if audit.entity_type == "STAFF_UNAVAILABILITY":
            try:
                UUID(audit.entity_id)
            except (ValueError, TypeError):
                raise SeedError("Demo inventory: invalid unavailability audit") from None
            refuse(
                audit.event_metadata.get("staff_id") not in {str(key) for key in staff},
                "unknown unavailability audit participant",
            )
        else:
            refuse(
                audit.entity_id not in allowed_entities[audit.entity_type], "unknown audit target"
            )
    settings = rows[ServiceSetting]
    refuse(len(settings) != 1 or settings[0].id != 1, "singleton booking configuration required")
    setting = settings[0]
    windows = sorted(
        [
            Window(weekday=h.weekday, opens_at=h.opens_at, closes_at=h.closes_at)
            for h in rows[ServiceHour]
        ],
        key=lambda w: (w.weekday, w.opens_at, w.closes_at),
    )
    refuse(
        not windows
        or any(overlaps(w, other) for i, w in enumerate(windows) for other in windows[i + 1 :]),
        "missing or overlapping service windows",
    )
    context = ScenarioContext(
        anchor=anchor,
        policy=AvailabilityPolicy(
            setting.timezone, setting.start_step_minutes, setting.booking_horizon_days
        ),
        quota=setting.max_active_appointments,
        purposes={
            p.code: Consultation(
                code=p.code,
                name=p.name,
                duration_minutes=p.duration_minutes,
                requires_free_text=p.requires_free_text,
                is_active=True,
            )
            for p in purposes.values()
        },
        windows={
            day: tuple(ServiceWindow(w.opens_at, w.closes_at) for w in windows if w.weekday == day)
            for day in range(1, 8)
        },
    )
    return Inventory(rows, marker, context)
