import asyncio
import hashlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest
from sqlalchemy import event, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session as SyncSession
from sqlalchemy.util.concurrency import await_only
from test_auth_endpoints import sign_in

from app.models import Session, User


async def test_commit_failure_rolls_back_session_and_never_sets_cookie(auth_env):
    client, factory, _, _ = auth_env

    def fail_on_session_commit(db):
        if any(isinstance(item, Session) for item in db.identity_map.values()):
            raise SQLAlchemyError("synthetic-sensitive-commit-failure")

    event.listen(SyncSession, "before_commit", fail_on_session_commit)
    try:
        response = await sign_in(client)
    finally:
        event.remove(SyncSession, "before_commit", fail_on_session_commit)
    assert response.status_code == 503
    assert "Set-Cookie" not in response.headers
    assert "synthetic-sensitive" not in response.text
    async with factory() as db:
        assert (await db.scalars(select(Session))).all() == []


async def test_login_slow_write_connection_does_not_consume_account_lock_timeout(
    auth_env, monkeypatch
):
    client, factory, user_id, app = auth_env
    assert app.state.settings.db_lock_timeout_seconds == 0.5
    assert app.state.settings.db_query_timeout_seconds == 1
    assert app.state.settings.request_timeout_seconds == 3
    dialect = factory.kw["bind"].sync_engine.dialect
    original_connect = dialect.connect
    original_verify = app.state.passwords.verify
    verified = asyncio.Event()
    entered_connect = asyncio.Event()
    completed_delay = asyncio.Event()
    write_connects = []

    async def verify_then_arm_delay(password, encoded_hash):
        valid = await original_verify(password, encoded_hash)
        if valid:
            verified.set()
        return valid

    def slow_write_connect(*args, **kwargs):
        if verified.is_set():
            write_connects.append(True)
            entered_connect.set()
            # No blocker transaction: delay opening the session-write connection only.
            await_only(asyncio.sleep(0.55))
            completed_delay.set()
        return original_connect(*args, **kwargs)

    with monkeypatch.context() as patcher:
        patcher.setattr(app.state.passwords, "verify", verify_then_arm_delay)
        patcher.setattr(dialect, "connect", slow_write_connect)
        response = await sign_in(client)

    assert verified.is_set()
    assert entered_connect.is_set()
    assert write_connects == [True]
    async with factory() as db:
        rows = (await db.scalars(select(Session))).all()
    assert response.status_code == 200, (
        f"write connection entered; delay_completed={completed_delay.is_set()}, "
        f"persisted_sessions={len(rows)}: {response.text}"
    )
    assert completed_delay.is_set()
    assert len(rows) == 1
    assert rows[0].user_id == user_id
    assert (
        rows[0].token_hash == hashlib.sha256(client.cookies["prl_session"].encode("ascii")).digest()
    )


async def test_account_lock_timeout_is_service_error_and_cleans_transaction(auth_env):
    client, factory, user_id, app = auth_env
    assert app.state.settings.db_lock_timeout_seconds == 0.5
    async with factory.begin() as blocker:
        from app.repositories import users

        await users.lock_by_id(blocker, user_id)
        response = await sign_in(client)
        assert response.status_code == 503
        assert response.headers["X-Error-Class"] == "service"
        assert "Set-Cookie" not in response.headers
        async with factory() as db:
            assert (await db.scalars(select(Session))).all() == []
    response = await sign_in(client)
    assert response.status_code == 200
    assert "prl_session" in client.cookies
    async with factory() as db:
        row = (await db.scalars(select(Session))).one()
        assert row.user_id == user_id


async def test_email_throttle_identity_failure_is_service_error_without_raw_fallback(
    auth_env, monkeypatch
):
    from app.repositories import users

    client, _, _, app = auth_env
    throttle_checks = []

    async def fail_identity(db, email):
        raise SQLAlchemyError("synthetic-throttle-identity-secret")

    def record_identity(identity):
        throttle_checks.append(identity)

    monkeypatch.setattr(users, "email_throttle_identity", fail_identity, raising=False)
    monkeypatch.setattr(app.state.login_throttle, "check_email", record_identity)

    response = await sign_in(client)

    assert response.status_code == 503
    assert response.headers["X-Error-Class"] == "service"
    assert "synthetic-throttle-identity-secret" not in response.text
    assert "Set-Cookie" not in response.headers
    assert throttle_checks == []


