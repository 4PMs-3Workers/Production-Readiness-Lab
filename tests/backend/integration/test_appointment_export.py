"""VT-071 decision rules, real MySQL boundary and source replay workflow."""

import asyncio
import csv
import io
from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx
import pytest
from sqlalchemy import event, func, select
from tests.backend.integration.test_appointments_api import (
    ORIGIN,
    assert_private,
    install_overrides,
    student_context,
)
from tests.backend.integration.test_booking_context import sign_in

from app.factory import create_app
from app.models import Appointment, Purpose, User
from app.schemas.appointments import AppointmentListQuery

PATH = "/api/v1/appointments/export"
COLUMNS = [
    "id",
    "purpose_code",
    "purpose_name",
    "staff_name",
    "starts_at",
    "ends_at",
    "duration_minutes",
    "status",
    "location",
]


def rows(response):
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["content-disposition"] == 'attachment; filename="appointments.csv"'
    assert_private(response)
    reader = csv.DictReader(io.StringIO(response.text))
    assert reader.fieldnames == COLUMNS
    return list(reader)


@pytest.mark.parametrize("role,status", [(None, 401), ("STAFF", 403), ("ADMIN", 403)])
async def test_export_denies_missing_session_and_wrong_role(auth_settings, role, status):
    """TC02/03/04: API dependency harness; does not prove session DB contract."""
    app = create_app(auth_settings)
    install_overrides(app, student_context(role) if role else None)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url=ORIGIN) as client:
        response = await client.get(PATH)
    assert response.status_code == status
    assert_private(response, error_class="input")
    assert "content-disposition" not in response.headers


@pytest.mark.parametrize(
    "query",
    [
        "student_id=00000000-0000-0000-0000-000000000001",
        "page=1",
        "page_size=20",
        "status=unknown",
        "status=UPCOMING&status=CANCELLED",
    ],
)
async def test_export_rejects_scope_and_invalid_query(auth_settings, query):
    """TC06/07: forbid owner injection, paging and collapsed duplicate keys."""
    app = create_app(auth_settings)
    install_overrides(app, student_context())
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url=ORIGIN) as client:
        response = await client.get(PATH + "?" + query)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert_private(response, error_class="input")


async def seed_history(env, count=3):
    """Use real persisted schema, public joins and internal secrets with distinct values."""
    start = datetime(2026, 10, 16, 1, tzinfo=UTC)
    async with env.factory.begin() as db:
        for index in range(count):
            cancelled = index % 2 == 1
            db.add(
                Appointment(
                    id=UUID(int=100 + index),
                    student_id=env.student_id,
                    staff_id=env.staff_id,
                    purpose_id=env.purpose_id,
                    duration_minutes=30,
                    starts_at=start + timedelta(days=index),
                    ends_at=start + timedelta(days=index, minutes=30),
                    status="CANCELLED" if cancelled else "UPCOMING",
                    cancelled_at=start if cancelled else None,
                    location='Phòng "A", tầng 2\nViệt Nam',
                    other_reason="NEVER_EXPORT_DESCRIPTION",
                    creation_request_key=f"private-key-{index}",
                    creation_request_hash=bytes(32),
                )
            )
        db.add(
            Appointment(
                id=UUID(int=99999),
                student_id=env.other_student_id,
                staff_id=env.staff_id,
                purpose_id=env.purpose_id,
                duration_minutes=30,
                starts_at=start,
                ends_at=start + timedelta(minutes=30),
                status="UPCOMING",
                location="FOREIGN_SECRET",
                creation_request_key="foreign-key",
                creation_request_hash=bytes(32),
            )
        )


