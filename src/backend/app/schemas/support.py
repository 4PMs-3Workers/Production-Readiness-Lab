"""Strict request contracts for the support state machine."""

from datetime import UTC
from typing import Annotated, Literal
from unicodedata import category, normalize
from uuid import UUID

from pydantic import (
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictBool,
    field_validator,
)

from app.schemas.appointments import AppointmentCreateResponse, BookingTimestamp
from app.schemas.availability import AvailabilityResponse
from app.schemas.common import PositiveSmallInt


def clean(value):
    if not isinstance(value, str):
        raise ValueError("text required")
    value = normalize("NFC", value.strip())
    if any(category(c) in ("Cc", "Cs") and c != "\n" for c in value):
        raise ValueError("control")
    return value


Short = Annotated[str, BeforeValidator(clean), Field(min_length=1, max_length=500)]
Long = Annotated[str, BeforeValidator(clean), Field(min_length=1, max_length=2000)]
State = Literal["AWAITING_CLASSIFICATION", "AWAITING_INFORMATION", "CLASSIFIED", "BOOKED", "CLOSED"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Submit(Strict):
    title: Annotated[
        str, BeforeValidator(clean), Field(min_length=1, max_length=120, pattern="^[^\\n]+$")
    ]
    description: Long


class Mutation(Strict):
    expected_version: int = Field(strict=True, ge=1, le=9007199254740991)


class Ask(Mutation):
    question: Short


class Reply(Mutation):
    supplement: Long


class Close(Mutation):
    reason: Short


class Classify(Mutation):
    staff_id: UUID
    purpose_id: UUID
    guidance: Short


class Book(Mutation):
    starts_at: BookingTimestamp
    description: Long | None = None

    @field_validator("starts_at")
    @classmethod
    def instant(cls, value):
        try:
            return value.astimezone(UTC)
        except OverflowError:
            raise ValueError("Invalid instant") from None


class Receipt(Strict):
    id: UUID
    state: State
    version: int
    appointment: AppointmentCreateResponse | None = None


class ListQuery(Strict):
    state: State | None = None
    faculty_id: UUID | None = None
    major_id: UUID | None = None
    limit: int = Field(default=20, ge=1, le=50)
    cursor: str | None = Field(default=None, max_length=1024)


class SupportSummary(Strict):
    id: UUID
    version: int
    state: State
    title: str
    created_at: AwareDatetime
    faculty_name: str
    major_name: str
    needs_review: bool


class Decision(Strict):
    version: int
    action: str
    state: State
    message: str | None
    created_at: AwareDatetime


class AdminDecision(Decision):
    actor_id: UUID


class SupportDetail(SupportSummary):
    description: str
    question: str | None
    guidance: str | None
    close_reason: str | None
    faculty_id: UUID
    major_id: UUID
    staff_id: UUID | None = None
    staff_name: str | None = None
    purpose_id: UUID | None = None
    purpose_name: str | None = None
    duration_minutes: int | None = None
    requires_free_text: bool | None = None


class OwnerDetail(SupportDetail):
    appointment_id: UUID | None = None
    history: list[Decision]


class Profile(Strict):
    model_config = ConfigDict(from_attributes=True)
    faculty_id: UUID
    faculty_name: str
    major_id: UUID
    major_name: str


class AdminDetail(SupportDetail):
    owner_name: str
    current_profile: Profile | None
    history: list[AdminDecision]


class StaffDetail(Strict):
    id: UUID
    state: Literal["CLASSIFIED", "BOOKED"]
    purpose_id: UUID


class Candidate(Strict):
    id: UUID
    name: str


class Candidates(Strict):
    items: list[Candidate]
    next_cursor: str | None


class SupportPage(Strict):
    items: list[SupportSummary]
    next_cursor: str | None


class SupportSlotsResponse(AvailabilityResponse):
    duration_minutes: PositiveSmallInt
    requires_free_text: StrictBool
