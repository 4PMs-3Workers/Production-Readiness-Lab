"""Apply rechecks ownership and serializes competing operators before any DML."""

import asyncio
import secrets
from dataclasses import replace
from uuid import uuid4

import pytest
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.pool import NullPool
from tests.backend.integration.test_demo_reset_apply import apply
from tests.backend.integration.test_demo_seed import snapshot

from app.core.database import create_database_engine
from app.core.schema_lifecycle import SchemaLifecycleBusy
from app.demo.data import SeedError
from app.demo.reset_preview import preview_reset
from app.models import AuditEvent

pytestmark = pytest.mark.mysql


async def test_apply_revalidates_marker_after_preview_without_writing(owned_demo):
    env = owned_demo
    plan = await preview_reset(env.engine, env.config)
    async with async_sessionmaker(env.engine).begin() as db:
        marker = await db.get(AuditEvent, plan.owner_id)
        assert marker is not None
        marker.event_metadata = {**marker.event_metadata, "schema_commitment": "0" * 64}
    before, other = await snapshot(env.engine), await snapshot(env.other)
    writes = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE")):
            writes.append(statement)

    event.listen(env.engine.sync_engine, "before_cursor_execute", observe)
    try:
        with pytest.raises(SeedError, match="proof mismatch"):
            await apply(env, plan)
    finally:
        event.remove(env.engine.sync_engine, "before_cursor_execute", observe)
    assert writes == []
    assert await snapshot(env.engine) == before and await snapshot(env.other) == other


async def test_concurrent_confirmed_apply_has_one_generation_and_coherent_retry(owned_demo):
    env = owned_demo
    plan = await preview_reset(env.engine, env.config)
    results = await asyncio.gather(apply(env, plan), apply(env, plan), return_exceptions=True)
    for result in results:
        if isinstance(result, BaseException):
            assert isinstance(result, (SeedError, SchemaLifecycleBusy))
        else:
            assert result["generation"] == 1
    # Competing connected operators may be conservatively refused as non-exclusive.
    # Once drained, the same plan either commits once or returns its durable receipt.
    assert (await apply(env, plan))["generation"] == 1
    committed = await snapshot(env.engine)
    assert (await apply(env, plan))["replayed"] is True
    assert await snapshot(env.engine) == committed


async def test_incomplete_metadata_visibility_is_refused_even_with_global_select(owned_demo):
    env = owned_demo
    name, password = "prl_reset_" + uuid4().hex[:22], secrets.token_urlsafe(24)
    url = env.config.seed.url.set(username=name, password=password)
    restricted = create_database_engine(url, poolclass=NullPool, hide_parameters=True)
    config = replace(env.config, seed=replace(env.config.seed, url=url))
    before = await snapshot(env.engine)
    async with env.other.begin() as connection:
        await connection.execute(
            text(f"CREATE USER '{name}'@'%' IDENTIFIED BY :password"), {"password": password}
        )
        await connection.execute(text(f"GRANT SELECT, PROCESS ON *.* TO '{name}'@'%'"))
    try:
        with pytest.raises(SeedError, match="visibility required"):
            await preview_reset(restricted, config)
        assert await snapshot(env.engine) == before
    finally:
        await restricted.dispose()
        async with env.other.begin() as connection:
            await connection.execute(text(f"DROP USER '{name}'@'%'"))


async def test_apply_refuses_replacement_view_before_reading_its_rows(owned_demo):
    env = owned_demo
    plan = await preview_reset(env.engine, env.config)
    async with env.engine.begin() as connection:
        await connection.execute(text("RENAME TABLE alembic_version TO unreviewed_revision"))
        await connection.execute(
            text("CREATE VIEW alembic_version AS SELECT version_num FROM unreviewed_revision")
        )
    before, other = await snapshot(env.engine), await snapshot(env.other)
    statements = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    event.listen(env.engine.sync_engine, "before_cursor_execute", observe)
    try:
        with pytest.raises(SeedError, match="unknown objects"):
            await apply(env, plan)
    finally:
        event.remove(env.engine.sync_engine, "before_cursor_execute", observe)
    assert not any("FROM alembic_version" in sql for sql in statements)
    assert not any(
        sql.lstrip().upper().startswith(("INSERT", "UPDATE", "DELETE")) for sql in statements
    )
    assert await snapshot(env.engine) == before and await snapshot(env.other) == other
