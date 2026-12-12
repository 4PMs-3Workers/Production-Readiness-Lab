"""The reset tests own only a freshly provisioned UUID database on the test server."""

import secrets
from dataclasses import dataclass, field
from uuid import uuid4

import pytest_asyncio
from sqlalchemy import text
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.pool import NullPool

from app.core.database import create_database_engine
from app.demo.reset_contract import ResetConfig
from app.demo.reset_provision import provision_target


@dataclass(frozen=True)
class OwnedDemo:
    engine: AsyncEngine
    other: AsyncEngine
    config: ResetConfig = field(repr=False)
    report: dict[str, object]


@pytest_asyncio.fixture
async def owned_demo(mysql_engine, tmp_path, request):
    name = "prl_demo_scenarios_" + uuid4().hex
    url = mysql_engine.url.set(database=name)
    config = ResetConfig.from_env(
        name,
        tmp_path / "owner.json",
        {
            "ENVIRONMENT": "demo",
            "DATABASE_URL": url.render_as_string(hide_password=False),
            **{
                f"DEMO_{role}_PASSWORD": secrets.token_urlsafe(24)
                for role in ("ADMIN", "STAFF", "STUDENT")
            },
        },
    )
    admin = create_database_engine(
        URL.create(
            url.drivername,
            username=url.username,
            password=url.password,
            host=url.host,
            port=url.port,
            query=url.query,
        ),
        poolclass=NullPool,
    )
    engine = create_database_engine(url, poolclass=NullPool)
    async with admin.connect() as connection:
        assert (
            await connection.scalar(
                text("SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = :name"),
                {"name": name},
            )
            == 0
        )
    try:
        report = await provision_target(
            config,
            routing=bool(getattr(request, "param", False)),
            intake=getattr(request, "param", None) == "intake",
        )
        yield OwnedDemo(engine, mysql_engine, config, report)
    finally:
        await engine.dispose()
        # This name was UUID-generated here and confirmed absent before provisioning.
        # No caller-supplied/shared target is ever dropped by the fixture.
        assert name == config.seed.target and name.startswith("prl_demo_scenarios_")
        async with admin.begin() as connection:
            await connection.execute(text(f"DROP DATABASE IF EXISTS `{name}`"))
        await admin.dispose()
