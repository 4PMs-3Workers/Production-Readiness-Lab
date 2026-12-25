"""Owned student profile reads against an Alembic-initialized MySQL schema."""

import asyncio
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import func, select
from tests.backend.integration.login_setup import sign_in_for_setup

from app.models import AuditEvent, ServiceSetting, User

PATH = "/api/v1/students/me"


async def sign_in(app, client, email="student@example.invalid"):
    original = app.state.settings
    await sign_in_for_setup(app, client, {"email": email, "password": "  Good-password!  "})
    assert app.state.settings is original


def assert_private(response, status=200):
    assert response.status_code == status
    assert response.headers["Cache-Control"] == "private, no-store"
    assert response.headers["X-Request-ID"]


@pytest.mark.parametrize("slow_setup", [False, True], ids=["normal", "delayed-login-lock"])
async def test_profile_returns_only_current_students_explicit_fields(
    auth_env, monkeypatch, slow_setup
):
    from app.repositories import users

    client, factory, identifier, app = auth_env
    async with factory.begin() as db:
        student = await db.get(User, identifier)
        assert student is not None
        student.student_code = "TEST-001"
        student.faculty = "Khoa kiểm thử"
        student.major = "Ngành kiểm thử"
        student.gender = "FEMALE"
        db.add(
            User(
                id=uuid4(),
                email="other@example.invalid",
                name="Other Student",
                role="STUDENT",
                password_hash="not-for-response",
                student_code="OTHER-STUDENT-CODE",
            )
        )
    original = app.state.settings
    lock = users.lock_by_id

    async def delayed_lock(db, user_id):
        await asyncio.sleep(original.db_lock_timeout_seconds + 0.15)
        return await lock(db, user_id)

    with monkeypatch.context() as setup:
        if slow_setup:
            setup.setattr(users, "lock_by_id", delayed_lock)
        await sign_in(app, client)
    assert app.state.settings is original
    assert original.request_timeout_seconds == 3
    assert original.db_query_timeout_seconds == 1
    assert original.db_lock_timeout_seconds == 0.5
    response = await client.get(PATH)
    assert_private(response)
    assert response.json() == {
        "id": str(identifier),
        "email": "student@example.invalid",
        "name": "Test Student",
        "role": "STUDENT",
        "student_code": "TEST-001",
        "faculty": "Khoa kiểm thử",
        "major": "Ngành kiểm thử",
        "gender": "FEMALE",
    }
    assert "password" not in response.text
    assert "OTHER-STUDENT-CODE" not in response.text


async def test_existing_accounts_return_null_for_missing_profile_fields(auth_env):
    client, _, _, app = auth_env
    await sign_in(app, client)
    response = await client.get(PATH)
    assert_private(response)
    for field in ("student_code", "faculty", "major", "gender"):
        assert response.json()[field] is None


@pytest.mark.parametrize("complete", [False, True], ids=["legacy-incomplete", "complete"])
async def test_student_cannot_change_profile_through_either_api(auth_env, complete):
    client, factory, identifier, app = auth_env
    if complete:
        async with factory.begin() as db:
            student = await db.get(User, identifier)
            assert student is not None
            student.student_code = "EXISTING-STUDENT"
            student.faculty = "Khoa kiểm thử"
            student.major = "Ngành kiểm thử"
            student.gender = "UNDISCLOSED"
    await sign_in(app, client)
    baseline = await client.get(PATH)
    assert_private(baseline)
    changes = {
        "name": "Unauthorized change",
        "email": "changed@example.invalid",
        "student_code": "CHANGED-STUDENT",
        "faculty": "Changed faculty",
        "major": "Changed major",
        "gender": "OTHER",
        "role": "ADMIN",
    }
    async with factory() as db:
        before = (await db.execute(select(User.__table__).where(User.id == identifier))).one()
        revision = before.updated_at.isoformat().replace("+00:00", "Z")
        audits = await db.scalar(select(func.count()).select_from(AuditEvent))
    headers = {
        "Origin": "http://localhost:3000",
        "X-CSRF-Token": client.cookies["prl_csrf"],
    }
    for method in ("POST", "PATCH", "PUT", "DELETE"):
        rejected = await client.request(method, PATH, json=changes, headers=headers)
        assert_private(rejected, 405)
    for field, value in changes.items():
        rejected = await client.patch(
            f"/api/v1/admin/accounts/{identifier}",
            json={"expected_updated_at": revision, field: value},
            headers=headers,
        )
        assert_private(rejected, 403)
        assert rejected.json()["error"]["code"] == "FORBIDDEN_ROLE"
    after = await client.get(PATH)
    assert_private(after)
    assert after.json() == baseline.json()
    async with factory() as db:
        stored = (await db.execute(select(User.__table__).where(User.id == identifier))).one()
        assert stored == before
        assert await db.scalar(select(func.count()).select_from(AuditEvent)) == audits


