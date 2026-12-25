"""Gateway business verification with private receipts and exact replay effects."""

from collections.abc import Callable
from datetime import date, datetime, timedelta
from uuid import UUID, uuid4

from tools.deploy.rollout_http import SmokeCredentials, SmokeSession
from tools.deploy.rollout_smoke_journal import SmokeJournal, binding
from tools.deploy.rollout_state import SMOKE_CHECKS, RolloutError

from app.schemas.appointments import AppointmentCancelResponse
from app.schemas.catalog import StaffItem
from app.schemas.common import ErrorResponse, PageResponse

Effects = Callable[[str], tuple[int, int, int]]
PersistedStatus = Callable[[str], str]
MAX_AVAILABILITY_DATES = 367
PURPOSE_PAGE_SIZE = 50


def smoke_purpose_id(session: SmokeSession, code: str) -> str:
    page = 1
    while True:
        result = session.request(
            "GET",
            "/api/v1/purposes",
            200,
            private=True,
            params=dict(page=page, page_size=PURPOSE_PAGE_SIZE),
        ).json()
        items = result["items"]
        for purpose in items:
            if purpose["code"] == code:
                if purpose["requires_free_text"] is not False:
                    raise RolloutError("smoke-failed")
                return str(UUID(purpose["id"]))
        if not items or page * PURPOSE_PAGE_SIZE >= result["total"]:
            raise RolloutError("smoke-failed")
        page += 1


def routing_staff(session: SmokeSession, account: SmokeCredentials, purpose_id: str) -> list[dict]:
    """Read eligibility only; never infer affiliations or grant an assignment."""
    page = 1
    while True:
        response = session.request(
            "GET",
            "/api/v1/staff",
            (200, 409),
            private=True,
            params=dict(purpose_id=purpose_id, page=page, page_size=50),
        )
        if response.status_code == 409:
            error = ErrorResponse.model_validate_json(response.content, strict=True)
            if error.error.code != "STUDENT_ROUTING_PROFILE_REQUIRED":
                raise RolloutError("smoke-failed")
            raise RolloutError("routing-preparation-required")
        result = PageResponse[StaffItem].model_validate_json(response.content, strict=True)
        if result.page != page or result.page_size != 50 or len(result.items) > 50:
            raise RolloutError("smoke-failed")
        staff = [item.model_dump(mode="json") for item in result.items]
        if account.staff_id is None and staff:
            return staff
        selected = [item for item in staff if item["id"] == account.staff_id]
        if selected:
            return selected
        if not staff or page * 50 >= result.total:
            raise RolloutError("routing-preparation-required")
        page += 1


def booking_payload(
    session: SmokeSession, account: SmokeCredentials, *, require_routing: bool = False
) -> dict:
    context = session.request("GET", "/api/v1/booking-context", 200, private=True).json()
    purpose_id = smoke_purpose_id(session, account.purpose_code)
    staff = (
        routing_staff(session, account, purpose_id)
        if require_routing
        else session.request(
            "GET",
            "/api/v1/staff",
            200,
            private=True,
            params=dict(purpose_id=purpose_id, page=1, page_size=50),
        ).json()["items"]
    )
    if account.staff_id is not None:
        staff = [p for p in staff if p["id"] == account.staff_id]
    first = date.fromisoformat(context["min_booking_date"])
    last = date.fromisoformat(context["max_booking_date"])
    if last < first:
        raise RolloutError("smoke-failed")
    for offset in range(min((last - first).days + 1, MAX_AVAILABILITY_DATES)):
        selected = first + timedelta(days=offset)
        for member in staff:
            staff_id = str(UUID(member["id"]))
            slots = session.request(
                "GET",
                "/api/v1/availability",
                200,
                private=True,
                params=dict(purpose_id=purpose_id, staff_id=staff_id, date=selected.isoformat()),
            ).json()["slots"]
            if slots:
                return dict(
                    purpose_id=purpose_id, staff_id=staff_id, starts_at=slots[0]["starts_at"]
                )
    raise RolloutError("smoke-failed")


