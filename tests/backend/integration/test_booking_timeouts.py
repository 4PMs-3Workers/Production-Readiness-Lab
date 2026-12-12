"""Configured booking budgets cancel MySQL work and leave recoverable transactions."""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import event, func, select, text
from sqlalchemy.orm import Session
from sqlalchemy.util import await_only

from app.api.errors import AppError
from app.domain.auth import AuthContext
from app.models import Appointment, AuditEvent, Notification, ServiceSetting
from app.repositories import users
from app.schemas.appointments import AppointmentCreateRequest
from app.services import booking


def _request(env, starts_at):
    return AppointmentCreateRequest(
        purpose_id=env.purpose_id, staff_id=env.staff_id, starts_at=starts_at
    )


async def _create(db, env, payload, settings, *, key="timeout-key", request_budget=3.0):
    return await booking.create_appointment(
        db,
        payload,
        context=AuthContext(
            session_id=uuid4(),
            user_id=env.student_id,
            email="student@example.invalid",
            name="Test Student",
            role="STUDENT",
            expires_at=datetime.now(UTC) + timedelta(hours=1),
        ),
        idempotency_key=key,
        request_id="booking-timeout-test",
        settings=settings,
        deadline=asyncio.get_running_loop().time() + request_budget,
    )


async def _assert_bundle_counts(factory, expected):
    async with factory() as db:
        counts = tuple(
            [
                await db.scalar(select(func.count()).select_from(model))
                for model in (Appointment, AuditEvent, Notification)
            ]
        )
    assert counts == expected


async def _assert_booking_locks_released(env):
    # Check before closing the timed-out session, so session teardown cannot hide a leak.
    async with asyncio.timeout(2):
        async with env.factory.begin() as fresh:
            assert await fresh.get(ServiceSetting, 1, with_for_update=True) is not None
            for account_id in sorted((env.student_id, env.staff_id), key=lambda value: value.bytes):
                assert await users.lock_by_id(fresh, account_id) is not None


