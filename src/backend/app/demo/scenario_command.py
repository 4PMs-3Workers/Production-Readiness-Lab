"""Explicit environment gate and bounded resource lifetime for the scenario CLI."""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field

from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError

from app.core.database import create_database_engine
from app.demo.data import SeedError
from app.demo.scenario_loader import load_scenarios, validate_target


@dataclass(frozen=True)
class ScenarioConfig:
    url: URL = field(repr=False)
    target: str

    @classmethod
    def from_env(cls, target: str, env: Mapping[str, str] | None = None) -> "ScenarioConfig":
        values = os.environ if env is None else env
        if values.get("ENVIRONMENT") not in {"local", "development", "demo"}:
            raise SeedError("Scenario configuration: explicitly select local, development or demo")
        try:
            url = make_url(values.get("DATABASE_URL", ""))
        except (ArgumentError, TypeError, ValueError):
            raise SeedError("Scenario configuration: invalid DATABASE_URL") from None
        validate_target(url, target)
        return cls(url, target)


async def run_scenarios(config: ScenarioConfig) -> dict[str, object]:
    validate_target(config.url, config.target)
    engine = create_database_engine(config.url, echo=False, hide_parameters=True)
    try:
        return await load_scenarios(engine, config.target)
    finally:
        await engine.dispose()