def cancel_and_verify(
    session: SmokeSession,
    appointment: str,
    effects: Effects,
    persisted_status: PersistedStatus | None = None,
) -> None:
    path = f"/api/v1/appointments/{appointment}/cancel"
    response = session.request("POST", path, 200, private=True, json={})
    receipt = AppointmentCancelResponse.model_validate_json(response.content, strict=True)
    cancelled = response.json()
    if str(receipt.id) != appointment:
        raise RolloutError("smoke-failed")
    replay = session.request("POST", path, 200, private=True, json={}).json()
    detail = session.request("GET", f"/api/v1/appointments/{appointment}", 200, private=True).json()
    if (
        replay != cancelled
        or detail.get("id") != appointment
        or detail.get("status") != "CANCELLED"
        or datetime.fromisoformat(detail["cancelled_at"].replace("Z", "+00:00"))
        != receipt.cancelled_at
        or effects(appointment) != (1, 2, 4)
        or persisted_status is not None
        and persisted_status(appointment) != "CANCELLED"
    ):
        raise RolloutError("smoke-failed")


def cleanup_pending(
    session: SmokeSession,
    account: SmokeCredentials,
    journal: SmokeJournal,
    effects: Effects,
    persisted_status: PersistedStatus | None = None,
) -> None:
    account_id = binding(session.origin, account.email)
    pending = journal.load(account_id)
    if pending is None:
        return
    try:
        # Reconcile even a known receipt before cancelling: never trust a broken
        # candidate's appointment ID without the original key/payload replay.
        receipt = session.request(
            "POST",
            "/api/v1/appointments",
            (200, 201) if pending.receipt is None else 200,
            key=pending.key,
            private=True,
            json=pending.payload.model_dump(mode="json"),
        ).json()
        pending = journal.received(account_id, receipt)
        assert pending.receipt is not None
        appointment = str(pending.receipt.id)
        cancel_and_verify(session, appointment, effects, persisted_status)
        journal.cleared(account_id, appointment)
    except Exception:
        # Keep the private intent until a healthy restored release verifies it.
        raise RolloutError("smoke-cleanup-failed") from None


def business_smoke(
    session: SmokeSession,
    account: SmokeCredentials,
    effects: Effects,
    *,
    journal: SmokeJournal | None = None,
    persisted_status: PersistedStatus | None = None,
    require_routing: bool = False,
) -> list[str]:
    journal = journal if journal is not None else SmokeJournal()
    account_id = binding(session.origin, account.email)
    try:
        session.request("GET", "/login", 200)
        session.login(account)
        cleanup_pending(session, account, journal, effects, persisted_status)
        session.request("GET", "/api/v1/appointments?page=1&page_size=50", 200, private=True)
        # Reconcile any uncertain booking before checking current assignments;
        # revoking a scope must never strand a prior smoke appointment.
        payload = booking_payload(session, account, require_routing=require_routing)
        key = uuid4().hex
        journal.begin(account_id, key, payload)
        receipt = session.request(
            "POST", "/api/v1/appointments", 201, key=key, private=True, json=payload
        ).json()
        journal.received(account_id, receipt)
        appointment = str(UUID(receipt["id"]))
        session.request("GET", f"/api/v1/appointments/{appointment}", 200, private=True)
        if effects(appointment) != (1, 1, 2):
            raise RolloutError("smoke-failed")
        replay = session.request(
            "POST", "/api/v1/appointments", 200, key=key, private=True, json=payload
        ).json()
        if replay != receipt or effects(appointment) != (1, 1, 2):
            raise RolloutError("smoke-failed")
        cancel_and_verify(session, appointment, effects, persisted_status)
        journal.cleared(account_id, appointment)
        session.request("POST", "/api/v1/auth/logout", 204)
        session.request("GET", "/api/v1/appointments", 401)
        return sorted(SMOKE_CHECKS)
    except Exception as error:
        if session.csrf:
            try:
                cleanup_pending(session, account, journal, effects, persisted_status)
            except Exception:
                pass
        if isinstance(error, RolloutError):
            raise
        raise RolloutError("smoke-failed") from None
