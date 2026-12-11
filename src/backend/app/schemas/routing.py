"""Strict versioned administration and private managed-profile DTOs."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.schemas.common import PaginationParams

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
Code = Annotated[str, StringConstraints(pattern=r"^[A-Z][A-Z0-9_-]{0,49}$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Versioned(Strict):
    expected_revision: int = Field(ge=0, le=9007199254740991, strict=True)


class FacultyPut(Versioned):
    code: Code
    name: Name
    is_active: bool = Field(strict=True)


class MajorPut(FacultyPut):
    faculty_id: UUID


class StudentRoutingPut(Versioned):
    faculty_id: UUID | None
    major_id: UUID | None

    @model_validator(mode="after")
    def pair(self):
        if (self.faculty_id is None) != (self.major_id is None):
            raise ValueError("Faculty and major must be set or cleared together")
        return self


class MembershipInput(Strict):
    faculty_id: UUID
    is_active: bool = Field(strict=True)


class ScopeInput(MembershipInput):
    major_id: UUID
    purpose_id: UUID


class StaffRoutingPut(Versioned):
    memberships: list[MembershipInput] = Field(max_length=50)
    scopes: list[ScopeInput] = Field(max_length=200)

    @model_validator(mode="after")
    def unique_assignments(self):
        memberships = {m.faculty_id for m in self.memberships}
        scopes = {(s.faculty_id, s.major_id, s.purpose_id) for s in self.scopes}
        if len(memberships) != len(self.memberships) or len(scopes) != len(self.scopes):
            raise ValueError("Duplicate assignment")
        if any(s.faculty_id not in memberships for s in self.scopes):
            raise ValueError("Every scope requires an explicit membership")
        return self


class CatalogQuery(PaginationParams):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["faculties", "majors"]


class RoutingCatalogItem(Strict):
    id: UUID
    code: str
    name: str
    is_active: bool
    faculty_id: UUID | None = None


class RoutingCatalogPage(Strict):
    revision: int
    items: list[RoutingCatalogItem]
    page: int
    page_size: int
    total: int


class RoutingWriteResult(Strict):
    revision: int


class ManagedMembership(MembershipInput):
    faculty_name: str
    faculty_active: bool


class ManagedScope(ScopeInput):
    id: UUID
    faculty_name: str
    major_name: str
    purpose_name: str
    catalog_active: bool
    is_accepting: bool


class StaffRoutingProfile(Strict):
    revision: int
    user_id: UUID
    memberships: list[ManagedMembership]
    scopes: list[ManagedScope]


class StudentRoutingProfile(Strict):
    revision: int
    user_id: UUID
    faculty_id: UUID | None
    faculty_name: str | None
    major_id: UUID | None
    major_name: str | None
    is_complete: bool
