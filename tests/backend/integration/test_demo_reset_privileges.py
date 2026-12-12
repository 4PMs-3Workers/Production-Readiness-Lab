"""Exercise reset with exactly the operator DML grants in the runbook, never root."""

import re
import secrets
from dataclasses import replace
from uuid import uuid4

import pytest
from sqlalchemy import event, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.pool import NullPool
from tests.backend.integration.test_demo_reset_apply import apply
from tests.backend.integration.test_demo_seed import snapshot

from app.core.database import create_database_engine
from app.demo.reset_preview import preview_reset
from app.models import Purpose, ServiceHour, ServiceSetting, User

pytestmark = pytest.mark.mysql


async def test_documented_operator_can_reset_without_configuration_write_privileges(owned_demo):
    env = owned_demo
    target = env.config.seed.target
    username, password = "prl_reset_" + uuid4().hex[:22], secrets.token_urlsafe(24)
    url = env.config.seed.url.set(username=username, password=password)
    operator = create_database_engine(url, poolclass=NullPool, hide_parameters=True)
    admin = create_database_engine(env.other.url, poolclass=NullPool, hide_parameters=True)
    restricted = replace(
        env, engine=operator, config=replace(env.config, seed=replace(env.config.seed, url=url))
    )
    created = False
    statements = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    try:
        async with admin.begin() as connection:
            await connection.execute(
                text(f"CREATE USER '{username}'@'%' IDENTIFIED BY :password"),
                {"password": password},
            )
            created = True
            await connection.execute(
                text(f"GRANT SELECT, PROCESS, TRIGGER, EVENT ON *.* TO '{username}'@'%'")
            )
            grants = {
                "users": "UPDATE",
                "audit_events": "INSERT, UPDATE, DELETE",
                "sessions": "DELETE",
                "support_windows": "DELETE",
                **{
                    table: "INSERT, DELETE"
                    for table in (
                        "staff_purposes",
                        "support_requests",
                        "support_decisions",
                        "support_receipts",
                        "appointments",
                        "change_proposals",
                        "notifications",
                        "staff_unavailability",
                    )
                },
            }
            for table, privileges in grants.items():
                await connection.execute(
                    text(f"GRANT {privileges} ON `{target}`.`{table}` TO '{username}'@'%'")
                )
        # Prove the fixture really lacks UPDATE/DELETE/LOCK TABLES on preserved tables.
        for model in (ServiceSetting, Purpose, ServiceHour):
            async with async_sessionmaker(operator).begin() as db:
                with pytest.raises(DBAPIError) as error:
                    await db.execute(select(model).with_for_update())
                assert error.value.orig is not None and error.value.orig.args[0] == 1142
        async with async_sessionmaker(env.engine).begin() as db:
            setting = await db.get(ServiceSetting, 1)
            user = await db.scalar(select(User).limit(1))
            assert setting is not None and user is not None
            setting.max_active_appointments = 7
            user.name = "Edited before restricted reset"
        before, sentinel = await snapshot(env.engine), await snapshot(env.other)
        plan = await preview_reset(operator, restricted.config)
        assert plan.quota == 7 and await snapshot(env.engine) == before
        event.listen(operator.sync_engine, "before_cursor_execute", observe)
        result = await apply(restricted, plan)
        assert result["replayed"] is False and result["generation"] == 1
        after = await snapshot(env.engine)
        for table in ("service_settings", "purposes", "service_hours"):
            assert after[table] == before[table]
        assert after["users"] != before["users"]
        assert await snapshot(env.other) == sentinel
        preserved = [
            sql
            for sql in statements
            if re.search(r"\bFROM (?:service_settings|purposes|service_hours)\b", sql)
        ]
        assert len(preserved) == 4
        assert all(sql.rstrip().endswith("LOCK IN SHARE MODE") for sql in preserved)
        for table in grants:
            assert any(
                re.search(rf"\bFROM {table}\b", sql)
                and sql.startswith("SELECT")
                and "ORDER BY" in sql
                and sql.rstrip().endswith("FOR UPDATE")
                for sql in statements
            ), table
        assert (await apply(restricted, plan))["replayed"] is True
        assert await snapshot(env.engine) == after
    finally:
        if event.contains(operator.sync_engine, "before_cursor_execute", observe):
            event.remove(operator.sync_engine, "before_cursor_execute", observe)
        await operator.dispose()
        if created:
            async with admin.begin() as connection:
                await connection.execute(text(f"DROP USER '{username}'@'%'"))
        await admin.dispose()
