"""Explicit operator command; passwords/ownership secrets never appear in output."""

import argparse
import asyncio
import json
import sys
from pathlib import Path

from dotenv import load_dotenv

from app.core.database import create_database_engine
from app.demo.data import SeedError
from app.demo.reset_apply import apply_reset
from app.demo.reset_contract import (
    ResetConfig,
    ResetPlan,
    external_path,
    read_private,
    write_new_private,
)
from app.demo.reset_preview import preview_reset


async def run_command(args: argparse.Namespace) -> dict[str, object]:
    config = ResetConfig.from_env(args.database, args.ownership_file)
    path = external_path(args.plan_file)
    # Parse private inputs and require exact confirmation before opening a database connection.
    plan = read_private(path, ResetPlan) if args.operation == "apply" else None
    if plan is not None:
        plan.require_confirmation(args.confirm)
    engine = create_database_engine(config.seed.url, echo=False, hide_parameters=True)
    try:
        if args.operation == "preview":
            plan = await preview_reset(engine, config)
            write_new_private(path, plan)
            return {
                "operation": "preview",
                "data_changed": False,
                "plan": plan.model_dump(mode="json"),
                "plan_sha256": plan.sha256,
                "required_confirmation": plan.confirmation,
                "maintenance": "Stop, drain and fence API/worker; see demo-reset runbook",
            }
        assert plan is not None
        return await apply_reset(
            engine, config, plan, confirmation=args.confirm, maintenance=args.maintenance
        )
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("preview", "apply"))
    parser.add_argument("--database", required=True)
    parser.add_argument("--ownership-file", required=True, type=Path)
    parser.add_argument("--plan-file", required=True, type=Path)
    parser.add_argument("--confirm", help="Exact RESET:<database>:<plan sha256> from preview")
    parser.add_argument("--maintenance", help="API_AND_WORKER_STOPPED_AND_DRAINED")
    args = parser.parse_args(argv)
    if args.operation == "preview" and (args.confirm is not None or args.maintenance is not None):
        parser.error("preview does not accept apply acknowledgements")
    load_dotenv()
    try:
        result = asyncio.run(run_command(args))
    except SeedError as error:
        print(str(error), file=sys.stderr)
        return 1
    except Exception:
        # A lost COMMIT acknowledgement is ambiguous. The SAME plan resolves it without rewinding.
        print(
            "Demo reset failed: keep API/worker stopped and retain the private plan. "
            "No success is assumed. Follow the runbook; retry only the same confirmed plan "
            "to resolve a possibly committed operation.",
            file=sys.stderr,
        )
        return 1
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0
