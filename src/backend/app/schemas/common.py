"""Schemas shared by current health routes and future business routers."""

import re
from datetime import UTC, datetime
from typing import Annotated, Generic, TypeVar

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    RootModel,
    field_serializer,
)

PositiveSmallInt = Annotated[int, Field(strict=True, ge=1, le=32767)]
_OFFSET_TIMESTAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})"
)


def require_offset_timestamp(value: object) -> object:
    """Reject numeric coercion and precision loss before parsing a public timestamp."""
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str) or not _OFFSET_TIMESTAMP.fullmatch(value):
        raise ValueError("Expected an offset-bearing timestamp with microsecond precision")
    return value


OffsetTimestamp = Annotated[AwareDatetime, BeforeValidator(require_offset_timestamp)]


def normalize_revision(value: datetime) -> datetime:
    try:
        return value.astimezone(UTC)
    except (OverflowError, ValueError):
        raise ValueError("The revision must be representable in UTC") from None


RevisionTimestamp = Annotated[AwareDatetime, AfterValidator(normalize_revision)]


class ErrorDetail(BaseModel):
    code: str
    message: str
    request_id: str


class ErrorResponse(BaseModel):
    error: ErrorDetail


class PaginationParams(BaseModel):
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=100)


T = TypeVar("T")


class PageResponse(BaseModel, Generic[T]):
    items: list[T]
    page: int = Field(ge=1)
    page_size: int = Field(ge=1, le=100)
    total: int = Field(ge=0)


class UtcTimestamp(RootModel[AwareDatetime]):
    model_config = ConfigDict(json_schema_extra={"format": "date-time"})

    @field_serializer("root", when_used="json")
    def serialize_utc(self, value: datetime) -> str:
        return value.astimezone(UTC).isoformat().replace("+00:00", "Z")
