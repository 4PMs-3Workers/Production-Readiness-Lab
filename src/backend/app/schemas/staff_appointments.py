"""Strict DTOs for assigned staff appointment management."""

from datetime import date as Date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.appointments import AppointmentStatus
from app.schemas.availability import require_ascii_iso_date
from app.schemas.common import PaginationParams, UtcTimestamp

StaffAppointmentOutcomeStatus = Literal["COMPLETED", "NO_SHOW"]


class StaffAppointmentListQuery(PaginationParams):
    model_config = ConfigDict(extra="forbid")

    status: AppointmentStatus | None = None
    date: Date | None = None

    @field_validator("date", mode="before")
    @classmethod
    def require_calendar_date(cls, value: object) -> Date | str | None:
        if value is None:
            return None
        return require_ascii_iso_date(value)


class StaffAppointmentListItem(BaseModel):
    """Assigned appointment summary without free-text fields."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    purpose_id: UUID
    purpose_code: str
    purpose_name: str
    student_id: UUID
    student_name: str
    duration_minutes: int
    starts_at: UtcTimestamp
    ends_at: UtcTimestamp
    location: str | None
    status: AppointmentStatus
    created_at: UtcTimestamp
    cancelled_at: UtcTimestamp | None
    outcome_at: UtcTimestamp | None


class StaffAppointmentDetailResponse(StaffAppointmentListItem):
    """Authorized detail including consultation and transition metadata."""

    support_request_id: UUID | None = None
    description: str | None
    cancelled_by: UUID | None
    cancel_reason: str | None
    outcome_by: UUID | None


class StaffAppointmentOutcomeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    status: StaffAppointmentOutcomeStatus


class StaffAppointmentOutcomeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    status: StaffAppointmentOutcomeStatus
    outcome_at: UtcTimestamp


class StaffAppointmentLocationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    location: str = Field(min_length=1, max_length=500)
    expected_location: str | None = Field(max_length=500)
    expected_proposal_version: int = Field(ge=0, le=9007199254740991)

    @field_validator("location")
    @classmethod
    def require_room(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Room must not be blank")
        return value


class StaffAppointmentLocationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    location: str
    status: AppointmentStatus
    proposal_version: int
