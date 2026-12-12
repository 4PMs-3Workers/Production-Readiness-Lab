import asyncio
import csv
import json
import math
from collections import Counter
from pathlib import Path
from time import perf_counter
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID

import pytest
import yaml
from tests.backend.integration import nfr03_native as native
from tests.backend.integration import test_appointment_export_nfr03 as probe
from tests.backend.integration.test_appointment_export import COLUMNS
from tools.load.export_probe import save_report
from tools.scripts.merge_gate import NFR_PATHS


def fake_workload(
    monkeypatch, *, stalled=False, latency=0.3, phases=("first_burst",)
) -> tuple[Any, Any, dict[str, Any], Any, str, set[str], Any, Any]:
    class Client:
        def __init__(self, *args, **kwargs):
            pass

        async def get(self, *args, **kwargs):
            await asyncio.sleep(latency)
            return SimpleNamespace(status_code=200)

        async def aclose(self):
            pass

    calls = []

    async def snapshot(*args):
        calls.append(1)
        if stalled and len(calls) > 1:
            await asyncio.Event().wait()
        return {}

    monkeypatch.setattr(probe.httpx, "AsyncClient", Client)
    monkeypatch.setattr(
        probe,
        "rows",
        lambda response: [{"id": str(UUID(int=100 + i))} for i in reversed(range(100))],
    )
    monkeypatch.setattr(probe, "mysql_snapshot", snapshot)
    monkeypatch.setattr(probe, "PHASES", phases)
    monkeypatch.setattr(probe, "WATCHER_STOP_SECONDS", 0.03, raising=False)
    app = SimpleNamespace(
        state=SimpleNamespace(engine=SimpleNamespace(pool=SimpleNamespace(checkedout=lambda: 3)))
    )
    args = (
        app,
        SimpleNamespace(scalar=AsyncMock(return_value="8.4")),
        {"bursts": []},
        None,
        "production",
        set(),
        SimpleNamespace(client=SimpleNamespace(cookies={})),
        SimpleNamespace(url=SimpleNamespace(database="fixture")),
    )
    return args


async def test_fast_burst_collects_multiple_lag_samples(monkeypatch):
    args = fake_workload(monkeypatch)
    await probe.run_bursts(*args)
    burst = args[2]["bursts"][0]
    assert burst["errors"] == 0
    assert burst["event_loop_lag_samples"] >= 2


async def test_each_request_retains_one_duration_and_all_failures(monkeypatch, tmp_path):
    client_class, decode = probe.httpx.AsyncClient, probe.rows
    args = fake_workload(monkeypatch, phases=probe.PHASES)
    header = ",".join(COLUMNS) + "\n"
    valid = header + "\n".join(
        str(UUID(int=100 + index)) + "," * (len(COLUMNS) - 1) for index in reversed(range(100))
    )
    malformed = header + "x" * (csv.field_size_limit() + 1)
    calls = 0

    async def respond(request):
        nonlocal calls
        calls += 1
        outcome = (calls - 2) % 4 if calls > 1 else 0
        if outcome == 2:
            raise probe.httpx.ReadTimeout("test timeout", request=request)
        return probe.httpx.Response(
            503 if outcome == 3 else 200,
            text=malformed if outcome == 1 else valid,
            headers={
                "Content-Type": "text/csv",
                "Content-Disposition": 'attachment; filename="appointments.csv"',
                "Cache-Control": "private, no-store",
                "X-Request-ID": str(calls),
            },
        )

    monkeypatch.setattr(probe, "rows", decode)
    monkeypatch.setattr(
        probe.httpx,
        "AsyncClient",
        lambda **kwargs: client_class(
            transport=probe.httpx.MockTransport(respond), base_url="http://test", trust_env=False
        ),
    )
    await probe.run_bursts(*args)
    for burst in args[2]["bursts"]:
        samples = burst["samples"]
        assert len(samples) == len({sample["sample"] for sample in samples}) == 80
        assert all(
            math.isfinite(s["latency_seconds"]) and s["latency_seconds"] >= 0 for s in samples
        )
        assert burst["errors"] == 60
        assert burst["status_counts"] == {"200": 40, "None": 20, "503": 20}
        assert Counter(s.get("client_exception_type") for s in samples) == {
            None: 20,
            "Error": 20,
            "ReadTimeout": 20,
            "AssertionError": 20,
        }
    assert calls == 561  # One serial preflight, then seven bursts of 80 requests.
    assert not probe.burst_verdict(args[2]["bursts"])
    saved = json.loads(save_report(args[2], tmp_path).read_text(encoding="utf-8"))
    assert sum(len(burst["samples"]) for burst in saved["bursts"]) == 560
    assert sum(burst["errors"] for burst in saved["bursts"]) == 420


