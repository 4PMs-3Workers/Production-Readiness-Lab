"""Negative ownership/catalog tests prove refusal precedes all business mutation."""

from dataclasses import replace
from uuid import uuid4

import pytest
from sqlalchemy import delete, event, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker
from tests.backend.integration.test_demo_seed import snapshot

from app.demo.data import SeedError
from app.demo.reset_contract import write_new_private
from app.demo.reset_preview import preview_reset
from app.models import AuditEvent, ServiceSetting, User

pytestmark = pytest.mark.mysql


@pytest.mark.parametrize("action", ["ACCOUNT_PASSWORD_CHANGED", "UNKNOWN_PASSWORD_ACTION"])
async def test_password_change_audit_preview_stays_read_only_and_rejects_unknown_actions(
    owned_demo, action
):
    env = owned_demo
    async with async_sessionmaker(env.engine).begin() as db:
        user = await db.scalar(select(User).where(User.role == "STUDENT").limit(1))
        assert user is not None
        db.add(
            AuditEvent(
                actor_id=user.id,
                action=action,
                entity_type="USER",
                entity_id=str(user.id),
                request_id="password-change-preview",
                event_metadata={"sessions_revoked": True},
            )
        )
    before, other = await snapshot(env.engine), await snapshot(env.other)
    if action == "ACCOUNT_PASSWORD_CHANGED":
        plan = await preview_reset(env.engine, env.config)
        assert plan.scope["restore.users"] == 42
    else:
        with pytest.raises(SeedError, match="unknown audit action"):
            await preview_reset(env.engine, env.config)
    assert await snapshot(env.engine) == before and await snapshot(env.other) == other


async def test_preview_is_read_only_exact_and_contains_no_credentials(owned_demo):
    env = owned_demo
    async with async_sessionmaker(env.engine).begin() as db:
        setting = await db.get(ServiceSetting, 1)
        assert setting is not None
        setting.max_active_appointments = 7
    before, other = await snapshot(env.engine), await snapshot(env.other)
    writes = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        if (
            statement.lstrip()
            .upper()
            .startswith(("INSERT", "UPDATE", "DELETE", "CREATE", "DROP", "ALTER", "TRUNCATE"))
        ):
            writes.append(statement)

    event.listen(env.engine.sync_engine, "before_cursor_execute", observe)
    try:
        plan = await preview_reset(env.engine, env.config)
    finally:
        event.remove(env.engine.sync_engine, "before_cursor_execute", observe)
    assert writes == []
    assert plan.target == env.config.read_owner().target and plan.quota == 7
    assert plan.scope["restore.users"] == 42 and plan.scope["retain.owner_markers"] == 1
    assert plan.components[0].version == "core-v1"
    assert all(
        password not in plan.model_dump_json() for password in env.config.seed.passwords.values()
    )
    assert env.config.read_owner().secret not in plan.model_dump_json()
    assert await snapshot(env.engine) == before and await snapshot(env.other) == other


@pytest.mark.parametrize(
    "conflict",
    [
        "marker-missing",
        "marker-secret",
        "server",
        "foreign-user",
        "foreign-audit",
        "extra-table",
        "schema-column",
        "component",
        "trigger",
        "routine",
        "event",
    ],
)
async def test_unverified_and_foreign_inventory_is_never_mutated(owned_demo, tmp_path, conflict):
    env = owned_demo
    config = env.config
    proof = config.read_owner()
    async with async_sessionmaker(env.engine).begin() as db:
        marker = await db.get(AuditEvent, proof.owner_id)
        assert marker is not None
        if conflict == "marker-missing":
            await db.execute(delete(AuditEvent).where(AuditEvent.id == proof.owner_id))
        elif conflict == "marker-secret":
            marker.event_metadata = {**marker.event_metadata, "identity": {}}
        elif conflict == "foreign-user":
            db.add(
                User(
                    id=uuid4(),
                    email="unrelated@example.invalid",
                    password_hash="unrelated",
                    name="Foreign account",
                    role="STUDENT",
                )
            )
        elif conflict == "foreign-audit":
            db.add(
                AuditEvent(
                    id=uuid4(),
                    actor_id=None,
                    action="UNKNOWN",
                    entity_type="BIZ_EXTENSION",
                    entity_id="unregistered",
                    request_id="negative-test",
                    event_metadata={},
                )
            )
        elif conflict == "extra-table":
            await db.execute(
                text("CREATE TABLE foreign_inventory (id INT PRIMARY KEY) ENGINE=InnoDB")
            )
        elif conflict == "schema-column":
            await db.execute(text("ALTER TABLE users ADD COLUMN unreviewed_note VARCHAR(20) NULL"))
        elif conflict == "trigger":
            await db.execute(
                text(
                    "CREATE TRIGGER unknown_trigger BEFORE UPDATE ON users "
                    "FOR EACH ROW SET NEW.name = OLD.name"
                )
            )
        elif conflict == "routine":
            await db.execute(text("CREATE PROCEDURE unknown_routine() SELECT 1"))
        elif conflict == "event":
            await db.execute(
                text(
                    "CREATE EVENT unknown_event ON SCHEDULE AT CURRENT_TIMESTAMP "
                    "+ INTERVAL 1 DAY DO SELECT 1"
                )
            )
    if conflict in {"server", "component"}:
        update = (
            {"target": proof.target.model_copy(update={"server_uuid": uuid4()})}
            if conflict == "server"
            else {"components": (proof.components[0].model_copy(update={"version": "unreviewed"}),)}
        )
        path = tmp_path / "mismatched-owner.json"
        write_new_private(path, proof.model_copy(update=update))
        config = replace(config, owner_path=path)
    before, other = await snapshot(env.engine), await snapshot(env.other)
    with pytest.raises(SeedError):
        await preview_reset(env.engine, config)
    assert await snapshot(env.engine) == before and await snapshot(env.other) == other


async def test_other_target_connection_requires_drained_maintenance(owned_demo):
    env = owned_demo
    before = await snapshot(env.engine)
    async with env.engine.connect() as connection:
        assert await connection.scalar(text("SELECT DATABASE()")) == env.config.seed.target
        with pytest.raises(SeedError, match="other target connections"):
            await preview_reset(env.engine, env.config)
    assert await snapshot(env.engine) == before
    assert (
        await preview_reset(env.engine, env.config)
    ).owner_id == env.config.read_owner().owner_id


async def test_cross_database_foreign_key_is_refused_without_touching_sentinel(owned_demo):
    env = owned_demo
    target = env.config.seed.target
    async with env.other.begin() as connection:
        await connection.execute(
            text(
                f"CREATE TABLE reset_sentinel (user_id BINARY(16), "
                f"FOREIGN KEY(user_id) REFERENCES `{target}`.users(id)) ENGINE=InnoDB"
            )
        )
        key = await connection.scalar(text(f"SELECT id FROM `{target}`.users LIMIT 1"))
        await connection.execute(text("INSERT INTO reset_sentinel VALUES (:key)"), {"key": key})
    before = await snapshot(env.engine)
    try:
        with pytest.raises(SeedError, match="cross-database"):
            await preview_reset(env.engine, env.config)
        assert await snapshot(env.engine) == before
        async with env.other.connect() as connection:
            assert await connection.scalar(text("SELECT COUNT(*) FROM reset_sentinel")) == 1
    finally:
        async with env.other.begin() as connection:
            await connection.execute(text("DROP TABLE reset_sentinel"))
