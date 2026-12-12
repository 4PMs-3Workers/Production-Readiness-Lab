"""Fresh-only ownership provisioning; never enroll or replace an existing database."""

import asyncio
import secrets
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import create_database_engine
from app.core.schema_lifecycle import migration_connection, schema_lifecycle
from app.demo.data import SeedError
from app.demo.loader import SCHEMA_REVISION, load_into_engine
from app.demo.reset_contract import (
    ROOT,
    OwnerProof,
    ResetConfig,
    Target,
    finish_proof,
    write_new_private,
)
from app.demo.reset_manifest import reviewed_manifest
from app.demo.reset_schema import schema_catalog
from app.demo.scenario_loader import load_scenarios
from app.models import AuditEvent
from app.repositories.users import utc_now

OWNER_ACTION = "DEMO_TARGET_PROVISIONED"
OWNER_TYPE = "DEMO_TARGET"


def migration_config() -> Config:
    config = Config()
    config.set_main_option("script_location", str(ROOT / "src/backend/migrations"))
    if ScriptDirectory.from_config(config).get_current_head() != SCHEMA_REVISION:
        raise SeedError("Demo provisioning: migration head is not reviewed for this manifest")
    return config


def _upgrade(connection: Connection) -> None:
    config = migration_config()
    config.attributes["connection"] = connection
    command.upgrade(config, "head")


async def provision_target(
    config: ResetConfig, *, routing: bool = False, intake: bool = False
) -> dict[str, object]:
    """Only CREATE a fresh UUID target; failures retain an incomplete private proof."""
    config.validate(config.seed.url)
    migration_config()  # Refuse incompatible source before creating any target/file.
    manifest = reviewed_manifest(routing=routing, intake=intake)
    intake_report = None
    admin = create_database_engine(
        URL.create(
            config.seed.url.drivername,
            username=config.seed.url.username,
            password=config.seed.url.password,
            host=config.seed.url.host,
            port=config.seed.url.port,
            query=config.seed.url.query,
        ),
        echo=False,
        hide_parameters=True,
    )
    engine = create_database_engine(config.seed.url, echo=False, hide_parameters=True)
    try:
        async with asyncio.timeout(120):
            async with admin.connect() as connection:
                version, server = (
                    await connection.execute(text("SELECT VERSION(), @@server_uuid"))
                ).one()
                if not version.startswith("8.4."):
                    raise SeedError("Demo provisioning: MySQL 8.4 is required")
                proof = OwnerProof(
                    state="provisioning",
                    target=Target.model_validate(
                        {
                            "host": config.seed.url.host,
                            "port": config.seed.url.port or 3306,
                            "database": config.seed.target,
                            "server_uuid": UUID(server),
                        }
                    ),
                    owner_id=uuid4(),
                    secret=secrets.token_hex(32),
                    schema_revision=SCHEMA_REVISION,
                    base_sha256=manifest.base_sha256,
                    components=manifest.components,
                )
                write_new_private(config.owner_path, proof)
                # The validated namespace contains only ASCII letters, '_' and UUID hex.
                # No IF NOT EXISTS: existing targets are never adopted, seeded or cleared.
                await connection.execute(
                    text(
                        f"CREATE DATABASE `{config.seed.target}` "
                        "CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
                    )
                )
                await connection.commit()
            async with migration_connection(engine) as connection:
                await connection.run_sync(_upgrade)
            await load_into_engine(engine, config.seed, manifest.base)
            scenario = await load_scenarios(engine, config.seed.target)
            routing_report = None
            if manifest.routing is not None:
                from app.demo.routing_demo import initialize_routing

                async with engine.connect() as connection:
                    async with schema_lifecycle(connection):
                        async with (
                            AsyncSession(bind=connection, expire_on_commit=False) as db,
                            db.begin(),
                        ):
                            routing_report = await initialize_routing(db, manifest.routing)
                            if intake:
                                from app.demo.intake_demo import initialize_intake

                                intake_report = await initialize_intake(db)
            async with engine.connect() as connection:
                async with schema_lifecycle(connection):
                    async with AsyncSession(bind=connection) as db, db.begin():
                        catalog = await schema_catalog(db, config.seed.target)
                        db.add(
                            AuditEvent(
                                id=proof.owner_id,
                                actor_id=None,
                                action=OWNER_ACTION,
                                entity_type=OWNER_TYPE,
                                entity_id=config.seed.target,
                                request_id=f"demo-provision-{proof.owner_id}",
                                event_metadata={
                                    "identity": proof.marker_identity(),
                                    "schema_commitment": proof.commitment(catalog),
                                    "generation": 0,
                                    "last_plan_sha256": None,
                                    "last_result": None,
                                },
                                created_at=await utc_now(db),
                            )
                        )
                        await db.flush()
            finish_proof(config.owner_path, proof)
            return {
                "operation": "provisioned",
                "target": proof.target.model_dump(mode="json"),
                "owner_id": str(proof.owner_id),
                "scenario": scenario,
                **({"routing": routing_report} if manifest.routing else {}),
                **({"intake": intake_report} if intake else {}),
            }
    finally:
        await engine.dispose()
        await admin.dispose()
