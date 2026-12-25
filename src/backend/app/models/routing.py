"""Normalized, administrator-owned academic routing configuration."""

from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    SmallInteger,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import CODE_COLLATION, TABLE_OPTIONS, Base, TimestampMixin, UUIDPrimaryKeyMixin
from app.models.types import BinaryUUID


class Faculty(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "faculties"
    __table_args__ = (
        CheckConstraint("CHAR_LENGTH(TRIM(code)) > 0", name="code_not_empty"),
        CheckConstraint("CHAR_LENGTH(TRIM(name)) > 0", name="name_not_empty"),
        CheckConstraint("is_active IN (0, 1)", name="is_active"),
        TABLE_OPTIONS,
    )
    code: Mapped[str] = mapped_column(String(50, collation=CODE_COLLATION), unique=True)
    name: Mapped[str] = mapped_column(String(150))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("1"))


class Major(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "majors"
    __table_args__ = (
        UniqueConstraint("faculty_id", "id", name="uq_majors_faculty_id"),
        CheckConstraint("CHAR_LENGTH(TRIM(code)) > 0", name="code_not_empty"),
        CheckConstraint("CHAR_LENGTH(TRIM(name)) > 0", name="name_not_empty"),
        CheckConstraint("is_active IN (0, 1)", name="is_active"),
        TABLE_OPTIONS,
    )
    faculty_id: Mapped[UUID] = mapped_column(
        BinaryUUID(), ForeignKey("faculties.id", ondelete="RESTRICT", onupdate="RESTRICT")
    )
    code: Mapped[str] = mapped_column(String(50, collation=CODE_COLLATION), unique=True)
    name: Mapped[str] = mapped_column(String(150))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("1"))


class StudentAcademicProfile(TimestampMixin, Base):
    __tablename__ = "student_academic_profiles"
    __table_args__ = (
        ForeignKeyConstraint(
            ["faculty_id", "major_id"],
            ["majors.faculty_id", "majors.id"],
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        Index("ix_student_academic_profiles_major", "faculty_id", "major_id"),
        TABLE_OPTIONS,
    )
    user_id: Mapped[UUID] = mapped_column(
        BinaryUUID(),
        ForeignKey("users.id", ondelete="RESTRICT", onupdate="RESTRICT"),
        primary_key=True,
    )
    faculty_id: Mapped[UUID] = mapped_column(BinaryUUID())
    major_id: Mapped[UUID] = mapped_column(BinaryUUID())


class StaffFaculty(TimestampMixin, Base):
    __tablename__ = "staff_faculties"
    __table_args__ = (CheckConstraint("is_active IN (0, 1)", name="is_active"), TABLE_OPTIONS)
    staff_id: Mapped[UUID] = mapped_column(
        BinaryUUID(),
        ForeignKey("users.id", ondelete="RESTRICT", onupdate="RESTRICT"),
        primary_key=True,
    )
    faculty_id: Mapped[UUID] = mapped_column(
        BinaryUUID(),
        ForeignKey("faculties.id", ondelete="RESTRICT", onupdate="RESTRICT"),
        primary_key=True,
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("1"))


class StaffScope(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "staff_scopes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["staff_id", "faculty_id"],
            ["staff_faculties.staff_id", "staff_faculties.faculty_id"],
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["faculty_id", "major_id"],
            ["majors.faculty_id", "majors.id"],
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["staff_id", "purpose_id"],
            ["staff_purposes.staff_id", "staff_purposes.purpose_id"],
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        UniqueConstraint(
            "staff_id", "faculty_id", "major_id", "purpose_id", name="uq_staff_scopes_assignment"
        ),
        Index(
            "ix_staff_scopes_lookup",
            "faculty_id",
            "major_id",
            "purpose_id",
            "is_active",
            "staff_id",
        ),
        Index("ix_staff_scopes_staff_purpose", "staff_id", "purpose_id"),
        CheckConstraint("is_active IN (0, 1)", name="is_active"),
        TABLE_OPTIONS,
    )
    staff_id: Mapped[UUID] = mapped_column(BinaryUUID())
    faculty_id: Mapped[UUID] = mapped_column(BinaryUUID())
    major_id: Mapped[UUID] = mapped_column(BinaryUUID())
    purpose_id: Mapped[UUID] = mapped_column(BinaryUUID())
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("1"))


class RoutingSetting(Base):
    __tablename__ = "routing_settings"
    __table_args__ = (
        CheckConstraint("id = 1", name="singleton"),
        CheckConstraint("revision BETWEEN 0 AND 9007199254740991", name="revision"),
        TABLE_OPTIONS,
    )
    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    revision: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
