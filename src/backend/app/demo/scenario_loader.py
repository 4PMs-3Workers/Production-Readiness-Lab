"""Insert an owned scenario once; subsequent calls verify its committed receipt."""

import asyncio
import hashlib
import re
from datetime import UTC, datetime

from sqlalchemy import func, or_, select, text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.schema_lifecycle import schema_lifecycle
from app.demo.data import Consultation, SeedError, load_dataset, seed_id
from app.demo.loader import check_database, require_match
from app.demo.scenario_data import VERSION, ScenarioManifest, load_scenario_manifest
from app.demo.scenario_rows import build_bundle, bundle_digest, canonical, row_values, scenario_id
from app.demo.scenario_schedule import ScenarioContext, build_schedule
from app.domain.availability import AvailabilityPolicy, ServiceWindow
from app.models import (
    Appointment,
    AuditEvent,
    ChangeProposal,
    Notification,
    Purpose,
    ServiceHour,
    ServiceSetting,
    StaffPurpose,
    StaffUnavailability,
    User,
)
from app.models.base import Base
from app.repositories.users import utc_now
from app.services.availability_rules import validate_policy

BUSINESS_MODELS = (Appointment, ChangeProposal, Notification, StaffUnavailability)
BUSINESS_AUDIT_TYPES = ("APPOINTMENT", "CHANGE_PROPOSAL", "STAFF_UNAVAILABILITY")
RECEIPT_ID = scenario_id("receipt", "initialization")


def validate_target(url: URL, target: str) -> None:
    """Keep this initializer away from ordinary application, test and load targets."""
    if not re.fullmatch(r"prl_demo_scenarios_[0-9a-f]{32}", target):
        raise SeedError("Scenario target: use a dedicated prl_demo_scenarios_<uuid hex> database")
    if (
        url.drivername != "mysql+asyncmy"
        or url.database != target
        or url.host not in {"localhost", "127.0.0.1", "::1", "mysql"}
        or not url.username
        or any(key != "charset" or value != "utf8mb4" for key, value in url.query.items())
    ):
        raise SeedError("Scenario target: expected a matching, explicit local MySQL demo URL")


async def _context(
    db: AsyncSession, anchor: datetime, *, replay: bool, manifest: ScenarioManifest
) -> ScenarioContext:
    base = load_dataset()
    setting = await db.scalar(
        select(ServiceSetting).where(ServiceSetting.id == 1).with_for_update()
    )
    if setting is None:
        raise SeedError("Scenario target: run the base seed first")
    if await db.scalar(select(func.count()).select_from(User)) != len(base.accounts):
        raise SeedError("Scenario target: account inventory differs from the reviewed base")
    accounts = (await db.scalars(select(User).order_by(User.id).with_for_update())).all()
    expected = {seed_id("users", a.email): a for a in base.accounts}
    for account in accounts:
        authored = expected.get(account.id)
        if authored is None:
            raise SeedError("Scenario target: unrelated account inventory")
        require_match(account, {"email": authored.email, "role": authored.role}, "users")
        if not account.is_active or account.deleted_at is not None:
            raise SeedError("Scenario target: participants must be active")
    purposes = (await db.scalars(select(Purpose).order_by(Purpose.code))).all()
    if {p.id for p in purposes} != {seed_id("purposes", p.code) for p in base.purposes}:
        raise SeedError("Scenario target: purpose inventory differs from the reviewed base")
    current_purposes = {}
    for purpose in purposes:
        if purpose.id != seed_id("purposes", purpose.code) or not purpose.is_active:
            raise SeedError("Scenario target: authored purposes must remain active")
        current_purposes[purpose.code] = Consultation(
            code=purpose.code,
            name=purpose.name,
            duration_minutes=purpose.duration_minutes,
            requires_free_text=purpose.requires_free_text,
            is_active=True,
        )
    pairs = (await db.scalars(select(StaffPurpose))).all()
    expected_pairs = {
        (seed_id("users", a.staff_email), seed_id("purposes", a.purpose_code))
        for a in base.assignments
    }
    if replay:
        expected_pairs.add(
            (
                seed_id("users", manifest.stopped_purpose.staff),
                seed_id("purposes", manifest.stopped_purpose.purpose),
            )
        )
    if {(p.staff_id, p.purpose_id) for p in pairs} != expected_pairs:
        raise SeedError("Scenario target: unrelated or missing staff assignments")
    stopped = (
        seed_id("users", manifest.stopped_purpose.staff),
        seed_id("purposes", manifest.stopped_purpose.purpose),
    )
    if any(p.is_accepting != ((p.staff_id, p.purpose_id) != stopped) for p in pairs):
        raise SeedError("Scenario target: participant acceptance configuration changed")
    hours = (
        await db.scalars(select(ServiceHour).order_by(ServiceHour.weekday, ServiceHour.opens_at))
    ).all()
    windows = {
        day: tuple(ServiceWindow(w.opens_at, w.closes_at) for w in hours if w.weekday == day)
        for day in range(1, 8)
    }
    return ScenarioContext(
        anchor=anchor,
        policy=AvailabilityPolicy(
            setting.timezone, setting.start_step_minutes, setting.booking_horizon_days
        ),
        quota=setting.max_active_appointments,
        purposes=current_purposes,
        windows=windows,
    )


