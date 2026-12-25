"""Protected staging transport; the existing controller owns health and recovery."""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import TYPE_CHECKING, Literal

from pydantic import model_validator
from tools.deploy.evidence import lifecycle_directory
from tools.deploy.release_manifest import (
    ROOT,
    SCHEMA,
    SHA,
    Reference,
    Repository,
    Strict,
    canonical,
    parse,
    read,
)
from tools.deploy.release_trust import approved_merge, require_clean_source
from tools.deploy.rollout_evidence import Result, result
from tools.deploy.rollout_store import StateStore

if TYPE_CHECKING:
    from tools.deploy.rollout_controller import RolloutController

MAX_REQUEST = 4096
MAX_RESPONSE = 1024 * 1024


def authorize_rollback() -> None:
    repository, source = os.environ["GITHUB_REPOSITORY"], os.environ["GITHUB_SHA"]
    if (
        not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)
        or not re.fullmatch(r"[0-9a-f]{40}", source)
        or os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
        or os.environ.get("GITHUB_REF") != "refs/heads/develop"
        or os.environ.get("GITHUB_WORKFLOW_REF")
        != repository + "/.github/workflows/staging-rollback.yml@refs/heads/develop"
    ):
        raise ValueError("Rollback requires its reviewed develop workflow")
    require_clean_source(source)
    approved_merge(repository, source)


class Status(Strict):
    command: Literal["status"] = "status"
    controller_schema: str = SCHEMA


class Request(Strict):
    format: Literal["prl-staging-request"] = "prl-staging-request"
    version: Literal[1] = 1
    command: Literal["deploy", "rollback"]
    expected_stable: Reference
    reference: Reference | None = None
    source_sha: SHA | None = None

    @model_validator(mode="after")
    def complete(self):
        if self.command == "deploy":
            if self.reference is None or self.source_sha is None:
                raise ValueError("Deploy requires immutable source and reference")
        elif self.reference is not None or self.source_sha is not None:
            raise ValueError("Rollback uses retained host history")
        return self


class Host(Strict):
    format: Literal["prl-staging-host"] = "prl-staging-host"
    version: Literal[1] = 1
    enabled: bool = False
    checkout: str
    repository: Repository
    overlay: Literal["https"] = "https"
    observability: Literal[False] = False
    project: Literal["prl-staging"] = "prl-staging"


def operate(request: Request, host: RolloutController, repository: str) -> Result:
    """No bootstrap, checkout, seed, second rollback, or retries at this boundary."""
    if host.runtime.project == "prl-demo":
        raise ValueError("CD staging cannot operate the existing application project")
    for reference in (request.expected_stable, request.reference):
        if reference is not None and reference.split("@", 1)[0] != repository:
            raise ValueError("Release repository differs from the provisioned host")
    if request.command == "deploy":
        assert request.reference is not None
        # Bound this immutable-source check separately; the controller then sets
        # its own deployment/recovery budgets under the lifecycle lock.
        host.registry.deadline = time.monotonic() + 60
        manifest = host.registry.fetch(request.reference)
        if (
            manifest.provenance.source_sha != request.source_sha
            or manifest.bootstrap
            or manifest.previous_stable != request.expected_stable
        ):
            raise ValueError("Published source or predecessor differs")
        state = host.deploy(request.reference, expected_stable=request.expected_stable)
    else:
        state = host.rollback(expected_stable=request.expected_stable)
    return result(request.command, state)


def successful(request: Request | Status, report: Result) -> bool:
    state = report.state
    if state is None or state.operation is None or state.stable is None:
        return False
    operation = state.operation
    if report.command != request.command or state.refusal is not None:
        return False
    if operation.verification is None or operation.requires_recovery:
        return False
    if isinstance(request, Status):
        return (
            state.project == "prl-staging"
            and report.outcome == operation.phase
            and operation.phase in {"succeeded", "rolled_back"}
            and state.stable == operation.target
            and operation.verification.schema_revision == request.controller_schema == SCHEMA
        )
    if request.command == "deploy":
        return (
            report.outcome == operation.phase == "succeeded"
            and operation.command == "deploy"
            and state.stable == operation.target
            and state.stable.reference == request.reference
            and state.stable.source_sha == request.source_sha
            and state.previous_stable is not None
            and state.previous_stable.reference == request.expected_stable
        )
    return (
        report.outcome == operation.phase == "rolled_back"
        and operation.command == "rollback"
        and state.stable == operation.target
        and (
            state.stable.reference == request.expected_stable
            or operation.migration_source is not None
            and operation.migration_source.reference == request.expected_stable
        )
    )


def baseline(host: RolloutController, repository: str) -> Result:
    from tools.deploy.rollout_lock import operation_lock
    from tools.deploy.rollout_schema import require_schema

    if host.runtime.project != "prl-staging":
        raise ValueError("Expected isolated staging")
    with operation_lock(host.store):
        state = host.store.load()
        report = result("status", state)
        if (
            not successful(Status(), report)
            or state is None
            or state.stable is None
            or state.stable.reference.split("@", 1)[0] != repository
        ):
            raise ValueError("Staging requires operator review")
        host._budget(120)
        manifest = host.store.manifest(state.stable)
        if manifest.accepted_schema_revisions != [SCHEMA]:
            raise ValueError("Manual migration required")
        host.runtime.select(manifest)
        host.runtime.validate_plan()
        require_schema(host.runtime.schema(), [SCHEMA])
        return report


