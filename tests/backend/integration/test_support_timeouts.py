"""Short query deadlines remain enforced independently of correctness fixtures."""

import pytest
from sqlalchemy import text
from tests.backend.integration import test_support_intake as intake

from app.services import support

pytestmark = pytest.mark.mysql
people = intake.people


async def test_rollback_unknown_commit_and_recovery_under_default_deadlines(people, monkeypatch):
    # This module has neither the intake suite's booking_stress nor runtime_grants marker.
    env, _, _ = people
    intake.assert_intake_deadlines(env.app, request=3.0, query=1.0, lock=0.5)
    await intake.exercise_rollback_and_recovery(people, monkeypatch)


async def test_support_query_timeout_rolls_back_and_recovers(people, monkeypatch):
    env, _, (student, *_) = people
    original = env.app.state.settings
    assert original.db_query_timeout_seconds == 1
    assert original.request_timeout_seconds == 3
    assert original.db_lock_timeout_seconds == 0.5
    before = await intake.counts(env)
    apply = support.apply_locked

    async def delayed_apply(db, *args, **kwargs):
        result = await apply(db, *args, **kwargs)
        await db.execute(text("SELECT SLEEP(0.4)"))
        return result

    try:
        env.app.state.settings = original.model_copy(update={"db_query_timeout_seconds": 0.2})
        with monkeypatch.context() as delay:
            delay.setattr(support, "apply_locked", delayed_apply)
            rejected = await intake.post(student, intake.BASE, intake.SUBMIT)
        assert rejected.status_code == 503, rejected.text
        assert rejected.json()["error"]["code"] == "SERVICE_UNAVAILABLE"
        assert rejected.headers["Cache-Control"] == "private, no-store"
        assert await intake.counts(env) == before
    finally:
        env.app.state.settings = original
    recovered = await intake.post(student, intake.BASE, intake.SUBMIT)
    assert recovered.status_code == 201, recovered.text