@pytest.mark.parametrize(
    "failures,auth_timeouts,operation_failures",
    [
        pytest.param(
            [("export", "connect_checkout", probe.PoolTimeoutError)],
            0,
            {"connect_checkout": 1},
            id="export-only",
        ),
        pytest.param(
            [("auth", "connect_checkout", probe.PoolTimeoutError)],
            1,
            {"connect_checkout": 1},
            id="auth-only",
        ),
        pytest.param(
            [
                ("auth", "connect_checkout", probe.PoolTimeoutError),
                ("export", "connect_checkout", probe.PoolTimeoutError),
                ("auth", "execute_buffered", RuntimeError),
            ],
            1,
            {"connect_checkout": 2, "execute_buffered": 1},
            id="mixed-with-non-pool-failure",
        ),
    ],
)
async def test_auth_pool_timeouts_count_only_auth_failure_records(
    monkeypatch, failures, auth_timeouts, operation_failures
):
    client_class, decode = probe.httpx.AsyncClient, probe.rows
    args = fake_workload(monkeypatch, phases=probe.PHASES)
    valid = (
        ",".join(COLUMNS)
        + "\n"
        + "\n".join(
            str(UUID(int=100 + index)) + "," * (len(COLUMNS) - 1) for index in reversed(range(100))
        )
    )
    calls = 0

    async def respond(request):
        nonlocal calls
        calls += 1
        failure_index = calls - 2  # The serial preflight succeeds before the burst.
        status = 200
        if 0 <= failure_index < len(failures):
            request_stage, operation, error_type = failures[failure_index]
            error = error_type("controlled diagnostic failure")

            async def fail():
                raise error

            token = probe.STAGE.set(request_stage)
            try:
                with pytest.raises(error_type) as raised:
                    await probe.timed(operation, fail, request_stage=request_stage)()
                assert raised.value is error
            finally:
                probe.STAGE.reset(token)
            status = 503
        return probe.httpx.Response(
            status,
            text=valid if status == 200 else "unavailable",
            headers={
                "Content-Type": "text/csv",
                "Content-Disposition": 'attachment; filename="appointments.csv"',
                "Cache-Control": "private, no-store",
                "X-Request-ID": str(calls),
            },
        )

    monkeypatch.setattr(probe, "rows", decode)
    monkeypatch.setattr(
        probe.httpx,
        "AsyncClient",
        lambda **kwargs: client_class(
            transport=probe.httpx.MockTransport(respond), base_url="http://test", trust_env=False
        ),
    )
    await probe.run_bursts(*args)
    bursts = args[2]["bursts"]
    burst = bursts[0]
    assert burst["errors"] == len(failures)
    assert burst["status_counts"] == {"200": 80 - len(failures), "503": len(failures)}
    assert burst["operation_failures"] == operation_failures
    assert not probe.burst_verdict(bursts)
    assert burst["auth_pool_queue_timeouts"] == auth_timeouts
    recorded = [failure for s in burst["samples"] for failure in s.get("operation_failures", [])]
    assert Counter(
        (f["request_stage"], f["operation"], f["pool_queue_timeout"]) for f in recorded
    ) == Counter(
        (stage, operation, error is probe.PoolTimeoutError) for stage, operation, error in failures
    )
    assert all(len(b["samples"]) == 80 for b in bursts)
    assert all(
        b["errors"] == 0
        and b["status_counts"] == {"200": 80}
        and b["operation_failures"] == {}
        and b["auth_pool_queue_timeouts"] == 0
        for b in bursts[1:]
    )


async def test_asgi_snapshot_has_pool_occupancy(monkeypatch):
    args = fake_workload(monkeypatch)
    await probe.run_bursts(*args)
    assert any(s.get("pool_checked_out") == 3 for s in args[2]["bursts"][0]["mysql_snapshots"])


async def test_observer_deadline_is_inside_snapshot(monkeypatch):
    monkeypatch.setattr(probe, "OBSERVER_SECONDS", 0.02, raising=False)
    connection = SimpleNamespace(execute=AsyncMock(side_effect=lambda *args: None))

    async def blocked(*args):
        await asyncio.Event().wait()

    connection.execute = blocked
    task = asyncio.create_task(probe.mysql_snapshot(connection, "fixture"))
    try:
        done, _ = await asyncio.wait({task}, timeout=0.3)
        assert task in done
        with pytest.raises(TimeoutError):
            task.result()
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def test_stalled_watcher_preserves_completed_responses(monkeypatch):
    args = fake_workload(monkeypatch, stalled=True)
    with pytest.raises(TimeoutError):
        await asyncio.wait_for(probe.run_bursts(*args), timeout=1.0)
    assert len(args[2]["bursts"][0]["samples"]) == 80


