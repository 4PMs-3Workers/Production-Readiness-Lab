"""Exercise the operational API reconciliation without mutating a running environment."""

from copy import deepcopy

import pytest

from app.demo.data import SeedError, load_dataset, seed_id
from app.demo.routing_demo import load_routing_manifest
from app.demo.sync_staff import AdminClient, prepare, reconcile
from app.schemas.routing import FacultyPut, MajorPut, StaffRoutingPut


class FakeAdmin:
    origin = "https://staging.example.invalid"

    def __init__(self):
        manifest = load_routing_manifest()
        self.revision = 4
        self.writes = []
        self.fail_after: int | None = None
        self.faculties = [
            {"id": str(seed_id("routing_faculties", f.code)), "faculty_id": None, **f.model_dump()}
            | {"is_active": True}
            for f in manifest.faculties
        ]
        self.majors = [
            {
                "id": str(seed_id("routing_majors", m.code)),
                "faculty_id": str(seed_id("routing_faculties", m.faculty_code)),
                "code": m.code,
                "name": m.name,
                "is_active": True,
            }
            for m in manifest.majors
        ]
        data = load_dataset()
        self.purposes = [
            {"id": str(seed_id("purposes", p.code)), **p.model_dump()} for p in data.purposes
        ]
        self.accounts = [
            {"id": str(seed_id("users", a.email)), "deleted_at": None, **a.model_dump()}
            for a in data.accounts
            if a.role == "STAFF"
        ]
        self.profiles = {
            a["id"]: {"user_id": a["id"], "memberships": [], "scopes": []} for a in self.accounts
        }

    def items(self, path, **query):
        rows = (
            getattr(self, query["kind"])
            if path == "/admin/routing"
            else self.accounts if path == "/admin/accounts" else self.purposes
        )
        return deepcopy(rows), self.revision if path == "/admin/routing" else None

    def request(self, path):
        if path.startswith("/admin/routing?"):
            return {"revision": self.revision}
        return {**deepcopy(self.profiles[path.rsplit("/", 1)[1]]), "revision": self.revision}

    def put(self, path, body):
        if self.fail_after is not None and len(self.writes) >= self.fail_after:
            raise SeedError("Simulated uncertain response")
        assert body["expected_revision"] == self.revision
        self.writes.append((path, deepcopy(body)))
        identifier = path.rsplit("/", 1)[1]
        payload = {k: v for k, v in body.items() if k != "expected_revision"}
        if "/staff/" in path:
            self.profiles[identifier].update(payload)
        else:
            rows = self.faculties if "/faculties/" in path else self.majors
            rows.append({"id": identifier, "faculty_id": None, **payload})
        self.revision += 1
        return {"revision": self.revision}


def test_preview_then_apply_all_ten_and_read_back_is_idempotent():
    client = FakeAdmin()
    preview = prepare(client)
    assert len(preview["staff"]) == 10
    assert sum(s["reviewed_scopes"] for s in preview["staff"]) == 33
    assert not reconcile(client, preview)["applied"]
    assert not client.writes
    result = reconcile(client, prepare(client), preview)
    assert result["applied"]
    assert result["completed"] == 10
    assert not result["verified"]["operations"]
    assert sum(len(p["memberships"]) for p in client.profiles.values()) == 11
    assert sum(len(p["scopes"]) for p in client.profiles.values()) == 33
    replay = prepare(client)
    reconcile(client, replay, replay)
    assert len(client.writes) == 10


def test_missing_catalogs_are_created_before_staff_assignments():
    client = FakeAdmin()
    client.faculties.clear()
    client.majors.clear()
    plan = prepare(client)
    for operation in plan["operations"]:
        schema = (
            StaffRoutingPut
            if "/staff/" in operation["path"]
            else FacultyPut if "/faculties/" in operation["path"] else MajorPut
        )
        schema.model_validate({**operation["body"], "expected_revision": plan["revision"]})
    result = reconcile(client, plan, plan)
    assert result["completed"] == 7 + 18 + 10
    assert len(client.faculties) == 7
    assert len(client.majors) == 18
    assert "/faculties/" in client.writes[0][0]
    assert "/staff/" in client.writes[-1][0]


def test_preserves_custom_assignments_and_retires_only_the_staging_placeholder():
    client = FakeAdmin()
    client.faculties.append({"id": "temporary", "code": "STAGING", "name": "Khoa demo staging"})
    profile = next(iter(client.profiles.values()))
    profile["memberships"] = [
        {"faculty_id": "temporary", "is_active": True},
        {"faculty_id": "custom", "is_active": True},
    ]
    profile["scopes"] = [
        {"faculty_id": f, "major_id": "major", "purpose_id": "purpose", "is_active": True}
        for f in ("temporary", "custom")
    ]
    plan = prepare(client)
    reconcile(client, plan, plan)
    assert {m["faculty_id"] for m in profile["memberships"]} == {
        "custom",
        str(seed_id("routing_faculties", "SCI")),
    }
    assert any(s["faculty_id"] == "custom" for s in profile["scopes"])
    assert not any(s["faculty_id"] == "temporary" for s in profile["scopes"])


def test_stale_preview_and_missing_staff_stop_before_any_write():
    client = FakeAdmin()
    reviewed = prepare(client)
    client.revision += 1
    with pytest.raises(SeedError, match="Preview differs"):
        reconcile(client, prepare(client), reviewed)
    client.accounts.pop()
    with pytest.raises(SeedError, match="missing or duplicated"):
        prepare(client)
    assert not client.writes


@pytest.mark.parametrize("field,value", [("name", "Changed by Admin"), ("is_active", False)])
def test_conflicting_catalog_is_not_overwritten(field, value):
    client = FakeAdmin()
    client.faculties[0][field] = value
    with pytest.raises(SeedError, match="conflicts"):
        prepare(client)
    assert not client.writes


def test_uncertain_write_is_not_retried_or_followed_by_more_writes():
    client = FakeAdmin()
    plan = prepare(client)
    client.fail_after = 2
    with pytest.raises(SeedError, match="uncertain"):
        reconcile(client, plan, plan)
    assert len(client.writes) == 2


def test_changed_admin_session_cannot_dispatch_mutation(monkeypatch):
    client = AdminClient("https://staging.example.invalid")
    client.actor = ("admin", "original-session")
    calls = []

    def request(path):
        calls.append(path)
        return (
            {"user_id": "admin", "session_generation": "new-session", "csrf_token": "private"}
            if path == "/auth/csrf"
            else {"id": "admin", "role": "ADMIN", "session_generation": "new-session"}
        )

    monkeypatch.setattr(client, "request", request)
    with pytest.raises(SeedError, match="session changed"):
        client.put("/admin/routing/staff/example", {})
    assert calls == ["/auth/csrf", "/auth/me"]


@pytest.mark.parametrize(
    "origin",
    ["http://example.com", "https://user:password@example.com", "https://example.com/path"],
)
def test_rejects_ambiguous_or_insecure_credential_destination(origin):
    with pytest.raises(SeedError, match="origin"):
        AdminClient(origin)
