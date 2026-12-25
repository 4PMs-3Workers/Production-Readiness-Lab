import json
import os
import subprocess
import sys

import pytest
from tests.backend.integration.test_demo_seed import snapshot

from app.demo.reset_apply import MAINTENANCE_ACK
from app.demo.reset_contract import ResetPlan, read_private

pytestmark = pytest.mark.mysql


async def test_cli_preview_confirmation_apply_and_replay(owned_demo, tmp_path):
    env = owned_demo
    private_plan = tmp_path / "confirmed-plan.json"
    values = {
        **os.environ,
        "ENVIRONMENT": "demo",
        "PYTHONUTF8": "1",
        "DATABASE_URL": env.config.seed.url.render_as_string(hide_password=False),
        **{
            f"DEMO_{role}_PASSWORD": password
            for role, password in env.config.seed.passwords.items()
        },
    }

    def run(operation, *extra):
        result = subprocess.run(
            [
                sys.executable,
                "tools/scripts/reset_demo.py",
                operation,
                "--database",
                env.config.seed.target,
                "--ownership-file",
                str(env.config.owner_path),
                "--plan-file",
                str(private_plan),
                *extra,
            ],
            env=values,
            text=True,
            encoding="utf-8",
            capture_output=True,
            timeout=120,
        )
        output = result.stdout + result.stderr
        assert all(password not in output for password in env.config.seed.passwords.values())
        assert env.config.read_owner().secret not in output
        assert env.config.seed.url.render_as_string(hide_password=False) not in output
        return result

    before, other = await snapshot(env.engine), await snapshot(env.other)
    preview = run("preview")
    assert preview.returncode == 0, preview.stderr
    report = json.loads(preview.stdout)
    assert report["data_changed"] is False
    assert await snapshot(env.engine) == before
    plan = read_private(private_plan, ResetPlan)
    assert report["required_confirmation"] == plan.confirmation
    for extra in [
        [],
        ["--confirm", "RESET:wrong", "--maintenance", MAINTENANCE_ACK],
        ["--confirm", plan.confirmation],
    ]:
        refused = run("apply", *extra)
        assert refused.returncode == 1 and not refused.stdout
        assert await snapshot(env.engine) == before
    args = ["--confirm", plan.confirmation, "--maintenance", MAINTENANCE_ACK]
    applied = run("apply", *args)
    assert applied.returncode == 0, applied.stderr
    assert json.loads(applied.stdout)["replayed"] is False
    after = await snapshot(env.engine)
    replay = run("apply", *args)
    assert replay.returncode == 0, replay.stderr
    assert json.loads(replay.stdout)["replayed"] is True
    assert await snapshot(env.engine) == after and await snapshot(env.other) == other
