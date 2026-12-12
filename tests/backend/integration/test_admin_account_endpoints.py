import asyncio
import hashlib
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.database import create_database_engine
from app.models import (
    Appointment,
    AuditEvent,
    Notification,
    Purpose,
    ServiceSetting,
    Session,
    StaffPurpose,
    User,
)

ORIGIN = {"Origin": "http://localhost:3000"}
ADMIN_ACCOUNTS = "/api/v1/admin/accounts"


@pytest.fixture
def auth_settings(auth_settings):
    # These account correctness tests exercise real SQL, rather than deadline behavior.
    # Keep the larger budgets local to this module, matching policy_settings.
    return auth_settings.model_copy(
        update={
            "db_query_timeout_seconds": 10.0,
            "db_lock_timeout_seconds": 5.0,
            "request_timeout_seconds": 20.0,
        }
    )


@pytest_asyncio.fixture
async def account_env(auth_env):
    async with auth_env[1].begin() as db:
        db.add(ServiceSetting())
    return auth_env


async def sign_in(client):
    response = await client.post(
        "/api/v1/auth/login",
        json={"email": "student@example.invalid", "password": "  Good-password!  "},
        headers=ORIGIN,
    )
    assert response.status_code == 200, response.text
    return response


async def promote_to_admin(factory, user_id):
    async with factory.begin() as db:
        user = await db.get(User, user_id)
        assert user is not None
        user.role = "ADMIN"


def write_headers(client):
    return {**ORIGIN, "X-CSRF-Token": client.cookies["prl_csrf"]}


async def active_account(factory, user_id):
    async with factory() as db:
        user = await db.get(User, user_id)
        assert user is not None
        return user.updated_at.isoformat().replace("+00:00", "Z")


@pytest.mark.mysql
async def test_account_api_rechecks_admin_role_and_requires_csrf(account_env):
    client, factory, user_id, _ = account_env
    await sign_in(client)

    denied = await client.get(ADMIN_ACCOUNTS)
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "FORBIDDEN_ROLE"

    await promote_to_admin(factory, user_id)
    assert (await client.get(ADMIN_ACCOUNTS)).status_code == 200

    missing_csrf = await client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "new.staff@example.invalid",
            "name": "New Staff",
            "role": "STAFF",
            "password": "Initial-password!",
        },
        headers=ORIGIN,
    )
    assert missing_csrf.status_code == 403
    assert missing_csrf.json()["error"]["code"] == "INVALID_CSRF"


@pytest.mark.mysql
async def test_admin_can_filter_and_paginate_accounts_without_secrets(account_env):
    client, factory, user_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, user_id)
    async with factory.begin() as db:
        db.add_all(
            [
                User(
                    id=uuid4(),
                    email="alpha-staff@example.invalid",
                    name="Alpha Staff",
                    role="STAFF",
                    password_hash="never-return-this-hash",
                ),
                User(
                    id=uuid4(),
                    email="beta-staff@example.invalid",
                    name="Beta Staff",
                    role="STAFF",
                    password_hash="never-return-this-hash",
                ),
                User(
                    id=uuid4(),
                    email="inactive-staff@example.invalid",
                    name="Inactive Staff",
                    role="STAFF",
                    password_hash="never-return-this-hash",
                    is_active=False,
                ),
            ]
        )

    response = await client.get(
        f"{ADMIN_ACCOUNTS}?role=STAFF&is_active=true&search=staff&page=1&page_size=1"
    )

    assert response.status_code == 200
    page = response.json()
    assert page["page"] == 1
    assert page["page_size"] == 1
    assert page["total"] == 2
    assert len(page["items"]) == 1
    item = page["items"][0]
    assert item["role"] == "STAFF" and item["is_active"] is True
    assert "password" not in item and "password_hash" not in item
    assert "never-return-this-hash" not in response.text
    assert response.headers["cache-control"] == "private, no-store"


@pytest.mark.mysql
async def test_admin_account_creation_normalizes_email_and_rejects_collation_duplicates(
    account_env,
):
    client, factory, user_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, user_id)
    payload = {
        "email": "  New.Staff@Example.Invalid ",
        "name": "New Staff",
        "role": "STAFF",
        "password": "Initial-password!",
    }

    created = await client.post(ADMIN_ACCOUNTS, json=payload, headers=write_headers(client))

    assert created.status_code == 201
    item = created.json()
    assert item["email"] == "new.staff@example.invalid"
    assert item["role"] == "STAFF"
    assert item["is_active"] is True
    assert "password" not in item and "password_hash" not in item
    assert "Initial-password!" not in created.text
    assert "private" in created.headers["cache-control"]

    duplicate = await client.post(
        ADMIN_ACCOUNTS,
        json={**payload, "email": "NEW.STAFF@example.invalid"},
        headers=write_headers(client),
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "EMAIL_ALREADY_EXISTS"
    async with factory() as db:
        audit_count = await db.scalar(select(func.count()).select_from(AuditEvent))
        audit = await db.scalar(select(AuditEvent))
    assert audit_count == 1
    assert audit is not None
    assert audit.action == "ACCOUNT_CREATED"
    assert "password" not in str(audit.event_metadata).lower()


@pytest.mark.mysql
async def test_mysql_email_collation_rejects_canonically_equivalent_unicode(account_env):
    client, factory, user_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, user_id)
    payload = {
        "email": "maria.café@example.invalid",
        "name": "Maria Café",
        "role": "STAFF",
        "password": "Initial-password!",
    }

    created = await client.post(ADMIN_ACCOUNTS, json=payload, headers=write_headers(client))
    assert created.status_code == 201

    equivalent = await client.post(
        ADMIN_ACCOUNTS,
        json={**payload, "email": "maria.cafe\u0301@example.invalid"},
        headers=write_headers(client),
    )

    assert equivalent.status_code == 409
    assert equivalent.json()["error"]["code"] == "EMAIL_ALREADY_EXISTS"


