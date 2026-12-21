import hashlib
import json
from uuid import uuid4

import pytest
from tools.scripts import session_cleanup as cleanup


def test_default_is_inventory_only(monkeypatch):
    monkeypatch.setenv("SESSION_CLEANUP_APPROVED_SHA256", "0" * 64)
    assert cleanup.options([]) == cleanup.Preview()
    assert cleanup.options(["--preview-days", "30"]) == cleanup.Preview(retention_days=30)


@pytest.mark.parametrize(
    "args",
    [
        ["--execute"],
        ["--exe"],
        ["--preview-days", "0"],
        ["--preview-days", "-1"],
        ["--policy", "private"],
        ["--preview-days", "3", "--execute", "--policy", "private"],
    ],
)
def test_cli_rejects_invalid_arguments_without_echo(args, capsys):
    assert cleanup.main(args) == 1
    out, err = capsys.readouterr()
    assert not err and "private" not in out
    assert json.loads(out)["status"] == "failed"


def test_execution_requires_exact_reviewed_file(tmp_path, monkeypatch):
    path = tmp_path / "policy.json"
    raw = json.dumps(
        dict(
            retention_days=30,
            batch_size=20,
            max_rows=100,
            deadline_seconds=30,
            owner="ops",
            database="lab",
            server_uuid=str(uuid4()),
            account="prl_session_cleanup",
        )
    ).encode()
    path.write_bytes(raw)
    args = ["--execute", "--policy", str(path)]
    monkeypatch.delenv("SESSION_CLEANUP_APPROVED_SHA256", raising=False)
    with pytest.raises(ValueError):
        cleanup.options(args)
    monkeypatch.setenv("SESSION_CLEANUP_APPROVED_SHA256", hashlib.sha256(raw).hexdigest())
    assert isinstance(cleanup.options(args), cleanup.Policy)
    path.write_bytes(raw + b" ")
    with pytest.raises(ValueError):
        cleanup.options(args)


@pytest.mark.parametrize(
    ("key", "bad"),
    [
        ("batch_size", 0),
        ("batch_size", 501),
        ("max_rows", 10001),
        ("max_rows", -1),
        ("deadline_seconds", 0),
        ("deadline_seconds", 121),
        ("retention_days", False),
        ("retention_days", 0),
        ("retention_days", 3651),
        ("account", "prl_runtime"),
        ("account", "root"),
        ("owner", ""),
        ("extra", True),
    ],
)
def test_unsafe_policies_rejected(key, bad):
    config = dict(
        retention_days=10,
        batch_size=50,
        max_rows=100,
        deadline_seconds=30,
        owner="ops",
        database="lab",
        server_uuid=uuid4(),
        account="prl_session_cleanup",
    )
    cleanup.Policy.model_validate(config)
    with pytest.raises(ValueError):
        cleanup.Policy.model_validate({**config, key: bad})


def test_failure_output_contains_no_database_details(monkeypatch, capsys):
    monkeypatch.setenv("SESSION_CLEANUP_DATABASE_URL", "private-invalid-url")
    assert cleanup.main([]) == 1
    out, err = capsys.readouterr()
    assert not err and set(json.loads(out)) == {"status", "elapsed_ms"}
    assert "private" not in out