async def test_export_real_login_scope_contract_and_inactive_catalog(availability_env):
    """TC01/05/11: real session, UUID/time adapters, owner SQL, joins and CSV parser."""
    env = availability_env
    await seed_history(env)
    async with env.factory.begin() as db:
        first = await db.get(Appointment, UUID(int=100))
        tied = await db.get(Appointment, UUID(int=101))
        tied.starts_at = first.starts_at
        tied.ends_at = first.ends_at
    async with env.factory.begin() as db:
        purpose = await db.get(Purpose, env.purpose_id)
        purpose.is_active = False
        purpose.name = "Tư vấn, học tập"
        staff = await db.get(User, env.staff_id)
        staff.is_active = False
    await sign_in(env)
    statements = []
    engine = env.factory.kw["bind"].sync_engine

    def capture_order(_connection, _cursor, statement, _parameters, _context, _many):
        if "appointments" in statement:
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture_order)
    try:
        response = await env.client.get(PATH)
    finally:
        event.remove(engine, "before_cursor_execute", capture_order)
    assert any(
        "ORDER BY appointments.starts_at DESC, appointments.id DESC" in statement
        for statement in statements
    )
    # Export must not fetch private detail/receipt fields it never serializes.
    assert all(
        column not in statement
        for statement in statements
        for column in (
            "appointments.other_reason",
            "appointments.creation_request_key",
            "appointments.creation_request_hash",
            "appointments.cancel_reason",
        )
    )
    exported = rows(response)
    async with env.factory() as db:
        expected = list(
            (
                await db.scalars(
                    select(Appointment.id)
                    .where(Appointment.student_id == env.student_id)
                    .order_by(Appointment.starts_at.desc(), Appointment.id.desc())
                )
            ).all()
        )
    assert [row["id"] for row in exported] == [str(value) for value in expected]
    assert [row["id"] for row in exported] == [str(UUID(int=i)) for i in (102, 101, 100)]
    assert exported[0]["starts_at"] == "2026-10-18T01:00:00Z"
    assert exported[0]["duration_minutes"] == "30"
    assert exported[0]["purpose_name"] == "Tư vấn, học tập"
    assert exported[0]["location"] == 'Phòng "A", tầng 2\nViệt Nam'
    for secret in [
        "FOREIGN_SECRET",
        "NEVER_EXPORT_DESCRIPTION",
        "private-key",
        "creation_request_hash",
    ]:
        assert secret not in response.text


async def test_export_status_filter_and_empty_history(availability_env):
    """TC08/09: header-only empty, then independent status oracle."""
    env = availability_env
    await sign_in(env)
    assert rows(await env.client.get(PATH)) == []
    await seed_history(env)
    exported = rows(await env.client.get(PATH + "?status=CANCELLED"))
    assert [row["id"] for row in exported] == [str(UUID(int=101))]
    assert all(row["status"] == "CANCELLED" for row in exported)


async def test_export_rejects_overflow_instead_of_truncation(availability_env):
    """TC10: real SQL row bound, both sides of boundary."""
    env = availability_env
    await seed_history(env, 1000)
    await sign_in(env)
    captured = []
    engine = env.factory.kw["bind"].sync_engine

    def capture(_connection, _cursor, statement, parameters, _context, _many):
        if "LIMIT" in statement and "appointments" in statement:
            captured.append((statement, parameters))

    event.listen(engine, "before_cursor_execute", capture)
    try:
        assert len(rows(await env.client.get(PATH))) == 1000
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    assert any(
        "ORDER BY appointments.starts_at DESC, appointments.id DESC" in statement
        and parameters[-1] == 1001
        for statement, parameters in captured
    )
    async with env.factory.begin() as db:
        sample = await db.get(Appointment, UUID(int=100))
        db.add(
            Appointment(
                student_id=env.student_id,
                staff_id=env.staff_id,
                purpose_id=env.purpose_id,
                duration_minutes=30,
                starts_at=sample.starts_at,
                ends_at=sample.ends_at,
                status="UPCOMING",
                creation_request_key="overflow",
                creation_request_hash=bytes(32),
            )
        )
    response = await env.client.get(PATH)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "EXPORT_TOO_LARGE"
    assert "content-disposition" not in response.headers
    assert_private(response, error_class="business")


async def test_mock_hides_real_database_contract_failure(availability_env, monkeypatch):
    """TC12: plausible row mock passes, actual invalid column fails as sanitized 503."""
    from app.repositories import appointments as repository

    env = availability_env
    await seed_history(env)
    await sign_in(env)
    assert len(rows(await env.client.get(PATH))) == 3
    async with env.factory() as db:
        good, _ = await repository.read_student_appointment_page(
            db,
            AppointmentListQuery(),
            student_id=env.student_id,
        )

    async def fake_rows(*args, **kwargs):
        return good

    with monkeypatch.context() as patch:
        patch.setattr(repository, "read_student_appointment_export", fake_rows)
        assert len(rows(await env.client.get(PATH))) == 3

    engine = env.factory.kw["bind"].sync_engine

    def invalid_column(conn, cursor, statement, parameters, context, executemany):
        if "appointments" in statement and "JOIN purposes" in statement:
            return (
                statement.replace("appointments.id", "appointments.vt071_missing_column"),
                parameters,
            )
        return statement, parameters

    event.listen(engine, "before_cursor_execute", invalid_column, retval=True)
    try:
        response = await env.client.get(PATH)
    finally:
        event.remove(engine, "before_cursor_execute", invalid_column)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "SERVICE_UNAVAILABLE"
    assert "vt071_missing_column" not in response.text
    assert "SELECT" not in response.text
    assert_private(response, error_class="service")
    # Rollback/connection cleanup: a new request after removing fault must work.
    assert len(rows(await env.client.get(PATH))) == 3


