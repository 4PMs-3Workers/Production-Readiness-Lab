"""Real MySQL additive migration and explicit mapping reconciliation."""

from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import event, func, select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.errors import AppError
from app.core.schema_lifecycle import migration_connection
from app.models import (
    Base,
    Faculty,
    Major,
    RoutingSetting,
    ServiceSetting,
    StudentAcademicProfile,
    User,
)
from app.services.routing_backfill import BackfillPlan, MappingRow, backfill, legacy_report

pytestmark = pytest.mark.mysql
OLD = "20261127_1200_quota_acct_merge"
HEAD = "20261224_1200_rooms"


async def revision(engine, direction, target):
    async with migration_connection(engine) as connection:

        def run(sync):
            config = Config("alembic.ini")
            config.attributes["connection"] = sync
            getattr(command, direction)(config, target)

        await connection.run_sync(run)


async def schema_shape(engine):
    async with engine.connect() as db:
        return {
            name: (await db.execute(text(f"SHOW CREATE TABLE `{name}`"))).one()[1]
            for name in [*Base.metadata.tables, "alembic_version"]
        }


async def test_upgrade_from_develop_preserves_quota_soft_delete_and_missing_legacy(mysql_engine):
    fresh = await schema_shape(mysql_engine)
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
    assert await schema_shape(mysql_engine) == fresh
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


async def test_routing_database_rejects_duplicate_keys_and_unlinked_scopes(mysql_engine):
    from app.models import Purpose, StaffFaculty, StaffPurpose, StaffScope

    factory = async_sessionmaker(mysql_engine)
    f1, f2, m1, student, staff, other, p1, p2 = [uuid4() for _ in range(8)]
    async with factory.begin() as db:
        db.add_all(
            [
                Faculty(id=f1, code="UNIQUE_F", name="One"),
                Faculty(id=f2, code="UNIQUE_OTHER", name="Two"),
                Purpose(id=p1, code="ONE", name="One", duration_minutes=30),
                Purpose(id=p2, code="TWO", name="Two", duration_minutes=30),
            ]
        )
        for index, (identifier, role) in enumerate(
            [(student, "STUDENT"), (staff, "STAFF"), (other, "STAFF")]
        ):
            db.add(
                User(
                    id=identifier,
                    email=f"constraint-{index}@example.invalid",
                    name="Constraint",
                    role=role,
                    password_hash="unused",
                )
            )
        await db.flush()
        db.add_all(
            [
                Major(id=m1, faculty_id=f1, code="UNIQUE_MAJOR", name="Major"),
                StaffFaculty(staff_id=staff, faculty_id=f1),
                StaffFaculty(staff_id=staff, faculty_id=f2),
                StaffPurpose(staff_id=staff, purpose_id=p1),
                StaffPurpose(staff_id=other, purpose_id=p1),
            ]
        )
        await db.flush()
        db.add_all(
            [
                StudentAcademicProfile(user_id=student, faculty_id=f1, major_id=m1),
                StaffScope(staff_id=staff, faculty_id=f1, major_id=m1, purpose_id=p1),
            ]
        )
    cases = [
        (Faculty(code="UNIQUE_F", name="Duplicate"), 1062),
        (Major(faculty_id=uuid4(), code="ORPHAN", name="Orphan"), 1452),
        (StudentAcademicProfile(user_id=student, faculty_id=f1, major_id=m1), 1062),
        (StaffFaculty(staff_id=staff, faculty_id=f1), 1062),
        (StaffScope(staff_id=staff, faculty_id=f1, major_id=m1, purpose_id=p1), 1062),
        (StaffScope(staff_id=staff, faculty_id=f2, major_id=m1, purpose_id=p1), 1452),
        (StaffScope(staff_id=other, faculty_id=f1, major_id=m1, purpose_id=p1), 1452),
        (StaffScope(staff_id=staff, faculty_id=f1, major_id=m1, purpose_id=p2), 1452),
    ]
    for row, expected in cases:
        async with factory() as db:
            db.add(row)
            with pytest.raises(IntegrityError) as caught:
                await db.flush()
            assert caught.value.orig is not None and caught.value.orig.args[0] == expected
            await db.rollback()
    async with factory() as db:
        assert await db.scalar(select(func.count()).select_from(StaffScope)) == 1


async def test_legacy_review_reports_null_unknown_and_ambiguous_without_guessing(mysql_engine):
    factory = async_sessionmaker(mysql_engine)
    async with factory.begin() as db:
        for index, values in enumerate(
            [(None, None), ("Unknown", "Unknown"), ("Shared", "Shared"), ("Unique", "Unique")]
        ):
            db.add(
                User(
                    email=f"review-{index}@example.invalid",
                    name="Review",
                    role="STUDENT",
                    password_hash="unused",
                    faculty=values[0],
                    major=values[1],
                )
            )
        for index, name in enumerate(["Shared", "Shared", "Unique"]):
            faculty = Faculty(id=uuid4(), code=f"F{index}", name=name)
            db.add(faculty)
            await db.flush()
            db.add(Major(faculty_id=faculty.id, code=f"M{index}", name=name))
    async with factory() as db:
        assert await legacy_report(db) == {
            "unmapped": 4,
            "missing_legacy": 1,
            "unmatched_legacy": 1,
            "ambiguous_legacy": 1,
            "unique_text_match_unreviewed": 1,
        }
        assert not (await db.scalars(select(StudentAcademicProfile))).all()


