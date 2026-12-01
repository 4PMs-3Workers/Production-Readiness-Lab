import copy
from contextvars import ContextVar
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.pool import QueuePool
from tools.load.export_probe import PHASES, burst_verdict, measure_pool, save_report


@pytest.fixture
def pool_probe():
    engine = create_engine("sqlite://", poolclass=QueuePool)
    sample: ContextVar[dict | None] = ContextVar("sample", default=None)
    stage: ContextVar[str | None] = ContextVar("stage", default=None)
    try:
        yield SimpleNamespace(sync_engine=engine, sample=sample, stage=stage)
    finally:
        engine.dispose()


@pytest.mark.parametrize("acquire_started", [None, 10.0])
def test_unstaged_sample_allows_checkout_query_and_checkin(pool_probe, caplog, acquire_started):
    sample = {} if acquire_started is None else {"_acquire_started": acquire_started}
    pool_probe.sample.set(sample)
    with measure_pool(pool_probe, pool_probe.sample, pool_probe.stage) as metrics:
        with pool_probe.sync_engine.connect() as connection:
            assert connection.scalar(text("SELECT 1")) == 1
            info = connection.info
            assert metrics["checked_out"] == 1
        assert "nfr03_hold" not in info
        assert metrics == {"checked_out": 0, "peak": 1, "invalidations": 0}
        assert pool_probe.sync_engine.pool.checkedout() == 0
    assert sample == {}
    assert not caplog.records


@pytest.mark.parametrize("label", ["readiness", "auth", "export"])
def test_valid_stage_records_checkout_acquisition_and_hold(pool_probe, monkeypatch, label):
    ticks = iter([12.0, 15.0])
    monkeypatch.setattr("tools.load.export_probe.perf_counter", lambda: next(ticks))
    sample = {"_acquire_started": 10.0}
    pool_probe.sample.set(sample)
    pool_probe.stage.set(label)
    with measure_pool(pool_probe, pool_probe.sample, pool_probe.stage) as metrics:
        with pool_probe.sync_engine.connect() as connection:
            assert connection.scalar(text("SELECT 1")) == 1
        assert metrics == {"checked_out": 0, "peak": 1, "invalidations": 0}
    assert sample == {
        label + "_acquisition_seconds": 2.0,
        label + "_checkouts": 1,
        label + "_hold_seconds": 3.0,
    }


@pytest.mark.parametrize("label", [None, "readiness"])
def test_missing_sample_only_updates_pool_counters(pool_probe, caplog, label):
    pool_probe.stage.set(label)
    with measure_pool(pool_probe, pool_probe.sample, pool_probe.stage) as metrics:
        with pool_probe.sync_engine.connect() as connection:
            assert connection.scalar(text("SELECT 1")) == 1
            info = connection.info
        assert "nfr03_hold" not in info
        assert metrics == {"checked_out": 0, "peak": 1, "invalidations": 0}
    assert pool_probe.sample.get() is None
    assert not caplog.records


@pytest.mark.parametrize("checkin_stage", [None, "export"])
def test_hold_uses_checkout_sample_and_stage(pool_probe, monkeypatch, checkin_stage):
    ticks = iter([12.0, 15.0])
    monkeypatch.setattr("tools.load.export_probe.perf_counter", lambda: next(ticks))
    original = {}
    replacement = {}
    pool_probe.sample.set(original)
    pool_probe.stage.set("auth")
    with measure_pool(pool_probe, pool_probe.sample, pool_probe.stage) as metrics:
        with pool_probe.sync_engine.connect() as connection:
            assert connection.scalar(text("SELECT 1")) == 1
            pool_probe.sample.set(replacement)
            pool_probe.stage.set(checkin_stage)
        assert metrics == {"checked_out": 0, "peak": 1, "invalidations": 0}
    assert original == {"auth_checkouts": 1, "auth_hold_seconds": 3.0}
    assert replacement == {}


