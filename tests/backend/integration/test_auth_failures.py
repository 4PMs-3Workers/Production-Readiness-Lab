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
