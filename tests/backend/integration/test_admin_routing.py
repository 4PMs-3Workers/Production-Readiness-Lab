"""Real sessions, version conflicts and atomic administrator routing changes."""

from uuid import uuid4

import pytest
import pytest_asyncio
from sqlalchemy import func, select
from tests.backend.integration.test_admin_account_endpoints import (
    promote_to_admin,
    sign_in,
    write_headers,
)

from app.models import (
    AuditEvent,
    Faculty,
    Major,
    Purpose,
    StaffFaculty,
    StaffPurpose,
    StaffScope,
    StudentAcademicProfile,
    User,
)

pytestmark = pytest.mark.mysql
ROOT = "/api/v1/admin/routing"


@pytest_asyncio.fixture
async def routing_admin(auth_env):
    from app.models import ServiceSetting

    client, factory, admin_id, _ = auth_env
    async with factory.begin() as db:
        db.add(ServiceSetting())
    await promote_to_admin(factory, admin_id)
    assert (await sign_in(client)).status_code == 200
    student, staff = uuid4(), uuid4()
    async with factory.begin() as db:
        db.add_all(
            [
                User(
                    id=student,
                    name="Routing Student",
                    email="routing-student@example.invalid",
                    role="STUDENT",
                    password_hash="unused",
                ),
                User(
                    id=staff,
                    name="Routing Staff",
                    email="routing-staff@example.invalid",
                    role="STAFF",
                    password_hash="unused",
                ),
            ]
        )
    return client, factory, student, staff


async def put(client, path, body, expected=200):
    result = await client.put(ROOT + path, json=body, headers=write_headers(client))
    assert result.status_code == expected, result.json()
    return result.json()


async def catalog(client, kind="faculties"):
    result = await client.get(ROOT, params={"kind": kind})
    assert result.status_code == 200, result.json()
    return result.json()


async def setup_catalog(client):
    one, two, first, second = [str(uuid4()) for _ in range(4)]
    version = (await catalog(client))["revision"]
    for identifier, code in [(one, "SCI"), (two, "BUS")]:
        version = (
            await put(
                client,
                "/faculties/" + identifier,
                {
                    "expected_revision": version,
                    "code": code,
                    "name": code + " Faculty",
                    "is_active": True,
                },
            )
        )["revision"]
    for identifier, faculty_id, code in [(first, one, "CS"), (second, two, "ECON")]:
        version = (
            await put(
                client,
                "/majors/" + identifier,
                {
                    "expected_revision": version,
                    "faculty_id": faculty_id,
                    "code": code,
                    "name": code + " Major",
                    "is_active": True,
                },
            )
        )["revision"]
    return version, one, two, first, second


async def test_versioned_catalog_student_mapping_and_atomic_conflict(routing_admin):
    client, factory, student, staff = routing_admin
    version, one, two, first, second = await setup_catalog(client)
    changed = await put(
        client,
        f"/students/{student}",
        {"expected_revision": version, "faculty_id": one, "major_id": first},
    )
    version = changed["revision"]
    profile = (await client.get(f"{ROOT}/students/{student}")).json()
    assert profile["is_complete"] and profile["faculty_name"] == "SCI Faculty"
    assert "email" not in profile and "password_hash" not in profile
    before = None
    async with factory() as db:
        before = await db.scalar(select(func.count()).select_from(AuditEvent))
    stale = await put(
        client,
        f"/students/{student}",
        {"expected_revision": version - 1, "faculty_id": two, "major_id": second},
        409,
    )
    assert stale["error"]["code"] == "ROUTING_VERSION_CONFLICT"
    wrong = await put(
        client,
        f"/students/{student}",
        {"expected_revision": version, "faculty_id": one, "major_id": second},
        409,
    )
    assert wrong["error"]["code"] == "ROUTING_ASSIGNMENT_INVALID"
    await put(
        client,
        f"/students/{staff}",
        {"expected_revision": version, "faculty_id": one, "major_id": first},
        404,
    )
    async with factory() as db:
        assert await db.scalar(select(func.count()).select_from(AuditEvent)) == before
        profile_row = await db.get(StudentAcademicProfile, student)
        assert profile_row is not None and str(profile_row.major_id) == first
    assert (await catalog(client))["revision"] == version
    await put(
        client,
        "/majors/" + first,
        {
            "expected_revision": version,
            "faculty_id": two,
            "code": "CS",
            "name": "Moved",
            "is_active": True,
        },
        409,
    )
    await put(
        client,
        "/faculties/" + one,
        {"expected_revision": version, "code": "CHANGED", "name": "Changed", "is_active": True},
        409,
    )


