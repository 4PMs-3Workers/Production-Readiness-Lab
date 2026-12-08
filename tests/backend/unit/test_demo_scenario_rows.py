from collections import Counter
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from tests.backend.unit.test_demo_scenario_schedule import context

from app.demo.scenario_data import load_scenario_manifest
from app.demo.scenario_rows import build_bundle, bundle_digest
from app.demo.scenario_schedule import build_schedule
from app.domain.change_proposals import proposal_request_hash
from app.schemas.change_proposals import ProposalCreateRequest


def test_scenario_rows_have_coherent_receipts_lifecycle_and_paired_effects():
    manifest, current = load_scenario_manifest(), context()
    schedule = build_schedule(manifest, current)
    bundle = build_bundle(manifest, current, schedule)
    assert len(bundle.appointments) == 35
    assert len({a.id for a in bundle.appointments}) == 35
    assert len(bundle.notifications) == (len(bundle.audits) - 2) * 2
    assert any(n.read_at is None for n in bundle.notifications)
    assert any(n.read_at is not None for n in bundle.notifications)
    assert bundle.associations[0].is_accepting is False
    for appointment in bundle.appointments:
        proposals = [p for p in bundle.proposals if p.appointment_id == appointment.id]
        assert appointment.proposal_version == len(proposals)
        assert sum(p.status == "PENDING" for p in proposals) == int(
            appointment.status == "CHANGE_PENDING"
        )
        for proposal in proposals:
            assert proposal.expires_at > proposal.created_at
            assert (proposal.resolved_at is None) == (proposal.status == "PENDING")
            assert (
                proposal.proposed_ends_at - proposal.proposed_starts_at
                == appointment.ends_at - appointment.starts_at
            )
            assert proposal.creation_request_hash is not None
            assert len(proposal.creation_request_hash) == 32
            if proposal.status == "EXPIRED":
                assert appointment.status == "CANCELLED"
                assert appointment.cancelled_at == proposal.resolved_at
                assert appointment.cancel_reason == "CHANGE_PROPOSAL_EXPIRED"
                assert proposal.resolved_by is appointment.cancelled_by is None
            if proposal.status == "DECLINED":
                assert appointment.status == "CANCELLED"
                assert appointment.cancel_reason == "CHANGE_PROPOSAL_DECLINED"
                assert appointment.cancelled_at == proposal.resolved_at
                assert proposal.resolved_by == appointment.cancelled_by == appointment.student_id
        notices = [n for n in bundle.notifications if n.appointment_id == appointment.id]
        counts = Counter((n.event_type, n.recipient_id) for n in notices)
        for event_type in {n.event_type for n in notices}:
            assert (
                counts[event_type, appointment.student_id]
                == counts[event_type, appointment.staff_id]
            )
        assert len(appointment.creation_request_hash) == 32
    assert bundle_digest(bundle) == bundle_digest(build_bundle(manifest, current, schedule))


@pytest.mark.parametrize("zone", ["Asia/Ho_Chi_Minh", "UTC", "America/New_York"])
@pytest.mark.parametrize(
    "offset", [-2, -1, 0, 1], ids=["last-two-us", "last-us", "midnight", "first-us"]
)
def test_midnight_events_preserve_expiry_ordering_and_paired_timestamps(zone, offset):
    midnight = datetime(2026, 12, 8, tzinfo=ZoneInfo(zone))
    anchor = (midnight + timedelta(microseconds=offset)).astimezone(UTC)
    manifest, current = load_scenario_manifest(), context(anchor, zone=zone)
    schedule = build_schedule(manifest, current)
    bundle = build_bundle(manifest, current, schedule)
    assert all(p.created_at < p.expires_at for p in bundle.proposals)
    for appointment in bundle.appointments:
        proposals = sorted(
            (p for p in bundle.proposals if p.appointment_id == appointment.id),
            key=lambda p: p.created_version or 0,
        )
        assert appointment.proposal_version == len(proposals)
        previous = None
        for ordinal, proposal in enumerate(proposals):
            assert proposal.created_at == appointment.created_at
            assert proposal.created_version == ordinal + 1
            assert proposal.creation_request_hash == proposal_request_hash(
                ProposalCreateRequest(
                    expected_proposal_version=ordinal,
                    expected_pending_proposal_id=previous.id if previous else None,
                    proposed_starts_at=proposal.proposed_starts_at,
                    proposed_location=proposal.proposed_location,
                ),
                appointment_id=appointment.id,
                actor_id=appointment.staff_id,
            )
            if proposal.status == "PENDING":
                assert proposal.resolved_at is None
                assert appointment.updated_at == proposal.created_at
            else:
                assert proposal.resolved_at is not None
                if proposal.status == "EXPIRED":
                    assert proposal.resolved_at >= proposal.expires_at
                else:
                    assert proposal.created_at <= proposal.resolved_at < proposal.expires_at
                    assert proposal.resolved_at == proposal.created_at
            if previous is not None:
                assert previous.status == "SUPERSEDED"
                assert previous.resolved_at == proposal.created_at
                assert previous.created_at <= proposal.created_at
            for audit in bundle.audits:
                if audit.entity_type != "CHANGE_PROPOSAL" or audit.entity_id != str(proposal.id):
                    continue
                created = audit.action in {"CHANGE_PROPOSAL_CREATED", "CHANGE_PROPOSAL_REPLACED"}
                assert audit.created_at == (
                    proposal.created_at if created else proposal.resolved_at
                )
                notices = [
                    n
                    for n in bundle.notifications
                    if n.appointment_id == appointment.id and n.event_type == audit.action
                ]
                assert {n.recipient_id for n in notices} == {
                    appointment.student_id,
                    appointment.staff_id,
                }
                assert len(notices) == 2
                assert all(n.created_at == audit.created_at for n in notices)
                assert all(n.read_at is None or n.read_at == audit.created_at for n in notices)
            if proposal.status in {"CANCELLED", "DECLINED", "EXPIRED"}:
                assert appointment.cancelled_at == proposal.resolved_at
                assert appointment.updated_at == proposal.resolved_at
            previous = proposal
    assert all(
        row.created_at <= anchor
        for row in (
            *bundle.appointments,
            *bundle.proposals,
            *bundle.notifications,
            *bundle.audits,
        )
    )
    assert bundle_digest(bundle) == bundle_digest(build_bundle(manifest, current, schedule))
