"""Public authentication HTTP schemas; submitted passwords are never echoed."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator, model_validator

Role = Literal["STUDENT", "STAFF", "ADMIN"]


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    email: str
    password: SecretStr = Field(min_length=1, max_length=1024)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not 1 <= len(value) <= 254:
            raise ValueError("Invalid email")
        return value


class PublicUser(BaseModel):
    id: UUID
    email: str
    name: str
    role: Role


class PasswordChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    current_password: SecretStr = Field(min_length=1, max_length=1024)
    new_password: SecretStr = Field(min_length=12, max_length=1024)

    @field_validator("new_password")
    @classmethod
    def nonblank_password(cls, value: SecretStr) -> SecretStr:
        if not value.get_secret_value().strip():
            raise ValueError("Password must not be blank")
        return value

    @model_validator(mode="after")
    def different_password(self) -> "PasswordChangeRequest":
        if self.current_password.get_secret_value() == self.new_password.get_secret_value():
            raise ValueError("New password must differ from the current password")
        return self


class CsrfResponse(BaseModel):
    csrf_token: str
    user_id: UUID
    session_generation: str


class AuthenticatedUser(PublicUser):
    session_generation: str = Field(
        description="Public session marker. Stable within a session; cannot authenticate requests."
    )
