"""Intake aggregates, versioned evidence, replay receipts and bounded rate windows."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import (
    CODE_COLLATION,
    TABLE_OPTIONS,
    Base,
    CreatedAtMixin,
    TimestampMixin,
    UUIDPrimaryKeyMixin,
)
from app.models.types import BinaryUUID, SHA256Hash, UTCDateTime


class SupportRequest(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "support_requests"
    __table_args__ = (
        ForeignKeyConstraint(
            ["submitted_faculty_id", "submitted_major_id"],
            ["majors.faculty_id", "majors.id"],
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        CheckConstraint(
            "state IN ('AWAITING_CLASSIFICATION','AWAITING_INFORMATION','CLASSIFIED',"
            "'BOOKED','CLOSED')",
            name="state",
        ),
        CheckConstraint("version BETWEEN 1 AND 9007199254740991", name="version"),
        CheckConstraint(
            "(state='CLOSED') = (close_reason IS NOT NULL) AND (state='CLOSED') = "
            "(closed_at IS NOT NULL) AND (state='AWAITING_INFORMATION') = (question IS "
            "NOT NULL)",
            name="reason",
        ),
        CheckConstraint(
            " AND ".join(
                f"(state IN ('CLASSIFIED','BOOKED')) = ({col} IS NOT NULL)"
                for col in ("purpose_id", "staff_id", "guidance", "routing_evidence")
            ),
            name="assignment",
        ),
        TABLE_OPTIONS,
    )
    owner_id: Mapped[UUID] = mapped_column(
        BinaryUUID(), ForeignKey("users.id", onupdate="RESTRICT", ondelete="RESTRICT")
    )
    submitted_faculty_id: Mapped[UUID] = mapped_column(BinaryUUID())
    submitted_major_id: Mapped[UUID] = mapped_column(BinaryUUID())
    faculty_name: Mapped[str] = mapped_column(String(150))
    major_name: Mapped[str] = mapped_column(String(150))
    title: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(String(2000))
    state: Mapped[str] = mapped_column(String(32, collation=CODE_COLLATION))
    version: Mapped[int] = mapped_column(BigInteger)
    staff_id: Mapped[UUID | None] = mapped_column(
        BinaryUUID(), ForeignKey("users.id", onupdate="RESTRICT", ondelete="RESTRICT")
    )
    purpose_id: Mapped[UUID | None] = mapped_column(
        BinaryUUID(), ForeignKey("purposes.id", onupdate="RESTRICT", ondelete="RESTRICT")
    )
    question: Mapped[str | None] = mapped_column(String(500))
    guidance: Mapped[str | None] = mapped_column(String(500))
    close_reason: Mapped[str | None] = mapped_column(String(500))
    closed_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    routing_evidence: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))


for label, fields in {
    "queue": [],
    "owner": ["owner_id"],
    "state": ["state"],
    "route": ["submitted_faculty_id", "submitted_major_id"],
    "filtered": ["state", "submitted_faculty_id", "submitted_major_id"],
}.items():
    Index(
        "ix_support_" + label, *fields, SupportRequest.created_at.desc(), SupportRequest.id.desc()
    )


class SupportDecision(CreatedAtMixin, Base):
    __tablename__ = "support_decisions"
    __table_args__ = TABLE_OPTIONS
    support_request_id: Mapped[UUID] = mapped_column(
        BinaryUUID(),
        ForeignKey("support_requests.id", onupdate="RESTRICT", ondelete="RESTRICT"),
        primary_key=True,
    )
    version: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    actor_id: Mapped[UUID] = mapped_column(
        BinaryUUID(), ForeignKey("users.id", onupdate="RESTRICT", ondelete="RESTRICT")
    )
    actor_role: Mapped[str] = mapped_column(String(10))
    action: Mapped[str] = mapped_column(String(32, collation=CODE_COLLATION))
    from_state: Mapped[str | None] = mapped_column(String(32))
    to_state: Mapped[str] = mapped_column(String(32))
    message: Mapped[str | None] = mapped_column(String(2000))
    evidence: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    audit_event_id: Mapped[UUID] = mapped_column(
        BinaryUUID(),
        ForeignKey("audit_events.id", onupdate="RESTRICT", ondelete="RESTRICT"),
        unique=True,
    )


class SupportReceipt(CreatedAtMixin, Base):
    __tablename__ = "support_receipts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["support_request_id", "result_version"],
            ["support_decisions.support_request_id", "support_decisions.version"],
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        TABLE_OPTIONS,
    )
    actor_id: Mapped[UUID] = mapped_column(
        BinaryUUID(),
        ForeignKey("users.id", onupdate="RESTRICT", ondelete="RESTRICT"),
        primary_key=True,
    )
    intent_key: Mapped[UUID] = mapped_column(BinaryUUID(), primary_key=True)
    operation: Mapped[str] = mapped_column(String(32))
    fingerprint: Mapped[bytes] = mapped_column(SHA256Hash())
    support_request_id: Mapped[UUID] = mapped_column(BinaryUUID())
    result_version: Mapped[int] = mapped_column(BigInteger)
    receipt: Mapped[dict] = mapped_column(JSON)


class SupportWindow(Base):
    __tablename__ = "support_windows"
    __table_args__ = TABLE_OPTIONS
    actor_id: Mapped[UUID] = mapped_column(
        BinaryUUID(),
        ForeignKey("users.id", onupdate="RESTRICT", ondelete="RESTRICT"),
        primary_key=True,
    )
    bucket: Mapped[str] = mapped_column(String(10), primary_key=True)
    hits: Mapped[list] = mapped_column(JSON)
