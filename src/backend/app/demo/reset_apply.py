"""One DML transaction, one durable completion receipt, no implicit destructive retry."""

import asyncio
import hmac
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.passwords import PasswordPolicy, PasswordService
from app.core.schema_lifecycle import schema_lifecycle
from app.demo.data import SeedError, seed_id
from app.demo.reset_contract import OwnerProof, ResetConfig, ResetPlan
from app.demo.reset_inventory import PURGE, Inventory, inspect_inventory
from app.demo.reset_manifest import CoreManifest, reviewed_manifest
from app.demo.scenario_loader import RECEIPT_ID, configuration_digest
from app.demo.scenario_rows import ScenarioBundle, bundle_digest
from app.models import AuditEvent, StaffPurpose, User
from app.repositories.users import utc_now
from app.services.availability_rules import validate_policy

MAINTENANCE_ACK = "API_AND_WORKER_STOPPED_AND_DRAINED"


def require_binding(plan: ResetPlan, proof: OwnerProof, config: ResetConfig) -> None:
    if (
        plan.target != proof.target
        or plan.owner_id != proof.owner_id
        or plan.schema_revision != proof.schema_revision
        or plan.base_sha256 != proof.base_sha256
        or plan.components != proof.components
        or not hmac.compare_digest(
            plan.credential_commitment, proof.commitment(config.seed.passwords)
        )
    ):
        raise SeedError(
            "Demo reset: plan, ownership, target, manifest or supplied credentials changed"
        )


def require_fresh(plan: ResetPlan, inventory: Inventory, now: datetime) -> None:
    zone = validate_policy(inventory.context.policy)
    if (
        not timedelta(0) <= now - plan.anchor <= timedelta(minutes=5)
        or now.astimezone(zone).date() != plan.anchor.astimezone(zone).date()
    ):
        raise SeedError("Demo reset: uncommitted preview expired; review a new plan")


async def _rebuild(
    db: AsyncSession,
    inventory: Inventory,
    manifest: CoreManifest,
    plan: ResetPlan,
    hashes: dict[UUID, str],
    bundle: ScenarioBundle,
) -> dict[str, object]:
    await db.execute(delete(AuditEvent).where(AuditEvent.id != plan.owner_id))
    for model in PURGE:
        await db.execute(delete(model))
    expected = {seed_id("users", a.email): a for a in manifest.base.accounts}
    for user in inventory.rows[User]:
        for key, value in expected[user.id].model_dump().items():
            setattr(user, key, value)
        user.deleted_at = None
        user.is_active_before_delete = None
        user.password_hash = hashes[user.id]
        user.updated_at = plan.anchor
    await db.flush()
    db.add_all(
        [
            StaffPurpose(
                staff_id=seed_id("users", a.staff_email),
                purpose_id=seed_id("purposes", a.purpose_code),
                is_accepting=a.is_accepting,
                created_at=plan.anchor,
                updated_at=plan.anchor,
            )
            for a in manifest.base.assignments
        ]
    )
    await db.flush()
    for batch in bundle.batches:
        db.add_all(batch)
        await db.flush()
    scenario_metadata = {
        "version": manifest.scenarios.version,
        "anchor": plan.anchor.isoformat(),
        "manifest_sha256": manifest.scenarios.sha256,
        "configuration_sha256": configuration_digest(inventory.context),
        # Use the same pre-insert identity as the insert-only scenario loader;
        # ORM/server defaults filled by flush must not change its replay contract.
        "plan_sha256": plan.scenario_plan_sha256,
    }
    db.add(
        AuditEvent(
            id=RECEIPT_ID,
            actor_id=None,
            action="DEMO_SCENARIO_INITIALIZED",
            entity_type="DEMO_SCENARIO",
            entity_id=manifest.scenarios.version,
            request_id=f"scenario-{manifest.scenarios.version}",
            event_metadata=scenario_metadata,
            created_at=plan.anchor,
        )
    )
    generation = inventory.marker.event_metadata["generation"] + 1
    report = {
        "operation": "reset",
        "replayed": False,
        "target": plan.target.model_dump(mode="json"),
        "operation_id": str(plan.operation_id),
        "owner_id": str(plan.owner_id),
        "plan_sha256": plan.sha256,
        "generation": generation,
        "scope": plan.scope,
        "scenario": scenario_metadata,
        "inserted": {
            "appointments": len(bundle.appointments),
            "proposals": len(bundle.proposals),
            "notifications": len(bundle.notifications),
            "audits": len(bundle.audits) + 1,
        },
    }
    inventory.marker.event_metadata = {
        **inventory.marker.event_metadata,
        "generation": generation,
        "last_plan_sha256": plan.sha256,
        "last_result": report,
    }
    await db.flush()
    # Crossing midnight would immediately stale the scenario receipt. Roll back everything.
    require_fresh(plan, inventory, await utc_now(db))
    return report


async def apply_reset(
    engine: AsyncEngine,
    config: ResetConfig,
    plan: ResetPlan,
    *,
    confirmation: str | None,
    maintenance: str | None,
) -> dict[str, object]:
    config.validate(engine.url)
    proof = config.read_owner()
    plan.require_confirmation(confirmation)
    require_binding(plan, proof, config)
    if maintenance != MAINTENANCE_ACK:
        raise SeedError("Demo maintenance: explicitly acknowledge API/worker stopped and drained")
    manifest = reviewed_manifest()
    manifest.require_owner(proof)
    async with asyncio.timeout(120):
        passwords = await PasswordService.create(PasswordPolicy(), 2)
        hashes = {
            seed_id("users", a.email): await passwords.hash(config.seed.passwords[a.role])
            for a in manifest.base.accounts
        }
        async with engine.connect() as connection:
            async with schema_lifecycle(connection):
                async with AsyncSession(
                    bind=connection, expire_on_commit=False, autoflush=False
                ) as db:
                    async with db.begin():
                        inventory = await inspect_inventory(
                            db, proof, manifest, plan.anchor, lock=True
                        )
                        marker = inventory.marker.event_metadata
                        if marker["last_plan_sha256"] == plan.sha256:
                            # A committed retry must preserve subsequent demo activity.
                            return {**marker["last_result"], "replayed": True}
                        require_fresh(plan, inventory, await utc_now(db))
                        bundle = inventory.replacement_bundle(manifest)
                        if (
                            not hmac.compare_digest(
                                plan.state_sha256, proof.commitment(inventory.state())
                            )
                            or plan.scenario_plan_sha256 != bundle_digest(bundle)
                            or plan.scope != inventory.scope()
                            or plan.quota != inventory.context.quota
                        ):
                            raise SeedError(
                                "Demo reset: state changed since preview; review a new plan"
                            )
                        return await _rebuild(db, inventory, manifest, plan, hashes, bundle)
