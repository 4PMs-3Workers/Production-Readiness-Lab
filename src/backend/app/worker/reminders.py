"""Independent bounded reminder sweeps on the worker's existing session factory."""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.transactions import read_transaction
from app.domain.reminders import LEAD
from app.repositories import reminders, users
from app.services.reminders import deliver
from app.worker.models import ReminderStats
from app.worker.processing import SessionFactory, _finish_session
from app.worker.resources import (
    CleanupDeadline,
    SchemaCompatibilityError,
    earlier_deadline,
    validate_schema,
)


class ReminderScanner:
    def __init__(
        self,
        sessions: SessionFactory,
        settings: Settings,
        *,
        cleanup_deadline: CleanupDeadline | None = None,
    ) -> None:
        self.sessions, self.settings = sessions, settings
        self.cleanup_deadline = cleanup_deadline
        self.stats = ReminderStats()
        self.cursor: reminders.Candidate | None = None
        self.past_cursor: reminders.Candidate | None = None

    @asynccontextmanager
    async def _session(self) -> AsyncIterator[AsyncSession]:
        # As in BatchRunner, reserve time for rollback and connection return on shutdown.
        budget = self.settings.request_timeout_seconds
        deadline = asyncio.get_running_loop().time() + budget
        db = self.sessions()
        try:
            async with asyncio.timeout_at(
                deadline - min(self.settings.db_query_timeout_seconds, budget / 4)
            ):
                yield db
        finally:
            await _finish_session(db, earlier_deadline(deadline, self.cleanup_deadline))
        task = asyncio.current_task()
        if task is not None and task.cancelling():
            raise asyncio.CancelledError

    async def scan(self, stop: asyncio.Event) -> bool:
        """Return whether another due page is waiting. Cursors are fairness hints only."""
        limit = self.settings.worker_batch_size
        async with self._session() as db, read_transaction(db, self.settings):
            await validate_schema(db, self.settings)
            now = await users.utc_now(db)
            rows = await reminders.page(
                db, after=self.cursor, since=now, until=now + LEAD, limit=limit + 1
            )
            # Overdue accounting has a separate cursor, never consuming the delivery budget.
            past = await reminders.page(db, after=self.past_cursor, until=now, limit=limit)
            seen = await reminders.existing(db, rows[:limit] + past)

        stats = self.stats
        stats.scans += 1
        stats.last_scan = now
        if past:
            missed = sum(key not in seen for item in past for key in item.keys().values())
            stats.overdue += missed
            stats.skipped += missed
            self.past_cursor = past[-1]
        for item in rows[:limit]:
            if stop.is_set():
                return False
            self.cursor = item
            stats.due += 2
            if all(key in seen for key in item.keys().values()):
                stats.deduplicated += 2
                continue
            try:
                async with self._session() as db:
                    result = await deliver(db, item, self.settings)
            except SchemaCompatibilityError:
                raise
            except Exception:
                stats.errors += 1
                continue
            stats.sent += result.sent
            stats.deduplicated += result.deduplicated
            stats.skipped += result.skipped
            stats.max_lag_seconds = max(stats.max_lag_seconds, result.lag_seconds)
        if len(rows) <= limit:
            self.cursor = None
        return self.cursor is not None
