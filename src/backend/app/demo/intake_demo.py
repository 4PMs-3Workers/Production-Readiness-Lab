"""Opt-in fictional requests for the UUID-owned #122 lab only."""

import hashlib

from sqlalchemy import select

from app.demo.data import SeedError, seed_id
from app.demo.reset_contract import Component, canonical
from app.demo.scenario_rows import scenario_id
from app.models import (
    AuditEvent,
    Notification,
    SupportDecision,
    SupportReceipt,
    SupportRequest,
    User,
)
from app.repositories.users import utc_now

EXAMPLES = (
    ("nhien.nguyen", "Chọn chuyên ngành", "Em muốn tìm hiểu định hướng học tập."),
    ("linh.tran", "Hỏi về thực tập", "Em cần trao đổi về chương trình thực tập."),
)
COMPONENT = Component(
    name="intake",
    version="intake-v1",
    manifest_sha256=hashlib.sha256(canonical(EXAMPLES)).hexdigest(),
)


async def initialize_intake(db):
    """The provisioning or reset owner controls locking and commit."""
    from app.schemas.support import Submit
    from app.services.routing_policy import student_route
    from app.services.support import intent_fingerprint

    admins = list(
        await db.scalars(
            select(User.id)
            .where(User.role == "ADMIN", User.is_active.is_(True), User.deleted_at.is_(None))
            .order_by(User.id)
        )
    )
    if len(admins) < 2:
        raise SeedError("Intake demo needs two active administrators")
    now = await utc_now(db)
    faculties = set()
    for account, title, description in EXAMPLES:
        owner = seed_id("users", account + "@demo.example.invalid")
        rid = scenario_id("support_requests", account)
        key = scenario_id("support_receipts", account)
        audit_id = scenario_id("support_audit", account)
        previous = await db.get(SupportReceipt, (owner, key))
        fingerprint = intent_fingerprint(
            "submit", owner, None, Submit(title=title, description=description)
        )
        if previous:
            if (
                previous.support_request_id != rid
                or previous.fingerprint != fingerprint
                or previous.result_version != 1
            ):
                raise SeedError("Intake receipt mismatch")
            original = await db.get(SupportRequest, rid)
            if (
                not original
                or original.owner_id != owner
                or (original.title, original.description) != (title, description)
            ):
                raise SeedError("Intake request mismatch")
            decision = await db.get(SupportDecision, (rid, 1))
            if (
                not decision
                or decision.actor_id != owner
                or decision.audit_event_id != audit_id
                or decision.action != "submit"
            ):
                raise SeedError("Intake decision mismatch")
            faculties.add(original.submitted_faculty_id)
            continue
        if await db.get(SupportRequest, rid):
            raise SeedError("Unowned intake row")
        route = await student_route(db, owner)
        faculties.add(route.faculty_id)
        state = "AWAITING_CLASSIFICATION"
        db.add(
            SupportRequest(
                id=rid,
                owner_id=owner,
                submitted_faculty_id=route.faculty_id,
                submitted_major_id=route.major_id,
                faculty_name=route.faculty_name,
                major_name=route.major_name,
                title=title,
                description=description,
                state=state,
                version=1,
                created_at=now,
            )
        )
        db.add(
            AuditEvent(
                id=audit_id,
                actor_id=owner,
                action="SUPPORT_SUBMIT",
                entity_type="SUPPORT_REQUEST",
                entity_id=str(rid),
                request_id="scenario-intake-v1",
                event_metadata={"version": 1, "from": None, "to": state},
                created_at=now,
            )
        )
        await db.flush()
        db.add(
            SupportDecision(
                support_request_id=rid,
                version=1,
                actor_id=owner,
                actor_role="STUDENT",
                action="submit",
                to_state=state,
                audit_event_id=audit_id,
                created_at=now,
            )
        )
        await db.flush()
        db.add(
            SupportReceipt(
                actor_id=owner,
                intent_key=key,
                operation="submit",
                fingerprint=fingerprint,
                support_request_id=rid,
                result_version=1,
                receipt={"id": str(rid), "version": 1, "state": state},
                created_at=now,
            )
        )
        for recipient in admins:
            db.add(
                Notification(
                    id=scenario_id("intake_notice", account + str(recipient)),
                    recipient_id=recipient,
                    event_type="SUPPORT_SUBMITTED",
                    support_request_id=rid,
                    support_version=1,
                    created_at=now,
                )
            )
        await db.flush()
    if len(faculties) != 2:
        raise SeedError("Intake demo needs two faculties")
    return {"requests": len(EXAMPLES), "manifest_sha256": COMPONENT.manifest_sha256}
