"""Construct coherent current-schema history, receipts, audits and inbox events."""

import hashlib
import json
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID

from app.demo.data import seed_id
from app.demo.scenario_data import VERSION, ScenarioManifest
from app.demo.scenario_schedule import ScenarioContext, ScenarioSchedule, ScheduledAppointment
from app.domain.booking import booking_request_hash
from app.domain.change_proposals import proposal_request_hash
from app.models import (
    Appointment,
    AuditEvent,
    ChangeProposal,
    Notification,
    StaffPurpose,
    StaffUnavailability,
)
from app.models.base import Base
from app.schemas.appointments import AppointmentCreateRequest
from app.schemas.change_proposals import ProposalCreateRequest
from app.services.availability_rules import business_day_bounds, validate_policy


def scenario_id(table: str, key: str) -> UUID:
    return seed_id("demo-scenarios", f"{VERSION}/{table}/{key}")


def canonical(value: object) -> bytes:
    def encode(item: object) -> str:
        if isinstance(item, datetime):
            return item.astimezone(UTC).isoformat(timespec="microseconds")
        if isinstance(item, UUID):
            return str(item)
        if isinstance(item, bytes):
            return item.hex()
        raise TypeError("Unsupported scenario identity value")

    return json.dumps(
        value, default=encode, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()


def row_values(row: Base) -> dict[str, object]:
    return {
        item.key: getattr(row, item.key)
        for item in row.__mapper__.column_attrs
        if getattr(item.columns[0], "computed", None) is None
    }


@dataclass
class ScenarioBundle:
    appointments: list[Appointment] = field(default_factory=list)
    proposals: list[ChangeProposal] = field(default_factory=list)
    notifications: list[Notification] = field(default_factory=list)
    audits: list[AuditEvent] = field(default_factory=list)
    unavailability: list[StaffUnavailability] = field(default_factory=list)
    associations: list[StaffPurpose] = field(default_factory=list)

    @property
    def batches(self) -> tuple[list[Base], ...]:
        return (
            list(self.associations),
            list(self.appointments),
            list(self.proposals),
            list(self.notifications),
            list(self.unavailability),
            list(self.audits),
        )

    def effect(
        self,
        appointment: Appointment,
        action: str,
        actor: UUID | None,
        at: datetime,
        *,
        proposal: ChangeProposal | None = None,
        superseded: UUID | None = None,
    ) -> None:
        metadata: dict[str, object] = {}
        if action == "APPOINTMENT_CREATED":
            metadata = {
                "purpose_id": str(appointment.purpose_id),
                "staff_id": str(appointment.staff_id),
                "duration_minutes": appointment.duration_minutes,
            }
        elif action == "APPOINTMENT_OUTCOME_RECORDED":
            metadata = {"status": appointment.status}
        if proposal is not None:
            metadata = {"appointment_id": str(appointment.id), "proposal_id": str(proposal.id)}
            if superseded is not None:
                metadata["superseded_id"] = str(superseded)
        key = f"{appointment.id}/{proposal.id if proposal else 'appointment'}/{action}"
        self.audits.append(
            AuditEvent(
                id=scenario_id("audit", key),
                actor_id=actor,
                action=action,
                entity_type="CHANGE_PROPOSAL" if proposal is not None else "APPOINTMENT",
                entity_id=str(proposal.id if proposal else appointment.id),
                request_id=f"scenario-{VERSION}",
                event_metadata=metadata,
                created_at=at,
            )
        )
        for index, recipient in enumerate((appointment.student_id, appointment.staff_id)):
            self.notifications.append(
                Notification(
                    id=scenario_id("notification", f"{key}/{recipient}"),
                    recipient_id=recipient,
                    appointment_id=appointment.id,
                    event_type=action,
                    created_at=at,
                    read_at=at if (len(self.audits) + index) % 2 == 0 else None,
                )
            )


def build_bundle(
    manifest: ScenarioManifest, context: ScenarioContext, schedule: ScenarioSchedule
) -> ScenarioBundle:
    bundle = ScenarioBundle()
    for scheduled in schedule.appointments:
        _appointment(bundle, manifest, context, scheduled)
    stopped = manifest.stopped_purpose
    staff_id, purpose_id = seed_id("users", stopped.staff), seed_id("purposes", stopped.purpose)
    bundle.associations.append(
        StaffPurpose(
            staff_id=staff_id,
            purpose_id=purpose_id,
            is_accepting=False,
            created_at=context.anchor,
            updated_at=context.anchor,
        )
    )
    bundle.audits.append(
        AuditEvent(
            id=scenario_id("audit", "stopped-purpose"),
            actor_id=staff_id,
            action="STAFF_PURPOSE_SET",
            entity_type="STAFF_PURPOSE",
            entity_id=f"{staff_id}:{purpose_id}",
            request_id=f"scenario-{VERSION}",
            event_metadata={
                "staff_id": str(staff_id),
                "purpose_id": str(purpose_id),
                "is_accepting": False,
            },
            created_at=context.anchor,
        )
    )
    blocked_staff = seed_id("users", manifest.unavailability.staff)
    period = StaffUnavailability(
        id=scenario_id("unavailability", "staff-window"),
        staff_id=blocked_staff,
        starts_at=schedule.unavailable_window.starts_at,
        ends_at=schedule.unavailable_window.ends_at,
        created_at=context.anchor,
    )
    bundle.unavailability.append(period)
    bundle.audits.append(
        AuditEvent(
            id=scenario_id("audit", "staff-unavailability"),
            actor_id=blocked_staff,
            action="STAFF_UNAVAILABILITY_CREATED",
            entity_type="STAFF_UNAVAILABILITY",
            entity_id=str(period.id),
            request_id=f"scenario-{VERSION}",
            event_metadata={
                "staff_id": str(blocked_staff),
                "starts_at": period.starts_at.isoformat(),
                "ends_at": period.ends_at.isoformat(),
            },
            created_at=context.anchor,
        )
    )
    return bundle


def _appointment(
    bundle: ScenarioBundle,
    manifest: ScenarioManifest,
    context: ScenarioContext,
    scheduled: ScheduledAppointment,
) -> None:
    spec = scheduled.scenario
    student, staff = seed_id("users", spec.student), seed_id("users", spec.staff)
    purpose = seed_id("purposes", spec.purpose)
    description = (
        manifest.description if context.purposes[spec.purpose].requires_free_text else None
    )
    appointment = Appointment(
        id=scenario_id("appointment", spec.key),
        student_id=student,
        staff_id=staff,
        purpose_id=purpose,
        starts_at=scheduled.current.starts_at,
        ends_at=scheduled.current.ends_at,
        duration_minutes=context.purposes[spec.purpose].duration_minutes,
        other_reason=description,
        location="Phòng tư vấn mô phỏng",
        status=spec.status,
        creation_request_key=f"scenario-{VERSION}-{spec.key}",
        creation_request_hash=booking_request_hash(
            AppointmentCreateRequest(
                purpose_id=purpose,
                staff_id=staff,
                starts_at=scheduled.booked.starts_at,
                description=description,
            )
        ),
        proposal_version=len(spec.proposals),
        created_at=scheduled.created_at,
        updated_at=scheduled.created_at,
    )
    bundle.appointments.append(appointment)
    bundle.effect(appointment, "APPOINTMENT_CREATED", student, scheduled.created_at)
    previous: UUID | None = None
    for ordinal, (status, interval) in enumerate(
        zip(spec.proposals, scheduled.proposals, strict=True)
    ):
        created = scheduled.created_at + timedelta(microseconds=ordinal + 1)
        zone = validate_policy(context.policy)
        expiry = business_day_bounds(
            selected_date=min(
                scheduled.booked.starts_at.astimezone(zone).date(),
                interval.starts_at.astimezone(zone).date(),
            ),
            zone=zone,
        ).starts_at
        proposal = ChangeProposal(
            id=scenario_id("proposal", f"{spec.key}/{ordinal + 1}"),
            appointment_id=appointment.id,
            created_by=staff,
            creation_request_key=f"scenario-{VERSION}-{spec.key}-{ordinal + 1}",
            creation_request_hash=proposal_request_hash(
                ProposalCreateRequest(
                    expected_proposal_version=ordinal,
                    expected_pending_proposal_id=previous,
                    proposed_starts_at=interval.starts_at,
                    proposed_location=f"Phòng mô phỏng {ordinal + 1}",
                ),
                appointment_id=appointment.id,
                actor_id=staff,
            ),
            created_version=ordinal + 1,
            proposed_starts_at=interval.starts_at,
            proposed_ends_at=interval.ends_at,
            proposed_location=f"Phòng mô phỏng {ordinal + 1}",
            status=status,
            created_at=created,
            expires_at=expiry,
        )
        bundle.proposals.append(proposal)
        appointment.updated_at = created
        bundle.effect(
            appointment,
            "CHANGE_PROPOSAL_REPLACED" if previous else "CHANGE_PROPOSAL_CREATED",
            staff,
            created,
            proposal=proposal,
            superseded=previous,
        )
        if status != "PENDING":
            resolved_at = (
                expiry + timedelta(microseconds=1)
                if status == "EXPIRED"
                else created + timedelta(microseconds=1)
            )
            proposal.resolved_at = resolved_at
            proposal.resolved_by = (
                None if status == "EXPIRED" else staff if status == "SUPERSEDED" else student
            )
            appointment.updated_at = resolved_at
            if status in {"ACCEPTED", "DECLINED", "EXPIRED"}:
                bundle.effect(
                    appointment,
                    f"CHANGE_PROPOSAL_{status}",
                    proposal.resolved_by,
                    resolved_at,
                    proposal=proposal,
                )
            if status == "ACCEPTED":
                appointment.location = proposal.proposed_location
        previous = proposal.id
    if spec.status in {"COMPLETED", "NO_SHOW"}:
        outcome_at = scheduled.current.ends_at + timedelta(microseconds=1)
        appointment.outcome_at = outcome_at
        appointment.outcome_by = staff
        appointment.updated_at = outcome_at
        bundle.effect(appointment, "APPOINTMENT_OUTCOME_RECORDED", staff, outcome_at)
    elif spec.status == "CANCELLED":
        expired = "EXPIRED" in spec.proposals
        declined = "DECLINED" in spec.proposals
        cancelled_at = (
            bundle.proposals[-1].resolved_at
            if spec.proposals
            else scheduled.created_at + timedelta(minutes=1)
        )
        assert cancelled_at is not None
        appointment.cancelled_at = cancelled_at
        appointment.cancelled_by = None if expired else student
        appointment.cancel_reason = (
            "CHANGE_PROPOSAL_EXPIRED"
            if expired
            else "CHANGE_PROPOSAL_DECLINED" if declined else "Hủy lịch tư vấn mô phỏng"
        )
        appointment.updated_at = cancelled_at
        if not expired and not declined:
            bundle.effect(appointment, "APPOINTMENT_CANCELLED", student, cancelled_at)


def bundle_digest(bundle: ScenarioBundle) -> str:
    rows = {
        batch[0].__tablename__: sorted(
            (row_values(row) for row in batch), key=lambda row: canonical(row)
        )
        for batch in bundle.batches
        if batch
    }
    return hashlib.sha256(canonical(rows)).hexdigest()