def serve(config: Path, raw: bytes) -> tuple[Result, int]:
    if len(raw) > MAX_REQUEST:
        raise ValueError("Oversized staging request")
    settings = read(config, Host)
    if (
        not settings.enabled
        or not Path(settings.checkout).is_absolute()
        or Path(settings.checkout).resolve() != ROOT.resolve()
        or Path.cwd().resolve() != ROOT.resolve()
    ):
        raise ValueError("Host has not been provisioned for this checkout")
    request = Status() if raw == canonical(Status()) else parse(raw, Request)
    # Runner client/authorization commands do not need host smoke dependencies.
    from tools.deploy.rollout import controller

    # The canonical checkout and private lifecycle history stay in place.
    args = argparse.Namespace(
        overlay=settings.overlay,
        observability=settings.observability,
        plain_http=False,
        project=settings.project,
    )
    host = controller(args, StateStore(lifecycle_directory(ROOT)))
    if isinstance(request, Status):
        return baseline(host, settings.repository), 0
    report = operate(request, host, settings.repository)
    return report, 0 if successful(request, report) else 1


def send(
    request: Request | Status, destination: str, port: str, key: str, known_hosts: str
) -> Result:
    if not re.fullmatch(r"[a-z_][a-z0-9_-]*@[a-z0-9][a-z0-9.-]*", destination):
        raise ValueError("Invalid SSH destination")
    if not port.isascii() or not port.isdecimal() or not 1 <= int(port) <= 65535:
        raise ValueError("Invalid SSH port")
    if not key.strip() or not known_hosts.strip():
        raise ValueError("Pinned SSH credentials are required")
    with tempfile.TemporaryDirectory(prefix="prl-staging-") as temporary:
        folder = Path(temporary)
        identity, hosts = folder / "identity", folder / "known_hosts"
        for path, text in [(identity, key), (hosts, known_hosts)]:
            path.write_text(text.rstrip() + "\n", encoding="utf-8")
            path.chmod(0o600)
        # No remote shell string or source/host path from workflow inputs.
        # The dedicated authorized_keys entry must use a forced command.
        with (folder / "response").open("w+b") as output:
            process = subprocess.run(
                [
                    "ssh",
                    "-T",
                    "-F",
                    os.devnull,
                    "-o",
                    "BatchMode=yes",
                    "-o",
                    "IdentitiesOnly=yes",
                    "-o",
                    "StrictHostKeyChecking=yes",
                    "-o",
                    "ClearAllForwardings=yes",
                    "-o",
                    "ForwardAgent=no",
                    "-o",
                    "ConnectTimeout=15",
                    "-o",
                    "UserKnownHostsFile=" + str(hosts),
                    "-o",
                    "GlobalKnownHostsFile=" + os.devnull,
                    "-i",
                    str(identity),
                    "-p",
                    port,
                    destination,
                ],
                input=canonical(request),
                stdout=output,
                stderr=subprocess.DEVNULL,
                timeout=1000,
                check=False,
            )
            output.seek(0)
            raw = output.read(MAX_RESPONSE + 1)
    if process.returncode not in (0, 1) or len(raw) > MAX_RESPONSE:
        raise ValueError("SSH transport failed; inspect host state before retry")
    report = parse(raw, Result)
    if process.returncode != (0 if successful(request, report) else 1):
        raise ValueError("SSH status differs from the verified operation")
    return report


def client_request() -> Request | Status:
    operation = os.environ["STAGING_OPERATION"]
    if operation == "status":
        return Status()
    reference, source = None, None
    if operation == "deploy":
        path = Path(os.environ["STAGING_REFERENCE_FILE"])
        if path.stat().st_size > MAX_REQUEST:
            raise ValueError("Oversized reference")
        reference = path.read_text(encoding="utf-8").strip()
        source = os.environ["STAGING_SOURCE_SHA"]
    return parse(
        canonical(
            dict(
                command=operation,
                expected_stable=os.environ["STAGING_EXPECTED_STABLE"],
                reference=reference,
                source_sha=source,
            )
        ),
        Request,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("client")
    commands.add_parser("authorize")
    host = commands.add_parser("host")
    host.add_argument("--config", type=Path, required=True)
    try:
        args = parser.parse_args(argv)
        if args.command == "authorize":
            authorize_rollback()
            print('{"format":"prl-staging-authorization","reviewed_source":true}')
            return 0
        if args.command == "host":
            report, code = serve(args.config, sys.stdin.buffer.read(MAX_REQUEST + 1))
        else:
            if os.environ.get("STAGING_CD_ENABLED") != "true":
                raise ValueError("Staging CD is disabled")
            request = client_request()
            report = send(
                request,
                os.environ["STAGING_SSH_DESTINATION"],
                os.environ.get("STAGING_SSH_PORT", "22"),
                os.environ["STAGING_SSH_KEY"],
                os.environ["STAGING_KNOWN_HOSTS"],
            )
            code = 0 if successful(request, report) else 1
            if isinstance(request, Status):
                if code or report.state is None or report.state.stable is None:
                    raise ValueError("Missing stable staging reference")
                ref = report.state.stable.reference
                if (
                    ref.split("@", 1)[0]
                    != "ghcr.io/" + os.environ["GITHUB_REPOSITORY"].lower() + "/releases"
                ):
                    raise ValueError("Unexpected staging repository")
                with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as output:
                    print("previous_stable=" + ref, file=output)
                return 0
        print(canonical(report).decode())
        return code
    except Exception:
        # Raw SSH errors, credentials, exceptions and private files stay off CI logs.
        print('{"format":"prl-staging-error","reason":"staging-operation-failed"}')
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