async def test_admin_enriches_legacy_profile_with_csrf_and_revision_preconditions(auth_env):
    client, factory, admin_id, app = auth_env
    student_id = uuid4()
    async with factory.begin() as db:
        admin = await db.get(User, admin_id)
        assert admin is not None
        admin.role = "ADMIN"
        db.add(ServiceSetting())
        student = User(
            id=student_id,
            email="legacy.student@example.invalid",
            name="Legacy Student",
            role="STUDENT",
            password_hash=admin.password_hash,
        )
        db.add(student)
        await db.flush()
        revision = student.updated_at.isoformat().replace("+00:00", "Z")
    await sign_in(app, client)
    path = f"/api/v1/admin/accounts/{student_id}"
    profile = {
        "student_code": "ADMIN-SUPPLIED",
        "faculty": "Khoa đã cập nhật",
        "major": "Ngành đã cập nhật",
        "gender": "UNDISCLOSED",
    }
    body = {"expected_updated_at": revision, **profile}
    rejected = await client.patch(path, json=body, headers={"Origin": "http://localhost:3000"})
    assert_private(rejected, 403)
    assert rejected.json()["error"]["code"] == "INVALID_CSRF"
    async with factory() as db:
        before = await db.get(User, student_id)
        assert before is not None
        assert all(getattr(before, field) is None for field in profile)
        assert await db.scalar(select(func.count()).select_from(AuditEvent)) == 0

    headers = {
        "Origin": "http://localhost:3000",
        "X-CSRF-Token": client.cookies["prl_csrf"],
    }
    changed = await client.patch(path, json=body, headers=headers)
    assert_private(changed)
    assert {field: changed.json()[field] for field in profile} == profile
    assert changed.json()["updated_at"] != revision
    stale = await client.patch(path, json={**body, "faculty": "Stale overwrite"}, headers=headers)
    assert_private(stale, 409)
    assert stale.json()["error"]["code"] == "ACCOUNT_VERSION_CONFLICT"
    async with factory() as db:
        stored = await db.get(User, student_id)
        assert stored is not None
        assert {field: getattr(stored, field) for field in profile} == profile
        assert await db.scalar(select(func.count()).select_from(AuditEvent)) == 1

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost:3000"
    ) as student_client:
        await sign_in(app, student_client, "legacy.student@example.invalid")
        response = await student_client.get(PATH)
        assert_private(response)
        assert {field: response.json()[field] for field in profile} == profile


@pytest.mark.parametrize("role", [None, "STAFF", "ADMIN"])
async def test_profile_requires_authenticated_student(auth_env, role):
    client, factory, identifier, app = auth_env
    if role:
        await sign_in(app, client)
        async with factory.begin() as db:
            user = await db.get(User, identifier)
            assert user is not None
            user.role = role
    response = await client.get(PATH)
    assert_private(response, 403 if role else 401)
    assert response.json()["error"]["code"] == ("FORBIDDEN_ROLE" if role else "INVALID_SESSION")


@pytest.mark.parametrize("query", ["student_id=other", "id=other&id=third"])
async def test_profile_rejects_client_supplied_identity(auth_env, query):
    client, _, _, app = auth_env
    await sign_in(app, client)
    response = await client.get(PATH + "?" + query)
    assert_private(response, 422)
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


async def test_profile_database_failure_is_private_and_sanitized(auth_env, monkeypatch):
    from sqlalchemy.exc import OperationalError

    from app.repositories import users

    client, _, _, app = auth_env
    await sign_in(app, client)

    async def fail(*args):
        raise OperationalError("secret-sql", {}, Exception("secret-password"))

    monkeypatch.setattr(users, "find_student_by_id", fail)
    response = await client.get(PATH)
    assert_private(response, 503)
    assert response.json()["error"]["code"] == "SERVICE_UNAVAILABLE"
    assert "secret-" not in response.text


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
async def test_student_profile_cannot_be_modified_by_student(auth_env, method):
    client, _, identifier, app = auth_env
    await sign_in(app, client)
    before = (await client.get(PATH)).json()
    csrf = (await client.get("/api/v1/auth/csrf")).json()["csrf_token"]
    response = await client.request(
        method,
        PATH,
        json={"student_code": "SELF-EDIT", "faculty": "Self-edited faculty"},
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )
    assert response.status_code == 405
    # The admin endpoint must also reject a student's attempt to edit their own account.
    response = await client.patch(
        f"/api/v1/admin/accounts/{identifier}",
        json={"expected_updated_at": "2026-12-07T00:00:00Z", "student_code": "SELF-EDIT"},
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )
    assert response.status_code == 403
    assert (await client.get(PATH)).json() == before
