"""Opt-in pool comparison; all profiling is test-only and changes no deadline.

Explicit session.connection() separates checkout from execute in the diagnostic
path. AsyncSession.execute buffers driver rows: its timing includes wire fetch;
Result.all timing below measures only extraction of those already-buffered rows.
"""

import asyncio
import ctypes
import hashlib
import json
import os
import platform
import subprocess
from collections import Counter
from contextlib import asynccontextmanager, nullcontext
from contextvars import ContextVar
from datetime import UTC, datetime
from functools import wraps
from importlib.metadata import version
from pathlib import Path
from time import perf_counter, process_time
from uuid import UUID

import httpx
import pytest
from dotenv import dotenv_values
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession, AsyncSessionTransaction
from sqlalchemy.pool import NullPool
from tests.backend.integration.nfr03_native import native_api
from tests.backend.integration.test_appointment_export import PATH, rows, seed_history
from tests.backend.integration.test_appointment_export_load_review import (
    SAMPLE,
    DiagnosticApp,
    exception_types_and_codes,
    instrument,
    p95,
)
from tests.backend.integration.test_appointments_api import ORIGIN
from tests.backend.integration.test_booking_context import sign_in
from tools.deploy.release_manifest import SCHEMA
from tools.load.export_probe import PHASES, burst_verdict, measure_pool, save_report

from app.core.catalog_http import PrivateApiHttpMiddleware
from app.core.config import Settings
from app.core.database import create_database_engine
from app.factory import create_app
from app.repositories import sessions, users
from app.services import appointment_export, auth

pytestmark = [
    pytest.mark.load,
    pytest.mark.skipif(os.getenv("BT3_RUN_LOAD") != "1", reason="BT3_RUN_LOAD=1 required"),
]
STAGE = ContextVar("vt071_pool_stage", default=None)

TIMINGS = ["connect_checkout", "execute_buffered", "fetch_buffered", "map", "rollback", "format"]


def timed(stage, original, *, request_stage: str | None = "export"):
    @wraps(original)
    async def measured(*args, **kwargs):
        record = SAMPLE.get()
        if record is None or STAGE.get() != request_stage:
            return await original(*args, **kwargs)
        started = perf_counter()
        try:
            return await original(*args, **kwargs)
        except BaseException as error:
            record.setdefault("operation_failures", []).append(
                {
                    "operation": stage,
                    "request_stage": request_stage,
                    "pool_queue_timeout": isinstance(error, PoolTimeoutError),
                    "chain": exception_types_and_codes(error),
                }
            )
            raise
        finally:
            key = stage + "_seconds"
            record[key] = record.get(key, 0) + perf_counter() - started

    return measured


def timed_sync(stage, original, *, request_stage="export"):
    @wraps(original)
    def measured(*args, **kwargs):
        record = SAMPLE.get()
        started = perf_counter()
        try:
            return original(*args, **kwargs)
        finally:
            if record is not None and STAGE.get() == request_stage:
                key = stage + "_seconds"
                record[key] = record.get(key, 0) + perf_counter() - started

    return measured


