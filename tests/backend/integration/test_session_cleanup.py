import asyncio
import json
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from sqlalchemy import func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.pool import NullPool
from test_auth_endpoints import ORIGIN, sign_in
from tools.scripts import session_cleanup as cleanup

from app.core.database import create_database_engine
from app.models import Appointment, AuditEvent, Notification, Session, User
from app.repositories.sessions import revoke_all

pytestmark = pytest.mark.mysql
DAY = timedelta(days=1)


def session(user_id, expiry, revoked=None):
    return Session(
        user_id=user_id,
        token_hash=secrets.token_bytes(32),
        created_at=expiry - 100 * DAY,
        expires_at=expiry,
        revoked_at=revoked,
    )


@pytest_asyncio.fixture
async def maintenance(mysql_engine):
    schema = mysql_engine.url.database
    assert schema.startswith("prl_models_test_")
    account = "prl_session_cleanup_" + uuid4().hex[:10]
    password = secrets.token_hex(24)
    async with mysql_engine.connect() as db:
        server = UUID(await db.scalar(text("SELECT @@server_uuid")))
        await db.execute(text(f"CREATE USER '{account}'@'%' IDENTIFIED BY :pw"), {"pw": password})
        try:
            await db.execute(
                text(
                    f"GRANT SELECT (id,expires_at,revoked_at), DELETE ON "
                    f"`{schema}`.sessions TO '{account}'@'%'"
                )
            )
            policy = cleanup.Policy(
                retention_days=30,
                owner="fixture",
                database=schema,
                server_uuid=server,
                account=account,
                batch_size=1,
                max_rows=2,
                deadline_seconds=10,
            )
            yield mysql_engine.url.set(username=account, password=password), policy
        finally:
            await db.execute(text(f"DROP USER '{account}'@'%'"))


async def counts(factory):
    async with factory() as db:
        return [
            await db.scalar(select(func.count()).select_from(table))
            for table in (User, Appointment, AuditEvent, Notification)
        ]


async def test_inventory_boundaries_and_convergence(auth_env, maintenance, mysql_engine):
    client, factory, user_id, _ = auth_env
    url, policy = maintenance
    assert (await sign_in(client)).status_code == 200
    async with mysql_engine.connect() as db:
        now = (await db.scalar(text("SELECT UTC_TIMESTAMP(6)"))).replace(tzinfo=UTC)
    cutoff = now - 30 * DAY
    rows = [
        session(user_id, cutoff - DAY),
        session(user_id, cutoff - 2 * DAY, cutoff - DAY),
        session(user_id, cutoff - 3 * DAY),
        session(user_id, cutoff),
        session(user_id, cutoff - DAY, cutoff),
        session(user_id, now - DAY),
        session(user_id, cutoff - DAY, now - DAY),
        session(user_id, now + DAY, cutoff - DAY),
    ]
    async with factory.begin() as db:
        db.add_all(rows)
    baseline = await counts(factory)
    async with mysql_engine.connect() as db:
        assert await cleanup.preview(db, now, 30) == dict(total=9, expired=7, revoked=4, eligible=3)
        assert set(await db.scalars(select(Session.id).where(cleanup.eligible(cutoff)))) == {
            row.id for row in rows[:3]
        }
    assert await cleanup.run(url, cleanup.Preview()) == dict(total=9, expired=7, revoked=4)
    assert (await client.get("/api/v1/auth/me")).status_code == 200
    # Real UTC has advanced past the two rows exactly on the original cutoff.
    assert (await cleanup.run(url, cleanup.Preview(retention_days=30)))["eligible"] == 5
    for expected in (2, 2, 1, 0):
        result = await cleanup.run(url, policy)
        assert result["deleted"] == expected
    assert (await client.get("/api/v1/auth/me")).status_code == 200
    assert await counts(factory) == baseline
    assert (await cleanup.run(url, cleanup.Preview()))["total"] == 4


async def test_reject_wrong_target_and_concurrent_runner(maintenance, mysql_engine):
    url, policy = maintenance
    with pytest.raises(ValueError):
        await cleanup.run(url, policy.model_copy(update={"server_uuid": uuid4()}))
    with pytest.raises(ValueError):
        await cleanup.run(mysql_engine.url, policy)
    engine = create_database_engine(url, poolclass=NullPool)
    try:
        async with engine.connect() as db:
            await cleanup.claim(db, policy)
            await db.commit()
            with pytest.raises(RuntimeError, match="already running"):
                await cleanup.run(url, policy)
        assert (await cleanup.run(url, policy))["deleted"] == 0
    finally:
        await engine.dispose()


async def test_failed_batch_rollback_and_resume(auth_env, maintenance, mysql_engine):
    _, factory, user_id, _ = auth_env
    url, policy = maintenance
    async with factory.begin() as db:
        db.add_all([session(user_id, datetime.now(UTC) - 40 * DAY) for _ in range(3)])
    async with mysql_engine.begin() as db:
        await db.execute(
            text(
                "CREATE TRIGGER stop_cleanup AFTER DELETE ON sessions FOR EACH ROW "
                "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture failure'"
            )
        )
    with pytest.raises(DBAPIError):
        await cleanup.run(url, policy)
    assert (await cleanup.run(url, cleanup.Preview()))["total"] == 3
    async with mysql_engine.begin() as db:
        await db.execute(text("DROP TRIGGER stop_cleanup"))
    assert (await cleanup.run(url, policy))["deleted"] == 2
    assert (await cleanup.run(url, policy))["deleted"] == 1


