from datetime import UTC, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.domain.reminders import LEAD, due, reminder_id

START = datetime(2026, 12, 31, 17, 5, tzinfo=UTC)


@pytest.mark.parametrize(
    ("remaining_us", "expected"),
    [
        (900_000_001, False),
        (900_000_000, True),
        (899_999_999, True),
        (1, True),
        (0, False),
        (-1, False),
    ],
)
def test_delivery_window_across_business_midnight(remaining_us, expected):
    local = START.astimezone(ZoneInfo("Asia/Ho_Chi_Minh"))
    assert local.year == 2027 and (local - LEAD).year == 2026
    assert due(local, START - timedelta(microseconds=remaining_us)) is expected


def test_identity_uses_the_exact_instant_and_participants_even_across_a_dst_fold():
    appointment, recipient = uuid4(), uuid4()
    local = datetime(2026, 11, 1, 1, 5, fold=1, tzinfo=ZoneInfo("America/New_York"))
    instant = local.astimezone(UTC)
    key = reminder_id(appointment, recipient, instant)
    assert due(local, (instant - LEAD).astimezone(local.tzinfo))
    assert key == reminder_id(appointment, recipient, local)
    assert key != reminder_id(appointment, recipient, local.replace(fold=0))
    assert key != reminder_id(appointment, recipient, instant + timedelta(microseconds=1))
    assert key != reminder_id(uuid4(), recipient, instant)
    assert key != reminder_id(appointment, uuid4(), instant)
    with pytest.raises(ValueError):
        reminder_id(appointment, recipient, instant.replace(tzinfo=None))
    with pytest.raises(ValueError):
        due(instant, instant.replace(tzinfo=None))
