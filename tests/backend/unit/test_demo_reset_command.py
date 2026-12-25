from unittest.mock import AsyncMock

import pytest

from app.demo import reset_command
from app.demo.data import SeedError


@pytest.mark.parametrize("operation", ["preview", "apply"])
def test_cli_safe_failure_never_exposes_exception_arguments(monkeypatch, capsys, operation):
    monkeypatch.setattr(reset_command, "load_dotenv", lambda: None)
    monkeypatch.setattr(
        reset_command,
        "run_command",
        AsyncMock(side_effect=RuntimeError("secret-password mysql://sensitive")),
    )
    assert (
        reset_command.main(
            [
                operation,
                "--database",
                "explicit",
                "--ownership-file",
                "external",
                "--plan-file",
                "external-plan",
            ]
        )
        == 1
    )
    output = capsys.readouterr()
    assert not output.out and "same confirmed plan" in output.err
    assert "secret-password" not in output.err and "mysql://" not in output.err


def test_cli_seed_errors_are_value_free_and_no_success_is_emitted(monkeypatch, capsys):
    monkeypatch.setattr(reset_command, "load_dotenv", lambda: None)
    monkeypatch.setattr(
        reset_command, "run_command", AsyncMock(side_effect=SeedError("Demo ownership: refused"))
    )
    assert (
        reset_command.main(
            [
                "preview",
                "--database",
                "explicit",
                "--ownership-file",
                "external",
                "--plan-file",
                "external-plan",
            ]
        )
        == 1
    )
    assert capsys.readouterr().err == "Demo ownership: refused\n"


@pytest.mark.parametrize(
    "arguments", [[], ["--confirm", "anything"], ["--maintenance", "anything"]]
)
def test_cli_never_selects_an_implicit_operation_or_confirms_preview(arguments):
    argv = (
        []
        if not arguments
        else [
            "preview",
            "--database",
            "explicit",
            "--ownership-file",
            "external",
            "--plan-file",
            "external-plan",
            *arguments,
        ]
    )
    with pytest.raises(SystemExit) as error:
        reset_command.main(argv)
    assert error.value.code == 2