@pytest.mark.mysql
async def test_account_updates_check_version_and_skip_audit_for_noop(account_env):
    client, factory, user_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, user_id)
    version = await active_account(factory, user_id)
    async with factory() as db:
        user = await db.get(User, user_id)
        assert user is not None
        current_name = user.name

    unchanged = await client.patch(
        f"{ADMIN_ACCOUNTS}/{user_id}",
        json={"expected_updated_at": version, "name": current_name},
        headers=write_headers(client),
    )
    assert unchanged.status_code == 200
    assert unchanged.json()["updated_at"] == version

    changed = await client.patch(
        f"{ADMIN_ACCOUNTS}/{user_id}",
        json={"expected_updated_at": version, "name": "Updated administrator"},
        headers=write_headers(client),
    )
    assert changed.status_code == 200
    assert changed.json()["name"] == "Updated administrator"
    assert changed.json()["updated_at"] != version

    stale = await client.patch(
        f"{ADMIN_ACCOUNTS}/{user_id}",
        json={"expected_updated_at": version, "name": "Overwritten name"},
        headers=write_headers(client),
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "ACCOUNT_VERSION_CONFLICT"
    async with factory() as db:
        events = await db.scalar(
            select(func.count()).select_from(AuditEvent).where(AuditEvent.entity_id == str(user_id))
        )
    assert events == 1


@pytest.mark.mysql
async def test_account_update_rejects_student_profile_fields_for_admin(account_env):
    client, factory, user_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, user_id)
    version = await active_account(factory, user_id)

    response = await client.patch(
        f"{ADMIN_ACCOUNTS}/{user_id}",
        json={"expected_updated_at": version, "student_code": "S-123"},
        headers=write_headers(client),
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "STUDENT_PROFILE_ROLE_REQUIRED"
    async with factory() as db:
        user = await db.get(User, user_id)
    assert user is not None and user.student_code is None


@pytest.mark.mysql
async def test_password_reset_revokes_sessions_and_audits_without_secret(account_env):
    admin_client, factory, admin_id, app = account_env
    await sign_in(admin_client)
    await promote_to_admin(factory, admin_id)
    created = await admin_client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "reset-target@example.invalid",
            "name": "Reset Target",
            "role": "STAFF",
            "password": "Old-password!",
        },
        headers=write_headers(admin_client),
    )
    assert created.status_code == 201
    target_id = created.json()["id"]

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost:3000"
    ) as target_client:
        target_login = await target_client.post(
            "/api/v1/auth/login",
            json={"email": "reset-target@example.invalid", "password": "Old-password!"},
            headers=ORIGIN,
        )
        assert target_login.status_code == 200
        assert (await target_client.get("/api/v1/auth/me")).status_code == 200

        reset = await admin_client.post(
            f"{ADMIN_ACCOUNTS}/{target_id}/password",
            json={"expected_updated_at": created.json()["updated_at"], "password": "New-password!"},
            headers=write_headers(admin_client),
        )
        assert reset.status_code == 200
        assert "New-password!" not in reset.text
        assert "password_hash" not in reset.text
        assert (await target_client.get("/api/v1/auth/me")).status_code == 401

    async with factory() as db:
        sessions = list(
            (await db.scalars(select(Session).where(Session.user_id == target_id))).all()
        )
        audit = await db.scalar(
            select(AuditEvent).where(
                AuditEvent.entity_id == target_id, AuditEvent.action == "ACCOUNT_PASSWORD_RESET"
            )
        )
    assert sessions and all(session.revoked_at is not None for session in sessions)
    assert audit is not None
    assert "password" not in str(audit.event_metadata).lower()


@pytest.mark.mysql
async def test_password_reset_commit_failure_rolls_back_password_sessions_and_audit(
    account_env, monkeypatch
):
    from sqlalchemy.exc import IntegrityError

    from app.services import admin_accounts as account_service

    admin_client, factory, admin_id, app = account_env
    await sign_in(admin_client)
    await promote_to_admin(factory, admin_id)
    created = await admin_client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "rollback-reset@example.invalid",
            "name": "Rollback Reset",
            "role": "STAFF",
            "password": "Old-password!",
        },
        headers=write_headers(admin_client),
    )
    assert created.status_code == 201
    target_id = created.json()["id"]

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost:3000"
    ) as target_client:
        login = await target_client.post(
            "/api/v1/auth/login",
            json={"email": "rollback-reset@example.invalid", "password": "Old-password!"},
            headers=ORIGIN,
        )
        assert login.status_code == 200
        async with factory() as db:
            target = await db.get(User, target_id)
            assert target is not None
            original_hash = target.password_hash
            original_version = target.updated_at

        async def fail_commit(_db, _transaction, **_kwargs):
            raise IntegrityError("forced audit commit failure", {}, Exception("forced"))

        monkeypatch.setattr(account_service, "commit_safely", fail_commit)
        response = await admin_client.post(
            f"{ADMIN_ACCOUNTS}/{target_id}/password",
            json={
                "expected_updated_at": created.json()["updated_at"],
                "password": "New-password!",
            },
            headers=write_headers(admin_client),
        )

        assert response.status_code == 503
        assert (await target_client.get("/api/v1/auth/me")).status_code == 200

    async with factory() as db:
        target = await db.get(User, target_id)
        sessions = list(
            (await db.scalars(select(Session).where(Session.user_id == target_id))).all()
        )
        reset_audits = await db.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(
                AuditEvent.entity_id == target_id,
                AuditEvent.action == "ACCOUNT_PASSWORD_RESET",
            )
        )
    assert target is not None and target.password_hash == original_hash
    assert target.updated_at == original_version
    assert sessions and all(session.revoked_at is None for session in sessions)
    assert reset_audits == 0