@pytest.mark.parametrize(
    ("stage", "limiter", "setup_delay"),
    [
        ("committed-key", "query", 0),
        ("duplicate-winner", "query", 0),
        pytest.param("duplicate-winner", "query", 0.75, id="duplicate-winner-query-slow-setup"),
        ("eligibility", "query", 0),
        pytest.param("eligibility", "query", 0.75, id="eligibility-query-slow-setup"),
        ("flush", "query", 0),
        pytest.param("flush", "query", 0.75, id="flush-query-slow-setup"),
        ("committed-key", "request", 0),
        ("eligibility", "request", 0),
        pytest.param("eligibility", "request", 0.75, id="eligibility-request-slow-setup"),
    ],
)
async def test_query_budget_cancels_database_work_and_cleans_transaction(
    booking_env, auth_settings, monkeypatch, stage, limiter, setup_delay
):
    env, _, starts_at = booking_env
    payload = _request(env, starts_at)
    target_budget = 0.25
    replay = stage in {"committed-key", "duplicate-winner"}
    setup_settings = auth_settings.model_copy(
        update={"db_query_timeout_seconds": 10.0, "db_lock_timeout_seconds": 5.0}
    )
    # Force escaped exception repr, as binary UUID values can do with random fixtures.
    key = 'timeout-"quoted"-key' if stage == "duplicate-winner" else "timeout-key"
    if replay:
        async with env.factory() as seed:
            receipt, _ = await _create(
                seed, env, payload, setup_settings, key=key, request_budget=15.0
            )
            if stage == "duplicate-winner":
                async with seed.begin():
                    row = await seed.get(Appointment, receipt.id)
                    assert row is not None
                    row.status = "CANCELLED"
                    row.cancelled_at = await users.utc_now(seed)
    settings = auth_settings.model_copy(
        update={
            "db_query_timeout_seconds": target_budget if limiter == "query" else 30.0,
            "db_lock_timeout_seconds": 5.0,
        }
    )
    reads = 0
    request_budget = target_budget if limiter == "request" else 30.0
    if stage == "duplicate-winner":
        # Reaching the winner read requires a complete write/unique-error cycle.
        # Lock, write and request budgets must not expire before that target read.
        # Only the winner lookup under test retains the target query budget.
        read_settings = settings
        settings = settings.model_copy(
            update={"db_query_timeout_seconds": 10.0, "db_lock_timeout_seconds": 5.0}
        )
        request_budget = 30.0
        original_read = booking._read_committed_key

        async def read_with_short_budget(db, **kwargs):
            # The first lookup is setup; only the post-duplicate winner read is timed.
            kwargs["settings"] = read_settings if reads >= 2 else settings
            return await original_read(db, **kwargs)

        monkeypatch.setattr(booking, "_read_committed_key", read_with_short_budget)
    entered = asyncio.Event()
    completed = asyncio.Event()
    setup_completed = asyncio.Event()
    active_query_scopes: list[tuple[float, asyncio.Timeout]] = []
    active_request_scopes: list[tuple[float, asyncio.Timeout]] = []
    supplied_deadlines: list[float] = []
    expired_target: list[asyncio.Timeout] = []

    @asynccontextmanager
    async def tracked_query_timeout(seconds: float) -> AsyncIterator[asyncio.Timeout]:
        # Isolate fault injection from untimed setup on a contended CI runner.
        # Keep the production-requested duration and require the actual query
        # scope to own cancellation once the intended SQL boundary is reached.
        async with asyncio.timeout(max(seconds, 15.0)) as scope:
            active_query_scopes.append((seconds, scope))
            try:
                yield scope
            finally:
                active_query_scopes.pop()

    @asynccontextmanager
    async def tracked_request_timeout(deadline: float) -> AsyncIterator[asyncio.Timeout]:
        assert supplied_deadlines and deadline == supplied_deadlines[-1]
        async with asyncio.timeout_at(asyncio.get_running_loop().time() + 15) as scope:
            active_request_scopes.append((deadline, scope))
            try:
                yield scope
            finally:
                active_request_scopes.pop()

    original_create = booking.create_appointment

    async def capture_deadline(*args, **kwargs):
        supplied_deadlines.append(kwargs["deadline"])
        return await original_create(*args, **kwargs)

    test_clock = SimpleNamespace(**vars(asyncio))
    test_clock.timeout = tracked_query_timeout
    test_clock.timeout_at = tracked_request_timeout
    monkeypatch.setattr(booking, "asyncio", test_clock)
    monkeypatch.setattr(booking, "create_appointment", capture_deadline)

    if setup_delay:
        original_lock = booking.appointments.lock_service_settings

        async def delayed_setup(db):
            await asyncio.sleep(setup_delay)
            setting = await original_lock(db)
            setup_completed.set()
            return setting

        monkeypatch.setattr(booking.appointments, "lock_service_settings", delayed_setup)

    async def slow_query(db):
        entered.set()
        if limiter == "query":
            candidates = [
                scope for seconds, scope in active_query_scopes if seconds == target_budget
            ]
        else:
            candidates = [scope for _, scope in active_request_scopes]
        assert len(candidates) == 1, "The selected production timeout must cover the injected SQL"
        scope = candidates[0]
        expired_target.append(scope)
        scope.reschedule(asyncio.get_running_loop().time() + target_budget)
        await db.execute(text("SELECT SLEEP(0.8)"))
        completed.set()

    if replay:
        original_lookup = booking.appointments.find_creation_request

        async def slow_lookup(db, **kwargs):
            nonlocal reads
            reads += 1
            if stage == "duplicate-winner" and reads <= 2:
                # Model a committed winner becoming visible only after the named unique error.
                if reads == 1 and setup_delay:
                    await asyncio.sleep(setup_delay)
                return None
            await slow_query(db)
            return await original_lookup(db, **kwargs)

        monkeypatch.setattr(booking.appointments, "find_creation_request", slow_lookup)
    elif stage == "eligibility":
        original_purpose = booking.catalog.find_active_purpose

        async def slow_eligibility(db, purpose_id):
            await slow_query(db)
            return await original_purpose(db, purpose_id)

        monkeypatch.setattr(booking.catalog, "find_active_purpose", slow_eligibility)

    async with env.factory() as db:
        if stage == "flush":
            original_flush = db.flush

            async def slow_flush(*args, **kwargs):
                await original_flush(*args, **kwargs)
                await slow_query(db)

            monkeypatch.setattr(db, "flush", slow_flush)
        with pytest.raises(AppError) as caught:
            await asyncio.wait_for(
                _create(
                    db,
                    env,
                    payload,
                    settings,
                    key=key,
                    request_budget=request_budget,
                ),
                timeout=15.0,
            )
        assert (caught.value.status_code, caught.value.code) == (503, "SERVICE_UNAVAILABLE")
        if setup_delay:
            assert setup_completed.is_set()
        assert entered.is_set(), (reads, repr(caught.value.__context__))
        assert len(expired_target) == 1 and expired_target[0].expired()
        assert len(supplied_deadlines) == 1
        if stage == "duplicate-winner":
            assert reads == 3
        assert not completed.is_set()
        assert not db.in_transaction()
        await _assert_booking_locks_released(env)
        await _assert_bundle_counts(env.factory, (1, 1, 2) if replay else (0, 0, 0))