async def test_booking_replay_after_cancellation_exports_one_source_row(booking_env):
    """TC13: mutation oracle uses existing real booking replay guard, no fake GET guard."""
    env, _, starts_at = booking_env
    await sign_in(env)
    csrf = env.client.cookies.get("prl_csrf")
    payload = {
        "purpose_id": str(env.purpose_id),
        "staff_id": str(env.staff_id),
        "starts_at": starts_at.isoformat(),
    }
    headers = {"Origin": ORIGIN, "X-CSRF-Token": csrf, "Idempotency-Key": "vt071-source-retry"}
    first = await env.client.post("/api/v1/appointments", json=payload, headers=headers)
    assert first.status_code == 201, first.text
    appointment_id = first.json()["id"]
    cancelled = await env.client.post(
        f"/api/v1/appointments/{appointment_id}/cancel", json={}, headers=headers
    )
    assert cancelled.status_code == 200, cancelled.text
    replay = await env.client.post("/api/v1/appointments", json=payload, headers=headers)
    assert replay.status_code == 200, replay.text
    assert replay.json() == first.json()
    exported = rows(await env.client.get(PATH))
    assert [(row["id"], row["status"]) for row in exported] == [(appointment_id, "CANCELLED")]
    async with env.factory() as db:
        assert await db.scalar(select(func.count()).select_from(Appointment)) == 1


async def test_export_without_real_session_is_denied(availability_env):
    """TC14: no authentication override; verifies real missing-session path."""
    response = await availability_env.client.get(PATH)
    assert response.status_code == 401
    assert "content-disposition" not in response.headers
    assert_private(response, error_class="input")


@pytest.mark.parametrize("role", ["STAFF", "ADMIN"])
async def test_export_real_session_role_is_denied(availability_env, role):
    """Close the post-test review gap: real login/session, not a role-context stub."""
    env = availability_env
    async with env.factory.begin() as db:
        account = await db.get(User, env.student_id)
        account.role = role
    await sign_in(env)
    response = await env.client.get(PATH)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "FORBIDDEN_ROLE"
    assert "content-disposition" not in response.headers
    assert_private(response, error_class="input")


async def test_export_source_cardinality_after_retry(booking_env):
    """TC18: independent CSV/DB cardinality oracle, beyond the existing status oracle."""
    env, _, starts_at = booking_env
    await sign_in(env)
    csrf = env.client.cookies.get("prl_csrf")
    payload = {
        "purpose_id": str(env.purpose_id),
        "staff_id": str(env.staff_id),
        "starts_at": starts_at.isoformat(),
    }
    headers = {
        "Origin": ORIGIN,
        "X-CSRF-Token": csrf,
        "Idempotency-Key": "vt071-cardinality-retry",
    }
    first = await env.client.post("/api/v1/appointments", json=payload, headers=headers)
    assert first.status_code == 201, first.text
    cancelled = await env.client.post(
        f"/api/v1/appointments/{first.json()['id']}/cancel", json={}, headers=headers
    )
    assert cancelled.status_code == 200, cancelled.text
    retry = await env.client.post("/api/v1/appointments", json=payload, headers=headers)
    # TC13 separately requires 200 and the original receipt. This oracle permits a
    # create response so a deliberate guard+schema mutation reaches the CSV assertion.
    assert retry.status_code in {200, 201}, retry.text
    exported = rows(await env.client.get(PATH))
    assert len(exported) == 1, f"Expected one source row, got {len(exported)} CSV rows"
    assert exported[0]["id"] == first.json()["id"]
    async with env.factory() as db:
        assert await db.scalar(select(func.count()).select_from(Appointment)) == 1


