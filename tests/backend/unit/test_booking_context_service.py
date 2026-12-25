"""Booking context snapshots include validated weekly calendar configuration."""

from contextlib import asynccontextmanager
from datetime import UTC, datetime, time
from types import SimpleNamespace
from typing import cast

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.errors import AppError
from app.domain.availability import ServiceWindow
from app.services import booking_context

NOW = datetime(2026, 10, 15, 17, tzinfo=UTC)


def install_fake_repositories(monkeypatch, *, revision):
    setting = SimpleNamespace(
        timezone="Asia/Ho_Chi_Minh",
        start_step_minutes=15,
        booking_horizon_days=7,
        updated_at=revision,
    )

    @asynccontextmanager
    async def read_snapshot(_db, _settings, *, consistent_snapshot=False):
        assert consistent_snapshot
        yield

    async def read_settings(_db):
        return setting

    async def read_weekly_windows(_db):
        return {
            1: (ServiceWindow(time(8), time(9)),),
            7: (ServiceWindow(time(10), time(11)),),
        }

    monkeypatch.setattr(booking_context, "read_transaction", read_snapshot)
    monkeypatch.setattr(booking_context.availability, "read_settings", read_settings)
    monkeypatch.setattr(booking_context.availability, "read_weekly_windows", read_weekly_windows)


async def test_context_returns_weekdays_and_revision_from_the_policy_snapshot(
    monkeypatch, auth_settings
):
    install_fake_repositories(monkeypatch, revision=NOW)

    result = await booking_context.get_booking_context(
        cast(AsyncSession, object()), settings=auth_settings, clock=lambda: NOW
    )

    assert result.service_weekdays == [1, 7]
    assert result.configuration_revision.root == NOW
    assert (result.business_date, result.min_booking_date, result.max_booking_date) == (
        datetime(2026, 10, 16).date(),
        datetime(2026, 10, 17).date(),
        datetime(2026, 10, 23).date(),
    )


@pytest.mark.parametrize("revision", [None, datetime(2026, 10, 15, 17)])
async def test_invalid_configuration_revision_maps_to_sanitized_503(
    monkeypatch, auth_settings, revision
):
    install_fake_repositories(monkeypatch, revision=revision)

    with pytest.raises(AppError) as caught:
        await booking_context.get_booking_context(
            cast(AsyncSession, object()), settings=auth_settings, clock=lambda: NOW
        )

    assert (caught.value.status_code, caught.value.code) == (503, "SERVICE_UNAVAILABLE")
