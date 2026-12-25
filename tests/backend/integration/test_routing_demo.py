"""Optional reviewed component: no core rewrite, adoption, or routing data loss."""

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.demo.data import SeedError, seed_id
from app.demo.reset_apply import MAINTENANCE_ACK, apply_reset
from app.demo.reset_preview import preview_reset
from app.demo.routing_demo import (
    CONFIGURATION,
    RECEIPT_ID,
    initialize_routing,
    load_routing_manifest,
)
from app.demo.scenario_loader import load_scenarios
from app.demo.scenario_rows import row_values
from app.models import AuditEvent, Faculty, StaffScope, StudentAcademicProfile
from app.services.routing_policy import require_eligible

pytestmark = [pytest.mark.mysql, pytest.mark.parametrize("owned_demo", [True], indirect=True)]


async def configuration(engine):
    async with AsyncSession(engine) as db:
        return {
            model.__tablename__: [
                row_values(r)
                for r in (
                    await db.scalars(select(model).order_by(*model.__mapper__.primary_key))
                ).all()
            ]
            for model in CONFIGURATION
        }


async def test_optional_component_is_explicit_idempotent_and_keeps_core_independent(owned_demo):
    manifest = load_routing_manifest()
    proof = owned_demo.config.read_owner()
    assert [c.name for c in proof.components] == ["core", "routing"]
    assert proof.components[1].manifest_sha256 == manifest.sha256
    before = await configuration(owned_demo.engine)
    async with AsyncSession(owned_demo.engine) as db, db.begin():
        report = await initialize_routing(db, manifest)
        assert report["replayed"]
        assert await db.scalar(select(func.count()).select_from(Faculty)) == 7
        assert await db.scalar(select(func.count()).select_from(StudentAcademicProfile)) == 30
        assert await db.scalar(select(func.count()).select_from(StaffScope)) == 33
        receipt = await db.get(AuditEvent, RECEIPT_ID)
        assert receipt is not None and receipt.event_metadata["manifest_sha256"] == manifest.sha256
    # The original pre-routing scenario receipt remains independently replayable.
    assert (await load_scenarios(owned_demo.engine, owned_demo.config.seed.target))["replayed"]
    assert await configuration(owned_demo.engine) == before


async def test_reset_retains_normalized_configuration_and_routing_receipt(owned_demo):
    before = await configuration(owned_demo.engine)
    plan = await preview_reset(owned_demo.engine, owned_demo.config)
    assert plan.scope["preserve.student_academic_profiles"] == 30
    assert plan.scope["preserve.staff_scopes"] == 33
    assert plan.scope["retain.routing_receipts"] == 1
    result = await apply_reset(
        owned_demo.engine,
        owned_demo.config,
        plan,
        confirmation=plan.confirmation,
        maintenance=MAINTENANCE_ACK,
    )
    assert not result["replayed"]
    assert await configuration(owned_demo.engine) == before
    async with AsyncSession(owned_demo.engine) as db:
        assert await db.get(AuditEvent, RECEIPT_ID) is not None
    assert (
        await apply_reset(
            owned_demo.engine,
            owned_demo.config,
            plan,
            confirmation=plan.confirmation,
            maintenance=MAINTENANCE_ACK,
        )
    )["replayed"]
    assert (await load_scenarios(owned_demo.engine, owned_demo.config.seed.target))["replayed"]


async def test_routing_edit_invalidates_preview_and_initializer_never_overwrites_it(owned_demo):
    plan = await preview_reset(owned_demo.engine, owned_demo.config)
    async with AsyncSession(owned_demo.engine) as db, db.begin():
        scope = await db.scalar(select(StaffScope).limit(1))
        assert scope is not None
        scope.is_active = False
    changed = await configuration(owned_demo.engine)
    with pytest.raises(SeedError, match="state changed"):
        await apply_reset(
            owned_demo.engine,
            owned_demo.config,
            plan,
            confirmation=plan.confirmation,
            maintenance=MAINTENANCE_ACK,
        )
    assert await configuration(owned_demo.engine) == changed
    async with AsyncSession(owned_demo.engine) as db:
        with pytest.raises(SeedError, match="Conflict"):
            async with db.begin():
                await initialize_routing(db, load_routing_manifest())
    assert await configuration(owned_demo.engine) == changed


async def test_authored_thesis_and_career_have_independent_unit_and_specialty_boundaries(
    owned_demo,
):
    manifest = load_routing_manifest()
    cs = next(s for s in manifest.students if s.major_code == "CS")
    chemistry = next(s for s in manifest.students if s.major_code == "CHEMISTRY")
    wrong_major = next(s for s in manifest.students if s.major_code == "DS")
    async with AsyncSession(owned_demo.engine) as db:
        for purpose, eligible, other in [
            ("THESIS_RESEARCH", "lan.vo", "nam.dang"),
            ("CAREER_INTERNSHIP", "ha.le", "huy.pham"),
        ]:
            result = await require_eligible(
                db,
                student_id=seed_id("users", cs.email),
                staff_id=seed_id("users", eligible + "@demo.example.invalid"),
                purpose_id=seed_id("purposes", purpose),
            )
            assert result["major_name"] == "Khoa học máy tính"
            for student, staff in [(cs, other), (chemistry, eligible), (wrong_major, eligible)]:
                with pytest.raises(Exception) as caught:
                    await require_eligible(
                        db,
                        student_id=seed_id("users", student.email),
                        staff_id=seed_id("users", staff + "@demo.example.invalid"),
                        purpose_id=seed_id("purposes", purpose),
                    )
                assert getattr(caught.value, "code", None) == "STAFF_NOT_ELIGIBLE"
