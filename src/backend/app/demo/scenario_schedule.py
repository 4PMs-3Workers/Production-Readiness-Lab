"""Date-only instantiation of the authored fixture against current business policy."""

from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta

from app.demo.data import Consultation, SeedError
from app.demo.scenario_data import Allocation, Scenario, ScenarioManifest
from app.domain.availability import AvailabilityPolicy, ServiceWindow, TimeInterval
from app.domain.booking import booking_quota_reached
from app.services.availability_rules import generate_slots, validate_policy


@dataclass(frozen=True)
class ScenarioContext:
    anchor: datetime
    policy: AvailabilityPolicy
    quota: int
    purposes: dict[str, Consultation]
    windows: dict[int, tuple[ServiceWindow, ...]]


@dataclass(frozen=True)
class ScheduledAppointment:
    scenario: Scenario
    booked: TimeInterval
    current: TimeInterval
    proposals: tuple[TimeInterval, ...]
    created_at: datetime


@dataclass(frozen=True)
class ScenarioSchedule:
    appointments: tuple[ScheduledAppointment, ...]
    occupied_window: TimeInterval
    unavailable_window: TimeInterval
    free_slot: TimeInterval


class _Calendar:
    def __init__(self, context: ScenarioContext):
        self.context = context
        self.zone = validate_policy(context.policy)
        booking_quota_reached(0, context.quota)
        if context.anchor.tzinfo is None or not 1 <= context.quota <= 21:
            raise SeedError(
                "Scenario capacity: quota cannot fit the core 30-50 appointment fixture"
            )
        self.today = context.anchor.astimezone(self.zone).date()
        self.busy: dict[str, tuple[str, str | None, TimeInterval]] = {}

    def slots(
        self,
        day: date,
        purpose: str,
        busy: tuple[TimeInterval, ...],
        *,
        historical: bool = False,
        windows: tuple[ServiceWindow, ...] | None = None,
    ) -> tuple[TimeInterval, ...]:
        now = (
            datetime.combine(day - timedelta(days=1), time(12), self.zone)
            if historical
            else self.context.anchor
        )
        return generate_slots(
            selected_date=day,
            now=now,
            policy=self.context.policy,
            duration_minutes=self.context.purposes[purpose].duration_minutes,
            windows=self.context.windows.get(day.isoweekday(), ()) if windows is None else windows,
            busy=busy,
        )

    def next_slot(self, assignment: Allocation) -> TimeInterval:
        busy = tuple(
            interval
            for staff, student, interval in self.busy.values()
            if staff == assignment.staff or student == assignment.student
        )
        for offset in range(1, min(self.context.policy.booking_horizon_days, 366) + 1):
            slots = self.slots(self.today + timedelta(days=offset), assignment.purpose, busy)
            if slots:
                return slots[0]
        raise SeedError("Scenario capacity: current windows and horizon have insufficient slots")

    def window(self, purpose: str) -> tuple[date, ServiceWindow, tuple[TimeInterval, ...]]:
        for offset in range(1, min(self.context.policy.booking_horizon_days, 366) + 1):
            day = self.today + timedelta(days=offset)
            for window in self.context.windows.get(day.isoweekday(), ()):
                slots = self.slots(day, purpose, (), windows=(window,))
                if slots:
                    return day, window, slots
        raise SeedError("Scenario capacity: no served window within the current horizon")

    def bounds(self, day: date, window: ServiceWindow) -> TimeInterval:
        return TimeInterval(
            datetime.combine(day, window.opens_at, self.zone).astimezone(UTC),
            datetime.combine(day, window.closes_at, self.zone).astimezone(UTC),
        )

    def reserve(self, key: str, item: Allocation, slot: TimeInterval) -> None:
        self.busy[key] = (item.staff, item.student, slot)


def _template(key: str, allocation: Allocation) -> Scenario:
    return Scenario(key=key, **allocation.model_dump(), status="UPCOMING", proposals=[])