def test_unstaged_checkout_does_not_charge_later_stage(pool_probe, monkeypatch, caplog):
    ticks = iter([12.0, 13.0, 15.0, 17.0, 20.0])
    monkeypatch.setattr("tools.load.export_probe.perf_counter", lambda: next(ticks))
    sample = {"_acquire_started": 10.0}
    pool_probe.sample.set(sample)
    with measure_pool(pool_probe, pool_probe.sample, pool_probe.stage) as metrics:
        with pool_probe.sync_engine.connect() as connection:
            assert connection.scalar(text("SELECT 1")) == 1
            info = connection.info
            pool_probe.stage.set("auth")
        assert sample == {}
        assert "nfr03_hold" not in info
        for _ in range(2):
            with pool_probe.sync_engine.connect() as connection:
                assert connection.scalar(text("SELECT 1")) == 1
            assert "nfr03_hold" not in info
        assert metrics == {"checked_out": 0, "peak": 1, "invalidations": 0}
        assert pool_probe.sync_engine.pool.checkedout() == 0
    assert sample == {"auth_checkouts": 2, "auth_hold_seconds": 5.0}
    assert not caplog.records


def test_pool_occupancy_and_invalidation_counters(pool_probe):
    with measure_pool(pool_probe, pool_probe.sample, pool_probe.stage) as metrics:
        with pool_probe.sync_engine.connect() as first:
            with pool_probe.sync_engine.connect() as second:
                assert first.scalar(text("SELECT 1")) == second.scalar(text("SELECT 1")) == 1
                assert metrics == {"checked_out": 2, "peak": 2, "invalidations": 0}
                second.invalidate()
            assert metrics == {"checked_out": 1, "peak": 2, "invalidations": 1}
        assert metrics == {"checked_out": 0, "peak": 2, "invalidations": 1}
        assert pool_probe.sync_engine.pool.checkedout() == 0


@pytest.mark.parametrize("abort", [False, True])
def test_pool_listeners_are_removed_on_exit(pool_probe, abort):
    dispatch = pool_probe.sync_engine.pool.dispatch
    before = [list(getattr(dispatch, name)) for name in ("checkout", "checkin", "invalidate")]
    metrics = {}
    try:
        with measure_pool(pool_probe, pool_probe.sample, pool_probe.stage) as metrics:
            with pool_probe.sync_engine.connect() as connection:
                assert connection.scalar(text("SELECT 1")) == 1
            if abort:
                raise RuntimeError("probe interrupted")
    except RuntimeError as error:
        assert abort
        assert str(error) == "probe interrupted"
    assert [
        list(getattr(dispatch, name)) for name in ("checkout", "checkin", "invalidate")
    ] == before
    with pool_probe.sync_engine.connect() as connection:
        assert connection.scalar(text("SELECT 1")) == 1
    assert metrics == {"checked_out": 0, "peak": 1, "invalidations": 0}


def report():
    return [
        {
            "phase": phase,
            "samples": [
                {"sample": f"{phase}-{i}", "status": 200, "scope_ok": True, "latency_seconds": 1.0}
                for i in range(80)
            ],
        }
        for phase in PHASES
    ]


def test_complete_burst_protocol_passes():
    assert burst_verdict(report())


@pytest.mark.parametrize("fault", ["warmup", "missing", "duplicate", "nan", "slow", "scope"])
def test_bad_evidence_never_passes(fault):
    bursts = copy.deepcopy(report())
    selected = bursts[1]["samples"]
    if fault == "warmup":
        selected[0]["status"] = 503
    elif fault == "missing":
        selected.pop()
    elif fault == "duplicate":
        selected[0]["sample"] = selected[1]["sample"]
    elif fault == "nan":
        selected[0]["latency_seconds"] = float("nan")
    elif fault == "slow":
        for sample in selected:
            sample["latency_seconds"] = 2.6
    else:
        selected[0]["scope_ok"] = False
    assert not burst_verdict(bursts)


def test_each_run_preserves_previous_output(tmp_path):
    first = save_report({"run": 1}, tmp_path)
    second = save_report({"run": 2}, tmp_path)
    assert first != second and '"run": 1' in first.read_text()
