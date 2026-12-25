from dataclasses import replace

import pytest
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import async_sessionmaker
from tests.backend.integration.test_demo_seed import snapshot

from app.demo.data import SeedError
from app.demo.reset_contract import OwnerProof, read_private
from app.demo.reset_provision import OWNER_ACTION, OWNER_TYPE, provision_target
from app.demo.scenario_loader import load_scenarios
from app.models import AuditEvent

pytestmark = pytest.mark.mysql


async def test_provision_binds_independent_file_to_actual_server_and_core(owned_demo):
    env = owned_demo
    proof = env.config.read_owner()
    assert proof.state == "ready" and proof.target.database == env.config.seed.target
    async with async_sessionmaker(env.engine)() as db:
        marker = await db.get(AuditEvent, proof.owner_id)
        assert marker is not None and marker.action == OWNER_ACTION
        assert marker.entity_type == OWNER_TYPE and marker.actor_id is None
        assert marker.event_metadata["identity"] == proof.marker_identity()
        assert proof.secret not in str(marker.event_metadata)
        assert (
            len(
                (
                    await db.scalars(select(AuditEvent).where(AuditEvent.entity_type == OWNER_TYPE))
                ).all()
            )
            == 1
        )
    before = await snapshot(env.engine)
    assert (await load_scenarios(env.engine, env.config.seed.target))["replayed"] is True
    assert await snapshot(env.engine) == before


async def test_provision_never_adopts_existing_target_or_overwrites_ownership(owned_demo, tmp_path):
    env = owned_demo
    before, other = await snapshot(env.engine), await snapshot(env.other)
    with pytest.raises(SeedError, match="never replaced"):
        await provision_target(env.config)
    assert await snapshot(env.engine) == before
    new_config = replace(env.config, owner_path=tmp_path / "different-owner.json")
    with pytest.raises(DBAPIError) as error:
        await provision_target(new_config)
    assert error.value.orig is not None
    assert error.value.orig.args[0] == 1007  # CREATE DATABASE must refuse an existing name.
    incomplete = read_private(new_config.owner_path, OwnerProof)
    assert incomplete.state == "provisioning"
    with pytest.raises(SeedError, match="incomplete"):
        new_config.read_owner()
    assert await snapshot(env.engine) == before
    assert await snapshot(env.other) == other