async def test_cancel_after_flush_rolls_back_and_releases_account_lock(auth_env, monkeypatch):
    from app.repositories import sessions

    client, factory, user_id, _ = auth_env
    flushed = asyncio.Event()
    original = sessions.add_session

    async def pause_after_insert(db, row):
        await original(db, row)
        flushed.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(sessions, "add_session", pause_after_insert)
    pending = asyncio.create_task(sign_in(client))
    try:
        await asyncio.wait_for(flushed.wait(), 5)
        pending.cancel()
        with pytest.raises(asyncio.CancelledError):
            await pending
    finally:
        pending.cancel()
        await asyncio.gather(pending, return_exceptions=True)
        monkeypatch.setattr(sessions, "add_session", original)
    assert "prl_session" not in client.cookies
    async with asyncio.timeout(1):
        async with factory.begin() as fresh:
            assert (await fresh.scalars(select(Session))).all() == []
            assert await fresh.get(User, user_id, with_for_update=True) is not None
    assert (await sign_in(client)).status_code == 200


async def test_timeout_awaiting_commit_dispatch_rolls_back_and_releases_lock(auth_env, monkeypatch):
    from app.services import auth

    client, factory, user_id, _ = auth_env
    engine = factory.kw["bind"]
    targets = set()
    entered_commit = asyncio.Event()
    original = engine.sync_engine.dialect.do_commit
    active_timeouts: list[asyncio.Timeout] = []
    commit_timeouts: list[asyncio.Timeout] = []

    @asynccontextmanager
    async def tracked_timeout(seconds: float) -> AsyncIterator[None]:
        async with asyncio.timeout(seconds) as scope:
            active_timeouts.append(scope)
            try:
                yield
            finally:
                active_timeouts.pop()

    def mark_write_connection(db):
        if any(isinstance(item, Session) for item in db.identity_map.values()):
            targets.add(id(db.connection().connection.dbapi_connection))

    def paused_commit(dbapi_connection):
        raw = getattr(dbapi_connection, "dbapi_connection", dbapi_connection)
        if id(raw) in targets:
            entered_commit.set()
            # Suspend the real dialect commit path before sending COMMIT.
            # Expire the actual auth transaction timeout only after reaching this
            # boundary, so slow pre-commit queries cannot satisfy a different error path.
            # This proves known-uncommitted cleanup, not ambiguous network outcomes.
            scope = active_timeouts[-1]
            commit_timeouts.append(scope)
            scope.reschedule(asyncio.get_running_loop().time())
            await_only(asyncio.Event().wait())
        original(dbapi_connection)

    with monkeypatch.context() as patcher:
        patcher.setattr(auth, "asyncio", SimpleNamespace(timeout=tracked_timeout))
        patcher.setattr(engine.sync_engine.dialect, "do_commit", paused_commit)
        event.listen(SyncSession, "before_commit", mark_write_connection)
        try:
            response = await sign_in(client)
        finally:
            event.remove(SyncSession, "before_commit", mark_write_connection)
    assert entered_commit.is_set()
    assert len(commit_timeouts) == 1 and commit_timeouts[0].expired()
    assert response.status_code == 503
    assert response.headers["X-Error-Class"] == "service"
    assert "Set-Cookie" not in response.headers
    async with asyncio.timeout(1):
        async with factory.begin() as fresh:
            assert (await fresh.scalars(select(Session))).all() == []
            assert await fresh.get(User, user_id, with_for_update=True) is not None
    assert (await sign_in(client)).status_code == 200


async def test_authentication_uses_one_read_rollback_and_reuses_session(
    auth_env, mysql_engine, monkeypatch
):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from sqlalchemy.pool import AsyncAdaptedQueuePool

    from app.core.database import create_database_engine
    from app.services import auth

    client, _, user_id, app = auth_env
    assert (await sign_in(client)).status_code == 200
    engine = create_database_engine(mysql_engine.url, pool_size=1, max_overflow=0)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    pool = engine.pool
    assert isinstance(pool, AsyncAdaptedQueuePool)
    try:
        async with engine.connect() as connection:
            assert await connection.scalar(text("SELECT 1")) == 1
        commands = []
        dialect = engine.sync_engine.dialect
        commit, rollback = dialect.do_commit, dialect.do_rollback

        def record_commit(connection):
            commands.append("commit")
            return commit(connection)

        def record_rollback(connection):
            commands.append("rollback")
            return rollback(connection)

        with monkeypatch.context() as patch:
            patch.setattr(dialect, "do_commit", record_commit)
            patch.setattr(dialect, "do_rollback", record_rollback)
            async with factory() as db:
                context = await auth.authenticate(
                    db, client.cookies["prl_session"], settings=app.state.settings
                )
                assert context is not None and context.user_id == user_id
                assert not db.in_transaction()
                assert pool.checkedout() == 0
                assert commands == ["rollback"]
                assert await db.scalar(text("SELECT 1")) == 1
        assert pool.checkedout() == 0
    finally:
        await engine.dispose()