@pytest.mark.mysql
async def test_concurrent_admin_actor_deactivation_rechecks_losing_session(account_env):
    first_client, factory, first_id, app = account_env
    await sign_in(first_client)
    await promote_to_admin(factory, first_id)
    second = await first_client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "second-admin@example.invalid",
            "name": "Second Admin",
            "role": "ADMIN",
            "password": "Second-password!",
        },
        headers=write_headers(first_client),
    )
    assert second.status_code == 201
    second_id = second.json()["id"]

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost:3000"
    ) as second_client:
        login = await second_client.post(
            "/api/v1/auth/login",
            json={"email": "second-admin@example.invalid", "password": "Second-password!"},
            headers=ORIGIN,
        )
        assert login.status_code == 200
        first_version = await active_account(factory, first_id)
        second_version = second.json()["updated_at"]
        outcomes = await asyncio.gather(
            first_client.patch(
                f"{ADMIN_ACCOUNTS}/{second_id}",
                json={"expected_updated_at": second_version, "is_active": False},
                headers=write_headers(first_client),
            ),
            second_client.patch(
                f"{ADMIN_ACCOUNTS}/{first_id}",
                json={"expected_updated_at": first_version, "is_active": False},
                headers=write_headers(second_client),
            ),
        )

    statuses = sorted(response.status_code for response in outcomes)
    assert statuses.count(200) == 1
    assert sum(status in {401, 403} for status in statuses) == 1
    async with factory() as db:
        remaining = await db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.role == "ADMIN", User.is_active.is_(True))
        )
    assert remaining == 1


@pytest.mark.mysql
async def test_concurrent_self_deactivation_preserves_last_active_admin(account_env):
    first_client, factory, first_id, app = account_env
    await sign_in(first_client)
    await promote_to_admin(factory, first_id)
    second = await first_client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "second-admin@example.invalid",
            "name": "Second Admin",
            "role": "ADMIN",
            "password": "Second-password!",
        },
        headers=write_headers(first_client),
    )
    assert second.status_code == 201
    second_id = second.json()["id"]

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost:3000"
    ) as second_client:
        login = await second_client.post(
            "/api/v1/auth/login",
            json={"email": "second-admin@example.invalid", "password": "Second-password!"},
            headers=ORIGIN,
        )
        assert login.status_code == 200
        first_version = await active_account(factory, first_id)
        second_version = second.json()["updated_at"]
        outcomes = await asyncio.gather(
            first_client.patch(
                f"{ADMIN_ACCOUNTS}/{first_id}",
                json={"expected_updated_at": first_version, "is_active": False},
                headers=write_headers(first_client),
            ),
            second_client.patch(
                f"{ADMIN_ACCOUNTS}/{second_id}",
                json={"expected_updated_at": second_version, "is_active": False},
                headers=write_headers(second_client),
            ),
        )

    assert sorted(response.status_code for response in outcomes) == [200, 409]
    conflict = next(response for response in outcomes if response.status_code == 409)
    assert conflict.json()["error"]["code"] == "LAST_ACTIVE_ADMIN"
    async with factory() as db:
        remaining = await db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.role == "ADMIN", User.is_active.is_(True))
        )
    assert remaining == 1


@pytest.mark.mysql
async def test_last_active_staff_account_cannot_be_deactivated(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    staff = await client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "last-staff@example.invalid",
            "name": "Last Staff",
            "role": "STAFF",
            "password": "Initial-password!",
        },
        headers=write_headers(client),
    )
    assert staff.status_code == 201

    response = await client.patch(
        f"{ADMIN_ACCOUNTS}/{staff.json()['id']}",
        json={"expected_updated_at": staff.json()["updated_at"], "is_active": False},
        headers=write_headers(client),
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "LAST_ACTIVE_STAFF"


@pytest.mark.mysql
async def test_concurrent_staff_deactivation_preserves_last_active_staff(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    created = []
    for email in ("first-staff@example.invalid", "second-staff@example.invalid"):
        response = await client.post(
            ADMIN_ACCOUNTS,
            json={
                "email": email,
                "name": email.split("@")[0],
                "role": "STAFF",
                "password": "Initial-password!",
            },
            headers=write_headers(client),
        )
        assert response.status_code == 201
        created.append(response.json())

    outcomes = await asyncio.gather(
        *(
            client.patch(
                f"{ADMIN_ACCOUNTS}/{account['id']}",
                json={"expected_updated_at": account["updated_at"], "is_active": False},
                headers=write_headers(client),
            )
            for account in created
        )
    )

    assert sorted(response.status_code for response in outcomes) == [200, 409]
    conflict = next(response for response in outcomes if response.status_code == 409)
    assert conflict.json()["error"]["code"] == "LAST_ACTIVE_STAFF"
    async with factory() as db:
        remaining = await db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.role == "STAFF", User.is_active.is_(True))
        )
    assert remaining == 1


@pytest.mark.mysql
async def test_role_change_preserves_staff_history_and_deactivation_keeps_bookings(
    availability_env,
):
    env = availability_env
    await sign_in(env.client)
    await promote_to_admin(env.factory, env.student_id)
    staff_version = await active_account(env.factory, env.staff_id)

    role_change = await env.client.patch(
        f"{ADMIN_ACCOUNTS}/{env.staff_id}",
        json={"expected_updated_at": staff_version, "role": "STUDENT"},
        headers=write_headers(env.client),
    )
    assert role_change.status_code == 409
    assert role_change.json()["error"]["code"] == "ROLE_CHANGE_REFERENCED"
    async with env.factory() as db:
        assignment = await db.get(StaffPurpose, (env.staff_id, env.purpose_id))
        staff = await db.get(User, env.staff_id)
    assert assignment is not None and staff is not None and staff.role == "STAFF"


