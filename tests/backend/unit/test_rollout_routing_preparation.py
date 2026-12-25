"""Routing preparation is a resumable refusal, never a successful booking smoke."""

from dataclasses import replace
from uuid import UUID

import httpx
import pytest
from tests.backend.unit.smoke_fixtures import ACCOUNT, SmokeAPI
from tests.backend.unit.test_rollout_schema_transition import historical_host
from tools.deploy.release_manifest import ROUTING_PREDECESSOR_SCHEMA, SCHEMA
from tools.deploy.rollout_smoke import business_smoke
from tools.deploy.rollout_smoke_journal import SmokeJournal, binding
from tools.deploy.rollout_state import SMOKE_CHECKS, RolloutError


class RoutingAPI(SmokeAPI):
    def __init__(self, fault=None):
        super().__init__()
        self.fault = fault
        self.staff_pages = []
        self.posts = 0

    def handle(self, request):
        if request.url.path == "/api/v1/staff":
            page = int(request.url.params["page"])
            self.staff_pages.append(page)
            status = 200
            member = dict(
                id="22222222-2222-2222-2222-222222222222",
                name="Reviewed Staff",
                faculty_id=str(UUID(int=3)),
                faculty_name="Reviewed Faculty",
                major_id=str(UUID(int=4)),
                major_name="Reviewed Major",
            )
            body = dict(items=[member], page=page, page_size=50, total=1)
            if self.fault in {"profile", "conflict", "malformed", "unavailable", "unauthorized"}:
                status = {"unavailable": 503, "unauthorized": 403}.get(self.fault, 409)
                body = dict(
                    error=dict(
                        code=(
                            "STUDENT_ROUTING_PROFILE_REQUIRED"
                            if self.fault == "profile"
                            else "OTHER"
                        ),
                        message="Sanitized error",
                        request_id="r",
                    )
                )
                if self.fault == "malformed":
                    body = {"error": {"code": "STUDENT_ROUTING_PROFILE_REQUIRED"}}
            elif self.fault == "empty":
                body.update(items=[], total=0)
            elif self.fault == "late-staff":
                body.update(total=51)
                if page == 1:
                    body["items"] = [dict(member, id=str(UUID(int=10 + i))) for i in range(50)]
            return httpx.Response(
                status,
                json=body,
                headers={
                    "Cache-Control": "private, no-store",
                    "X-Request-ID": "r",
                },
            )
        if request.url.path == "/api/v1/appointments" and request.method == "POST":
            self.posts += 1
        return super().handle(request)


@pytest.mark.parametrize("fault", ["profile", "empty", "pin-missing"])
def test_missing_reviewed_routing_stops_before_new_booking(tmp_path, fault):
    api = RoutingAPI(fault)
    account = replace(ACCOUNT, staff_id=str(UUID(int=999))) if fault == "pin-missing" else ACCOUNT
    journal = SmokeJournal(tmp_path / "private.json")
    with (
        api.session() as session,
        pytest.raises(RolloutError, match="^routing-preparation-required$"),
    ):
        business_smoke(session, account, api.effects, journal=journal, require_routing=True)
    assert api.posts == 0 and not api.rows
    assert journal.load(binding("http://localhost:8080", account.email)) is None


@pytest.mark.parametrize("fault", ["conflict", "malformed", "unavailable", "unauthorized"])
def test_unrelated_http_and_contract_failures_are_not_preparation_checkpoints(fault):
    api = RoutingAPI(fault)
    with api.session() as session, pytest.raises(RolloutError, match="^smoke-failed$"):
        business_smoke(session, ACCOUNT, api.effects, require_routing=True)
    assert api.posts == 0


def test_prepared_pinned_staff_on_later_page_runs_full_mutating_smoke():
    api = RoutingAPI("late-staff")
    account = replace(ACCOUNT, staff_id="22222222-2222-2222-2222-222222222222")
    with api.session() as session:
        assert business_smoke(session, account, api.effects, require_routing=True) == sorted(
            SMOKE_CHECKS
        )
    assert api.staff_pages == [1, 2] and api.posts == 2
    assert len(api.rows) == 1 and all(row["status"] == "CANCELLED" for row in api.rows.values())


def test_pending_booking_is_reconciled_before_current_routing_refusal(tmp_path):
    api = RoutingAPI()
    journal = SmokeJournal(tmp_path / "private.json")
    api.crash_after_create = KeyboardInterrupt
    with api.session() as session, pytest.raises(KeyboardInterrupt):
        business_smoke(session, ACCOUNT, api.effects, journal=journal, require_routing=True)
    assert api.posts == 1 and len(api.rows) == 1
    api.crash_after_create = None
    api.fault = "profile"
    with (
        api.session() as session,
        pytest.raises(RolloutError, match="^routing-preparation-required$"),
    ):
        business_smoke(session, ACCOUNT, api.effects, journal=journal, require_routing=True)
    assert api.posts == 2 and len(api.rows) == 1
    assert all(row["status"] == "CANCELLED" for row in api.rows.values())
    assert journal.load(binding("http://localhost:8080", ACCOUNT.email)) is None


def test_preparation_checkpoint_retains_stable_and_requires_same_candidate_resume(
    tmp_path, monkeypatch
):
    from tests.backend.unit.rollout_fixtures import reference

    host, stable = historical_host(tmp_path, monkeypatch, revision=ROUTING_PREDECESSOR_SCHEMA)
    api = RoutingAPI("profile")
    journal_path = tmp_path / "private-smoke.json"

    def smoke(runtime):
        with api.session() as session:
            return business_smoke(
                session,
                ACCOUNT,
                api.effects,
                journal=SmokeJournal(journal_path),
                require_routing=True,
            )

    host.control.smoke = smoke
    checkpoint = host.deploy(reference(2))
    assert checkpoint.operation is not None
    assert checkpoint.operation.phase == "failed" and checkpoint.operation.requires_recovery
    assert checkpoint.operation.events[-1].reason == "routing-preparation-required"
    assert checkpoint.stable == stable and checkpoint.operation.verification is None
    assert host.runtime.snapshot.revisions == [SCHEMA] and "downgrade" not in host.runtime.calls
    assert api.posts == 0
    refusal = host.deploy(reference(2))
    assert refusal.refusal is not None and refusal.refusal.reason == "interrupted-operation"
    assert refusal.operation == checkpoint.operation
    api.fault = None
    monkeypatch.setattr(host.runtime, "migrate", lambda: None)
    resumed = host.deploy(reference(2), resume=True)
    assert resumed.operation is not None and resumed.operation.phase == "succeeded"
    assert not resumed.operation.requires_recovery and resumed.previous_stable == stable
    assert resumed.operation.verification is not None
    assert resumed.operation.verification.smoke_checks == sorted(SMOKE_CHECKS)
    assert api.posts == 2 and len(api.rows) == 1
