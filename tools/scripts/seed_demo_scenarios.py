"""Explicit, non-resetting scenario initialization; base seed remains independent."""

import argparse
import asyncio
import json
import sys

from dotenv import load_dotenv

from app.demo.data import SeedError
from app.demo.scenario_command import ScenarioConfig, run_scenarios


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, help="Explicit dedicated demo database name")
    args = parser.parse_args()
    load_dotenv()
    try:
        result = asyncio.run(run_scenarios(ScenarioConfig.from_env(args.database)))
    except SeedError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except Exception:
        # Do not expose driver parameters or claim certainty after a lost commit acknowledgement.
        print(
            "Scenario initialization failed: database or schema operation failed; "
            "verify target state before retry",
            file=sys.stderr,
        )
        return 1
    print(json.dumps(result, sort_keys=True, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
