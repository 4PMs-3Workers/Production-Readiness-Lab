"""Opt-in export admission keeps its queue inside the original request deadline."""

import asyncio

import pytest
from pydantic import ValidationError

from app.core.catalog_http import PrivateApiHttpMiddleware
from app.core.config import Settings


def scope(prefix="", *, deadline=None):
    state = {"request_id": "a" * 32}
    if deadline is not None:
        state["request_deadline"] = deadline
    return {
        "type": "http",
        "method": "GET",
        "path": prefix + "/api/v1/appointments/export",
        "root_path": prefix,
        "query_string": b"",
        "headers": [],
        "state": state,
        "scheme": "http",
        "server": ("localhost", 80),
        "client": ("127.0.0.1", 1234),
        "http_version": "1.1",
    }


async def call(policy, request):
    messages = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        messages.append(message)

    await policy(request, receive, send)
    return messages


class BlockedApp:
    def __init__(self, expected):
        self.expected = expected
        self.entered = asyncio.Event()
        self.release = asyncio.Event()
        self.calls = self.active = self.peak = 0

    async def __call__(self, request, receive, send):
        self.calls += 1
        self.active += 1
        self.peak = max(self.peak, self.active)
        if self.calls >= self.expected:
            self.entered.set()
        try:
            await self.release.wait()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"csv", "more_body": False})
        finally:
            self.active -= 1


@pytest.mark.parametrize("prefix", ["", "/prefix"])
@pytest.mark.parametrize("limit", [None, 2])
async def test_export_admission_is_opt_in_and_bounds_active_requests(auth_settings, prefix, limit):
    downstream = BlockedApp(expected=limit or 3)
    policy = PrivateApiHttpMiddleware(
        downstream, settings=auth_settings.model_copy(update={"export_max_concurrency": limit})
    )
    tasks = [asyncio.create_task(call(policy, scope(prefix))) for _ in range(3)]
    try:
        await asyncio.wait_for(downstream.entered.wait(), 1)
        await asyncio.sleep(0)
        assert downstream.calls == (limit or 3)
    finally:
        downstream.release.set()
        results = await asyncio.gather(*tasks)
    assert downstream.peak == (limit or 3)
    assert all(result[0]["status"] == 200 for result in results)


async def test_admission_wait_spends_the_inherited_entry_deadline(auth_settings):
    downstream = BlockedApp(expected=1)
    policy = PrivateApiHttpMiddleware(
        downstream, settings=auth_settings.model_copy(update={"export_max_concurrency": 1})
    )
    first = asyncio.create_task(call(policy, scope()))
    try:
        await asyncio.wait_for(downstream.entered.wait(), 1)
        deadline = asyncio.get_running_loop().time() + 0.03
        result = await call(policy, scope(deadline=deadline))
        assert result[0]["status"] == 503
        headers = dict(result[0]["headers"])
        assert headers[b"cache-control"] == b"private, no-store"
        assert b"content-disposition" not in headers
        assert b"SERVICE_UNAVAILABLE" in result[1]["body"]
        assert downstream.calls == 1  # No authentication/DB work for an expired waiter.
    finally:
        downstream.release.set()
        await first
    assert (await call(policy, scope()))[0]["status"] == 200


@pytest.mark.parametrize("cancel_waiter", [False, True])
async def test_cancelled_admission_releases_capacity(auth_settings, cancel_waiter):
    downstream = BlockedApp(expected=1)
    policy = PrivateApiHttpMiddleware(
        downstream, settings=auth_settings.model_copy(update={"export_max_concurrency": 1})
    )
    first = asyncio.create_task(call(policy, scope()))
    waiter = None
    try:
        await asyncio.wait_for(downstream.entered.wait(), 1)
        if cancel_waiter:
            waiter = asyncio.create_task(call(policy, scope()))
            await asyncio.sleep(0)
            assert downstream.calls == 1
        cancelled = waiter if cancel_waiter else first
        assert cancelled is not None
        cancelled.cancel()
        with pytest.raises(asyncio.CancelledError):
            await cancelled
    finally:
        downstream.release.set()
        await asyncio.gather(
            first, *([waiter] if waiter is not None else []), return_exceptions=True
        )
    assert (await call(policy, scope()))[0]["status"] == 200
    assert downstream.active == 0 and downstream.peak == 1


@pytest.mark.parametrize("limit", [0, -1, 129, 1.5])
def test_export_admission_configuration_is_bounded(auth_settings, limit):
    with pytest.raises(ValidationError):
        Settings.model_validate(
            {**auth_settings.model_dump(by_alias=True), "EXPORT_MAX_CONCURRENCY": limit}
        )
