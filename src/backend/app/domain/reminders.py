"""Identity and half-open UTC delivery window for a single kind of inbox event."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid5

REMINDER_EVENT = "APPOINTMENT_REMINDER_15M"
LEAD = timedelta(minutes=15)
_NAMESPACE = UUID("89ef3198-913d-43d9-b9cc-c76ff6babb9b")


def reminder_id(appointment: UUID, recipient: UUID, start: datetime) -> UUID:
    """The notifications primary key is the durable uniqueness constraint."""
    if start.utcoffset() is None:
        raise ValueError("A reminder requires an aware start")
    instant = start.astimezone(UTC).isoformat(timespec="microseconds")
    return uuid5(_NAMESPACE, f"{REMINDER_EVENT}/{appointment}/{recipient}/{instant}")


def due(start: datetime, now: datetime) -> bool:
    if start.utcoffset() is None or now.utcoffset() is None:
        raise ValueError("A reminder requires aware times")
    remaining = start.astimezone(UTC) - now.astimezone(UTC)
    return timedelta(0) < remaining <= LEAD