async def test_recheck_during_revocation_and_login(auth_env, maintenance, monkeypatch):
    client, factory, user_id, _ = auth_env
    url, policy = maintenance
    assert (await sign_in(client)).status_code == 200
    async with factory.begin() as db:
        db.add(session(user_id, datetime.now(UTC) - 50 * DAY))

    selected, resume = asyncio.Event(), asyncio.Event()
    original = cleanup.AsyncConnection.scalars

    async def pause_after_selection(db, *args, **kwargs):
        rows = await original(db, *args, **kwargs)
        if db.engine.url == url:
            selected.set()
            await asyncio.wait_for(resume.wait(), 8)
        return rows

    monkeypatch.setattr(cleanup.AsyncConnection, "scalars", pause_after_selection)
    task = asyncio.create_task(cleanup.run(url, policy))
    try:
        await asyncio.wait_for(selected.wait(), 5)
        response = await client.post(
            "/api/v1/auth/logout", headers={**ORIGIN, "X-CSRF-Token": client.cookies["prl_csrf"]}
        )
        assert response.status_code == 204
        async with factory.begin() as db:
            await revoke_all(db, user_id, datetime.now(UTC))
        assert (await sign_in(client)).status_code == 200
    finally:
        resume.set()
        result = await task
    assert result["selected"] == 1 and result["deleted"] == 0
    assert (await client.get("/api/v1/auth/me")).status_code == 200
    assert (await cleanup.run(url, policy))["deleted"] == 0
    assert (await cleanup.run(url, cleanup.Preview()))["total"] == 3


async def test_interruption_after_commit_can_resume(auth_env, maintenance, monkeypatch):
    _, factory, user_id, _ = auth_env
    url, policy = maintenance
    async with factory.begin() as db:
        db.add_all([session(user_id, datetime.now(UTC) - 40 * DAY) for _ in range(2)])
    original = cleanup.batch
    committed = asyncio.Event()

    async def interrupted(*args):
        await original(*args)
        committed.set()
        await asyncio.Future()

    with monkeypatch.context() as patch:
        patch.setattr(cleanup, "batch", interrupted)
        task = asyncio.create_task(cleanup.run(url, policy))
        await asyncio.wait_for(committed.wait(), 5)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    assert (await cleanup.run(url, policy))["deleted"] == 1


async def test_runtime_grant_cannot_purge_and_maintenance_cannot_read_hash(
    mysql_engine, maintenance
):
    url, _ = maintenance
    schema = mysql_engine.url.database
    assert schema.startswith("prl_models_test_")
    account = "runtime_" + uuid4().hex[:12]
    password = secrets.token_hex(24)
    async with mysql_engine.connect() as db:
        await db.execute(text(f"CREATE USER '{account}'@'%' IDENTIFIED BY :pw"), {"pw": password})
        try:
            await db.execute(
                text(f"GRANT SELECT, INSERT, UPDATE ON `{schema}`.sessions TO '{account}'@'%'")
            )
            runtime = url.set(username=account, password=password)
            for target, statement in (
                (runtime, "DELETE FROM sessions WHERE 1=0"),
                (url, "SELECT token_hash FROM sessions LIMIT 0"),
                (url, "DELETE FROM users WHERE 1=0"),
            ):
                engine = create_database_engine(target, poolclass=NullPool)
                try:
                    async with engine.connect() as restricted:
                        with pytest.raises(DBAPIError) as exc:
                            await restricted.execute(text(statement))
                        assert exc.value.orig is not None
                        assert exc.value.orig.args[0] in (1142, 1143)
                finally:
                    await engine.dispose()
        finally:
            await db.execute(text(f"DROP USER '{account}'@'%'"))


async def test_cli_dry_run_with_dedicated_connection(auth_env, maintenance, monkeypatch, capsys):
    _, factory, user_id, _ = auth_env
    url, _ = maintenance
    async with factory.begin() as db:
        db.add(session(user_id, datetime.now(UTC) - 50 * DAY))
    monkeypatch.setenv("SESSION_CLEANUP_DATABASE_URL", url.render_as_string(hide_password=False))
    assert await asyncio.to_thread(cleanup.main, []) == 0
    report = json.loads(capsys.readouterr().out)
    assert report.pop("elapsed_ms") >= 0
    assert report == {"status": "dry-run", "total": 1, "revoked": 0, "expired": 1}
    assert (await cleanup.run(url, cleanup.Preview(retention_days=30)))["eligible"] == 1


async def test_deadline_rolls_back_uncommitted_delete(auth_env, maintenance, monkeypatch):
    _, factory, user_id, _ = auth_env
    url, policy = maintenance
    async with factory.begin() as db:
        db.add(session(user_id, datetime.now(UTC) - 50 * DAY))

    reached = asyncio.Event()
    original = cleanup.AsyncConnection.execute

    async def pause_before_commit(db, statement, *args, **kwargs):
        result = await original(db, statement, *args, **kwargs)
        if getattr(statement, "is_delete", False):
            reached.set()
            await asyncio.Future()
        return result

    with monkeypatch.context() as patch:
        patch.setattr(cleanup.AsyncConnection, "execute", pause_before_commit)
        with pytest.raises(TimeoutError):
            await cleanup.run(url, policy.model_copy(update={"deadline_seconds": 1}))
    assert reached.is_set()
    assert (await cleanup.run(url, policy))["deleted"] == 1
