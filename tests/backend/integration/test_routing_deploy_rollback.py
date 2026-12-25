"""The explicit deploy job retreats only BIZ-03, preserving develop's business data."""

from uuid import uuid4

import pytest
from sqlalchemy import text

from app.deploy import ROUTING_PREDECESSOR, SOFT_DELETE_SCHEMA, migrate

pytestmark = pytest.mark.mysql


async def test_routing_rollback_preserves_quota_tombstones_and_round_trip(
    mysql_engine, monkeypatch
):
    monkeypatch.setenv("DATABASE_URL", mysql_engine.url.render_as_string(hide_password=False))
    identifier = uuid4().bytes
    async with mysql_engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO service_settings (id, max_active_appointments, updated_at) "
                "VALUES (1, 7, UTC_TIMESTAMP(6))"
            )
        )
        await db.execute(
            text(
                "INSERT INTO users (id, email, name, role, password_hash, is_active, "
                "deleted_at, is_active_before_delete, updated_at) VALUES "
                "(:id, 'deleted@example.invalid', 'Retained', 'STUDENT', 'unused', 0, "
                "UTC_TIMESTAMP(6), 1, UTC_TIMESTAMP(6))"
            ),
            {"id": identifier},
        )
        before = (
            await db.execute(text("SELECT * FROM users WHERE id=:id"), {"id": identifier})
        ).one()
    await migrate(rollback_routing=True)
    async with mysql_engine.connect() as db:
        assert (
            await db.scalar(text("SELECT version_num FROM alembic_version")) == ROUTING_PREDECESSOR
        )
        assert (
            await db.scalar(text("SELECT max_active_appointments FROM service_settings WHERE id=1"))
            == 7
        )
        assert (
            await db.execute(text("SELECT * FROM users WHERE id=:id"), {"id": identifier})
        ).one() == before
        assert (
            await db.scalar(
                text(
                    "SELECT COUNT(*) FROM information_schema.TABLES "
                    "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='faculties'"
                )
            )
            == 0
        )
    await migrate()
    async with mysql_engine.connect() as db:
        assert (
            await db.scalar(text("SELECT version_num FROM alembic_version")) == SOFT_DELETE_SCHEMA
        )
        assert (
            await db.scalar(text("SELECT max_active_appointments FROM service_settings WHERE id=1"))
            == 7
        )
        assert (
            await db.execute(text("SELECT * FROM users WHERE id=:id"), {"id": identifier})
        ).one() == before


@pytest.mark.parametrize("configured", ["catalog", "revision"])
async def test_native_routing_job_refuses_data_loss_before_ddl(
    mysql_engine, monkeypatch, configured
):
    monkeypatch.setenv("DATABASE_URL", mysql_engine.url.render_as_string(hide_password=False))
    async with mysql_engine.begin() as db:
        if configured == "catalog":
            await db.execute(
                text(
                    "INSERT INTO faculties (id, code, name, is_active, updated_at) "
                    "VALUES (:id, 'REVIEWED', 'Reviewed', 1, UTC_TIMESTAMP(6))"
                ),
                {"id": uuid4().bytes},
            )
        else:
            await db.execute(text("UPDATE routing_settings SET revision=1 WHERE id=1"))
    with pytest.raises(RuntimeError, match="routing"):
        await migrate(rollback_routing=True)
    async with mysql_engine.connect() as db:
        assert (
            await db.scalar(text("SELECT version_num FROM alembic_version")) == SOFT_DELETE_SCHEMA
        )
        assert await db.scalar(text("SELECT COUNT(*) FROM rooms")) == 0
        assert (
            await db.scalar(
                text(
                    "SELECT COUNT(*) FROM information_schema.TABLES "
                    "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='staff_scopes'"
                )
            )
            == 1
        )