@pytest.mark.mysql
async def test_staff_with_occupying_appointment_cannot_be_deactivated(booking_env):
    env, _, start = booking_env
    async with env.factory.begin() as db:
        db.add(
            Appointment(
                id=uuid4(),
                student_id=env.student_id,
                staff_id=env.staff_id,
                purpose_id=env.purpose_id,
                duration_minutes=30,
                starts_at=start,
                ends_at=start + timedelta(minutes=30),
                status="UPCOMING",
                creation_request_key=f"fixture-{uuid4().hex}",
                creation_request_hash=hashlib.sha256(uuid4().bytes).digest(),
            )
        )
    await sign_in(env.client)
    await promote_to_admin(env.factory, env.student_id)
    version = await active_account(env.factory, env.staff_id)

    response = await env.client.patch(
        f"{ADMIN_ACCOUNTS}/{env.staff_id}",
        json={"expected_updated_at": version, "is_active": False},
        headers=write_headers(env.client),
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "STAFF_HAS_OCCUPYING_APPOINTMENTS"
    async with env.factory() as db:
        staff = await db.get(User, env.staff_id)
        appointment = await db.scalar(
            select(Appointment).where(Appointment.staff_id == env.staff_id)
        )
    assert staff is not None and staff.is_active is True
    assert appointment is not None and appointment.status == "UPCOMING"


@pytest.mark.mysql
async def test_inactive_admin_session_cannot_read_or_mutate_accounts(account_env):
    client, factory, user_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, user_id)
    async with factory.begin() as db:
        user = await db.get(User, user_id)
        assert user is not None
        user.is_active = False

    read = await client.get(ADMIN_ACCOUNTS)
    write = await client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "blocked@example.invalid",
            "name": "Blocked",
            "role": "STAFF",
            "password": "Initial-password!",
        },
        headers=write_headers(client),
    )

    assert read.status_code == 401
    assert read.json()["error"]["code"] == "INVALID_SESSION"
    assert write.status_code == 401
    assert write.json()["error"]["code"] == "INVALID_SESSION"


@pytest.mark.mysql
async def test_concurrent_stale_updates_only_commit_once(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    created = await client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "concurrent-target@example.invalid",
            "name": "Concurrent Target",
            "role": "STAFF",
            "password": "Initial-password!",
        },
        headers=write_headers(client),
    )
    assert created.status_code == 201
    target_id = created.json()["id"]
    version = created.json()["updated_at"]

    outcomes = await asyncio.gather(
        client.patch(
            f"{ADMIN_ACCOUNTS}/{target_id}",
            json={"expected_updated_at": version, "name": "First Update"},
            headers=write_headers(client),
        ),
        client.patch(
            f"{ADMIN_ACCOUNTS}/{target_id}",
            json={"expected_updated_at": version, "name": "Second Update"},
            headers=write_headers(client),
        ),
    )

    assert sorted(response.status_code for response in outcomes) == [200, 409]
    assert "ACCOUNT_VERSION_CONFLICT" in [
        response.json().get("error", {}).get("code") for response in outcomes
    ]
    async with factory() as db:
        event_count = await db.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.entity_id == target_id, AuditEvent.action == "ACCOUNT_UPDATED")
        )
    assert event_count == 1


@pytest.mark.mysql
async def test_duplicate_email_update_rolls_back_account_and_audit(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    created = await client.post(
        ADMIN_ACCOUNTS,
        json={
            "email": "duplicate-target@example.invalid",
            "name": "Duplicate Target",
            "role": "STAFF",
            "password": "Initial-password!",
        },
        headers=write_headers(client),
    )
    assert created.status_code == 201
    target_id = created.json()["id"]
    version = created.json()["updated_at"]

    response = await client.patch(
        f"{ADMIN_ACCOUNTS}/{target_id}",
        json={"expected_updated_at": version, "email": "student@example.invalid"},
        headers=write_headers(client),
    )

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "EMAIL_ALREADY_EXISTS"
    async with factory() as db:
        user = await db.get(User, target_id)
        event_count = await db.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.entity_id == target_id, AuditEvent.action == "ACCOUNT_UPDATED")
        )
    assert user is not None
    assert user.email == "duplicate-target@example.invalid"
    assert user.updated_at == datetime.fromisoformat(version.replace("Z", "+00:00"))
    assert event_count == 0


@pytest.mark.mysql
async def test_unknown_commit_retry_uses_old_version_as_conflict(account_env, monkeypatch):
    from app.core.transactions import CommitOutcomeUnknown
    from app.services import admin_accounts as account_service

    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    version = await active_account(factory, admin_id)

    async def commit_then_lose_response(_db, transaction, **_kwargs):
        await transaction.commit()
        raise CommitOutcomeUnknown()

    monkeypatch.setattr(account_service, "commit_safely", commit_then_lose_response)
    payload = {"expected_updated_at": version, "name": "Committed, response lost"}
    uncertain = await client.patch(
        f"{ADMIN_ACCOUNTS}/{admin_id}", json=payload, headers=write_headers(client)
    )
    retry = await client.patch(
        f"{ADMIN_ACCOUNTS}/{admin_id}", json=payload, headers=write_headers(client)
    )

    assert uncertain.status_code == 503
    assert retry.status_code == 409
    assert retry.json()["error"]["code"] == "ACCOUNT_VERSION_CONFLICT"
    async with factory() as db:
        user = await db.get(User, admin_id)
        events = await db.scalar(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.entity_id == str(admin_id), AuditEvent.action == "ACCOUNT_UPDATED")
        )
    assert user is not None and user.name == "Committed, response lost"
    assert events == 1


