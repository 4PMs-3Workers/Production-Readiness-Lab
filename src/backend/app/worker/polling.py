"""Stop-aware polling and independent heartbeat; database state remains authoritative."""

import asyncio
from collections.abc import Awaitable, Callable

from app.worker.batch import BatchRunner, ScanFailure
from app.worker.models import FailureReason
from app.worker.reminders import ReminderScanner
from app.worker.resources import SchemaCompatibilityError

Waiter = Callable[[asyncio.Event, float], Awaitable[bool]]


async def wait_or_stop(stop: asyncio.Event, seconds: float) -> bool:
    if stop.is_set():
        return True
    try:
        async with asyncio.timeout(seconds):
            await stop.wait()
        return True
    except TimeoutError:
        return False


def failure_backoff(poll_seconds: float, failures: int) -> float:
    base = max(0.1, min(poll_seconds, 60.0))
    return min(base * 2 ** min(max(failures - 1, 0), 10), 60.0)


async def poll(
    runner: BatchRunner,
    stop: asyncio.Event,
    *,
    once: bool = False,
    wait: Waiter = wait_or_stop,
) -> int:
    scanner = ReminderScanner(
        runner.sessions, runner.settings, cleanup_deadline=runner.cleanup_deadline
    )
    runner.state.reminders = scanner.stats
    if once:
        result = await _poll_expiry(runner, stop, once=True, wait=wait)
        if result == 2 or stop.is_set():
            return result
        return max(result, await _poll_reminders(runner, scanner, stop, once=True))

    # Neither a long expiry sweep nor a locked reminder may block the other loop.
    expiry = asyncio.create_task(_poll_expiry(runner, stop, once=False, wait=wait))
    reminders = asyncio.create_task(_poll_reminders(runner, scanner, stop, once=False))
    try:
        done, _ = await asyncio.wait({expiry, reminders}, return_when=asyncio.FIRST_COMPLETED)
        if stop.is_set():
            return max(await asyncio.gather(expiry, reminders))
        return max(task.result() for task in done)
    finally:
        for task in (expiry, reminders):
            if not task.done():
                task.cancel()
        await asyncio.gather(expiry, reminders, return_exceptions=True)


async def _poll_reminders(
    runner: BatchRunner, scanner: ReminderScanner, stop: asyncio.Event, *, once: bool
) -> int:
    interval = min(runner.settings.worker_poll_interval_seconds, 30.0)
    failures = 0
    while not stop.is_set():
        started = asyncio.get_running_loop().time()
        previous_errors = scanner.stats.errors
        try:
            more = await scanner.scan(stop)
        except SchemaCompatibilityError:
            scanner.stats.errors += 1
            runner.reporter.emit("fatal", runner.state, reason=FailureReason.SCHEMA_INCOMPATIBLE)
            return 2
        except Exception:
            scanner.stats.errors += 1
            failures += 1
            delay = failure_backoff(interval, failures)
        else:
            failures = 0
            elapsed = asyncio.get_running_loop().time() - started
            delay = 0 if more else max(0, interval - elapsed)
        if once:
            return int(scanner.stats.errors > previous_errors)
        if delay and await wait_or_stop(stop, delay):
            break
    return 0


async def _poll_expiry(
    runner: BatchRunner, stop: asyncio.Event, *, once: bool, wait: Waiter
) -> int:
    failures = 0
    while not stop.is_set():
        try:
            if not await runner.run_batch(stop):
                break
        except SchemaCompatibilityError:
            runner.reporter.emit("fatal", runner.state, reason=FailureReason.SCHEMA_INCOMPATIBLE)
            return 2
        except ScanFailure:
            failures += 1
            if once:
                return 1
            delay = failure_backoff(runner.settings.worker_poll_interval_seconds, failures)
        else:
            if once:
                return 1 if runner.state.batch_failed else 0
            if runner.state.database_ok:
                failures = 0
                delay = runner.settings.worker_poll_interval_seconds
            else:
                failures += 1
                delay = failure_backoff(runner.settings.worker_poll_interval_seconds, failures)
        if await wait(stop, delay):
            break
    return 0


async def heartbeat(runner: BatchRunner, stop: asyncio.Event) -> None:
    while not stop.is_set():
        runner.reporter.emit("heartbeat", runner.state)
        await wait_or_stop(stop, runner.settings.worker_heartbeat_interval_seconds)