def install_profiling(monkeypatch):
    monkeypatch.setattr(
        PrivateApiHttpMiddleware,
        "_acquire_export_slot",
        timed(
            "export_admission", PrivateApiHttpMiddleware._acquire_export_slot, request_stage=None
        ),
    )
    original_execute = AsyncSession.execute
    original_connection = AsyncSession.connection

    async def connection(db, *args, **kwargs):
        record, label = SAMPLE.get(), STAGE.get()
        if record is None or label not in {"auth", "export"}:
            return await original_connection(db, *args, **kwargs)
        if not record.get(label + "_checkouts"):
            record.setdefault("_acquire_started", perf_counter())
        operation = "auth_connect_checkout" if label == "auth" else "connect_checkout"
        return await timed(operation, original_connection, request_stage=label)(db, *args, **kwargs)

    class BufferedResult:
        def __init__(self, result):
            self.result = result

        def all(self):
            return timed_sync("fetch_buffered", self.result.all)()

    async def execute(db, *args, **kwargs):
        record, label = SAMPLE.get(), STAGE.get()
        if record is None or label not in {"auth", "export"}:
            return await original_execute(db, *args, **kwargs)
        if not record.get(label + "_checkouts"):
            # Checkout stays at execution, after the service's hand-off checkpoint.
            await db.connection()
        operation = "auth_execute_buffered" if label == "auth" else "execute_buffered"
        result = await timed(operation, original_execute, request_stage=label)(db, *args, **kwargs)
        return BufferedResult(result) if label == "export" else result

    def staged(name, original):
        measured = instrument(name, original)

        @wraps(original)
        async def call(*args, **kwargs):
            token = STAGE.set(name)
            try:
                return await measured(*args, **kwargs)
            finally:
                STAGE.reset(token)

        return call

    monkeypatch.setattr(AsyncSession, "connection", connection)
    monkeypatch.setattr(AsyncSession, "execute", execute)
    monkeypatch.setattr(
        AsyncSessionTransaction, "rollback", timed("rollback", AsyncSessionTransaction.rollback)
    )
    for name, stage in [("_list_items", "map"), ("_write_csv_row", "format")]:
        monkeypatch.setattr(
            appointment_export, name, timed_sync(stage, getattr(appointment_export, name))
        )
    original_close = AsyncConnection.close

    async def close(connection, *args, **kwargs):
        label = STAGE.get()
        if label not in {"auth", "export"}:
            return await original_close(connection, *args, **kwargs)
        operation = "auth_exit" if label == "auth" else "rollback"
        return await timed(operation, original_close, request_stage=label)(
            connection, *args, **kwargs
        )

    monkeypatch.setattr(AsyncConnection, "close", close)
    monkeypatch.setattr(
        AsyncSession, "reset", timed("auth_reset", AsyncSession.reset, request_stage="auth")
    )
    monkeypatch.setattr(
        sessions,
        "find_with_user",
        timed("auth_lookup", sessions.find_with_user, request_stage="auth"),
    )
    monkeypatch.setattr(users, "utc_now", timed("auth_clock", users.utc_now, request_stage="auth"))
    monkeypatch.setattr(
        auth, "_context", timed_sync("auth_map", auth._context, request_stage="auth")
    )
    monkeypatch.setattr(auth, "authenticate", staged("auth", auth.authenticate))
    monkeypatch.setattr(
        appointment_export,
        "export_student_appointments",
        staged("export", appointment_export.export_student_appointments),
    )


def host_cpu_ticks():
    if os.name != "nt":
        return None
    idle, kernel, user = ctypes.c_uint64(), ctypes.c_uint64(), ctypes.c_uint64()
    if not ctypes.windll.kernel32.GetSystemTimes(
        ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user)
    ):
        return None
    return idle.value, kernel.value + user.value  # Windows kernel time includes idle.


OBSERVER_SECONDS = 2.0
OBSERVER_CONNECT_ARGS = {"connect_timeout": 1, "read_timeout": 1}
WATCHER_STOP_SECONDS = 1.0
CLEANUP_SECONDS = 2.0
LAG_INTERVAL_SECONDS = 0.01
MIN_LAG_WINDOW_SECONDS = 0.03


def select_lag_observations(observations, request_ended_at):
    in_window = [observation for observation in observations if observation[0] <= request_ended_at]
    if len(in_window) >= 2:
        return in_window
    tail = [observation for observation in observations if observation[0] > request_ended_at]
    return in_window + tail[: 2 - len(in_window)]


async def bounded(awaitable, seconds):
    task = asyncio.ensure_future(awaitable)
    try:
        done, _ = await asyncio.wait({task}, timeout=seconds)
        if not done:
            raise TimeoutError("NFR observer/cleanup deadline exceeded")
        return task.result()
    finally:
        if not task.done():
            task.cancel()
            await asyncio.wait({task}, timeout=WATCHER_STOP_SECONDS)

        def consume(completed):
            if not completed.cancelled():
                completed.exception()

        if task.done():
            consume(task)
        else:
            task.add_done_callback(consume)


@asynccontextmanager
async def observer_connection(monitor):
    connection = await bounded(monitor.connect(), OBSERVER_SECONDS)
    try:
        yield connection
    finally:
        await bounded(connection.close(), CLEANUP_SECONDS)