@pytest.mark.mysql
async def test_revoked_admin_session_cannot_mutate_after_waiting_for_settings_lock(
    account_env, monkeypatch
):
    from app.services import admin_accounts as account_service

    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    version = await active_account(factory, admin_id)
    lock_requested = asyncio.Event()
    lock_settings = account_service.appointments.lock_service_settings_for_account_change

    async def signal_and_lock(db):
        lock_requested.set()
        return await lock_settings(db)

    monkeypatch.setattr(
        account_service.appointments, "lock_service_settings_for_account_change", signal_and_lock
    )

    async with factory() as blocker:
        await blocker.begin()
        await blocker.execute(
            select(ServiceSetting).where(ServiceSetting.id == 1).with_for_update()
        )
        request = asyncio.create_task(
            client.patch(
                f"{ADMIN_ACCOUNTS}/{admin_id}",
                json={"expected_updated_at": version, "name": "Must not commit"},
                headers=write_headers(client),
            )
        )
        await asyncio.wait_for(lock_requested.wait(), timeout=2)
        async with factory.begin() as db:
            session = await db.scalar(
                select(Session).where(Session.user_id == admin_id, Session.revoked_at.is_(None))
            )
            assert session is not None
            session.revoked_at = datetime.now(UTC)
        await blocker.commit()

    response = await request
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "INVALID_SESSION"
    async with factory() as db:
        user = await db.get(User, admin_id)
        audit = await db.scalar(select(AuditEvent))
    assert user is not None and user.name == "Test Student"
    assert audit is None


@pytest.mark.mysql
async def test_booking_and_staff_deactivation_serialize_on_settings_lock(booking_env):
    env, _, starts_at = booking_env
    await sign_in(env.client)
    await promote_to_admin(env.factory, env.student_id)
    async with env.factory.begin() as db:
        original = await db.get(User, env.student_id)
        assert original is not None
        booking_student = User(
            email="racing-booking-student@example.invalid",
            name="Booking Student",
            role="STUDENT",
            password_hash=original.password_hash,
        )
        db.add(booking_student)
        await db.flush()
        booking_student_id = booking_student.id
        staff = await db.get(User, env.staff_id)
        assert staff is not None
        staff_version = staff.updated_at.isoformat()

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=env.app), base_url="http://localhost:3000"
    ) as student_client:
        login = await student_client.post(
            "/api/v1/auth/login",
            json={
                "email": "racing-booking-student@example.invalid",
                "password": "  Good-password!  ",
            },
            headers=ORIGIN,
        )
        assert login.status_code == 200
        booking, deactivation = await asyncio.gather(
            student_client.post(
                "/api/v1/appointments",
                json={
                    "purpose_id": str(env.purpose_id),
                    "staff_id": str(env.staff_id),
                    "starts_at": starts_at.isoformat(),
                },
                headers={**write_headers(student_client), "Idempotency-Key": uuid4().hex},
            ),
            env.client.patch(
                f"{ADMIN_ACCOUNTS}/{env.staff_id}",
                json={"expected_updated_at": staff_version, "is_active": False},
                headers=write_headers(env.client),
            ),
        )

    if booking.status_code == 201:
        assert deactivation.status_code == 409
        assert deactivation.json()["error"]["code"] == "STAFF_HAS_OCCUPYING_APPOINTMENTS"
        async with env.factory() as db:
            staff = await db.get(User, env.staff_id)
            appointment = await db.scalar(
                select(Appointment).where(
                    Appointment.student_id == booking_student_id,
                    Appointment.staff_id == env.staff_id,
                )
            )
        assert staff is not None and staff.is_active
        assert appointment is not None and appointment.status == "UPCOMING"
    else:
        assert booking.status_code == 404
        assert booking.json()["error"]["code"] == "NOT_FOUND"
        assert deactivation.status_code == 200
        async with env.factory() as db:
            staff = await db.get(User, env.staff_id)
            appointment = await db.scalar(
                select(Appointment).where(
                    Appointment.student_id == booking_student_id,
                    Appointment.staff_id == env.staff_id,
                )
            )
        assert staff is not None and not staff.is_active
        assert appointment is None