async def test_multi_unit_assignment_retains_history_and_does_not_enable_acceptance(routing_admin):
    from app.models import Purpose, StaffFaculty, StaffScope

    client, factory, _, staff = routing_admin
    version, one, two, first, second = await setup_catalog(client)
    purpose = uuid4()
    async with factory.begin() as db:
        db.add(Purpose(id=purpose, code="THESIS_RESEARCH", name="Thesis", duration_minutes=30))
    body = {
        "expected_revision": version,
        "memberships": [{"faculty_id": f, "is_active": True} for f in [one, two]],
        "scopes": [
            {"faculty_id": f, "major_id": m, "purpose_id": str(purpose), "is_active": True}
            for f, m in [(one, first), (two, second)]
        ],
    }
    version = (await put(client, f"/staff/{staff}", body))["revision"]
    profile = (await client.get(f"{ROOT}/staff/{staff}")).json()
    assert len(profile["memberships"]) == 2 and len(profile["scopes"]) == 2
    assert all(not s["is_accepting"] for s in profile["scopes"])
    assert "email" not in str(profile)
    same = {**body, "expected_revision": version}
    assert (await put(client, f"/staff/{staff}", same))["revision"] == version
    version = (
        await put(
            client,
            f"/staff/{staff}",
            {"expected_revision": version, "memberships": [], "scopes": []},
        )
    )["revision"]
    async with factory() as db:
        assert all(not r.is_active for r in (await db.scalars(select(StaffFaculty))).all())
        assert all(not r.is_active for r in (await db.scalars(select(StaffScope))).all())
        assert await db.scalar(select(func.count()).select_from(StaffPurpose)) == 1
    assert (await catalog(client))["revision"] == version


async def test_routing_requires_live_admin_session_csrf_and_private_errors(auth_env):
    from sqlalchemy import delete

    from app.models import ServiceSetting, Session

    client, factory, user_id, _ = auth_env
    async with factory.begin() as db:
        db.add(ServiceSetting())
    response = await client.get(ROOT, params={"kind": "faculties"})
    assert response.status_code == 401 and response.headers["cache-control"] == "private, no-store"
    assert (await sign_in(client)).status_code == 200
    response = await client.get(ROOT, params={"kind": "faculties"})
    assert response.status_code == 403
    await promote_to_admin(factory, user_id)
    path = ROOT + "/faculties/" + str(uuid4())
    body = {"expected_revision": 0, "code": "SCI", "name": "Science", "is_active": True}
    assert (await client.put(path, json=body)).status_code == 403
    assert (await client.get(ROOT + "?kind=faculties&kind=majors")).status_code == 422
    assert (
        await client.put(
            path, json={**body, "email": "forged@example.invalid"}, headers=write_headers(client)
        )
    ).status_code == 422
    async with factory.begin() as db:
        await db.execute(delete(Session).where(Session.user_id == user_id))
    response = await client.put(path, json=body, headers=write_headers(client))
    assert response.status_code == 401 and response.headers["cache-control"] == "private, no-store"


async def test_self_profiles_are_read_only_and_do_not_disclose_other_accounts(availability_env):
    from tests.backend.integration.test_catalog_endpoints import sign_in as student_sign_in

    env = availability_env
    assert (await student_sign_in(env.client)).status_code == 200
    result = await env.client.get("/api/v1/students/me/routing")
    assert result.status_code == 200 and result.json()["is_complete"]
    assert result.json()["user_id"] == str(env.student_id)
    assert (await env.client.get("/api/v1/staff/me/routing")).status_code == 403
    assert (await env.client.put("/api/v1/students/me/routing", json={})).status_code == 405
    assert (await env.client.get(f"{ROOT}/students/{env.other_student_id}")).status_code == 403