@pytest.mark.parametrize("diagnostic", ["0", "1"])
async def test_native_worker_count_overrides_parent(monkeypatch, auth_settings, diagnostic):
    monkeypatch.setenv("WEB_CONCURRENCY", "2")
    monkeypatch.setenv("NFR03_SERVER_DIAGNOSTICS", diagnostic)
    process = SimpleNamespace(
        poll=lambda: None, terminate=MagicMock(), wait=MagicMock(), kill=MagicMock()
    )
    launch = MagicMock(return_value=process)
    monkeypatch.setattr(native.subprocess, "Popen", launch)

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def get(self, *args):
            return SimpleNamespace(status_code=200)

    monkeypatch.setattr(native.httpx, "AsyncClient", Client)
    async with native.native_api(auth_settings):
        argv = launch.call_args.args[0]
        assert argv[argv.index("--workers") + 1] == "1"
    process.terminate.assert_called_once()


def test_workflow_tracks_direct_inputs():
    root = Path(__file__).resolve().parents[3]
    config = yaml.load(
        (root / ".github/workflows/nfr03-export-lab.yml").read_text(), Loader=yaml.BaseLoader
    )
    assert set(config["on"]) == {"workflow_call", "workflow_dispatch"}
    paths = NFR_PATHS
    assert {
        "requirements*.txt",
        "pyproject.toml",
        "tests/backend/conftest.py",
        "tests/backend/integration/**",
        "alembic.ini",
        "tools/infra/offhost/**",
    } <= set(paths)


async def test_short_burst_does_not_charge_observation_tail_to_requests(monkeypatch):
    args = fake_workload(monkeypatch, latency=0.001)
    await probe.run_bursts(*args)
    burst = args[2]["bursts"][0]
    assert burst["event_loop_lag_samples"] >= 2
    assert burst["lag_observation_window_seconds"] >= burst["request_window_seconds"]
    assert max(s["latency_seconds"] for s in burst["samples"]) <= burst["request_window_seconds"]


async def test_post_burst_lag_sample_cannot_hide_a_slow_in_window_tick(monkeypatch, tmp_path):
    cutoff = 0.445
    in_window = [(index / 100, 0.25 if index == 3 else 0.0) for index in range(1, 20)]
    healthy_tail = (0.45, 0.0)

    selected = probe.select_lag_observations([*in_window, healthy_tail], cutoff)
    assert selected == in_window

    bursts = []
    for phase in probe.PHASES:
        lag_observations = selected if phase == probe.PHASES[0] else [(0.01, 0.0), (0.02, 0.0)]
        lags = [lag for _, lag in lag_observations]
        bursts.append(
            {
                "phase": phase,
                "samples": [
                    {
                        "sample": f"{phase}-{index}",
                        "status": 200,
                        "scope_ok": True,
                        "latency_seconds": 0.445,
                    }
                    for index in range(80)
                ],
                "event_loop_lag_samples": len(lags),
                "event_loop_lag_p95_seconds": probe.p95(lags),
                "lag_missed_tick_fraction": sum(lag > 0.1 for lag in lags) / len(lags),
            }
        )

    report = {"source_sha": "0" * 40, "bursts": bursts}
    monkeypatch.setattr(probe, "save_report", lambda *args: tmp_path / "report.json")
    await probe.finish_report(SimpleNamespace(dispose=AsyncMock()), report, True)

    assert probe.burst_verdict(bursts)
    assert bursts[0]["event_loop_lag_p95_seconds"] == 0.25
    assert report["generator_saturated"]
    assert not report["passed"]


def test_tick_due_at_cutoff_counts_even_if_it_wakes_late():
    observations = [(0.01, 0.0), (0.02, 0.0), (0.445, 0.25), (0.455, 0.0)]
    assert probe.select_lag_observations(observations, 0.445) == observations[:3]


def test_short_burst_uses_only_the_minimum_tail_needed_for_lag_evidence():
    observations = [(0.01, 0.0), (0.02, 0.0), (0.03, 0.0), (0.04, 0.0)]
    assert probe.select_lag_observations(observations, 0.005) == observations[:2]
    assert probe.select_lag_observations([], 0.005) == []


