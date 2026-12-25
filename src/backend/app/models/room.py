"""Consultation room catalog."""

from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import TABLE_OPTIONS, Base, UUIDPrimaryKeyMixin


class Room(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "rooms"
    __table_args__ = TABLE_OPTIONS

    name: Mapped[str] = mapped_column(String(150))
    name_key: Mapped[str] = mapped_column(String(300), unique=True)