@pytest.mark.parametrize("inactive", ["faculty", "major", "purpose"])
async def test_dormant_scope_can_be_retained_but_not_reactivated(routing_admin, inactive):
    from app.models import Faculty, Major, Purpose, RoutingSetting

    client, factory, _, staff = routing_admin
    version, one, two, first, _ = await setup_catalog(client)
    purpose = uuid4()
    async with factory.begin() as db:
        db.add(Purpose(id=purpose, code="DORMANT", name="Dormant scope", duration_minutes=30))
    body = {
        "expected_revision": version,
        "memberships": [{"faculty_id": f, "is_active": True} for f in (one, two)],
        "scopes": [
            {"faculty_id": one, "major_id": first, "purpose_id": str(purpose), "is_active": True}
        ],
    }
    version = (await put(client, f"/staff/{staff}", body))["revision"]
    # Catalog edits leave existing assignments dormant; they do not rewrite them.
    async with factory.begin() as db:
        from uuid import UUID

        model, identifier = (
            (Faculty, UUID(one))
            if inactive == "faculty"
            else (Major, UUID(first)) if inactive == "major" else (Purpose, purpose)
        )
        row = await db.get(model, identifier)
        assert row is not None
        row.is_active = False
        setting = await db.get(RoutingSetting, 1)
        assert setting is not None
        setting.revision += 1
        version = setting.revision
    retained = {
        **body,
        "expected_revision": version,
        "memberships": [body["memberships"][0], {"faculty_id": two, "is_active": False}],
    }
    version = (await put(client, f"/staff/{staff}", retained))["revision"]
    dormant = (await client.get(f"{ROOT}/staff/{staff}")).json()
    assert dormant["scopes"][0]["is_active"] and not dormant["scopes"][0]["catalog_active"]
    stopped = {
        **retained,
        "expected_revision": version,
        "scopes": [{**body["scopes"][0], "is_active": False}],
    }
    version = (await put(client, f"/staff/{staff}", stopped))["revision"]
    await put(client, f"/staff/{staff}", {**retained, "expected_revision": version}, 409)
    assert (await catalog(client))["revision"] == version
    assert not (await client.get(f"{ROOT}/staff/{staff}")).json()["scopes"][0]["is_active"]


@pytest.mark.parametrize("kind", ["student", "staff"])
async def test_normalized_assignments_guard_account_role_changes(routing_admin, kind):
    client, _, student, staff = routing_admin
    version, one, _, first, _ = await setup_catalog(client)
    identifier = student if kind == "student" else staff
    body = (
        {"faculty_id": one, "major_id": first}
        if kind == "student"
        else {"memberships": [{"faculty_id": one, "is_active": True}], "scopes": []}
    )
    await put(
        client,
        f"/{'students' if kind == 'student' else 'staff'}/{identifier}",
        {"expected_revision": version, **body},
    )
    listing = await client.get("/api/v1/admin/accounts")
    assert listing.status_code == 200
    account = next(row for row in listing.json()["items"] if row["id"] == str(identifier))
    result = await client.patch(
        f"/api/v1/admin/accounts/{identifier}",
        json={
            "expected_updated_at": account["updated_at"],
            "role": "STAFF" if kind == "student" else "STUDENT",
        },
        headers=write_headers(client),
    )
    assert result.status_code == 409 and result.json()["error"]["code"] == "ROLE_CHANGE_REFERENCED"