@pytest.mark.parametrize("join_mode", ["conditional_savepoint", "create_savepoint"])
async def test_authentication_preserves_caller_connection(auth_env, mysql_engine, join_mode):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.services import auth

    client, _, user_id, app = auth_env
    assert (await sign_in(client)).status_code == 200
    async with mysql_engine.begin() as connection:
        factory = async_sessionmaker(
            connection, expire_on_commit=False, join_transaction_mode=join_mode
        )
        async with factory() as db:
            context = await auth.authenticate(
                db, client.cookies["prl_session"], settings=app.state.settings
            )
            assert context is not None and context.user_id == user_id
        assert not connection.closed
        assert connection.in_transaction()
        assert await connection.scalar(text("SELECT 1")) == 1


@pytest.mark.parametrize("failure", ["query_timeout", "cancellation"])
async def test_read_auth_failure_releases_pooled_connection_and_recovers(
    auth_env, mysql_engine, monkeypatch, failure
):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from sqlalchemy.pool import AsyncAdaptedQueuePool

    from app.api.errors import ServiceUnavailable
    from app.core.database import create_database_engine
    from app.repositories import sessions
    from app.services import auth

    client, _, user_id, app = auth_env
    assert (await sign_in(client)).status_code == 200
    engine = create_database_engine(mysql_engine.url, pool_size=1, max_overflow=0)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    pool = engine.pool
    assert isinstance(pool, AsyncAdaptedQueuePool)
    entered = asyncio.Event()

    async def slow_lookup(db, token_hash):
        entered.set()
        await db.execute(text("SELECT SLEEP(2)"))
        raise AssertionError("Read authentication must stop within its existing deadline")

    try:
        async with factory() as db:
            with monkeypatch.context() as patch:
                patch.setattr(sessions, "find_with_user", slow_lookup)
                task = asyncio.create_task(
                    auth.authenticate(
                        db, client.cookies["prl_session"], settings=app.state.settings
                    )
                )
                await asyncio.wait_for(entered.wait(), 2)
                if failure == "cancellation":
                    task.cancel()
                    with pytest.raises(asyncio.CancelledError):
                        await task
                else:
                    with pytest.raises(ServiceUnavailable):
                        await task
                assert not db.in_transaction()
                assert pool.checkedout() == 0
            context = await auth.authenticate(
                db, client.cookies["prl_session"], settings=app.state.settings
            )
            assert context is not None and context.user_id == user_id
            assert pool.checkedout() == 0
    finally:
        await engine.dispose()


async def test_read_auth_uses_one_fresh_database_snapshot(auth_env):
    from sqlalchemy import update

    from app.services import auth

    client, factory, user_id, app = auth_env
    assert (await sign_in(client)).status_code == 200
    engine = factory.kw["bind"]
    selects = []

    def observe(connection, cursor, statement, parameters, context, many):
        if statement.lstrip().upper().startswith("SELECT"):
            selects.append(statement)

    event.listen(engine.sync_engine, "before_cursor_execute", observe)
    try:
        async with factory() as db:
            context = await auth.authenticate(
                db, client.cookies["prl_session"], settings=app.state.settings
            )
            assert context is not None and context.user_id == user_id
            async with factory.begin() as writer:
                await writer.execute(update(User).where(User.id == user_id).values(is_active=False))
            assert (
                await auth.authenticate(
                    db, client.cookies["prl_session"], settings=app.state.settings
                )
                is None
            )
        assert len(selects) == 2
        assert all("sessions" in sql and "UTC_TIMESTAMP" in sql.upper() for sql in selects)
        assert all("password_hash" not in sql and "student_code" not in sql for sql in selects)
    finally:
        event.remove(engine.sync_engine, "before_cursor_execute", observe)


@pytest.mark.parametrize("expire_during_lookup", [False, True])
async def test_near_expiry_auth_refreshes_database_clock(
    auth_env, monkeypatch, expire_during_lookup
):
    from datetime import timedelta

    from sqlalchemy import update

    from app.repositories import sessions, users
    from app.services import auth

    client, factory, user_id, app = auth_env
    assert (await sign_in(client)).status_code == 200
    async with factory.begin() as writer:
        now = await users.utc_now(writer)
        await writer.execute(
            update(Session)
            .where(Session.user_id == user_id)
            .values(expires_at=now + timedelta(seconds=0.5))
        )
    original_lookup, original_clock = sessions.find_with_user, users.utc_now
    clock_calls = []

    async def lookup(db, token_hash):
        result = await original_lookup(db, token_hash)
        if expire_during_lookup:
            await asyncio.sleep(0.6)
        return result

    async def current_clock(db):
        clock_calls.append(True)
        return await original_clock(db)

    monkeypatch.setattr(sessions, "find_with_user", lookup)
    monkeypatch.setattr(users, "utc_now", current_clock)
    async with factory() as db:
        context = await auth.authenticate(
            db, client.cookies["prl_session"], settings=app.state.settings
        )
        assert not db.in_transaction()
    assert clock_calls == [True]
    if expire_during_lookup:
        assert context is None
    else:
        assert context is not None and context.user_id == user_id