@pytest.mark.mysql
async def test_admin_mutations_work_with_deployed_runtime_grants(account_env, mysql_engine):
    client, factory, admin_id, app = account_env
    await promote_to_admin(factory, admin_id)

    runtime_user = f"prl_runtime_{uuid4().hex[:12]}"
    runtime_password = "runtime-test-only-password"
    schema = mysql_engine.url.database
    grants = Path(__file__).resolve().parents[3] / "tools/deploy/mysql/grants.sql"
    statements = [
        line.strip()
        for line in grants.read_text(encoding="utf-8").splitlines()
        if line.strip().startswith(("GRANT ", "REVOKE ")) and "'prl_runtime'@'%'" in line
    ]
    assert statements
    assert any(
        statement == "GRANT UPDATE (id) ON prl.service_settings TO 'prl_runtime'@'%';"
        for statement in statements
    )
    assert not any(
        statement == "GRANT UPDATE ON prl.service_settings TO 'prl_runtime'@'%';"
        for statement in statements
    )

    root_factory = app.state.session_factory
    runtime_engine = None
    user_created = False
    try:
        async with mysql_engine.begin() as connection:
            await connection.exec_driver_sql(
                f"CREATE USER '{runtime_user}'@'%%' IDENTIFIED BY '{runtime_password}'"
            )
            user_created = True
            for statement in statements:
                if "'prl_seed'@'%'" in statement:
                    statement = statement.split(", 'prl_seed'@'%'", maxsplit=1)[0] + ";"
                statement = statement.replace("'prl_runtime'@'%'", f"'{runtime_user}'@'%%'")
                statement = statement.replace("prl.", f"`{schema}`.")
                await connection.exec_driver_sql(statement)

        runtime_engine = create_database_engine(
            make_url(mysql_engine.url).set(username=runtime_user, password=runtime_password),
        )
        app.state.session_factory = async_sessionmaker(runtime_engine, expire_on_commit=False)
        await sign_in(client)
        async with runtime_engine.begin() as connection:
            with pytest.raises(SQLAlchemyError):
                await connection.exec_driver_sql("DELETE FROM service_settings WHERE id = 1")
            with pytest.raises(SQLAlchemyError):
                await connection.exec_driver_sql("UPDATE purposes SET code = 'FORBIDDEN'")
            with pytest.raises(SQLAlchemyError):
                await connection.exec_driver_sql("DELETE FROM purposes")
        policy_path = "/api/v1/admin/booking-configuration"
        policy = (await client.get(policy_path)).json()
        replacement = {
            "expected_updated_at": policy["updated_at"],
            "timezone": "UTC",
            "start_step_minutes": 20,
            "booking_horizon_days": 9,
            "max_active_appointments": policy["max_active_appointments"],
            "windows": [{"weekday": 1, "opens_at": "08:00:00", "closes_at": "11:00:00"}],
        }
        applied = await client.put(policy_path, json=replacement, headers=write_headers(client))
        assert applied.status_code == 200, applied.json()
        assert applied.json()["windows"] == replacement["windows"]
        replacement["expected_updated_at"] = applied.json()["updated_at"]
        replacement["windows"] = []
        assert (
            await client.put(policy_path, json=replacement, headers=write_headers(client))
        ).status_code == 200
        purpose_path = "/api/v1/admin/purposes"
        values = {
            "name": "Runtime consultation",
            "duration_minutes": 25,
            "requires_free_text": False,
            "is_active": True,
        }
        purpose = await client.post(
            purpose_path,
            json={"code": "RUNTIME_CONSULTATION", **values},
            headers=write_headers(client),
        )
        assert purpose.status_code == 201, purpose.json()
        item = purpose.json()
        updated = await client.put(
            f"{purpose_path}/{item['id']}",
            json={**values, "is_active": False, "expected_updated_at": item["updated_at"]},
            headers=write_headers(client),
        )
        assert updated.status_code == 200 and updated.json()["is_active"] is False
        create = await client.post(
            ADMIN_ACCOUNTS,
            json={
                "email": "runtime.staff@example.invalid",
                "name": "Runtime Staff",
                "role": "STAFF",
                "password": "Initial-password!",
            },
            headers=write_headers(client),
        )
        assert create.status_code == 201
        created_id = create.json()["id"]

        version = await active_account(factory, admin_id)
        update = await client.patch(
            f"{ADMIN_ACCOUNTS}/{admin_id}",
            json={"expected_updated_at": version, "name": "Runtime Admin"},
            headers=write_headers(client),
        )
        assert update.status_code == 200
        assert update.json()["name"] == "Runtime Admin"

        version = await active_account(factory, admin_id)
        reset = await client.post(
            f"{ADMIN_ACCOUNTS}/{admin_id}/password",
            json={"expected_updated_at": version, "password": "Reset-password!"},
            headers=write_headers(client),
        )
        assert reset.status_code == 200
        assert reset.json()["id"] == str(admin_id)
    finally:
        app.state.session_factory = root_factory
        if runtime_engine is not None:
            await runtime_engine.dispose()
        if user_created:
            async with mysql_engine.begin() as connection:
                await connection.exec_driver_sql(f"DROP USER '{runtime_user}'@'%%'")

    async with factory() as db:
        created_user = await db.get(User, created_id)
        events = list((await db.scalars(select(AuditEvent).order_by(AuditEvent.id))).all())
        admin_sessions = list(
            (await db.scalars(select(Session).where(Session.user_id == admin_id))).all()
        )
    assert created_user is not None and created_user.role == "STAFF"
    assert sorted(event.action for event in events) == sorted(
        [
            "ACCOUNT_CREATED",
            "ACCOUNT_UPDATED",
            "ACCOUNT_PASSWORD_RESET",
            "BOOKING_CONFIGURATION_UPDATED",
            "BOOKING_CONFIGURATION_UPDATED",
            "PURPOSE_CREATED",
            "PURPOSE_UPDATED",
        ]
    )
    assert admin_sessions and all(session.revoked_at is not None for session in admin_sessions)