async def test_run_bursts_excludes_healthy_tail_from_lag_verdict(monkeypatch, tmp_path):
    args = fake_workload(monkeypatch, latency=0.2, phases=probe.PHASES)
    args[2]["source_sha"] = "0" * 40
    release_times = []
    sampler_runs = 0

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        async def get(self, *args, **kwargs):
            if len(release_times) < sampler_runs:
                release_times.append(perf_counter())
            await asyncio.sleep(0.2)
            return SimpleNamespace(status_code=200)

        async def aclose(self):
            pass

    async def sample_lag(stop, lag, ready):
        nonlocal sampler_runs
        phase_index = sampler_runs
        sampler_runs += 1
        ready.set()
        await stop.wait()
        release = release_times[phase_index]
        if phase_index == 0:
            lag.extend(
                (release + index / 100, 0.25 if index == 3 else 0.0) for index in range(1, 20)
            )
            lag.append((release + 0.45, 0.0))
        else:
            lag.extend([(release + 0.01, 0.0), (release + 0.02, 0.0)])
        return 0.5

    monkeypatch.setattr(probe.httpx, "AsyncClient", Client)
    monkeypatch.setattr(probe.httpx, "AsyncHTTPTransport", lambda **kwargs: None)
    monkeypatch.setattr(probe, "sample_lag", sample_lag)
    monkeypatch.setattr(probe, "save_report", lambda *args: tmp_path / "report.json")

    await probe.run_bursts(*args, target="http://127.0.0.1:1")
    await probe.finish_report(SimpleNamespace(dispose=AsyncMock()), args[2], True)

    first_burst = args[2]["bursts"][0]
    assert first_burst["event_loop_lag_samples"] == 19
    assert first_burst["event_loop_lag_p95_seconds"] == 0.25
    tail = first_burst["event_loop_lag_observations"][-1]
    assert tail["due_offset_seconds"] > first_burst["request_window_seconds"]
    assert not tail["used_for_verdict"]
    assert args[2]["generator_saturated"]
    assert not args[2]["passed"]


async def test_native_never_samples_the_parent_pool(monkeypatch):
    args = fake_workload(monkeypatch)
    await probe.run_bursts(*args, target="http://127.0.0.1:12345")
    assert all("pool_checked_out" not in s for s in args[2]["bursts"][0]["mysql_snapshots"])


@pytest.mark.parametrize("samples,p95,saturated", [(0, None, False), (2, 0.2, True)])
async def test_missing_evidence_is_not_measured_saturation(
    monkeypatch, samples, p95, saturated, tmp_path
):
    report = {
        "source_sha": "0" * 40,
        "bursts": [
            {
                "phase": "first_burst",
                "samples": [],
                "event_loop_lag_samples": samples,
                "event_loop_lag_p95_seconds": p95,
                "lag_missed_tick_fraction": 0.0,
            }
        ],
    }
    monkeypatch.setattr(probe, "save_report", lambda *args: tmp_path / "report.json")
    await probe.finish_report(SimpleNamespace(dispose=AsyncMock()), report, True)
    assert report["generator_saturated"] is saturated
    assert report["lag_evidence_complete"] is (samples >= 2)
    assert not report["passed"]


async def test_dispose_timeout_still_writes_report(monkeypatch, tmp_path):
    async def blocked():
        await asyncio.Event().wait()

    monkeypatch.setattr(probe, "CLEANUP_SECONDS", 0.02)
    saved = MagicMock(return_value=tmp_path / "report.json")
    monkeypatch.setattr(probe, "save_report", saved)
    report = {"source_sha": "0" * 40, "bursts": []}
    await asyncio.wait_for(probe.finish_report(SimpleNamespace(dispose=blocked), report, True), 0.5)
    assert not report["completed"] and not report["passed"]
    saved.assert_called_once()


def test_observer_options_are_supported_by_pinned_driver():
    import inspect

    import asyncmy

    inspect.signature(asyncmy.connect).bind_partial(**probe.OBSERVER_CONNECT_ARGS)


async def test_native_forced_kill_cannot_certify_completed_run(monkeypatch, auth_settings):
    monkeypatch.setenv("NFR03_SERVER_DIAGNOSTICS", "0")
    process = SimpleNamespace(
        poll=lambda: None,
        terminate=MagicMock(),
        wait=MagicMock(side_effect=[native.subprocess.TimeoutExpired("owned-api", 15), 0]),
        kill=MagicMock(),
    )
    monkeypatch.setattr(native.subprocess, "Popen", MagicMock(return_value=process))

    class Client:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def get(self, *args):
            return SimpleNamespace(status_code=200)

    monkeypatch.setattr(native.httpx, "AsyncClient", Client)
    with pytest.raises(RuntimeError, match="shutdown deadline"):
        async with native.native_api(auth_settings):
            pass
    process.terminate.assert_called_once()
    process.kill.assert_called_once()
