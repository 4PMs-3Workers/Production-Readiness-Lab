"""Preview/apply an explicit reviewed BIZ-03 mapping against the configured database."""

import argparse
import asyncio
import json
import sys
from pathlib import Path

from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import load_settings
from app.core.database import create_database_engine
from app.services.routing_backfill import BackfillPlan, backfill
from app.worker.resources import validate_schema


async def run(path: Path, apply: bool) -> dict:
    if path.stat().st_size > 1024 * 1024:
        raise ValueError("Mapping too large")
    plan = BackfillPlan.model_validate_json(path.read_bytes())
    settings = load_settings()
    engine = create_database_engine(settings.database_url, hide_parameters=True)
    try:
        async with async_sessionmaker(engine, expire_on_commit=False)() as db:
            async with db.begin():
                await validate_schema(db, settings)
            return await backfill(db, plan, settings=settings, apply=apply)
    finally:
        await engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument(
        "--apply", action="store_true", help="Commit the reviewed batch; default only previews"
    )
    args = parser.parse_args()
    try:
        result = asyncio.run(run(args.plan, args.apply))
    except Exception:
        print(
            "Routing backfill refused or failed; reconcile the reviewed plan and database state",
            file=sys.stderr,
        )
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