def configuration_digest(context: ScenarioContext) -> str:
    values = {
        "timezone": context.policy.timezone,
        "step": context.policy.start_step_minutes,
        "horizon": context.policy.booking_horizon_days,
        "quota": context.quota,
        "purposes": {code: item.model_dump() for code, item in context.purposes.items()},
        "windows": {
            str(day): [[w.opens_at.isoformat(), w.closes_at.isoformat()] for w in windows]
            for day, windows in context.windows.items()
        },
    }
    return hashlib.sha256(canonical(values)).hexdigest()


async def _verify_batch(db: AsyncSession, expected: list[Base]) -> None:
    if not expected:
        return
    model = type(expected[0])
    statement = select(model)
    if model is AuditEvent:
        statement = statement.where(
            or_(
                AuditEvent.id.in_([row.id for row in expected if isinstance(row, AuditEvent)]),
                AuditEvent.entity_type.in_(BUSINESS_AUDIT_TYPES),
            )
        )
    elif model is StaffPurpose:
        row = expected[0]
        assert isinstance(row, StaffPurpose)
        statement = statement.where(
            StaffPurpose.staff_id == row.staff_id,
            StaffPurpose.purpose_id == row.purpose_id,
        )
    stored = list((await db.scalars(statement)).all())
    actual_values = sorted((row_values(row) for row in stored), key=canonical)
    expected_values = sorted((row_values(row) for row in expected), key=canonical)
    if canonical(actual_values) != canonical(expected_values):
        raise SeedError("Scenario replay: persisted rows changed; use a fresh permitted target")


