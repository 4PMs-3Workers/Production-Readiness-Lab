"""Bound real login prerequisites without changing the operation under test."""

import httpx
from fastapi import FastAPI

from app.core.config import Settings


async def sign_in_for_setup(
    app: FastAPI, client: httpx.AsyncClient, credentials: dict[str, str]
) -> httpx.Response:
    """Use only before business requests; keep auth/deadline tests on their own budgets."""
    original: Settings = app.state.settings
    try:
        app.state.settings = original.model_copy(
            update={
                "db_query_timeout_seconds": 10.0,
                "db_lock_timeout_seconds": 5.0,
                "request_timeout_seconds": 20.0,
            }
        )
        response = await client.post(
            "/api/v1/auth/login",
            json=credentials,
            headers={"Origin": str(original.application_origin)},
        )
        assert response.status_code == 200, response.text
        return response
    finally:
        app.state.settings = original
