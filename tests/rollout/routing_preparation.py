"""Reviewed fictional routing applied explicitly between rollout operations."""

from uuid import uuid4

from tools.deploy.rollout_http import SmokeSession
from tools.deploy.rollout_runtime import Deadline

from app.demo.data import seed_id


def prepare_reviewed_routing(stack, admin, student, staff_id, purpose):
    """An explicit lab operator step between CLI invocations, using authorized APIs."""
    faculty, major = str(uuid4()), str(uuid4())
    with SmokeSession(stack.origin, Deadline(60)) as session:
        session.login(admin)
        revision = session.request(
            "GET", "/api/v1/admin/routing", 200, private=True, params={"kind": "faculties"}
        ).json()["revision"]
        student_id = str(seed_id("users", student.email))
        for path, data in [
            (
                f"faculties/{faculty}",
                {"code": "CLI_REVIEWED", "name": "Reviewed Faculty", "is_active": True},
            ),
            (
                f"majors/{major}",
                {
                    "code": "CLI_MAJOR",
                    "name": "Reviewed Major",
                    "faculty_id": faculty,
                    "is_active": True,
                },
            ),
            (f"students/{student_id}", {"faculty_id": faculty, "major_id": major}),
            (
                f"staff/{staff_id}",
                {
                    "memberships": [{"faculty_id": faculty, "is_active": True}],
                    "scopes": [
                        {
                            "faculty_id": faculty,
                            "major_id": major,
                            "purpose_id": purpose,
                            "is_active": True,
                        }
                    ],
                },
            ),
        ]:
            result = session.request(
                "PUT",
                f"/api/v1/admin/routing/{path}",
                200,
                private=True,
                json={**data, "expected_revision": revision},
            ).json()
            assert result["revision"] == revision + 1
            revision = result["revision"]
        session.request("POST", "/api/v1/auth/logout", 204)