async def test_export_releases_connection_before_mapping_and_rendering(
    availability_env, monkeypatch
):
    from app.schemas.appointments import AppointmentExportQuery
    from app.services import appointment_export

    env = availability_env
    await seed_history(env)
    original_map = appointment_export._list_items
    original_render = appointment_export._write_csv_row
    pool = env.factory.kw["bind"].sync_engine.pool
    checked_out = 0
    mapped = 0
    rendered = False

    def checkout(*args):
        nonlocal checked_out
        checked_out += 1

    def checkin(*args):
        nonlocal checked_out
        checked_out -= 1

    event.listen(pool, "checkout", checkout)
    event.listen(pool, "checkin", checkin)
    try:
        async with env.factory() as db:

            def map_after_release(batch):
                nonlocal mapped
                assert not db.in_transaction()
                assert checked_out == 0
                mapped += len(batch)
                return original_map(batch)

            def render_after_release(*args, **kwargs):
                nonlocal rendered
                assert not db.in_transaction()
                assert checked_out == 0
                rendered = True
                return original_render(*args, **kwargs)

            monkeypatch.setattr(appointment_export, "_list_items", map_after_release)
            monkeypatch.setattr(appointment_export, "_write_csv_row", render_after_release)
            content = await appointment_export.export_student_appointments(
                db,
                AppointmentExportQuery(),
                student_id=env.student_id,
                settings=env.app.state.settings,
            )
            assert checked_out == 0
        assert mapped == 3 and rendered
        assert [row["id"] for row in csv.DictReader(io.StringIO(content))] == [
            str(UUID(int=i)) for i in (102, 101, 100)
        ]
    finally:
        event.remove(pool, "checkout", checkout)
        event.remove(pool, "checkin", checkin)


async def test_cancelled_export_rolls_back_and_next_export_recovers(availability_env, monkeypatch):
    from app.repositories import appointments
    from app.schemas.appointments import AppointmentExportQuery
    from app.services import appointment_export

    env = availability_env
    await seed_history(env)
    original = appointments.read_student_appointment_export
    entered = asyncio.Event()

    async def block_after_read(*args, **kwargs):
        await original(*args, **kwargs)
        entered.set()
        await asyncio.Event().wait()

    async with env.factory() as db:
        with monkeypatch.context() as patch:
            patch.setattr(appointments, "read_student_appointment_export", block_after_read)
            task = asyncio.create_task(
                appointment_export.export_student_appointments(
                    db,
                    AppointmentExportQuery(),
                    student_id=env.student_id,
                    settings=env.app.state.settings,
                )
            )
            await asyncio.wait_for(entered.wait(), 2)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            assert not db.in_transaction()
        content = await appointment_export.export_student_appointments(
            db, AppointmentExportQuery(), student_id=env.student_id, settings=env.app.state.settings
        )
        assert len(list(csv.DictReader(io.StringIO(content)))) == 3
        assert not db.in_transaction()


async def test_export_cancellation_stops_buffered_processing_early(availability_env, monkeypatch):
    from app.schemas.appointments import AppointmentExportQuery
    from app.services import appointment_export

    env = availability_env
    await seed_history(env, 100)
    original_map = appointment_export._list_items
    mapped = 0

    async with env.factory() as db:

        def cancel_during_mapping(batch):
            nonlocal mapped
            mapped += len(batch)
            assert not db.in_transaction()
            if mapped == len(batch):
                task = asyncio.current_task()
                assert task is not None
                asyncio.get_running_loop().call_soon(task.cancel)
            return original_map(batch)

        with monkeypatch.context() as patch:
            patch.setattr(appointment_export, "_list_items", cancel_during_mapping)
            task = asyncio.create_task(
                appointment_export.export_student_appointments(
                    db,
                    AppointmentExportQuery(),
                    student_id=env.student_id,
                    settings=env.app.state.settings,
                )
            )
            with pytest.raises(asyncio.CancelledError):
                await task
            assert mapped < 100
            assert not db.in_transaction()
        content = await appointment_export.export_student_appointments(
            db, AppointmentExportQuery(), student_id=env.student_id, settings=env.app.state.settings
        )
        assert len(list(csv.DictReader(io.StringIO(content)))) == 100


