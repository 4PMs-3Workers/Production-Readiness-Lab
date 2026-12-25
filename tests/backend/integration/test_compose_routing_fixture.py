"""Real MySQL proof that owned recovery fixtures configure, not bypass, routing."""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from tests.backend.integration.test_demo_seed import snapshot
from tests.containers.routing_fixtures import routing_statements

from app.demo.data import seed_id
from app.services.routing_policy import require_eligible

pytestmark = pytest.mark.mysql


async def test_owned_compose_routing_keeps_core_seed_and_refuses_overwrite(scenario_env):
    engine, _, _ = scenario_env
    before = await snapshot(engine)
    async with engine.begin() as connection:
        for statement in routing_statements():
            await connection.execute(text(statement))
    assert await snapshot(engine) == before
    async with AsyncSession(engine) as db:
        for email in ("nhien.nguyen@demo.example.invalid", "linh.tran@demo.example.invalid"):
            evidence = await require_eligible(
                db,
                student_id=seed_id("users", email),
                staff_id=seed_id("users", "ha.le@demo.example.invalid"),
                purpose_id=seed_id("purposes", "CAREER_INTERNSHIP"),
            )
            assert evidence["major_name"] == "Fictional Acceptance Major"
    with pytest.raises(IntegrityError):
        async with engine.begin() as connection:
            for statement in routing_statements():
                await connection.execute(text(statement))
    assert await snapshot(engine) == before