@pytest.mark.mysql
async def test_soft_delete_restore_preserves_state_and_never_revives_old_sessions(
    account_env, monkeypatch
):
    from app.services import admin_accounts as account_service

    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    target_id, staff_id, purpose_id, appointment_id = (
        uuid4(),
        uuid4(),
        uuid4(),
        uuid4(),
    )
    token_hash = hashlib.sha256(f"lifecycle-{target_id}".encode()).digest()
    starts_at = datetime.now(UTC) + timedelta(days=2)
    async with factory.begin() as db:
        db.add_all(
            [
                User(
                    id=target_id,
                    email="lifecycle-target@example.invalid",
                    name="Lifecycle Target",
                    role="STUDENT",
                    password_hash="unused-test-hash",
                    is_active=True,
                ),
                User(
                    id=staff_id,
                    email="lifecycle-staff@example.invalid",
                    name="Lifecycle Staff",
                    role="STAFF",
                    password_hash="unused-test-hash",
                ),
                Purpose(
                    id=purpose_id,
                    code="LIFECYCLE_PRESERVE",
                    name="Lifecycle preservation purpose",
                    duration_minutes=30,
                ),
            ]
        )
        await db.flush()
        db.add(StaffPurpose(staff_id=staff_id, purpose_id=purpose_id))
        await db.flush()
        db.add(
            Appointment(
                id=appointment_id,
                student_id=target_id,
                staff_id=staff_id,
                purpose_id=purpose_id,
                duration_minutes=30,
                starts_at=starts_at,
                ends_at=starts_at + timedelta(minutes=30),
                status="UPCOMING",
                creation_request_key=f"lifecycle-{appointment_id}",
                creation_request_hash=b"l" * 32,
            )
        )
        await db.flush()
        db.add(
            Notification(
                recipient_id=target_id,
                appointment_id=appointment_id,
                event_type="APPOINTMENT_CREATED",
            )
        )
        db.add(
            Session(
                user_id=target_id,
                token_hash=token_hash,
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
        )

    deletion_time = (datetime.now(UTC) - timedelta(seconds=1)).replace(microsecond=123_456)
    mark_account_deleted = account_service.mark_account_deleted

    def mark_deleted_at_known_time(user: User, _now: datetime) -> None:
        mark_account_deleted(user, deletion_time)

    with monkeypatch.context() as patch:
        patch.setattr(account_service, "mark_account_deleted", mark_deleted_at_known_time)
        deleted = await client.request(
            "DELETE",
            f"{ADMIN_ACCOUNTS}/{target_id}",
            json={"expected_updated_at": await active_account(factory, target_id)},
            headers=write_headers(client),
        )

    assert deleted.status_code == 200
    deleted_item = deleted.json()
    assert deleted_item["is_active"] is False
    assert datetime.fromisoformat(deleted_item["deleted_at"]) == deletion_time
    assert deleted_item["id"] == str(target_id)

    async with factory() as db:
        account = await db.get(User, target_id)
        assert account is not None and account.deleted_at == deletion_time
        session = await db.scalar(select(Session).where(Session.user_id == target_id))
        assert session is not None and session.revoked_at is not None
        delete_audit = await db.scalar(
            select(AuditEvent).where(
                AuditEvent.entity_id == str(target_id),
                AuditEvent.action == "ACCOUNT_SOFT_DELETED",
            )
        )
        assert delete_audit is not None
        assert delete_audit.event_metadata["linked_records_preserved"] is True
        appointment = await db.get(Appointment, appointment_id)
        notification = await db.scalar(
            select(Notification).where(
                Notification.recipient_id == target_id,
                Notification.appointment_id == appointment_id,
            )
        )
        assert appointment is not None
        assert notification is not None

    hidden = await client.get(f"{ADMIN_ACCOUNTS}?search=lifecycle-target")
    assert hidden.status_code == 200
    assert hidden.json()["total"] == 0

    visible = await client.get(f"{ADMIN_ACCOUNTS}?search=lifecycle-target&include_deleted=true")
    assert visible.status_code == 200
    assert visible.json()["total"] == 1
    assert visible.json()["items"][0]["deleted_at"] == deleted_item["deleted_at"]

    restored = await client.post(
        f"{ADMIN_ACCOUNTS}/{target_id}/restore",
        json={"expected_updated_at": deleted_item["updated_at"]},
        headers=write_headers(client),
    )

    assert restored.status_code == 200
    restored_item = restored.json()
    assert restored_item["is_active"] is True
    assert restored_item["deleted_at"] is None
    async with factory() as db:
        session = await db.scalar(select(Session).where(Session.user_id == target_id))
        assert session is not None and session.revoked_at is not None
        restore_audit = await db.scalar(
            select(AuditEvent).where(
                AuditEvent.entity_id == str(target_id),
                AuditEvent.action == "ACCOUNT_RESTORED",
            )
        )
        assert restore_audit is not None
        assert await db.get(Appointment, appointment_id) is not None
        assert (
            await db.scalar(
                select(Notification).where(
                    Notification.recipient_id == target_id,
                    Notification.appointment_id == appointment_id,
                )
            )
            is not None
        )


@pytest.mark.mysql
async def test_soft_delete_precommit_failure_rolls_back_account_sessions_and_audit(
    account_env, monkeypatch
):
    from app.services import admin_accounts as account_service

    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    target_id = uuid4()
    async with factory.begin() as db:
        db.add(
            User(
                id=target_id,
                email="rollback-delete@example.invalid",
                name="Rollback Delete",
                role="STUDENT",
                password_hash="unused-test-hash",
            )
        )
        await db.flush()
        db.add(
            Session(
                user_id=target_id,
                token_hash=hashlib.sha256(target_id.bytes).digest(),
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
        )
    version = await active_account(factory, target_id)
    commit_attempted = False

    async def fail_before_commit(_db, _transaction):
        nonlocal commit_attempted
        commit_attempted = True
        raise SQLAlchemyError("forced pre-commit failure")

    monkeypatch.setattr(account_service, "commit_safely", fail_before_commit)
    response = await client.request(
        "DELETE",
        f"{ADMIN_ACCOUNTS}/{target_id}",
        json={"expected_updated_at": version},
        headers=write_headers(client),
    )

    assert commit_attempted
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "SERVICE_UNAVAILABLE"
    async with factory() as db:
        account = await db.get(User, target_id)
        assert account is not None
        assert account.is_active is True
        assert account.deleted_at is None
        assert account.is_active_before_delete is None
        assert account.updated_at == datetime.fromisoformat(version)
        session = await db.scalar(select(Session).where(Session.user_id == target_id))
        assert session is not None and session.revoked_at is None
        audit = await db.scalar(
            select(AuditEvent).where(
                AuditEvent.entity_id == str(target_id),
                AuditEvent.action == "ACCOUNT_SOFT_DELETED",
            )
        )
        assert audit is None


@pytest.mark.mysql
async def test_restore_keeps_previously_inactive_account_inactive(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    target_id = uuid4()
    async with factory.begin() as db:
        db.add(
            User(
                id=target_id,
                email="inactive-lifecycle@example.invalid",
                name="Inactive Lifecycle",
                role="STUDENT",
                password_hash="unused-test-hash",
                is_active=False,
            )
        )

    deleted = await client.request(
        "DELETE",
        f"{ADMIN_ACCOUNTS}/{target_id}",
        json={"expected_updated_at": await active_account(factory, target_id)},
        headers=write_headers(client),
    )
    assert deleted.status_code == 200
    assert deleted.json()["is_active"] is False

    restored = await client.post(
        f"{ADMIN_ACCOUNTS}/{target_id}/restore",
        json={"expected_updated_at": deleted.json()["updated_at"]},
        headers=write_headers(client),
    )
    assert restored.status_code == 200
    assert restored.json()["is_active"] is False
    assert restored.json()["deleted_at"] is None


@pytest.mark.mysql
async def test_non_admin_cannot_soft_delete_or_restore_accounts(account_env):
    client, factory, user_id, _ = account_env
    await sign_in(client)
    target_id = uuid4()
    async with factory.begin() as db:
        db.add(
            User(
                id=target_id,
                email="protected-target@example.invalid",
                name="Protected Target",
                role="STUDENT",
                password_hash="unused-test-hash",
            )
        )

    expected = await active_account(factory, target_id)
    denied = await client.request(
        "DELETE",
        f"{ADMIN_ACCOUNTS}/{target_id}",
        json={"expected_updated_at": expected},
        headers=write_headers(client),
    )
    assert denied.status_code == 403
    restore_denied = await client.post(
        f"{ADMIN_ACCOUNTS}/{target_id}/restore",
        json={"expected_updated_at": expected},
        headers=write_headers(client),
    )
    assert restore_denied.status_code == 403
    async with factory() as db:
        target = await db.get(User, target_id)
        assert target is not None and target.deleted_at is None


@pytest.mark.mysql
async def test_soft_delete_rejects_stale_version_without_mutating_account(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    target_id = uuid4()
    async with factory.begin() as db:
        db.add(
            User(
                id=target_id,
                email="stale-lifecycle@example.invalid",
                name="Stale Lifecycle",
                role="STUDENT",
                password_hash="unused-test-hash",
                is_active=True,
            )
        )

    stale = await client.request(
        "DELETE",
        f"{ADMIN_ACCOUNTS}/{target_id}",
        json={"expected_updated_at": "2000-01-01T00:00:00Z"},
        headers=write_headers(client),
    )

    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "ACCOUNT_VERSION_CONFLICT"
    async with factory() as db:
        user = await db.get(User, target_id)
        assert user is not None
        assert user.deleted_at is None
        assert user.is_active is True
        events = list(
            await db.scalars(
                select(AuditEvent).where(
                    AuditEvent.entity_id == str(target_id),
                    AuditEvent.action == "ACCOUNT_SOFT_DELETED",
                )
            )
        )
        assert events == []


@pytest.mark.mysql
async def test_soft_delete_rejects_last_active_admin(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)

    denied = await client.request(
        "DELETE",
        f"{ADMIN_ACCOUNTS}/{admin_id}",
        json={"expected_updated_at": await active_account(factory, admin_id)},
        headers=write_headers(client),
    )

    assert denied.status_code == 409
    assert denied.json()["error"]["code"] == "LAST_ACTIVE_ADMIN"
    async with factory() as db:
        admin = await db.get(User, admin_id)
        assert admin is not None
        assert admin.deleted_at is None
        assert admin.is_active is True


@pytest.mark.mysql
async def test_soft_delete_rejects_last_active_staff(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    staff_id = uuid4()
    async with factory.begin() as db:
        db.add(
            User(
                id=staff_id,
                email="last-staff@example.invalid",
                name="Last Staff",
                role="STAFF",
                password_hash="unused-test-hash",
                is_active=True,
            )
        )

    denied = await client.request(
        "DELETE",
        f"{ADMIN_ACCOUNTS}/{staff_id}",
        json={"expected_updated_at": await active_account(factory, staff_id)},
        headers=write_headers(client),
    )

    assert denied.status_code == 409
    assert denied.json()["error"]["code"] == "LAST_ACTIVE_STAFF"
    async with factory() as db:
        staff = await db.get(User, staff_id)
        assert staff is not None
        assert staff.deleted_at is None
        assert staff.is_active is True


@pytest.mark.mysql
async def test_soft_delete_rejects_staff_with_occupying_appointment(account_env):
    client, factory, admin_id, _ = account_env
    await sign_in(client)
    await promote_to_admin(factory, admin_id)
    staff_id, student_id, purpose_id, appointment_id = (
        uuid4(),
        uuid4(),
        uuid4(),
        uuid4(),
    )
    starts_at = datetime.now(UTC) + timedelta(days=2)
    async with factory.begin() as db:
        db.add_all(
            [
                User(
                    id=staff_id,
                    email="busy-staff@example.invalid",
                    name="Busy Staff",
                    role="STAFF",
                    password_hash="unused-test-hash",
                    is_active=True,
                ),
                User(
                    id=student_id,
                    email="busy-student@example.invalid",
                    name="Busy Student",
                    role="STUDENT",
                    password_hash="unused-test-hash",
                ),
                Purpose(
                    id=purpose_id,
                    code="BUSY_STAFF_GUARD",
                    name="Busy staff guard",
                    duration_minutes=30,
                ),
            ]
        )
        await db.flush()
        db.add(StaffPurpose(staff_id=staff_id, purpose_id=purpose_id))
        await db.flush()
        db.add(
            Appointment(
                id=appointment_id,
                student_id=student_id,
                staff_id=staff_id,
                purpose_id=purpose_id,
                duration_minutes=30,
                starts_at=starts_at,
                ends_at=starts_at + timedelta(minutes=30),
                status="UPCOMING",
                creation_request_key=f"busy-staff-{appointment_id}",
                creation_request_hash=b"b" * 32,
            )
        )

    denied = await client.request(
        "DELETE",
        f"{ADMIN_ACCOUNTS}/{staff_id}",
        json={"expected_updated_at": await active_account(factory, staff_id)},
        headers=write_headers(client),
    )

    assert denied.status_code == 409
    assert denied.json()["error"]["code"] == "STAFF_HAS_OCCUPYING_APPOINTMENTS"
    async with factory() as db:
        staff = await db.get(User, staff_id)
        appointment = await db.get(Appointment, appointment_id)
        assert staff is not None and staff.deleted_at is None
        assert appointment is not None and appointment.status == "UPCOMING"