async def sample_lag(stop, lag, ready):
    started = perf_counter()
    ready.set()
    while not stop.is_set() or perf_counter() - started < MIN_LAG_WINDOW_SECONDS or len(lag) < 2:
        due_at = perf_counter() + LAG_INTERVAL_SECONDS
        await asyncio.sleep(LAG_INTERVAL_SECONDS)
        lag.append((due_at, max(0, perf_counter() - due_at)))
    return perf_counter() - started


async def mysql_snapshot(connection, schema):
    return await bounded(_mysql_snapshot(connection, schema), OBSERVER_SECONDS)


async def _mysql_snapshot(connection, schema):
    status = dict(
        (
            await connection.execute(
                text(
                    "SHOW GLOBAL STATUS WHERE Variable_name IN "
                    "('Threads_running','Threads_connected','Aborted_clients','Connections','Uptime')"
                )
            )
        ).all()
    )
    # Do not record INFO, user, host, SQL, tokens or exception messages.
    processes = (
        (
            await connection.execute(
                text(
                    "SELECT ID, DB, COMMAND, TIME, STATE FROM information_schema.PROCESSLIST "
                    "WHERE ID <> CONNECTION_ID()"
                )
            )
        )
        .mappings()
        .all()
    )
    return {
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "status": {key: int(value) for key, value in status.items()},
        "owned_schema_processes": [
            {key.lower(): row[key] for key in ("ID", "COMMAND", "TIME", "STATE")}
            for row in processes
            if row["DB"] == schema
        ],
    }


