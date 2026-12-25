"""Bounded, owned CSV history export without persistent export jobs."""

import asyncio
import csv
import io
from collections.abc import Sequence
from typing import Any
from uuid import UUID

from pydantic import TypeAdapter
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.config import Settings
from app.core.errors import BusinessConflict
from app.core.transactions import read_transaction
from app.repositories import appointments
from app.schemas.appointments import (
    AppointmentExportItem,
    AppointmentExportQuery,
    AppointmentListItem,
)

MAX_EXPORT_ROWS = 1000
MAPPING_BATCH_SIZE = 16
EXPORT_ITEMS = TypeAdapter(list[AppointmentExportItem])
CSV_COLUMNS = (
    "id",
    "purpose_code",
    "purpose_name",
    "staff_name",
    "starts_at",
    "ends_at",
    "duration_minutes",
    "status",
    "location",
)


def _list_items(rows: Sequence[Any]) -> list[AppointmentExportItem]:
    return EXPORT_ITEMS.validate_python(rows, from_attributes=True)


def _write_csv_row(writer: Any, item: AppointmentExportItem | AppointmentListItem) -> None:
    values = (
        str(item.id),
        item.purpose_code,
        item.purpose_name,
        item.staff_name,
        item.starts_at.serialize_utc(item.starts_at.root),
        item.ends_at.serialize_utc(item.ends_at.root),
        item.duration_minutes,
        item.status,
        item.location,
    )
    row = []
    for value in values:
        if isinstance(value, str) and (
            value.startswith(("\t", "\r", "\n"))
            or value.lstrip().startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠"))
        ):
            value = "'" + value
        row.append(value)
    writer.writerow(row)


def render_csv(items: Sequence[AppointmentExportItem | AppointmentListItem]) -> str:
    """Quote CSV syntax and prefix spreadsheet formula-like text with an apostrophe."""
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(CSV_COLUMNS)
    for item in items:
        _write_csv_row(writer, item)
    return output.getvalue()


async def export_student_appointments(
    db: AsyncSession, query: AppointmentExportQuery, *, student_id: UUID, settings: Settings
) -> str:
    async with read_transaction(db, settings):
        # Auth just returned a connection; let already-queued requests acquire it first.
        await asyncio.sleep(0)
        records = await appointments.read_student_appointment_export(
            db, student_id=student_id, status=query.status, limit=MAX_EXPORT_ROWS + 1
        )
        if len(records) > MAX_EXPORT_ROWS:
            raise BusinessConflict("EXPORT_TOO_LARGE", "Export exceeds 1000 rows; filter by status")
        if isinstance(db.bind, AsyncEngine):
            # Return an owned active connection with one rollback, before Session reset.
            connection = await db.connection()
            try:
                await connection.close()
            finally:
                await db.reset()
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(CSV_COLUMNS)
    # Validate small batches in Rust; retain an I/O checkpoint after every CSV row.
    for offset in range(0, len(records), MAPPING_BATCH_SIZE):
        for item in _list_items(records[offset : offset + MAPPING_BATCH_SIZE]):
            _write_csv_row(writer, item)
            await asyncio.sleep(0)
    return output.getvalue()
