"""Read the authoritative booking calendar without fallback policy values."""

from collections.abc import Callable
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.api.errors import ServiceUnavailable
from app.core.config import Settings
from app.core.transactions import read_transaction
from app.domain.availability import AvailabilityConfigurationError, AvailabilityPolicy
from app.repositories import availability
from app.schemas.booking_context import BookingContextResponse
from app.schemas.common import UtcTimestamp
from app.services.availability_rules import booking_date_window, configured_service_weekdays


async def get_booking_context(
    db: AsyncSession, *, settings: Settings, clock: Callable[[], datetime]
) -> BookingContextResponse:
    """Use one policy snapshot, weekly calendar read and clock sample."""
    try:
        async with read_transaction(db, settings, consistent_snapshot=True):
            setting = await availability.read_settings(db)
            if setting is None:
                raise AvailabilityConfigurationError("Availability settings are missing")
            windows_by_weekday = await availability.read_weekly_windows(db)
            service_weekdays = configured_service_weekdays(windows_by_weekday)
            updated_at = setting.updated_at
            if updated_at is None or updated_at.tzinfo is None or updated_at.utcoffset() is None:
                raise AvailabilityConfigurationError(
                    "Availability configuration revision is invalid"
                )
            policy = AvailabilityPolicy(
                timezone=setting.timezone,
                start_step_minutes=setting.start_step_minutes,
                booking_horizon_days=setting.booking_horizon_days,
            )
            business_date, min_date, max_date = booking_date_window(now=clock(), policy=policy)
            return BookingContextResponse(
                timezone=policy.timezone,
                business_date=business_date,
                min_booking_date=min_date,
                max_booking_date=max_date,
                service_weekdays=list(service_weekdays),
                configuration_revision=UtcTimestamp(updated_at),
            )
    except AvailabilityConfigurationError:
        raise ServiceUnavailable() from None
