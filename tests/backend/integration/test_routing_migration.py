"""Real MySQL additive migration and explicit mapping reconciliation."""

from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.errors import AppError
from app.core.schema_lifecycle import migration_connection
from app.models import Faculty, Major, RoutingSetting, ServiceSetting, StudentAcademicProfile, User
from app.services.routing_backfill import BackfillPlan, MappingRow, backfill

pytestmark = pytest.mark.mysql
OLD = "20261127_1200_quota_acct_merge"
HEAD = "20261211_1200_faculty_routing"


async def revision(engine, direction, target):
    async with migration_connection(engine) as connection:

        def run(sync):
            config = Config("alembic.ini")
            config.attributes["connection"] = sync
            getattr(command, direction)(config, target)

        await connection.run_sync(run)


async def test_upgrade_from_develop_preserves_quota_soft_delete_and_missing_legacy(mysql_engine):
    await revision(mysql_engine, "downgrade", OLD)
    account_id = uuid4()
    async with mysql_engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO service_settings (id, timezone, start_step_minutes, "
                "booking_horizon_days, max_active_appointments, updated_at) "
                "VALUES (1, 'Asia/Ho_Chi_Minh', 15, 7, 7, UTC_TIMESTAMP(6))"
            )
        )
        await db.execute(
            text(
                "INSERT INTO users (id, email, name, role, password_hash, is_active, deleted_at, "
                "is_active_before_delete, updated_at) VALUES (:id, 'legacy@example.invalid', "
                "'Legacy', 'STUDENT', 'unused', 0, UTC_TIMESTAMP(6), 1, UTC_TIMESTAMP(6))"
            ),
            {"id": account_id.bytes},
        )
    await revision(mysql_engine, "upgrade", HEAD)
    await revision(mysql_engine, "upgrade", HEAD)
    factory = async_sessionmaker(mysql_engine)
    async with factory() as db:
        setting = await db.get(ServiceSetting, 1)
        assert setting is not None and setting.max_active_appointments == 7
        user = await db.get(User, account_id)
        assert user is not None
        assert user.deleted_at is not None and user.is_active_before_delete and not user.is_active
        assert user.faculty is None and user.major is None
        assert await db.get(StudentAcademicProfile, account_id) is None
        routing = await db.get(RoutingSetting, 1)
        assert routing is not None and routing.revision == 0


async def test_explicit_mapping_is_atomic_idempotent_and_refuses_stale_legacy(
    mysql_engine, policy_settings
):
    factory = async_sessionmaker(mysql_engine, expire_on_commit=False)
    fid, mid, uid, unknown = uuid4(), uuid4(), uuid4(), uuid4()
    async with factory.begin() as db:
        db.add_all(
            [
                ServiceSetting(),
                Faculty(id=fid, code="SCI", name="Science"),
                User(
                    id=uid,
                    email="mapped@example.invalid",
                    name="Mapped",
                    role="STUDENT",
                    password_hash="unused",
                    faculty="Reviewed Faculty",
                    major="Reviewed Major",
                ),
                User(
                    id=unknown,
                    email="null@example.invalid",
                    name="Unknown",
                    role="STUDENT",
                    password_hash="unused",
                ),
            ]
        )
        await db.flush()
        db.add(Major(id=mid, faculty_id=fid, code="CS", name="Computer Science"))
    plan = BackfillPlan(
        expected_revision=0,
        review_reference="fixture-reviewed",
        mappings=[
            MappingRow(
                user_id=uid,
                faculty_id=fid,
                major_id=mid,
                expected_faculty="Reviewed Faculty",
                expected_major="Reviewed Major",
            )
        ],
    )
    async with factory() as db:
        assert (await backfill(db, plan, settings=policy_settings, apply=False))["changes"] == 1
        assert await db.get(StudentAcademicProfile, uid) is None
        await db.rollback()
        assert (await backfill(db, plan, settings=policy_settings, apply=True))["revision"] == 1
        assert (await backfill(db, plan, settings=policy_settings, apply=True))["changes"] == 0
        wrong = plan.model_copy(
            update={"mappings": [plan.mappings[0].model_copy(update={"expected_major": "Guess"})]}
        )
        with pytest.raises(AppError, match="Reviewed mapping"):
            await backfill(db, wrong, settings=policy_settings, apply=True)
        assert await db.get(StudentAcademicProfile, unknown) is None
        mapped = await db.get(User, uid)
        assert mapped is not None and mapped.major == "Reviewed Major"
        await db.rollback()
    with pytest.raises(RuntimeError, match="routing configuration would be lost"):
        await revision(mysql_engine, "downgrade", OLD)
    async with factory() as db:
        assert await db.scalar(text("SELECT version_num FROM alembic_version")) == HEAD


async def test_database_rejects_major_from_another_faculty(mysql_engine):
    factory = async_sessionmaker(mysql_engine)
    one, two, major, user = uuid4(), uuid4(), uuid4(), uuid4()
    async with factory.begin() as db:
        db.add_all(
            [
                Faculty(id=one, code="ONE", name="One"),
                Faculty(id=two, code="TWO", name="Two"),
                User(
                    id=user,
                    email="fk@example.invalid",
                    name="FK",
                    role="STUDENT",
                    password_hash="unused",
                ),
            ]
        )
        await db.flush()
        db.add(Major(id=major, faculty_id=one, code="ONE-CS", name="CS"))
    async with factory() as db:
        db.add(StudentAcademicProfile(user_id=user, faculty_id=two, major_id=major))
        with pytest.raises(IntegrityError):
            await db.flush()
        await db.rollback()
        assert not (await db.scalars(select(StudentAcademicProfile))).all()
