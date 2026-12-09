"""Strict public appointment request and immutable creation receipt schemas."""

import re
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
)

from app.schemas.common import PaginationParams, UtcTimestamp

_BOOKING_TIMESTAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:[Zz]|[+-]\d{2}:\d{2})"
)


def _require_booking_timestamp(value: object) -> object:
    """Accept RFC 3339 letter case without numeric coercion or precision loss."""
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str) or not _BOOKING_TIMESTAMP.fullmatch(value):
        raise ValueError("Expected an offset-bearing timestamp with microsecond precision")
    return value


BookingTimestamp = Annotated[AwareDatetime, BeforeValidator(_require_booking_timestamp)]


def _reject_blank_key(value: str) -> str:
    if not value.strip():
        raise ValueError("Idempotency-Key must not be blank")
    return value


IdempotencyKey = Annotated[
    str,
    StringConstraints(min_length=1, max_length=128, pattern=r"\S", strip_whitespace=False),
    AfterValidator(_reject_blank_key),
]
AppointmentStatus = Literal["UPCOMING", "CHANGE_PENDING", "CANCELLED", "COMPLETED", "NO_SHOW"]


class AppointmentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    # JSON represents UUIDs and timestamps as strings; other input stays strict.
    purpose_id: UUID = Field(strict=False)
    staff_id: UUID = Field(strict=False)
    starts_at: BookingTimestamp = Field(
        strict=False,
        description="ISO 8601 timestamp with an explicit offset and at most six fractional digits.",
    )
    description: str | None = Field(default=None, max_length=2000)

    @field_validator("starts_at")
    @classmethod
    def require_utc_representable_timestamp(cls, value: AwareDatetime) -> AwareDatetime:
        try:
            value.astimezone(UTC)
        except OverflowError as error:
            raise ValueError("starts_at must be representable in UTC") from error
        return value


class AppointmentCreateResponse(BaseModel):
    """Original creation receipt returned on both create and idempotent replay."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    status: Literal["UPCOMING"]
    created_at: AwareDatetime


class AppointmentListQuery(PaginationParams):
    model_config = ConfigDict(extra="forbid")

    status: AppointmentStatus | None = None


class AppointmentExportQuery(BaseModel):
    """Export an owned history snapshot; callers cannot select owner or page."""

    model_config = ConfigDict(extra="forbid")

    status: AppointmentStatus | None = None


class AppointmentExportItem(BaseModel):
    """Validated CSV projection without unused list identifiers/timestamps."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    purpose_code: str
    purpose_name: str
    staff_name: str
    starts_at: UtcTimestamp
    ends_at: UtcTimestamp
    duration_minutes: int
    status: AppointmentStatus
    location: str | None


class AppointmentListItem(BaseModel):
    """Student-visible history fields, excluding private persistence metadata."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    purpose_id: UUID
    purpose_code: str
    purpose_name: str
    staff_id: UUID
    staff_name: str
    duration_minutes: int
    starts_at: UtcTimestamp
    ends_at: UtcTimestamp
    location: str | None
    status: AppointmentStatus
    created_at: UtcTimestamp


class AppointmentDetailResponse(AppointmentListItem):
    """Current owned detail including description and cancellation information."""

    description: str | None
    cancelled_at: UtcTimestamp | None
    cancel_reason: str | None


class AppointmentCancelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    reason: str | None = Field(default=None, max_length=2000)


class AppointmentCancelResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    status: Literal["CANCELLED"]
    cancelled_at: AwareDatetime