def build_schedule(manifest: ScenarioManifest, context: ScenarioContext) -> ScenarioSchedule:
    """Refuse unrepresentable policies; preserve their configured values without fallback."""
    try:
        return _build_schedule(manifest, context)
    except (OverflowError, ValueError) as error:
        if isinstance(error, SeedError):
            raise
        raise SeedError("Scenario policy: dates or configuration cannot be instantiated") from None


def _build_schedule(manifest: ScenarioManifest, context: ScenarioContext) -> ScenarioSchedule:
    calendar = _Calendar(context)
    planned: list[ScheduledAppointment] = []
    day, window, _ = calendar.window(manifest.unavailability.purpose)
    unavailable = calendar.bounds(day, window)
    calendar.busy["unavailability"] = (manifest.unavailability.staff, None, unavailable)

    day, window, slots = calendar.window(manifest.occupied_window.purpose)
    occupied = calendar.bounds(day, window)
    capacity = 50 - len(manifest.appointments) - context.quota
    for ordinal, student in enumerate(manifest.occupied_window.students):
        if not slots:
            break
        if ordinal >= capacity:
            raise SeedError("Scenario capacity: occupied window exceeds the fixture size limit")
        allocation = Allocation(
            staff=manifest.occupied_window.staff,
            purpose=manifest.occupied_window.purpose,
            student=student,
        )
        item = _template(f"occupied-{ordinal + 1}", allocation)
        slot = slots[0]
        calendar.reserve(item.key, item, slot)
        planned.append(ScheduledAppointment(item, slot, slot, (), context.anchor))
        slots = calendar.slots(
            day,
            item.purpose,
            tuple(s for staff, _, s in calendar.busy.values() if staff == item.staff),
            windows=(window,),
        )
    if slots:
        raise SeedError("Scenario capacity: not enough authored students to occupy the window")

    for ordinal in range(context.quota):
        item = _template(f"quota-{ordinal + 1}", manifest.quota)
        slot = calendar.next_slot(item)
        calendar.reserve(item.key, item, slot)
        planned.append(ScheduledAppointment(item, slot, slot, (), context.anchor))

    historical_day = calendar.today
    for item in manifest.appointments:
        historical = item.status in {"COMPLETED", "NO_SHOW", "CANCELLED"}
        if historical:
            for _ in range(366):
                historical_day -= timedelta(days=1)
                slots = calendar.slots(historical_day, item.purpose, (), historical=True)
                if slots:
                    break
            else:
                raise SeedError("Scenario capacity: historical windows cannot hold the fixture")
            booked = slots[0]
            created = datetime.combine(
                historical_day - timedelta(days=1), time(12), calendar.zone
            ).astimezone(UTC)
        else:
            booked = calendar.next_slot(item)
            calendar.reserve(item.key, item, booked)
            created = context.anchor
        proposals = []
        for _ in item.proposals:
            if historical:
                alternatives = calendar.slots(
                    historical_day, item.purpose, (booked,), historical=True
                )
                if not alternatives:
                    raise SeedError(
                        "Scenario capacity: proposal needs another valid historical slot"
                    )
                proposals.append(alternatives[0])
            else:
                proposals.append(calendar.next_slot(item))
        current = proposals[-1] if "ACCEPTED" in item.proposals else booked
        if not historical:
            calendar.reserve(item.key, item, current)
        planned.append(ScheduledAppointment(item, booked, current, tuple(proposals), created))

    # Pending proposals reserve no capacity. Pick their targets after all original
    # reservations so they are actionable at initialization as well as well-formed.
    for index, item in enumerate(planned):
        if item.scenario.status == "CHANGE_PENDING":
            alternative = calendar.next_slot(item.scenario)
            planned[index] = replace(item, proposals=tuple(alternative for _ in item.proposals))
    if not 30 <= len(planned) <= 50:
        raise SeedError("Scenario capacity: expected 30-50 appointments")
    free = calendar.next_slot(
        Allocation(
            student=manifest.personas["new"],
            staff=manifest.quota.staff,
            purpose=manifest.quota.purpose,
        )
    )
    return ScenarioSchedule(tuple(planned), occupied, unavailable, free)
