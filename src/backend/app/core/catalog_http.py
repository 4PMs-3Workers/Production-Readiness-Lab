"""Private caching and whole-request deadlines for catalog and appointment APIs."""

import asyncio

from fastapi import Request
from starlette._utils import get_route_path
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.errors import AppError, ServiceUnavailable, error_response
from app.core.config import Settings
from app.core.http_body import read_limited_body, replay_body
from app.core.response_policy import requires_request_deadline, uses_private_api_middleware


class PrivateApiHttpMiddleware:
    def __init__(self, app: ASGIApp, *, settings: Settings) -> None:
        self.app = app
        self.settings = settings
        self._export_slots = (
            asyncio.Semaphore(settings.export_max_concurrency)
            if settings.export_max_concurrency is not None
            else None
        )

    async def _acquire_export_slot(self) -> None:
        if self._export_slots is not None:
            await self._export_slots.acquire()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if not uses_private_api_middleware(scope):
            await self.app(scope, receive, send)
            return

        started = False
        request = Request(scope)
        request_timeout: asyncio.Timeout | None = None

        async def private_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                MutableHeaders(scope=message)["Cache-Control"] = "private, no-store"
            await send(message)
            if (
                request_timeout is not None
                and not request_timeout.expired()
                and message["type"] == "http.response.body"
                and not message.get("more_body", False)
                and getattr(request.state, "finish_deadline_on_response", False)
            ):
                # Starlette awaits background tasks immediately after the final send.
                request_timeout.reschedule(None)

        async def dispatch() -> None:
            downstream_receive = receive
            if scope["method"] in {"POST", "PUT", "PATCH", "DELETE"} and requires_request_deadline(
                scope
            ):
                body = await read_limited_body(receive, max_bytes=self.settings.api_max_body_bytes)
                if body is None:
                    return
                downstream_receive = replay_body(body, receive)
            slots = self._export_slots
            if (
                slots is not None
                and scope["method"] == "GET"
                and get_route_path(scope).rstrip("/") == "/api/v1/appointments/export"
            ):
                # Admission spends the existing ASGI-entry deadline, before auth/DB work.
                await self._acquire_export_slot()
                try:
                    await self.app(scope, downstream_receive, private_send)
                finally:
                    slots.release()
            else:
                await self.app(scope, downstream_receive, private_send)

        try:
            if requires_request_deadline(scope):
                loop = asyncio.get_running_loop()
                deadline = loop.time() + self.settings.request_timeout_seconds
                state = scope.setdefault("state", {})
                deadline = min(state.get("request_deadline", deadline), deadline)
                state["request_deadline"] = deadline
                if deadline <= loop.time():
                    raise ServiceUnavailable()
                async with asyncio.timeout_at(deadline) as request_timeout:
                    try:
                        await dispatch()
                    finally:
                        request_timeout = None
            else:
                await dispatch()
        except AppError as exc:
            if started:
                raise
            await error_response(request, exc)(scope, receive, private_send)
        except TimeoutError:
            if started:
                raise
            await error_response(request, ServiceUnavailable())(scope, receive, private_send)
