"""Per-recipient notification state; content is resolved from authorized data."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import CODE_COLLATION, TABLE_OPTIONS, Base, CreatedAtMixin, UUIDPrimaryKeyMixin
from app.models.types import BinaryUUID, UTCDateTime


class Notification(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_appointment_id", "appointment_id"),
        ForeignKeyConstraint(
            ["support_request_id", "support_version"],
            ["support_decisions.support_request_id", "support_decisions.version"],
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        UniqueConstraint(
            "support_request_id",
            "support_version",
            "recipient_id",
            "event_type",
            name="uq_notifications_support",
        ),
        CheckConstraint(
            "(appointment_id IS NULL) = (support_request_id IS NOT NULL) AND "
            "(appointment_id IS NULL) = (support_version IS NOT NULL)",
            name="target",
        ),
        TABLE_OPTIONS,
    )

    recipient_id: Mapped[UUID] = mapped_column(
        BinaryUUID(), ForeignKey("users.id", ondelete="RESTRICT", onupdate="RESTRICT")
    )
    support_request_id: Mapped[UUID | None] = mapped_column(BinaryUUID())
    support_version: Mapped[int | None] = mapped_column(BigInteger)
    appointment_id: Mapped[UUID | None] = mapped_column(
        BinaryUUID(), ForeignKey("appointments.id", ondelete="RESTRICT", onupdate="RESTRICT")
    )
    event_type: Mapped[str] = mapped_column(String(50, collation=CODE_COLLATION))
    read_at: Mapped[datetime | None] = mapped_column(UTCDateTime())


Index(
    "ix_notifications_recipient_history",
    Notification.recipient_id,
    Notification.created_at.desc(),
    Notification.id.desc(),
)
