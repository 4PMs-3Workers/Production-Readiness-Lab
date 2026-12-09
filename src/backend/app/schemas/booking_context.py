"""Server-defined business calendar for student booking."""

from datetime import date
from typing import Annotated

from pydantic import BaseModel, Field, field_validator

from app.schemas.common import UtcTimestamp

IsoWeekday = Annotated[int, Field(strict=True, ge=1, le=7)]


class BookingContextResponse(BaseModel):
    timezone: str
    business_date: date
    min_booking_date: date
    max_booking_date: date
    service_weekdays: list[IsoWeekday]
    configuration_revision: UtcTimestamp

    @field_validator("service_weekdays")
    @classmethod
    def require_sorted_unique_weekdays(cls, value: list[int]) -> list[int]:
        if value != sorted(set(value)):
            raise ValueError("service weekdays must be sorted and unique")
        return value
