from collections import Counter

from tests.backend.unit.test_demo_scenario_schedule import context

from app.demo.scenario_data import load_scenario_manifest
from app.demo.scenario_rows import build_bundle, bundle_digest
from app.demo.scenario_schedule import build_schedule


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