@pytest.mark.parametrize("blocked_row", ["settings", "first-account", "second-account"])
async def test_configured_lock_budget_aborts_before_mysql_server_timeout(
    booking_env, auth_settings, blocked_row
):
    env, _, starts_at = booking_env
    payload = _request(env, starts_at)
    settings = auth_settings.model_copy(
        update={"db_query_timeout_seconds": 2.0, "db_lock_timeout_seconds": 0.1}
    )
    account_ids = sorted((env.student_id, env.staff_id), key=lambda value: value.bytes)
    acquired = asyncio.Event()
    release = asyncio.Event()

    async def hold_lock():
        async with env.factory.begin() as holder:
            if blocked_row == "settings":
                await holder.get(ServiceSetting, 1, with_for_update=True)
            else:
                index = 0 if blocked_row == "first-account" else 1
                await users.lock_by_id(holder, account_ids[index])
            acquired.set()
            await release.wait()

    async def release_later():
        await asyncio.sleep(0.8)
        release.set()

    holder_task = asyncio.create_task(hold_lock())
    release_task = None
    try:
        await asyncio.wait_for(acquired.wait(), timeout=5)
        release_task = asyncio.create_task(release_later())
        async with env.factory() as db:
            with pytest.raises(AppError) as caught:
                await _create(db, env, payload, settings)
            assert (caught.value.status_code, caught.value.code) == (503, "SERVICE_UNAVAILABLE")
            assert not db.in_transaction()
            await _assert_bundle_counts(env.factory, (0, 0, 0))
    finally:
        release.set()
        if release_task is not None:
            release_task.cancel()
            await asyncio.gather(release_task, return_exceptions=True)
        await holder_task

    await _assert_booking_locks_released(env)
    async with env.factory() as fresh:
        _, replayed = await _create(fresh, env, payload, auth_settings)
    assert replayed is False
    await _assert_bundle_counts(env.factory, (1, 1, 2))


