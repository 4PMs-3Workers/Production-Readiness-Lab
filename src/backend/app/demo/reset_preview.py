"""No business DML: inspect one offline owned database and bind an exact private plan."""

import asyncio
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.schema_lifecycle import schema_lifecycle
from app.demo.loader import SCHEMA_REVISION
from app.demo.reset_contract import ResetConfig, ResetPlan
from app.demo.reset_inventory import inspect_inventory
from app.demo.reset_manifest import manifest_for_owner
from app.demo.scenario_rows import bundle_digest
from app.repositories.users import utc_now


async def preview_reset(engine: AsyncEngine, config: ResetConfig) -> ResetPlan:
    config.validate(engine.url)
    proof = config.read_owner()
    manifest = manifest_for_owner(proof)
    async with asyncio.timeout(60), engine.connect() as connection:
        async with schema_lifecycle(connection):
            await connection.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"))
            await connection.execute(text("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"))
            try:
                async with AsyncSession(bind=connection, autoflush=False) as db:
                    anchor = await utc_now(db)
                    inventory = await inspect_inventory(db, proof, manifest, anchor)
                    bundle = inventory.replacement_bundle(manifest)
                    return ResetPlan(
                        operation_id=uuid4(),
                        target=proof.target,
                        owner_id=proof.owner_id,
                        schema_revision=SCHEMA_REVISION,
                        base_sha256=manifest.base_sha256,
                        components=manifest.components,
                        anchor=anchor,
                        state_sha256=proof.commitment(inventory.state()),
                        credential_commitment=proof.commitment(config.seed.passwords),
                        scenario_plan_sha256=bundle_digest(bundle),
                        quota=inventory.context.quota,
                        scope=inventory.scope(),
                    )
            finally:
                await connection.rollback()