@pytest.mark.parametrize("memberships", [49, 50])
@pytest.mark.parametrize("scopes", [199, 200])
async def test_active_only_reassignment_preserves_history_and_reactivates_same_ids(
    routing_admin, memberships, scopes
):
    client, factory, _, staff = routing_admin
    faculties = [uuid4() for _ in range(memberships)]
    majors = [uuid4() for _ in range(scopes)]
    scope_ids = [uuid4() for _ in range(scopes)]
    new_faculty, new_major, purpose = uuid4(), uuid4(), uuid4()
    async with factory.begin() as db:
        db.add_all(
            [
                Faculty(id=identifier, code=f"HISTORY_{i}", name=f"Historical Faculty {i}")
                for i, identifier in enumerate(faculties)
            ]
        )
        db.add(Faculty(id=new_faculty, code="NEW_FACULTY", name="New Faculty"))
        db.add(Purpose(id=purpose, code="CAREER", name="Career", duration_minutes=30))
        await db.flush()
        db.add_all(
            [
                Major(id=identifier, faculty_id=faculties[0], code=f"MAJOR_{i}", name=f"Major {i}")
                for i, identifier in enumerate(majors)
            ]
        )
        db.add(Major(id=new_major, faculty_id=new_faculty, code="NEW_MAJOR", name="New Major"))
        db.add_all(
            [
                StaffFaculty(staff_id=staff, faculty_id=identifier, is_active=False)
                for identifier in faculties
            ]
        )
        db.add(StaffPurpose(staff_id=staff, purpose_id=purpose, is_accepting=True))
        await db.flush()
        db.add_all(
            [
                StaffScope(
                    id=identifier,
                    staff_id=staff,
                    faculty_id=faculties[0],
                    major_id=major,
                    purpose_id=purpose,
                    is_active=False,
                )
                for identifier, major in zip(scope_ids, majors, strict=True)
            ]
        )
    before = (await client.get(f"{ROOT}/staff/{staff}")).json()
    assert len(before["memberships"]) == memberships
    assert len(before["scopes"]) == scopes
    assert not any(row["is_active"] for row in before["memberships"] + before["scopes"])
    revision = (await catalog(client))["revision"]
    async with factory() as db:
        audit_count = await db.scalar(select(func.count()).select_from(AuditEvent))
        assert audit_count is not None
        retained = {
            row.id: (row.created_at, row.updated_at)
            for row in (await db.scalars(select(StaffScope))).all()
        }
    body = {
        "expected_revision": revision,
        "memberships": [{"faculty_id": str(new_faculty), "is_active": True}],
        "scopes": [
            {
                "faculty_id": str(new_faculty),
                "major_id": str(new_major),
                "purpose_id": str(purpose),
                "is_active": True,
            }
        ],
    }
    revision = (await put(client, f"/staff/{staff}", body))["revision"]
    assert revision == before["revision"] + 1
    after = (await client.get(f"{ROOT}/staff/{staff}")).json()
    assert len(after["memberships"]) == memberships + 1
    assert len(after["scopes"]) == scopes + 1
    assert [r["faculty_id"] for r in after["memberships"] if r["is_active"]] == [str(new_faculty)]
    assert [r["major_id"] for r in after["scopes"] if r["is_active"]] == [str(new_major)]
    assert {r["id"] for r in after["scopes"] if not r["is_active"]} == set(map(str, scope_ids))
    # Current-version replay/no-op neither erases history nor duplicates its audit.
    assert (await put(client, f"/staff/{staff}", {**body, "expected_revision": revision}))[
        "revision"
    ] == revision
    async with factory() as db:
        assert await db.scalar(select(func.count()).select_from(AuditEvent)) == audit_count + 1
        rows = (await db.scalars(select(StaffScope))).all()
        assert {
            row.id: (row.created_at, row.updated_at) for row in rows if row.id in retained
        } == retained
        acceptance = await db.get(StaffPurpose, (staff, purpose))
        assert acceptance is not None and acceptance.is_accepting
    # Reactivation reuses the original scope ID; omission deactivates the new grant.
    await put(
        client,
        f"/staff/{staff}",
        {
            "expected_revision": revision,
            "memberships": [{"faculty_id": str(faculties[0]), "is_active": True}],
            "scopes": [
                {
                    "faculty_id": str(faculties[0]),
                    "major_id": str(majors[0]),
                    "purpose_id": str(purpose),
                    "is_active": True,
                }
            ],
        },
    )
    restored = (await client.get(f"{ROOT}/staff/{staff}")).json()
    assert len(restored["memberships"]) == memberships + 1
    assert len(restored["scopes"]) == scopes + 1
    assert [r["id"] for r in restored["scopes"] if r["is_active"]] == [str(scope_ids[0])]
    assert [r["faculty_id"] for r in restored["memberships"] if r["is_active"]] == [
        str(faculties[0])
    ]
    async with factory() as db:
        assert await db.scalar(select(func.count()).select_from(AuditEvent)) == audit_count + 2
