import sys

import pytest
from tools.scripts import seed_demo_scenarios as cli

from app.demo.data import SeedError
from app.demo.scenario_command import ScenarioConfig

TARGET = "prl_demo_scenarios_" + "a" * 32
VALID = {
    "ENVIRONMENT": "demo",
    "DATABASE_URL": f"mysql+asyncmy://demo:private-secret@127.0.0.1/{TARGET}",
}


@pytest.mark.parametrize("environment", ["", "test", "load", "staging", "production"])
def test_environment_must_be_explicit_demo(environment):
    with pytest.raises(SeedError):
        ScenarioConfig.from_env(TARGET, {**VALID, "ENVIRONMENT": environment})


@pytest.mark.parametrize(
    "target",
    [
        "",
        "mysql",
        "prl",
        "prl_models_test_" + "a" * 32,
        "prl_load_" + "a" * 32,
        "prl_demo_scenarios_not-a-uuid",
    ],
)
def test_non_scenario_names_are_refused(target):
    with pytest.raises(SeedError):
        ScenarioConfig.from_env(target, VALID)


@pytest.mark.parametrize(
    "url",
    [
        "invalid:connection:with-private-secret",
        f"mysql://demo:secret@localhost/{TARGET}",
        f"mysql+asyncmy://demo:secret@remote.example.invalid/{TARGET}",
        f"mysql+asyncmy://demo:secret@localhost/{TARGET}?unix_socket=/tmp/redirect.sock",
        f"mysql+asyncmy://demo:secret@localhost/{TARGET}?host=remote.example.invalid",
        "mysql+asyncmy://demo:secret@localhost/prl",
        f"mysql+asyncmy://localhost/{TARGET}",
    ],
)
def test_wrong_or_redirected_connection_is_refused_without_leaking(url):
    with pytest.raises(SeedError) as failure:
        ScenarioConfig.from_env(TARGET, {**VALID, "DATABASE_URL": url})
    assert "secret" not in str(failure.value)
    assert url not in str(failure.value)


def test_config_does_not_require_or_display_base_passwords():
    config = ScenarioConfig.from_env(TARGET, VALID)
    assert config.target == TARGET
    assert "private-secret" not in repr(config)


@pytest.mark.parametrize(
    "failure",
    [SeedError("Scenario target: refused"), RuntimeError("driver password=private-secret")],
)
def test_cli_sanitizes_errors_and_returns_failure(monkeypatch, capsys, failure):
    async def fail(config):
        raise failure

    monkeypatch.setattr(sys, "argv", ["seed_demo_scenarios.py", "--database", TARGET])
    monkeypatch.setattr(cli, "load_dotenv", lambda: None)
    monkeypatch.setattr(cli, "run_scenarios", fail)
    for name, value in VALID.items():
        monkeypatch.setenv(name, value)
    assert cli.main() == 1
    output = capsys.readouterr()
    assert output.out == ""
    assert "private-secret" not in output.err
    assert "Traceback" not in output.err
    assert "Scenario" in output.err