@pytest.mark.parametrize("pool_mode", ["production"])
async def test_export_nfr03(availability_env, mysql_engine, monkeypatch, pool_mode):
    env = availability_env
    await seed_history(env, 100)
    await sign_in(env)
    expected = {str(UUID(int=100 + i)) for i in range(100)}
    assert {row["id"] for row in rows(await env.client.get(PATH))} == expected
    assert len(expected) == 100
    settings = env.app.state.settings.model_copy(
        update={
            "database_url": mysql_engine.url.render_as_string(hide_password=False),
            "accepted_schema_revisions_raw": SCHEMA,
        }
    )
    assert (settings.db_pool_size, settings.db_max_overflow, settings.db_pool_timeout_seconds) == (
        5,
        5,
        0.5,
    )

    assert settings.export_max_concurrency is None

    profile = os.getenv("NFR03_PROFILE", "default")
    profiles = {
        "default": (5, 5),
        "retain10": (10, 0),
        "capacity20": (20, 0),
        "capacity40": (40, 0),
        "candidate40": (40, 0),
    }
    assert profile in profiles
    size, overflow = profiles[profile]
    queue_timeout = 0.75 if profile == "candidate40" else 0.5
    settings = settings.model_copy(
        update={
            "db_pool_size": size,
            "db_max_overflow": overflow,
            "db_pool_timeout_seconds": queue_timeout,
        }
    )

    if profile == "candidate40":
        overrides = dotenv_values("tools/deploy/profiles/nfr03-candidate.env.example")
        settings = Settings.model_validate({**settings.model_dump(by_alias=True), **overrides})
        size, overflow = settings.db_pool_size, settings.db_max_overflow

    def null_factory(url, *, connect_args, **_pool_options):
        return create_database_engine(url, connect_args=connect_args, poolclass=NullPool)

    application = (
        create_app(settings, engine_factory=null_factory)
        if pool_mode == "null"
        else create_app(settings)
    )
    monitor = create_database_engine(
        mysql_engine.url.set(database=None),
        poolclass=NullPool,
        connect_args=OBSERVER_CONNECT_ARGS,
    )
    native = os.getenv("NFR03_TRANSPORT", "asgi") == "http"
    diagnostic = not native and os.getenv("NFR03_DIAGNOSTICS", "1") == "1"
    if diagnostic:
        install_profiling(monkeypatch)
    report = {
        "protocol": "nfr03-export-v4",
        "diagnostics": diagnostic,
        "server_diagnostics": os.getenv("NFR03_SERVER_DIAGNOSTICS") == "1",
        "source_sha": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
        "source_dirty": bool(subprocess.check_output(["git", "status", "--porcelain"])),
        "python": platform.python_version(),
        "versions": {
            p: version(p) for p in ["SQLAlchemy", "asyncmy", "fastapi", "uvicorn", "pydantic"]
        },
        "timestamp_utc": datetime.now(UTC).isoformat(),
        "platform": platform.platform(),
        "logical_cpus": os.cpu_count(),
        "pool_mode": pool_mode,
        "profile": profile,
        "pool_size": size,
        "max_overflow": overflow,
        "pool_timeout_seconds": settings.db_pool_timeout_seconds,
        "export_max_concurrency": settings.export_max_concurrency,
        "connect_timeout_seconds": settings.db_connect_timeout_seconds,
        "query_timeout_seconds": settings.db_query_timeout_seconds,
        "lock_timeout_seconds": settings.db_lock_timeout_seconds,
        "request_timeout_seconds": settings.request_timeout_seconds,
        "api_workers": 1 if native else None,
        "concurrency": 80,
        "owned_rows": 100,
        "foreign_rows": 1,
        "transport": "ASGI plus real MySQL TCP; 80 clients share one real session",
        "measurement_limits": [
            "New diagnostic protocol, not the unchanged historical harness",
            "Checkout follows the service hand-off; execute includes buffered wire fetch",
            "Authentication co-selects DB UTC; a separate clock query remains near expiry",
            "Opt-in HTTP admission spends the ASGI-entry deadline before auth/DB budgets begin",
            "fetch_buffered is Result.all extraction, not network fetch",
            "Monitor samples before/during/after each burst on the same event loop",
            "Processlist omits the observer itself; no query text is recorded",
            "Host CPU is all-core interval average; process CPU seconds concern the harness only",
            "First burst follows migrations, seed, login and serial request; not empty-cache cold",
        ],
        "bursts": [],
        "external_timing_limits": (
            "Native stage timers absent unless server diagnostics enabled; "
            "no gateway/TLS or worker load"
        ),
    }
    if native:
        report["transport"] = (
            "loopback HTTP, separate Uvicorn process, real MySQL TCP; no gateway/TLS"
        )
    completed = False
    try:
        if native:
            async with native_api(settings) as target, observer_connection(monitor) as observer:
                await run_bursts(
                    application,
                    observer,
                    report,
                    settings,
                    pool_mode,
                    expected,
                    env,
                    mysql_engine,
                    target=target,
                )
        else:
            await run_asgi(
                application,
                monitor,
                report,
                settings,
                pool_mode,
                expected,
                env,
                mysql_engine,
                diagnostic,
            )
        completed = True
    except TimeoutError:
        report.setdefault("failure_stage", "observer")
        raise
    except SQLAlchemyError:
        report.setdefault("failure_stage", "observer")
        raise
    finally:
        await finish_report(monitor, report, completed)
    assert report["passed"], "NFR-03 gate failed; evidence retained"


async def run_asgi(
    application, monitor, report, settings, pool_mode, expected, env, mysql_engine, diagnostic
):
    async with (
        application.router.lifespan_context(application),
        observer_connection(monitor) as observer,
    ):
        profiling = (
            measure_pool(application.state.engine, SAMPLE, STAGE) if diagnostic else nullcontext({})
        )
        with profiling as pool_metrics:
            report["pool_metrics"] = pool_metrics
            await run_bursts(
                application, observer, report, settings, pool_mode, expected, env, mysql_engine
            )


