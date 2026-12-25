"""One-shot OPS-01 maintenance. The application never starts this command."""

import argparse
import asyncio
import hashlib
import json
import os
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import NoReturn
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, case, delete, func, or_, select, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import AsyncConnection
from sqlalchemy.pool import NullPool

from app.core.database import create_database_engine
from app.models import Session


class Preview(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    retention_days: int | None = Field(default=None, ge=1, le=3650)


class Policy(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    retention_days: int = Field(ge=1, le=3650)
    owner: str = Field(pattern=r"^\S{1,80}$")
    database: str = Field(pattern=r"^[a-zA-Z0-9_]{1,64}$")
    server_uuid: UUID
    account: str = Field(pattern=r"^prl_session_cleanup(_[a-z0-9]{1,12})?$")
    batch_size: int = Field(ge=1, le=500)
    max_rows: int = Field(ge=1, le=10000)
    deadline_seconds: int = Field(ge=1, le=120)


class SafeParser(argparse.ArgumentParser):
    def error(self, message: str) -> NoReturn:
        # Never echo arguments, credentials or validation inputs to stderr.
        raise ValueError("invalid arguments")


def options(argv: list[str] | None) -> Preview | Policy:
    parser = SafeParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--preview-days", type=int)
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--policy", type=Path)
    args = parser.parse_args(argv)
    if not args.execute:
        if args.policy is not None:
            raise ValueError("unexpected policy")
        return Preview(retention_days=args.preview_days)
    if not args.policy or args.preview_days is not None:
        raise ValueError("missing or conflicting policy")
    with args.policy.open("rb") as source:
        raw = source.read(8193)
    if len(raw) > 8192 or hashlib.sha256(raw).hexdigest() != os.getenv(
        "SESSION_CLEANUP_APPROVED_SHA256"
    ):
        raise ValueError("policy is not approved")
    return Policy.model_validate_json(raw)


def eligible(cutoff: datetime):
    # The later of expiry and revocation must be strictly outside retention.
    return and_(
        Session.expires_at < cutoff,
        or_(Session.revoked_at.is_(None), Session.revoked_at < cutoff),
    )


async def preview(db: AsyncConnection, now: datetime, days: int | None) -> dict[str, int]:
    columns = [
        func.count().label("total"),
        func.count(Session.revoked_at).label("revoked"),
        func.count(case((Session.expires_at <= now, 1))).label("expired"),
    ]
    if days is not None:
        columns.append(
            func.count(case((eligible(now - timedelta(days=days)), 1))).label("eligible")
        )
    row = (await db.execute(select(*columns).select_from(Session))).mappings().one()
    return dict(row)


async def claim(db: AsyncConnection, policy: Policy) -> None:
    schema, server, account = (
        await db.execute(text("SELECT DATABASE(), @@server_uuid, CURRENT_USER()"))
    ).one()
    if (schema, server, account.split("@")[0]) != (
        policy.database,
        str(policy.server_uuid),
        policy.account,
    ):
        raise ValueError("unexpected maintenance target")
    # Connection-scoped lock survives commits. NullPool closes this connection on exit.
    lock = "prl163:" + hashlib.sha256(schema.encode()).hexdigest()[:48]
    if await db.scalar(text("SELECT GET_LOCK(:name, 0)"), {"name": lock}) != 1:
        raise RuntimeError("maintenance already running")


async def batch(db: AsyncConnection, cutoff: datetime, limit: int) -> tuple[int, int]:
    async with db.begin():
        ids = (
            await db.scalars(
                select(Session.id)
                .where(eligible(cutoff))
                .order_by(Session.expires_at, Session.id)
                .limit(limit)
            )
        ).all()
        if not ids:
            return 0, 0
        result = await db.execute(delete(Session).where(Session.id.in_(ids), eligible(cutoff)))
        return len(ids), result.rowcount


async def run(url: URL, config: Preview | Policy) -> dict[str, int]:
    if not url.database or url.query:
        raise ValueError("expected explicit schema without connection overrides")
    engine = create_database_engine(
        url, poolclass=NullPool, hide_parameters=True, connect_args={"connect_timeout": 5}
    )
    try:
        seconds = config.deadline_seconds if isinstance(config, Policy) else 60
        async with asyncio.timeout(seconds), engine.connect() as db:
            async with db.begin():
                await db.execute(text("SET SESSION innodb_lock_wait_timeout = 2"))
                await db.execute(text("SET SESSION lock_wait_timeout = 2"))
                now = (await db.execute(text("SELECT UTC_TIMESTAMP(6)"))).scalar_one()
                now = now.replace(tzinfo=UTC)
                if not isinstance(config, Policy):
                    return await preview(db, now, config.retention_days)
                await claim(db, config)

            cutoff = now - timedelta(days=config.retention_days)
            scanned = deleted = batches = 0
            while scanned < config.max_rows:
                limit = min(config.batch_size, config.max_rows - scanned)
                selected, changed = await batch(db, cutoff, limit)
                if selected == 0:
                    break
                scanned += selected
                deleted += changed
                batches += 1
                if selected < limit:
                    break
            return {"selected": scanned, "deleted": deleted, "batches": batches}
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    start = time.monotonic()
    try:
        config = options(argv)
        url = make_url(os.environ["SESSION_CLEANUP_DATABASE_URL"])
        counts = asyncio.run(run(url, config))
        report = {"status": "executed" if isinstance(config, Policy) else "dry-run", **counts}
    except (Exception, KeyboardInterrupt):
        # A previous batch may already have committed. Never claim zero on failure.
        report = {"status": "failed"}
    print(json.dumps({**report, "elapsed_ms": int((time.monotonic() - start) * 1000)}))
    return int(report["status"] == "failed")


if __name__ == "__main__":
    raise SystemExit(main())
