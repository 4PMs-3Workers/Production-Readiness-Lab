"""Run only in an isolated test checkout with the compiled mobile probe beside this file."""

import asyncio
import json
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from tests.backend.integration.test_admin_account_endpoints import write_headers
from tests.backend.integration.test_booking_quota_configuration import row_count, sign_in_student
from tests.backend.integration.test_mobile_student_journey import sign_in

from app.models import Appointment, AuditEvent, Notification, User

pytestmark = pytest.mark.mysql


@pytest.mark.parametrize("decision", ["accept", "decline", "cancel"])
async def test_live(booking_env, decision):
    env, _, _ = booking_env
    async with env.factory.begin() as db:
        staff = await db.get(User, env.staff_id)
        student = await db.get(User, env.student_id)
        assert staff and student
        staff.password_hash = student.password_hash
    client = env.client
    node = await asyncio.create_subprocess_exec(
        "node",
        str(Path(__file__).with_name("live.cjs")),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
    )
    assert node.stdin and node.stdout
    original = None
    try:
        while True:
            line = await asyncio.wait_for(node.stdout.readline(), 10)
            assert line
            cmd = json.loads(line)
            op = cmd["op"]
            reply = {}
            # The test client alone holds cookies and CSRF. Never pipe those to Node.
            if op == "login":
                await sign_in_student(client)
                reply = dict(userId=str(env.student_id), decision=decision)
            elif op == "reauth":
                assert (
                    await client.post("/api/v1/auth/logout", headers=write_headers(client))
                ).status_code == 204
                await sign_in_student(client)
            elif op == "proposal":
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=env.app), base_url=client.base_url
                ) as advisor:
                    await sign_in(advisor, "staff")
                    target = "/api/v1/staff/me/appointments/" + cmd["id"]
                    proposal = await advisor.post(
                        target + "/change-proposals",
                        json=dict(
                            proposed_starts_at=cmd["starts_at"],
                            proposed_location=None,
                            expected_proposal_version=0,
                            expected_pending_proposal_id=None,
                        ),
                        headers={**write_headers(advisor), "Idempotency-Key": str(uuid4())},
                    )
                    assert proposal.status_code == 201
                    saved = await advisor.put(
                        target + "/location",
                        json=dict(
                            expected_location=None, expected_proposal_version=1, location="B204"
                        ),
                        headers=write_headers(advisor),
                    )
                    assert saved.status_code == 200
            elif op == "get":
                response = await client.get("/api/v1" + cmd["path"])
                reply = dict(status=response.status_code, data=response.json())
            elif op == "post":
                assert cmd["path"].startswith("/appointments")
                assert set(cmd.get("headers", {})) <= {"Idempotency-Key"}
                response = await client.post(
                    "/api/v1" + cmd["path"],
                    json=cmd["body"],
                    headers={**write_headers(client), **cmd.get("headers", {})},
                )
                if original is None:
                    original = cmd
                    assert response.status_code == 201
                    reply = dict(lost=True)
                else:
                    if cmd["path"] == "/appointments":
                        unchanged = original == cmd
                        assert unchanged
                    assert response.status_code == 200
                    reply = dict(status=response.status_code, data=response.json())
            else:
                assert op == "done"
            node.stdin.write((json.dumps(reply) + "\n").encode())
            await node.stdin.drain()
            if op == "done":
                break
        assert await node.wait() == 0
        assert await row_count(env.factory, Appointment) == 1
        assert (
            await row_count(env.factory, AuditEvent, AuditEvent.action == "APPOINTMENT_CREATED")
            == 1
        )
        assert await row_count(env.factory, Notification) == 7
    finally:
        if node.returncode is None:
            node.kill()
            await node.wait()
