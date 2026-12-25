"""Lab only. Copy beside the compiled JS in a disposable integration checkout."""

import asyncio
import json
from pathlib import Path

import pytest
from sqlalchemy import select
from tests.backend.integration.test_support_intake import counts, people as people

from app.models import Appointment, AuditEvent, Notification, SupportRequest, User

pytestmark = [pytest.mark.mysql, pytest.mark.booking_stress]


async def test_live(people):
    env, _, clients = people
    node = await asyncio.create_subprocess_exec(
        "node",
        str(Path(__file__).with_name("live.cjs")),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
    )
    assert node.stdin and node.stdout
    before = None
    initial = await counts(env)
    try:
        while True:
            line = await asyncio.wait_for(node.stdout.readline(), 20)
            assert line
            cmd = json.loads(line)
            if cmd.get("setup"):
                reply = dict(
                    origin=str(clients[0].base_url).rstrip("/"),
                    purpose=str(env.purpose_id),
                    staff=str(env.staff_id),
                )
            elif cmd.get("done"):
                node.stdin.write(b"{}\n")
                await node.stdin.drain()
                break
            else:
                path = cmd["path"]
                assert path.startswith("/api/v1/")
                if path.endswith("/book") and before is None:
                    before = await counts(env)
                    assert before[0] == initial[0]
                    assert [x - y for x, y in zip(before, initial, strict=True)][
                        :4
                    ] == [0, 4, 4, 4]
                resp = await clients[cmd["index"]].request(
                    cmd["method"], path, headers=cmd["headers"], content=cmd.get("body")
                )
                assert resp.status_code in (200, 201), (
                    path.split("/")[3],
                    resp.status_code,
                )
                reply = dict(status=resp.status_code, data=resp.json())
            node.stdin.write(json.dumps(reply).encode() + b"\n")
            await node.stdin.drain()
        assert await node.wait() == 0
    finally:
        if node.returncode is None:
            node.kill()
            await node.wait()
    assert before
    assert [x - y for x, y in zip(await counts(env), before, strict=True)] == [
        1,
        1,
        1,
        2,
        2,
    ]
    async with env.factory() as db:
        row = (await db.scalars(select(SupportRequest))).one()
        appt = (await db.scalars(select(Appointment))).one()
        assert (
            row.state == "BOOKED"
            and row.version == 5
            and appt.support_request_id == row.id
        )
        assert set(
            await db.scalars(
                select(Notification.recipient_id).where(
                    Notification.appointment_id == appt.id
                )
            )
        ) == {env.student_id, env.staff_id}
        assert appt.status == "UPCOMING" and appt.student_id == env.student_id
        actions = list(await db.scalars(select(AuditEvent.action)))
        assert (
            actions.count("APPOINTMENT_CREATED") == actions.count("SUPPORT_BOOK") == 1
        )
        admins = set(
            await db.scalars(
                select(User.id).where(User.role == "ADMIN", User.is_active)
            )
        )
        notices = list(
            await db.scalars(
                select(Notification).where(Notification.support_request_id == row.id)
            )
        )
        assert len(notices) == 2 * len(admins) + 2
        for v, event in enumerate(
            ["SUBMITTED", "INFORMATION_REQUESTED", "RESUBMITTED", "CLASSIFIED"], 1
        ):
            recipients = {
                n.recipient_id
                for n in notices
                if n.support_version == v and n.event_type == "SUPPORT_" + event
            }
            assert recipients == (admins if v in (1, 3) else {env.student_id})