async def test_interrupted_mysql_ddl_keeps_merge_stamp_and_refuses_blind_resume(mysql_engine):
    await revision(mysql_engine, "downgrade", OLD)
    async with mysql_engine.begin() as db:
        await db.execute(
            text(
                "INSERT INTO service_settings (id, max_active_appointments, updated_at) "
                "VALUES (1, 7, UTC_TIMESTAMP(6))"
            )
        )

    def interrupt(conn, cursor, statement, parameters, context, executemany):
        if "CREATE TABLE staff_scopes" in statement:
            raise RuntimeError("Injected routing DDL interruption")

    event.listen(mysql_engine.sync_engine, "before_cursor_execute", interrupt)
    try:
        with pytest.raises(RuntimeError, match="DDL interruption"):
            await revision(mysql_engine, "upgrade", HEAD)
    finally:
        event.remove(mysql_engine.sync_engine, "before_cursor_execute", interrupt)
    async with mysql_engine.connect() as db:
        assert await db.scalar(text("SELECT version_num FROM alembic_version")) == OLD
        assert (
            await db.scalar(
                text("SELECT max_active_appointments FROM service_settings WHERE id = 1")
            )
            == 7
        )
    # MySQL DDL is not transactional: the documented recovery restores the owned
    # backup/inspects partial DDL. An automatic retry cannot adopt partial tables.
    with pytest.raises(SQLAlchemyError):
        await revision(mysql_engine, "upgrade", HEAD)


async def test_cleared_configuration_does_not_allow_losing_routing_revision(mysql_engine):
    async with mysql_engine.begin() as db:
        await db.execute(text("UPDATE routing_settings SET revision=1 WHERE id=1"))
    with pytest.raises(RuntimeError, match="routing revision history"):
        await revision(mysql_engine, "downgrade", OLD)
    async with mysql_engine.connect() as db:
        assert await db.scalar(text("SELECT version_num FROM alembic_version")) == HEAD


async def test_backfill_failure_rolls_back_entire_batch_and_resume_is_idempotent(
    mysql_engine, policy_settings
):
    from app.models import AuditEvent

    factory = async_sessionmaker(mysql_engine, expire_on_commit=False)
    faculty, major, identifiers = uuid4(), uuid4(), [uuid4(), uuid4()]
    async with factory.begin() as db:
        db.add_all(
            [
                ServiceSetting(max_active_appointments=7),
                Faculty(id=faculty, code="BATCH", name="Reviewed Faculty"),
            ]
        )
        for index, identifier in enumerate(identifiers):
            db.add(
                User(
                    id=identifier,
                    name="Batch",
                    email=f"batch-{index}@example.invalid",
                    role="STUDENT",
                    password_hash="unused",
                    faculty="Reviewed Faculty",
                    major="Reviewed Major",
                )
            )
        await db.flush()
        db.add(Major(id=major, faculty_id=faculty, code="BATCH_MAJOR", name="Reviewed Major"))
    plan = BackfillPlan(
        expected_revision=0,
        review_reference="reviewed-two-user-batch",
        mappings=[
            MappingRow(
                user_id=identifier,
                faculty_id=faculty,
                major_id=major,
                expected_faculty="Reviewed Faculty",
                expected_major="Reviewed Major",
            )
            for identifier in identifiers
        ],
    )

    def fail_audit(conn, cursor, statement, parameters, context, executemany):
        if statement.startswith("INSERT INTO audit_events"):
            raise SQLAlchemyError("Injected routing audit failure")

    event.listen(mysql_engine.sync_engine, "before_cursor_execute", fail_audit)
    try:
        async with factory() as db:
            with pytest.raises(AppError) as caught:
                await backfill(db, plan, settings=policy_settings, apply=True)
            assert caught.value.status_code == 503
    finally:
        event.remove(mysql_engine.sync_engine, "before_cursor_execute", fail_audit)
    async with factory() as db:
        assert not (await db.scalars(select(StudentAcademicProfile))).all()
        assert not (await db.scalars(select(AuditEvent))).all()
        version = await db.get(RoutingSetting, 1)
        quota = await db.get(ServiceSetting, 1)
        assert version is not None and version.revision == 0
        assert quota is not None and quota.max_active_appointments == 7
    async with factory() as db:
        assert (await backfill(db, plan, settings=policy_settings, apply=True))["changes"] == 2
        assert (await backfill(db, plan, settings=policy_settings, apply=True))["changes"] == 0
        assert (await backfill(db, plan, settings=policy_settings, apply=False))["revision"] == 1
        assert await db.scalar(select(func.count()).select_from(AuditEvent)) == 1


async def test_rollout_accepts_actual_pre_room_catalogs(mysql_engine):
    from tools.deploy.rollout_schema import SchemaSnapshot, require_schema
    from tools.deploy.rollout_state import RolloutError

    for target in ("20261212_1200_support", "20261211_1200_faculty_routing", OLD):
        await revision(mysql_engine, "downgrade", target)
        async with mysql_engine.connect() as db:
            tables: dict[str, list[str]] = {}
            for table, column in await db.execute(
                text(
                    "SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS "
                    "WHERE TABLE_SCHEMA=DATABASE()"
                )
            ):
                tables.setdefault(table, []).append(column)
            actual = await db.scalar(text("SELECT version_num FROM alembic_version"))
        assert actual == target and "rooms" not in tables
        snapshot = SchemaSnapshot(
            tables=tables, revisions=[actual], unsupported_objects=0, nontransactional_tables=0
        )
        assert require_schema(snapshot, [target]) == "current"
        with pytest.raises(RolloutError, match="schema-incompatible"):
            require_schema(snapshot, [HEAD])
    await revision(mysql_engine, "upgrade", HEAD)
