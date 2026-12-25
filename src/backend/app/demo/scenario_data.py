"""Reviewed core scenarios; scheduling supplies dates, never fictional identities."""

import hashlib
from importlib.resources import files
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.demo.data import Dataset, SeedError, load_dataset

VERSION = "core-v1"


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Assignment(Record):
    staff: str
    purpose: str


class Allocation(Assignment):
    student: str


class OccupiedWindow(Assignment):
    students: list[str] = Field(min_length=1, max_length=21)


class Scenario(Allocation):
    key: str = Field(pattern=r"^[a-z][a-z0-9-]{0,49}$")
    status: Literal["UPCOMING", "CHANGE_PENDING", "COMPLETED", "CANCELLED", "NO_SHOW"]
    proposals: list[
        Literal["PENDING", "SUPERSEDED", "ACCEPTED", "DECLINED", "EXPIRED", "CANCELLED"]
    ]


class ScenarioManifest(Record):
    contract_version: Literal[1]
    version: Literal["core-v1"]
    extension_phases: tuple[Literal["BIZ-03.5"], Literal["BIZ-04.8"]]
    personas: dict[str, str]
    quota: Allocation
    occupied_window: OccupiedWindow
    unavailability: Assignment
    stopped_purpose: Assignment
    description: str = Field(min_length=1, max_length=2000)
    appointments: list[Scenario] = Field(min_length=28, max_length=28)

    def review(self, base: Dataset) -> None:
        students = {a.email for a in base.accounts if a.role == "STUDENT"}
        pairs = {(a.staff_email, a.purpose_code) for a in base.assignments}
        if set(self.personas) != {"new", "history", "quota", "other_owner"}:
            raise SeedError("Scenario manifest: invalid persona roles")
        if len(set(self.personas.values())) != 4 or not set(self.personas.values()) <= students:
            raise SeedError("Scenario manifest: invalid student personas")
        if len({a.key for a in self.appointments}) != len(self.appointments):
            raise SeedError("Scenario manifest: duplicate appointment key")
        if self.quota.student != self.personas["quota"]:
            raise SeedError("Scenario manifest: quota persona mismatch")
        allocations = [*self.appointments, self.quota]
        if any(a.student not in students or (a.staff, a.purpose) not in pairs for a in allocations):
            raise SeedError("Scenario manifest: unknown participant or assignment")
        if any(a.student in {self.personas["new"], self.quota.student} for a in self.appointments):
            raise SeedError("Scenario manifest: reserved persona has unrelated appointments")
        if (
            len(set(self.occupied_window.students)) != len(self.occupied_window.students)
            or not set(self.occupied_window.students) <= students
            or set(self.occupied_window.students) & set(self.personas.values())
            or (self.occupied_window.staff, self.occupied_window.purpose) not in pairs
            or (self.unavailability.staff, self.unavailability.purpose) not in pairs
        ):
            raise SeedError("Scenario manifest: invalid availability fixtures")
        staff = {a.email for a in base.accounts if a.role == "STAFF"}
        if (
            self.stopped_purpose.staff not in staff
            or self.stopped_purpose.purpose not in {p.code for p in base.purposes}
            or (self.stopped_purpose.staff, self.stopped_purpose.purpose) in pairs
        ):
            raise SeedError("Scenario manifest: stopped purpose must be a separate association")
        for item in self.appointments:
            pending = item.proposals.count("PENDING")
            if pending != int(item.status == "CHANGE_PENDING") or (
                pending and item.proposals[-1] != "PENDING"
            ):
                raise SeedError("Scenario manifest: inconsistent pending proposal")
            if item.proposals and (
                item.proposals[-1] == "SUPERSEDED"
                or any(state != "SUPERSEDED" for state in item.proposals[:-1])
            ):
                raise SeedError("Scenario manifest: invalid proposal lifecycle sequence")
            if (
                set(item.proposals) & {"DECLINED", "EXPIRED", "CANCELLED"}
                and item.status != "CANCELLED"
            ):
                raise SeedError("Scenario manifest: resolved proposal must cancel the appointment")

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.model_dump_json().encode()).hexdigest()


def load_scenario_manifest() -> ScenarioManifest:
    try:
        manifest = ScenarioManifest.model_validate_json(
            files("app.demo").joinpath("scenarios.json").read_text(encoding="utf-8")
        )
    except (ValidationError, OSError, ValueError):
        raise SeedError("Scenario manifest: invalid reviewed data") from None
    manifest.review(load_dataset())
    return manifest
