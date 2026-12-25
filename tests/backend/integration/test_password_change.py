"""Self-service password changes exercise real locks, sessions and audit persistence."""

import asyncio

import httpx
import pytest
from sqlalchemy import event, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session as SyncSession

from app.models import AuditEvent, Session, User

ORIGIN = {"Origin": "http://localhost:3000"}
OLD = "  Good-password!  "
NEW = "New-private-password-217!"


async def login(client, password=OLD):
    return await client.post(
        "/api/v1/auth/login",
        json={"email": "student@example.invalid", "password": password},
        headers=ORIGIN,
    )


async def change(client, current=OLD, new=NEW, headers=None):
    return await client.post(
        "/api/v1/auth/password",
        json={"current_password": current, "new_password": new},
        headers=(
            headers
            if headers is not None
            else ORIGIN | {"X-CSRF-Token": client.cookies["prl_csrf"]}
        ),
    )


@pytest.mark.parametrize("role", ["STUDENT", "STAFF", "ADMIN"])
async def test_self_change_revokes_all_sessions_and_audits_without_secrets(auth_env, role):
    client, factory, user_id, app = auth_env
    async with factory.begin() as db:
        user = await db.get(User, user_id)
        assert user is not None
        user.role = role
        before = user.updated_at
        other = User(
            email="other@example.invalid",
            name="Other",
            role="STUDENT",
            password_hash=user.password_hash,
        )
        db.add(other)
    assert (await login(client)).status_code == 200
    first = client.cookies["prl_session"]
    assert (await login(client)).status_code == 200
    second = client.cookies["prl_session"]
    response = await change(client)
    assert response.status_code == 204 and response.content == b""
    assert response.headers["cache-control"] == "private, no-store"
    assert "prl_session" not in client.cookies and "prl_csrf" not in client.cookies
    async with factory() as db:
        user = await db.get(User, user_id)
        assert user is not None and user.updated_at > before
        assert await app.state.passwords.verify(NEW, user.password_hash)
        assert not await app.state.passwords.verify(OLD, user.password_hash)
        sessions = list(await db.scalars(select(Session).where(Session.user_id == user_id)))
        assert len(sessions) == 2 and all(row.revoked_at is not None for row in sessions)
        audit = (
            await db.scalars(
                select(AuditEvent).where(AuditEvent.action == "ACCOUNT_PASSWORD_CHANGED")
            )
        ).one()
        assert audit.actor_id == user_id and audit.entity_id == str(user_id)
        assert audit.event_metadata == {"sessions_revoked": True}
        other = await db.get(User, other.id)
        assert other is not None and await app.state.passwords.verify(OLD, other.password_hash)
    for token in (first, second):
        assert (
            await client.get("/api/v1/auth/me", headers={"Cookie": "prl_session=" + token})
        ).status_code == 401
    assert (await login(client)).status_code == 401
    assert (await login(client, NEW)).status_code == 200


async def test_wrong_current_password_does_not_change_hash_or_revoke_session(auth_env):
    client, factory, user_id, _ = auth_env
    await login(client)
    async with factory() as db:
        user = await db.get(User, user_id)
        assert user is not None
        before = user.password_hash
    response = await change(client, "incorrect-secret")
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "CURRENT_PASSWORD_INVALID"
    assert (await client.get("/api/v1/auth/me")).status_code == 200
    async with factory() as db:
        user = await db.get(User, user_id)
        assert user is not None and user.password_hash == before
        assert not list(await db.scalars(select(AuditEvent)))


@pytest.mark.parametrize(
    "headers", [ORIGIN, {"Origin": "https://other.invalid", "X-CSRF-Token": "wrong"}]
)
async def test_password_change_requires_csrf_and_origin(auth_env, headers):
    client, _, _, _ = auth_env
    await login(client)
    assert (await change(client, headers=headers)).status_code == 403
    assert (await login(client)).status_code == 200


async def test_password_change_requires_authentication(auth_env):
    client, _, _, _ = auth_env
    assert (await change(client, headers=ORIGIN)).status_code == 401


@pytest.mark.parametrize("new", ["short", " " * 12, "x" * 1025, OLD])
async def test_new_password_validation_never_echoes_inputs(auth_env, new):
    client, _, _, _ = auth_env
    await login(client)
    response = await change(client, new=new)
    assert response.status_code == 422
    assert OLD not in response.text and NEW not in response.text and new not in response.text
    assert (await client.get("/api/v1/auth/me")).status_code == 200


async def test_password_change_is_throttled_per_account(auth_env):
    client, _, user_id, app = auth_env
    await login(client)
    for _ in range(app.state.settings.login_email_attempts):
        app.state.login_throttle.check_email(b"password-change:" + user_id.bytes)
    response = await change(client)
    assert response.status_code == 429 and int(response.headers["retry-after"]) > 0
    assert (await client.get("/api/v1/auth/me")).status_code == 200


async def test_revocation_while_hashing_prevents_password_write(auth_env, monkeypatch):
    client, factory, user_id, app = auth_env
    await login(client)
    original = app.state.passwords.hash

    async def revoke_then_hash(value):
        async with factory.begin() as db:
            from app.services.auth import revoke_user_sessions

            await revoke_user_sessions(db, user_id)
        return await original(value)

    monkeypatch.setattr(app.state.passwords, "hash", revoke_then_hash)
    assert (await change(client)).status_code == 401
    async with factory() as db:
        user = await db.get(User, user_id)
        assert user is not None and await app.state.passwords.verify(OLD, user.password_hash)
        assert not list(await db.scalars(select(AuditEvent)))


async def test_concurrent_changes_allow_only_one_commit(auth_env):
    client, factory, user_id, app = auth_env
    await login(client)
    cookies = dict(client.cookies)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost:3000", cookies=cookies
    ) as other:
        responses = await asyncio.gather(
            change(client), change(other, new="Different-new-password!")
        )
    assert sorted(r.status_code for r in responses)[0] == 204
    assert sum(r.status_code == 204 for r in responses) == 1
    assert all(r.status_code in {204, 400, 401} for r in responses)
    async with factory() as db:
        audit = list(
            await db.scalars(
                select(AuditEvent).where(AuditEvent.action == "ACCOUNT_PASSWORD_CHANGED")
            )
        )
        assert len(audit) == 1 and audit[0].actor_id == user_id


async def test_audit_commit_failure_rolls_back_password_and_revocation(auth_env):
    client, factory, user_id, app = auth_env
    await login(client)

    def fail(db):
        if any(
            isinstance(row, AuditEvent) and row.action == "ACCOUNT_PASSWORD_CHANGED"
            for row in db.new
        ):
            raise SQLAlchemyError("test-only audit commit failure")

    event.listen(SyncSession, "before_commit", fail)
    try:
        response = await change(client)
    finally:
        event.remove(SyncSession, "before_commit", fail)
    assert response.status_code == 503
    assert (await client.get("/api/v1/auth/me")).status_code == 200
    async with factory() as db:
        user = await db.get(User, user_id)
        assert user is not None and await app.state.passwords.verify(OLD, user.password_hash)
        assert not list(await db.scalars(select(AuditEvent)))
        rows = list(await db.scalars(select(Session).where(Session.user_id == user_id)))
        assert rows and all(row.revoked_at is None for row in rows)