@pytest.mark.parametrize("operation", ["pre_ping", "query", "rollback"])
async def test_export_timeout_returns_pooled_connection_and_recovers(
    availability_env, mysql_engine, monkeypatch, operation
):
    from sqlalchemy.pool import AsyncAdaptedQueuePool
    from sqlalchemy.util.concurrency import await_only
    from tools.deploy.release_manifest import SCHEMA

    from app.core.database import create_database_engine

    env = availability_env
    await seed_history(env)
    await sign_in(env)
    settings = env.app.state.settings.model_copy(
        update={
            "database_url": mysql_engine.url.render_as_string(hide_password=False),
            "accepted_schema_revisions_raw": SCHEMA,
        }
    )
    engine = create_database_engine(
        mysql_engine.url,
        pool_size=1,
        max_overflow=0,
        pool_timeout=0.75,
        connect_args={"connect_timeout": 1},
    )
    pool = engine.pool
    assert isinstance(pool, AsyncAdaptedQueuePool)
    app = create_app(settings, engine_factory=lambda *args, **kwargs: engine)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app),
            base_url=ORIGIN,
            cookies=dict(env.client.cookies),
        ) as client:
            assert len(rows(await client.get(PATH))) == 3
            assert pool.checkedout() == 0
            if operation == "pre_ping":
                original = engine.sync_engine.dialect.do_ping

                def slow_ping(connection):
                    await_only(asyncio.sleep(2))
                    return original(connection)

                with monkeypatch.context() as patch:
                    patch.setattr(engine.sync_engine.dialect, "do_ping", slow_ping)
                    response = await client.get(PATH)
            elif operation == "rollback":
                exported = False
                entered_rollback = []
                original_rollback = engine.sync_engine.dialect.do_rollback

                def mark_export(connection, cursor, statement, parameters, context, many):
                    nonlocal exported
                    if "appointments" in statement and "JOIN purposes" in statement:
                        exported = True

                def slow_rollback(connection):
                    if exported:
                        entered_rollback.append(True)
                        await_only(asyncio.sleep(2))
                    return original_rollback(connection)

                event.listen(engine.sync_engine, "before_cursor_execute", mark_export)
                try:
                    with monkeypatch.context() as patch:
                        patch.setattr(engine.sync_engine.dialect, "do_rollback", slow_rollback)
                        response = await client.get(PATH)
                    assert entered_rollback
                finally:
                    event.remove(engine.sync_engine, "before_cursor_execute", mark_export)
            else:

                def slow_export(connection, cursor, statement, parameters, context, many):
                    if "appointments" in statement and "JOIN purposes" in statement:
                        return "SELECT SLEEP(2)", ()
                    return statement, parameters

                event.listen(engine.sync_engine, "before_cursor_execute", slow_export, retval=True)
                try:
                    response = await client.get(PATH)
                finally:
                    event.remove(engine.sync_engine, "before_cursor_execute", slow_export)
            assert response.status_code == 503
            assert_private(response, error_class="service")
            assert "content-disposition" not in response.headers
            assert pool.checkedout() == 0
            assert len(rows(await client.get(PATH))) == 3
            assert pool.checkedout() == 0


@pytest.mark.parametrize("diagnostics", [False, True])
@pytest.mark.parametrize("stage", ["auth", "export"])
async def test_read_request_does_not_overtake_an_existing_pool_waiter(
    availability_env, mysql_engine, monkeypatch, stage, diagnostics
):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.core.database import create_database_engine
    from app.schemas.appointments import AppointmentExportQuery
    from app.services import appointment_export, auth

    if diagnostics:
        from tests.backend.integration.test_appointment_export_nfr03 import install_profiling

        install_profiling(monkeypatch)

    env = availability_env
    await seed_history(env)
    await sign_in(env)
    engine = create_database_engine(
        mysql_engine.url, pool_size=1, max_overflow=0, pool_timeout=0.75
    )
    factory = async_sessionmaker(engine, expire_on_commit=False)
    ready = asyncio.Event()
    checkouts = []
    track = False
    owner = asyncio.current_task()

    def checkout(*args):
        if track:
            checkouts.append("export" if asyncio.current_task() is owner else "waiter")

    async def waiting_request():
        async with factory() as db:
            ready.set()
            assert await db.scalar(text("SELECT 1")) == 1

    event.listen(engine.sync_engine.pool, "checkout", checkout)
    try:
        async with factory() as db:
            # Model the auth transaction, with another request already queued.
            assert await db.scalar(text("SELECT 1")) == 1
            waiter = asyncio.create_task(waiting_request())
            await ready.wait()
            track = True
            await db.rollback()
            if stage == "auth":
                context = await auth.authenticate(
                    db, env.client.cookies["prl_session"], settings=env.app.state.settings
                )
                assert context is not None and context.user_id == env.student_id
            else:
                content = await appointment_export.export_student_appointments(
                    db,
                    AppointmentExportQuery(),
                    student_id=env.student_id,
                    settings=env.app.state.settings,
                )
                assert len(list(csv.DictReader(io.StringIO(content)))) == 3
            await waiter
            assert checkouts == ["waiter", "export"]
    finally:
        event.remove(engine.sync_engine.pool, "checkout", checkout)
        await engine.dispose()


