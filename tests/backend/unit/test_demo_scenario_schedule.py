from collections import Counter
from datetime import UTC, datetime

import pytest

from app.demo.data import SeedError, load_dataset
from app.demo.scenario_data import load_scenario_manifest
from app.demo.scenario_schedule import ScenarioContext, build_schedule
from app.domain.availability import AvailabilityPolicy, ServiceWindow
from app.services.availability_rules import generate_slots, validate_policy


def context(anchor=datetime(2026, 12, 7, 8, tzinfo=UTC), *, zone="Asia/Ho_Chi_Minh", quota=3):
    base = load_dataset()
    return ScenarioContext(
        anchor=anchor,
        policy=AvailabilityPolicy(zone, 15, 7),
        quota=quota,
        purposes={p.code: p for p in base.purposes},
        windows={
            day: tuple(
                ServiceWindow(w.opens_at, w.closes_at) for w in base.hours if w.weekday == day
            )
            for day in range(1, 8)
        },
    )


@pytest.mark.parametrize(
    "anchor",
    [
        datetime(2026, 12, 7, 8, tzinfo=UTC),
        datetime(2027, 3, 13, 23, tzinfo=UTC),
        datetime(2027, 11, 6, 23, tzinfo=UTC),
    ],
)
@pytest.mark.parametrize("zone", ["Asia/Ho_Chi_Minh", "America/New_York", "UTC"])
@pytest.mark.parametrize("quota", [1, 3, 7, 18])
def test_current_calendar_quota_and_relative_history_are_respected(anchor, zone, quota):
    manifest = load_scenario_manifest()
    result = build_schedule(manifest, context(anchor, zone=zone, quota=quota))
    assert 30 <= len(result.appointments) <= 50
    active = [a for a in result.appointments if a.scenario.status in {"UPCOMING", "CHANGE_PENDING"}]
    counts = Counter(a.scenario.student for a in active)
    assert counts[manifest.personas["quota"]] == quota
    assert manifest.personas["new"] not in counts
    assert max(counts.values()) <= quota
    for item in active:
        assert item.current.starts_at > anchor
        for other in active:
            if item is other or (
                item.scenario.student != other.scenario.student
                and item.scenario.staff != other.scenario.staff
            ):
                continue
            assert (
                item.current.ends_at <= other.current.starts_at
                or other.current.ends_at <= item.current.starts_at
            )
    assert all(a.current.ends_at < anchor for a in result.appointments if a not in active)
    current = context(anchor, zone=zone, quota=quota)
    business_zone = validate_policy(current.policy)
    for item in result.appointments:
        for interval in (item.booked, item.current, *item.proposals):
            day = interval.starts_at.astimezone(business_zone).date()
            assert interval in generate_slots(
                selected_date=day,
                now=item.created_at,
                policy=current.policy,
                duration_minutes=current.purposes[item.scenario.purpose].duration_minutes,
                windows=current.windows[day.isoweekday()],
                busy=(),
            )
    occupied_day = result.occupied_window.starts_at.astimezone(business_zone).date()
    assert not generate_slots(
        selected_date=occupied_day,
        now=anchor,
        policy=current.policy,
        duration_minutes=current.purposes[manifest.occupied_window.purpose].duration_minutes,
        windows=(
            ServiceWindow(
                result.occupied_window.starts_at.astimezone(business_zone).time(),
                result.occupied_window.ends_at.astimezone(business_zone).time(),
            ),
        ),
        busy=tuple(
            item.current for item in active if item.scenario.staff == manifest.occupied_window.staff
        ),
    )
    assert result == build_schedule(manifest, context(anchor, zone=zone, quota=quota))


@pytest.mark.parametrize("quota", [0, 22, 32767])
def test_impossible_quota_is_refused_without_clamping(quota):
    with pytest.raises(SeedError):
        build_schedule(load_scenario_manifest(), context(quota=quota))