async def _initialize(db: AsyncSession, target: str) -> dict[str, object]:
    await check_database(db, target)
    engines = (
        await db.execute(
            text(
                "SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES "
                "WHERE TABLE_SCHEMA = DATABASE()"
            )
        )
    ).all()
    storage = {row[0]: row[1] for row in engines}
    if any(
        storage.get(model.__tablename__) != "InnoDB" for model in (*BUSINESS_MODELS, AuditEvent)
    ):
        raise SeedError("Scenario schema: all scenario tables must use InnoDB")
    manifest = load_scenario_manifest()
    # The caller owns the database lifecycle guard; the exclusive policy lock also
    # serializes this transaction against ordinary application configuration/writes.
    setting = await db.scalar(
        select(ServiceSetting).where(ServiceSetting.id == 1).with_for_update()
    )
    if setting is None:
        raise SeedError("Scenario target: run the base seed first")
    receipts = (
        await db.scalars(select(AuditEvent).where(AuditEvent.entity_type == "DEMO_SCENARIO"))
    ).all()
    receipt = receipts[0] if len(receipts) == 1 else None
    if receipts and (
        receipt is None or receipt.id != RECEIPT_ID or receipt.action != "DEMO_SCENARIO_INITIALIZED"
    ):
        raise SeedError("Scenario replay: incompatible ownership receipt")
    now = await utc_now(db)
    anchor = now
    if receipt is not None:
        try:
            anchor = datetime.fromisoformat(receipt.event_metadata["anchor"])
            if anchor.tzinfo is None or anchor.utcoffset() != UTC.utcoffset(anchor):
                raise ValueError()
        except (ValueError, TypeError, KeyError):
            raise SeedError("Scenario replay: invalid stored anchor") from None
        require_match(
            receipt,
            {
                "actor_id": None,
                "entity_id": VERSION,
                "request_id": f"scenario-{VERSION}",
                "created_at": anchor,
            },
            "scenario receipt",
        )
    context = await _context(db, anchor, replay=receipt is not None, manifest=manifest)
    schedule = build_schedule(manifest, context)
    bundle = build_bundle(manifest, context, schedule)
    metadata = {
        "version": VERSION,
        "anchor": anchor.isoformat(),
        "manifest_sha256": manifest.sha256,
        "configuration_sha256": configuration_digest(context),
        "plan_sha256": bundle_digest(bundle),
    }
    if receipt is not None:
        if receipt.event_metadata != metadata:
            raise SeedError(
                "Scenario replay: manifest or configuration differs from initialization"
            )
        if (
            now.astimezone(validate_policy(context.policy)).date()
            != anchor.astimezone(validate_policy(context.policy)).date()
        ):
            raise SeedError("Scenario replay: anchor expired; use a fresh permitted demo target")
        for batch in bundle.batches:
            await _verify_batch(db, batch)
    else:
        if await db.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.entity_type.in_(BUSINESS_AUDIT_TYPES))
        ):
            raise SeedError("Scenario target: unrelated business audit history already exists")
        for model in BUSINESS_MODELS:
            if await db.scalar(select(func.count()).select_from(model)):
                raise SeedError("Scenario target: unrelated business history already exists")
        for audit in bundle.audits:
            if await db.get(AuditEvent, audit.id) is not None:
                raise SeedError("Scenario target: pre-existing scenario identity without receipt")
        for batch in bundle.batches:
            db.add_all(batch)
            await db.flush()
        db.add(
            AuditEvent(
                id=RECEIPT_ID,
                actor_id=None,
                action="DEMO_SCENARIO_INITIALIZED",
                entity_type="DEMO_SCENARIO",
                entity_id=VERSION,
                request_id=f"scenario-{VERSION}",
                event_metadata=metadata,
                created_at=anchor,
            )
        )
        await db.flush()
    return {
        **metadata,
        "replayed": receipt is not None,
        "counts": {
            "appointments": len(bundle.appointments),
            "proposals": len(bundle.proposals),
            "notifications": len(bundle.notifications),
            "audits": len(bundle.audits) + 1,
        },
        "personas": manifest.personas,
        "appointments": {
            item.scenario.key: str(row.id)
            for item, row in zip(schedule.appointments, bundle.appointments, strict=True)
        },
        "free_slot": {
            "starts_at": schedule.free_slot.starts_at.isoformat(),
            "staff": manifest.quota.staff,
            "purpose": manifest.quota.purpose,
        },
        "occupied_window": {
            "starts_at": schedule.occupied_window.starts_at.isoformat(),
            "ends_at": schedule.occupied_window.ends_at.isoformat(),
        },
    }


async def load_scenarios(engine: AsyncEngine, target: str) -> dict[str, object]:
    """A single guarded transaction owns both scenario data and its completion receipt."""
    validate_target(engine.url, target)
    async with asyncio.timeout(60), engine.connect() as connection:
        async with schema_lifecycle(connection):
            async with AsyncSession(bind=connection, expire_on_commit=False, autoflush=False) as db:
                async with db.begin():
                    return await _initialize(db, target)