async def test_export_uses_one_read_rollback_and_reuses_session(
    availability_env, mysql_engine, monkeypatch
):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from sqlalchemy.pool import AsyncAdaptedQueuePool

    from app.core.database import create_database_engine
    from app.schemas.appointments import AppointmentExportQuery
    from app.services import appointment_export

    env = availability_env
    await seed_history(env)
    engine = create_database_engine(mysql_engine.url, pool_size=1, max_overflow=0)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    pool = engine.pool
    assert isinstance(pool, AsyncAdaptedQueuePool)
    try:
        async with engine.connect() as connection:
            assert await connection.scalar(text("SELECT 1")) == 1
        commands = []
        dialect = engine.sync_engine.dialect
        commit, rollback = dialect.do_commit, dialect.do_rollback

        def record_commit(connection):
            commands.append("commit")
            return commit(connection)

        def record_rollback(connection):
            commands.append("rollback")
            return rollback(connection)

        with monkeypatch.context() as patch:
            patch.setattr(dialect, "do_commit", record_commit)
            patch.setattr(dialect, "do_rollback", record_rollback)
            async with factory() as db:
                content = await appointment_export.export_student_appointments(
                    db,
                    AppointmentExportQuery(),
                    student_id=env.student_id,
                    settings=env.app.state.settings,
                )
                assert len(list(csv.DictReader(io.StringIO(content)))) == 3
                assert not db.in_transaction() and pool.checkedout() == 0
                assert commands == ["rollback"]
                assert await db.scalar(text("SELECT 1")) == 1
        assert pool.checkedout() == 0
    finally:
        await engine.dispose()


@pytest.mark.parametrize("join_mode", ["conditional_savepoint", "create_savepoint"])
async def test_export_preserves_caller_connection(availability_env, mysql_engine, join_mode):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.schemas.appointments import AppointmentExportQuery
    from app.services import appointment_export

    env = availability_env
    await seed_history(env)
    async with mysql_engine.connect() as connection:
        outer = await connection.begin()
        factory = async_sessionmaker(
            connection, expire_on_commit=False, join_transaction_mode=join_mode
        )
        try:
            async with factory() as db:
                content = await appointment_export.export_student_appointments(
                    db,
                    AppointmentExportQuery(),
                    student_id=env.student_id,
                    settings=env.app.state.settings,
                )
                assert len(list(csv.DictReader(io.StringIO(content)))) == 3
            assert not connection.closed
            assert await connection.scalar(text("SELECT 1")) == 1
        finally:
            if outer.is_active:
                await outer.rollback()


async def test_export_services_pending_io_before_writing_the_next_row(
    availability_env, monkeypatch
):
    from app.schemas.appointments import AppointmentExportQuery
    from app.services import appointment_export

    env = availability_env
    await seed_history(env, 100)
    original_write = appointment_export._write_csv_row
    trace = []

    def write_with_ready_io(*args):
        if not trace:
            asyncio.get_running_loop().call_soon(trace.append, "io")
        trace.append("write")
        return original_write(*args)

    monkeypatch.setattr(appointment_export, "_write_csv_row", write_with_ready_io)
    async with env.factory() as db:
        content = await appointment_export.export_student_appointments(
            db,
            AppointmentExportQuery(),
            student_id=env.student_id,
            settings=env.app.state.settings,
        )
        assert not db.in_transaction()
    assert len(list(csv.DictReader(io.StringIO(content)))) == 100
    assert trace[:3] == ["write", "io", "write"]
