"""Keep diagnostic records framed when another producer writes to the same file."""

import json
import os

import pytest
from tests.backend.integration import nfr03_native as native


def test_diagnostic_records_survive_an_interleaved_stdout_producer(tmp_path, monkeypatch):
    report = tmp_path / "records.jsonl"
    other = {"event": "http.completed"}
    injected = False
    with report.open("wb") as output:

        class SharedStdout:
            def fileno(self):
                return output.fileno()

            def write(self, text):
                nonlocal injected
                output.write(text.encode("utf-8"))
                output.flush()
                if text.startswith("{") and not text.endswith("\n"):
                    os.write(output.fileno(), (json.dumps(other) + "\n").encode("utf-8"))
                    injected = True

            def flush(self):
                output.flush()

        with monkeypatch.context() as patch:
            patch.setattr(native.sys, "stdout", SharedStdout())
            native._emit_diagnostic({"event": "nfr03.server"})
        if not injected:
            os.write(output.fileno(), (json.dumps(other) + "\n").encode("utf-8"))
    records = [json.loads(line) for line in report.read_text("utf-8").splitlines()]
    assert records == [{"event": "nfr03.server"}, other]


def test_incomplete_diagnostic_write_is_reported_without_echoing_content(monkeypatch):
    with monkeypatch.context() as patch:
        patch.setattr(native.os, "write", lambda descriptor, payload: 0)
        with pytest.raises(OSError, match="Incomplete diagnostic write"):
            native._emit_diagnostic({"event": "nfr03.server"})
