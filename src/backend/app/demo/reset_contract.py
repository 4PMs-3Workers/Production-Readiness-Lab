"""Strict, private operator inputs for a single explicitly owned demo target."""

import hashlib
import hmac
import json
import os
import stat
import tempfile
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime, time
from pathlib import Path
from typing import Literal, TypeVar
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy.engine import URL

from app.demo.data import SeedError
from app.demo.loader import SeedConfig
from app.demo.scenario_command import ScenarioConfig

ROOT = Path(__file__).resolve().parents[4]
T = TypeVar("T", bound=BaseModel)


def canonical(value: object) -> bytes:
    def encode(item: object) -> str:
        if isinstance(item, datetime):
            return item.astimezone(UTC).isoformat(timespec="microseconds")
        if isinstance(item, (UUID, time)):
            return str(item)
        if isinstance(item, bytes):
            return item.hex()
        raise TypeError("Unsupported owned demo state")

    return json.dumps(
        value,
        default=encode,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")


class StrictRecord(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Target(StrictRecord):
    host: Literal["localhost", "127.0.0.1", "::1", "mysql"]
    port: int = Field(ge=1, le=65535)
    database: str = Field(pattern=r"^prl_demo_scenarios_[0-9a-f]{32}$")
    server_uuid: UUID

    def require_url(self, url: URL) -> None:
        if (url.host, url.port or 3306, url.database) != (self.host, self.port, self.database):
            raise SeedError(
                "Demo ownership: endpoint or database differs from the private allowlist"
            )


class Component(StrictRecord):
    name: str = Field(pattern=r"^[a-z][a-z0-9-]{0,49}$")
    version: str = Field(min_length=1, max_length=50)
    manifest_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


class OwnerProof(StrictRecord):
    format: Literal["prl-demo-owner-v1"] = "prl-demo-owner-v1"
    state: Literal["provisioning", "ready"]
    target: Target
    owner_id: UUID
    secret: str = Field(pattern=r"^[0-9a-f]{64}$", repr=False)
    schema_revision: str
    base_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    components: tuple[Component, ...] = Field(min_length=1, max_length=10)

    @property
    def secret_sha256(self) -> str:
        return hashlib.sha256(bytes.fromhex(self.secret)).hexdigest()

    def commitment(self, value: object) -> str:
        return hmac.new(bytes.fromhex(self.secret), canonical(value), hashlib.sha256).hexdigest()

    def marker_identity(self) -> dict[str, object]:
        return self.model_dump(mode="json", exclude={"state", "secret"}) | {
            "secret_sha256": self.secret_sha256,
        }


class ResetPlan(StrictRecord):
    format: Literal["prl-demo-reset-plan-v1"] = "prl-demo-reset-plan-v1"
    operation_id: UUID
    target: Target
    owner_id: UUID
    schema_revision: str
    base_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    components: tuple[Component, ...]
    anchor: AwareDatetime
    state_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    credential_commitment: str = Field(pattern=r"^[0-9a-f]{64}$")
    scenario_plan_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    quota: int = Field(ge=1, le=32767)
    scope: dict[str, int]

    @field_validator("anchor")
    @classmethod
    def utc_anchor(cls, value: datetime) -> datetime:
        if value.utcoffset() != UTC.utcoffset(value):
            raise ValueError("UTC anchor required")
        return value.astimezone(UTC)

    @property
    def sha256(self) -> str:
        return hashlib.sha256(canonical(self.model_dump(mode="json"))).hexdigest()

    @property
    def confirmation(self) -> str:
        return f"RESET:{self.target.database}:{self.sha256}"

    def require_confirmation(self, value: str | None) -> None:
        if value is None or not hmac.compare_digest(value, self.confirmation):
            raise SeedError(
                "Demo reset: explicit confirmation must match this exact target and plan"
            )


def external_path(value: str | Path) -> Path:
    path = Path(value)
    if not path.is_absolute() or path.is_symlink():
        raise SeedError("Demo files: use an absolute, non-linked private external file")
    resolved = path.resolve()
    if resolved.is_relative_to(ROOT) or not resolved.parent.is_dir() or resolved == resolved.parent:
        raise SeedError(
            "Demo files: the private file must be outside the repository in an existing directory"
        )
    return resolved


def _pairs(values: list[tuple[str, object]]) -> dict[str, object]:
    result = {}
    for key, value in values:
        if key in result:
            raise ValueError("Duplicate private input field")
        result[key] = value
    return result


def read_private(path: Path, model: type[T]) -> T:
    try:
        actual = external_path(path)
        info = actual.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > 65536:
            raise ValueError()
        if os.name != "nt" and (info.st_uid != os.getuid() or info.st_mode & 0o077):
            raise ValueError()
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
        with os.fdopen(os.open(actual, flags), "rb") as stream:
            opened = os.fstat(stream.fileno())
            if (opened.st_dev, opened.st_ino) != (info.st_dev, info.st_ino):
                raise ValueError()
            value = json.loads(stream.read(65537).decode("utf-8"), object_pairs_hook=_pairs)
        return model.model_validate(value)
    except (OSError, ValueError, ValidationError):
        raise SeedError(
            "Demo files: invalid, linked, unreadable or insufficiently private input"
        ) from None


def write_new_private(path: Path, value: BaseModel) -> None:
    actual = external_path(path)
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    flags |= getattr(os, "O_BINARY", 0)
    try:
        with os.fdopen(os.open(actual, flags, 0o600), "wb") as stream:
            stream.write(value.model_dump_json(indent=2).encode("utf-8") + b"\n")
            stream.flush()
            os.fsync(stream.fileno())
    except OSError:
        raise SeedError(
            "Demo files: could not create a new private file; existing files are never replaced"
        ) from None


def finish_proof(path: Path, expected: OwnerProof) -> OwnerProof:
    if read_private(path, OwnerProof) != expected or expected.state != "provisioning":
        raise SeedError("Demo ownership: provisioning file changed")
    ready = expected.model_copy(update={"state": "ready"})
    actual = external_path(path)
    descriptor, name = tempfile.mkstemp(prefix=".prl-owner-", dir=actual.parent)
    temporary = Path(name).resolve()
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(ready.model_dump_json(indent=2).encode("utf-8") + b"\n")
            stream.flush()
            os.fsync(stream.fileno())
        if read_private(path, OwnerProof) != expected or temporary.parent != actual.parent:
            raise SeedError("Demo ownership: provisioning file changed")
        os.replace(temporary, actual)
    finally:
        if temporary.exists() and temporary.parent == actual.parent:
            temporary.unlink()
    return ready


@dataclass(frozen=True)
class ResetConfig:
    environment: str
    seed: SeedConfig = field(repr=False)
    owner_path: Path

    @classmethod
    def from_env(
        cls, target: str, owner_path: str | Path, env: Mapping[str, str] | None = None
    ) -> "ResetConfig":
        values = dict(os.environ if env is None else env)
        scenario = ScenarioConfig.from_env(target, values)
        values["DEMO_SEED_DATABASE"] = target
        seed = SeedConfig.from_env(values)
        assert seed.url == scenario.url
        return cls(values["ENVIRONMENT"], seed, external_path(owner_path))

    def validate(self, url: URL) -> None:
        values = {
            "ENVIRONMENT": self.environment,
            "DATABASE_URL": self.seed.url.render_as_string(hide_password=False),
            **{f"DEMO_{role}_PASSWORD": value for role, value in self.seed.passwords.items()},
        }
        checked = self.from_env(self.seed.target, self.owner_path, values)
        if checked.seed.url != url:
            raise SeedError("Demo target: engine differs from explicit configuration")

    def read_owner(self) -> OwnerProof:
        self.validate(self.seed.url)
        proof = read_private(self.owner_path, OwnerProof)
        if proof.state != "ready":
            raise SeedError("Demo ownership: provisioning is incomplete; reset is refused")
        proof.target.require_url(self.seed.url)
        return proof