async def finish_report(monitor, report, completed):
    try:
        await bounded(monitor.dispose(), CLEANUP_SECONDS)
    except Exception:
        completed = False
        report["observer_failure"] = "observer_cleanup_error"
    report["completed"] = completed
    report["lag_evidence_complete"] = bool(report["bursts"]) and all(
        b.get("event_loop_lag_samples", 0) >= 2 and b.get("event_loop_lag_p95_seconds") is not None
        for b in report["bursts"]
    )
    report["generator_saturated"] = any(
        b.get("event_loop_lag_p95_seconds", 0) is not None
        and (
            b.get("event_loop_lag_p95_seconds", 0) > 0.1
            or (b.get("lag_missed_tick_fraction") or 0) > 0.1
        )
        for b in report["bursts"]
    )
    report["passed"] = (
        completed
        and burst_verdict(report["bursts"])
        and report["lag_evidence_complete"]
        and not report["generator_saturated"]
    )
    for burst in report["bursts"]:
        for sample in burst["samples"]:
            sample.pop("_acquire_started", None)
    report["source_file_sha256"] = {
        name: hashlib.sha256(Path(name).read_bytes()).hexdigest()
        for name in [
            "src/backend/app/services/auth.py",
            "src/backend/app/repositories/appointments.py",
            "src/backend/app/repositories/sessions.py",
            "src/backend/app/repositories/users.py",
            "src/backend/app/schemas/appointments.py",
            "src/backend/app/core/transactions.py",
            "src/backend/app/factory.py",
            "src/backend/app/core/catalog_http.py",
            "src/backend/app/services/appointment_export.py",
            "tools/load/export_probe.py",
            "tests/backend/integration/nfr03_native.py",
            "tools/deploy/profiles/nfr03-candidate.env.example",
            "tests/backend/integration/test_appointment_export_nfr03.py",
        ]
    }
    output = save_report(report, Path("build/nfr03/nfr03-export-v4") / report["source_sha"])
    print("NFR03_REPORT=" + str(output))


