"""Provision a fresh, explicitly named disposable demo and private ownership evidence."""

import argparse
import asyncio
import json
import sys

from dotenv import load_dotenv

from app.demo.data import SeedError
from app.demo.reset_contract import ResetConfig
from app.demo.reset_provision import provision_target


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--ownership-file", required=True)
    parser.add_argument(
        "--with-routing",
        action="store_true",
        help="Register and initialize the optional reviewed BIZ-03 component on this fresh target",
    )
    parser.add_argument(
        "--with-intake",
        action="store_true",
        help="Register fictional intake examples with routing on a fresh target",
    )
    args = parser.parse_args()
    load_dotenv()
    try:
        result = asyncio.run(
            provision_target(
                ResetConfig.from_env(args.database, args.ownership_file),
                routing=args.with_routing,
                intake=args.with_intake,
            )
        )
    except SeedError as error:
        print(str(error), file=sys.stderr)
        return 1
    except Exception:
        print(
            "Demo provisioning failed; keep the private proof and inspect only the explicit "
            "target. Existing targets are never adopted; incomplete targets cannot be reset.",
            file=sys.stderr,
        )
        return 1
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