@pytest.mark.parametrize("server_committed", [False, True], ids=["before-commit", "after-commit"])
@pytest.mark.parametrize("setup_delay", [0, 0.75], ids=["normal-setup", "slow-setup"])
async def test_query_timeout_during_commit_invalidates_without_retrying_writes(
    booking_env, auth_settings, monkeypatch, server_committed, setup_delay
):
    env, _, starts_at = booking_env
    payload = _request(env, starts_at)
    # Allow bounded SQL setup headroom, then arm the configured query scope at
    # COMMIT. Keep develop's indefinite fault and independent outer watchdog so
    # this cannot pass merely because a fixed sleep or request deadline elapsed.
    settings = auth_settings.model_copy(
        update={"db_query_timeout_seconds": 0.25, "db_lock_timeout_seconds": 5.0}
    )
    dialect = env.factory.kw["bind"].sync_engine.dialect
    original_commit = dialect.do_commit
    targets = set()
    entered = asyncio.Event()
    setup_completed = asyncio.Event()
    pause_completed = asyncio.Event()
    write_commits = 0
    active_query_scopes: list[tuple[float, asyncio.Timeout]] = []
    expired_target: list[asyncio.Timeout] = []

    @asynccontextmanager
    async def tracked_query_timeout(seconds: float) -> AsyncIterator[asyncio.Timeout]:
        # The configured attempt budget also covers SQL setup. Give setup bounded
        # headroom, then arm that same production scope at the COMMIT fault.
        async with asyncio.timeout(max(seconds, 15.0)) as scope:
            active_query_scopes.append((seconds, scope))
            try:
                yield scope
            finally:
                active_query_scopes.pop()

    test_clock = SimpleNamespace(**vars(asyncio))
    test_clock.timeout = tracked_query_timeout
    monkeypatch.setattr(booking, "asyncio", test_clock)
    original_lock = booking.appointments.lock_service_settings

    async def delayed_setup(db):
        await asyncio.sleep(setup_delay)
        setup_completed.set()
        return await original_lock(db)

    def mark_write_connection(session, _flush_context):
        # Observe the actual INSERT while the row is still staged. A commit-free
        # primitive can release its ORM row after flush, and identity_map is weak.
        if any(isinstance(row, Appointment) for row in session.new):
            targets.add(id(session.connection().connection.dbapi_connection))

    def pause_commit(connection):
        nonlocal write_commits
        raw = getattr(connection, "dbapi_connection", connection)
        if id(raw) not in targets:
            return original_commit(connection)
        write_commits += 1
        entered.set()
        candidates = [
            scope
            for seconds, scope in active_query_scopes
            if seconds == settings.db_query_timeout_seconds
        ]
        assert len(candidates) == 1, "The production query timeout must enclose COMMIT"
        scope = candidates[0]
        if server_committed:
            original_commit(connection)
        expired_target.append(scope)
        scope.reschedule(asyncio.get_running_loop().time() + settings.db_query_timeout_seconds)
        await_only(asyncio.Event().wait())
        pause_completed.set()
        if not server_committed:
            original_commit(connection)

    event.listen(Session, "after_flush", mark_write_connection)
    try:
        with monkeypatch.context() as patch:
            patch.setattr(booking.appointments, "lock_service_settings", delayed_setup)
            patch.setattr(dialect, "do_commit", pause_commit)
            async with env.factory() as db:
                invalidations = 0
                original_invalidate = db.invalidate

                async def invalidate():
                    nonlocal invalidations
                    invalidations += 1
                    await original_invalidate()

                patch.setattr(db, "invalidate", invalidate)
                with pytest.raises(AppError) as caught:
                    await asyncio.wait_for(
                        _create(db, env, payload, settings, request_budget=30.0), timeout=15.0
                    )
                assert (caught.value.status_code, caught.value.code) == (503, "SERVICE_UNAVAILABLE")
                assert setup_completed.is_set()
                assert entered.is_set()
                assert len(expired_target) == 1 and expired_target[0].expired()
                assert not pause_completed.is_set()
                assert write_commits == 1
                assert invalidations == 1
                assert not db.in_transaction()
                await _assert_booking_locks_released(env)
    finally:
        event.remove(Session, "after_flush", mark_write_connection)

    await _assert_bundle_counts(env.factory, (1, 1, 2) if server_committed else (0, 0, 0))
    async with env.factory() as fresh:
        _, replayed = await _create(fresh, env, payload, auth_settings)
    assert replayed is server_committed
    await _assert_bundle_counts(env.factory, (1, 1, 2))