async def run_bursts(
    application, observer, report, settings, pool_mode, expected, env, mysql_engine, target=None
):
    report["engine_class"] = (
        "external process; not sampled" if target else type(application.state.engine.pool).__name__
    )
    report["mysql"] = await bounded(observer.scalar(text("SELECT VERSION()")), OBSERVER_SECONDS)
    report["mysql_max_connections"] = await bounded(
        observer.scalar(text("SELECT @@max_connections")), OBSERVER_SECONDS
    )
    clients = [
        httpx.AsyncClient(
            transport=(
                httpx.AsyncHTTPTransport(retries=0)
                if target
                else httpx.ASGITransport(DiagnosticApp(application))
            ),
            base_url=target or ORIGIN,
            cookies=dict(env.client.cookies) if target else env.client.cookies,
            trust_env=False,
        )
        for _ in range(80)
    ]
    try:
        assert len(rows(await clients[0].get(PATH))) == 100
        for phase in PHASES:
            snapshots = []
            samples = []
            phase_record = {
                "phase": phase,
                "samples": samples,
                "mysql_snapshots": snapshots,
                "observer_complete": False,
            }
            report["bursts"].append(phase_record)
            snapshots.append(await mysql_snapshot(observer, mysql_engine.url.database))
            barrier = asyncio.Barrier(80)
            burst_clock = {}
            cpu_before, process_before, started = (
                host_cpu_ticks(),
                process_time(),
                perf_counter(),
            )
            stop = asyncio.Event()
            lag = []

            async def observe(stop=stop, snapshots=snapshots):
                while not stop.is_set():
                    try:
                        await asyncio.wait_for(stop.wait(), timeout=0.25)
                        break
                    except TimeoutError:
                        pass
                    snapshots.append(await mysql_snapshot(observer, mysql_engine.url.database))
                    if pool_mode == "production" and not target:
                        pool = application.state.engine.pool
                        snapshots[-1]["pool_checked_out"] = pool.checkedout()

            async def download(
                index,
                client,
                phase=phase,
                barrier=barrier,
                burst_clock=burst_clock,
                samples=samples,
            ):
                record = {"sample": f"{phase}-{index}", "server_failures": []}
                token = SAMPLE.set(record)
                await barrier.wait()
                request_started = burst_clock.setdefault("released", perf_counter())
                record["send_skew_seconds"] = perf_counter() - request_started
                try:
                    response = await client.get(PATH)
                    record.update(
                        status=response.status_code,
                        latency_seconds=perf_counter() - request_started,
                    )
                    exported = rows(response)
                    record["exported_count"] = len(exported)
                    record["scope_ok"] = len(exported) == 100 and [r["id"] for r in exported] == [
                        str(UUID(int=100 + i)) for i in reversed(range(100))
                    ]
                except asyncio.CancelledError:
                    record.update(
                        cancelled=True,
                        status=None,
                        scope_ok=False,
                        latency_seconds=perf_counter() - request_started,
                    )
                    raise
                except Exception as error:
                    record.setdefault("latency_seconds", perf_counter() - request_started)
                    record["client_exception_type"] = type(error).__name__
                    record.setdefault("status", None)
                    record["scope_ok"] = False
                finally:
                    SAMPLE.reset(token)
                    samples.append(record)
                return record

            watcher = asyncio.create_task(observe())
            ready = asyncio.Event()
            lag_watcher = asyncio.create_task(sample_lag(stop, lag, ready))
            await ready.wait()
            try:
                await asyncio.wait_for(
                    asyncio.gather(
                        *(download(index, client) for index, client in enumerate(clients))
                    ),
                    timeout=30,
                )
            except TimeoutError:
                report["failure_stage"] = "downloads"
                raise
            finally:
                request_ended_at = perf_counter()
                request_window = request_ended_at - burst_clock.get("released", started)
                stop.set()
                results = await asyncio.gather(
                    bounded(watcher, WATCHER_STOP_SECONDS),
                    bounded(lag_watcher, WATCHER_STOP_SECONDS),
                    return_exceptions=True,
                )
                if any(isinstance(r, BaseException) for r in results):
                    report["observer_failure"] = "observer_shutdown_error"
                    raise TimeoutError("NFR collector failed to stop")
            selected_lag = select_lag_observations(lag, request_ended_at)
            lag_values = [value for _, value in selected_lag]
            selected_due_times = {due_at for due_at, _ in selected_lag}
            elapsed, process_cpu, cpu_after = (
                perf_counter() - started,
                process_time() - process_before,
                host_cpu_ticks(),
            )
            snapshots.append(await mysql_snapshot(observer, mysql_engine.url.database))
            host_cpu = None
            if cpu_before and cpu_after and cpu_after[1] > cpu_before[1]:
                host_cpu = 100 * (
                    1 - (cpu_after[0] - cpu_before[0]) / (cpu_after[1] - cpu_before[1])
                )
            good = [s["latency_seconds"] for s in samples if s["scope_ok"]]
            summary = {
                "phase": phase,
                "samples": samples,
                "mysql_snapshots": snapshots,
                "errors": sum(not s["scope_ok"] for s in samples),
                "status_counts": dict(Counter(str(s["status"]) for s in samples)),
                "p95_all_seconds": p95([s["latency_seconds"] for s in samples]),
                "p95_success_seconds": p95(good),
                "timing_p95_seconds": {
                    key: p95([s[key + "_seconds"] for s in samples if key + "_seconds" in s])
                    for key in TIMINGS
                },
                "operation_failures": dict(
                    Counter(
                        f["operation"] for s in samples for f in s.get("operation_failures", [])
                    )
                ),
                "auth_pool_queue_timeouts": sum(
                    f.get("request_stage") == "auth" and f.get("pool_queue_timeout") is True
                    for sample in samples
                    for f in sample.get("operation_failures", [])
                ),
                "elapsed_seconds": elapsed,
                "request_window_seconds": request_window,
                "lag_observation_window_seconds": results[1],
                "lag_sample_interval_seconds": LAG_INTERVAL_SECONDS,
                "observer_complete": True,
                "host_busy_percent": host_cpu,
                "harness_cpu_seconds": process_cpu,
                "event_loop_lag_observations": [
                    {
                        "due_offset_seconds": due_at - burst_clock.get("released", started),
                        "lag_seconds": value,
                        "used_for_verdict": due_at in selected_due_times,
                    }
                    for due_at, value in lag
                ],
                "lag_observation_cutoff_offset_seconds": request_window,
                "event_loop_lag_p95_seconds": p95(lag_values),
                "event_loop_lag_samples": len(lag_values),
                "lag_missed_tick_fraction": (
                    sum(value > 0.1 for value in lag_values) / len(lag_values)
                    if lag_values
                    else None
                ),
            }
            phase_record.update(summary)
            print(
                json.dumps(
                    {
                        k: v
                        for k, v in summary.items()
                        if k not in ("samples", "mysql_snapshots", "event_loop_lag_observations")
                    }
                )
            )
    finally:
        await bounded(asyncio.gather(*(client.aclose() for client in clients)), CLEANUP_SECONDS)
