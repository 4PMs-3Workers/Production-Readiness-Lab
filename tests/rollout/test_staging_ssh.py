"""Real loopback SSH/forced-command transport; in-memory rollout fixture only.

The other required rehearsal supplies real MySQL/image/health/recovery evidence.
This test has no external host, registry or staging credentials.
"""

import getpass
import os
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest
from tools.deploy.release_manifest import ROOT
from tools.deploy.release_staging import Request, send, successful


@pytest.fixture
def ssh_directory():
    assert sys.platform == "linux", "The required transport runs on the Linux CI host"
    # Keep authorized_keys below the runner's owned home so StrictModes stays on.
    with tempfile.TemporaryDirectory(prefix="prl-staging-ssh-", dir=Path.home()) as private:
        yield Path(private)


def test_pinned_loopback_ssh_forced_command_with_real_client_and_private_key(ssh_directory):
    tmp_path = ssh_directory
    assert sys.platform == "linux" and os.environ.get("RUN_ROLLOUT_REHEARSAL") == "1"
    sshd = shutil.which("sshd") or "/usr/sbin/sshd"
    assert Path(sshd).is_file(), "Required staging SSH transport cannot skip"
    for name in ["host", "client"]:
        subprocess.run(
            ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(tmp_path / name)], check=True
        )
    script = tmp_path / "forced.py"
    script.write_text(
        "import sys,tempfile\nfrom pathlib import Path\n"
        + f"sys.path.insert(0,{str(ROOT)!r})\n"
        + "from tests.backend.unit.rollout_fixtures import controller,reference,release\n"
        + "from tools.deploy.release_manifest import canonical,parse\n"
        + "from tools.deploy.release_staging import Request,operate,successful\n"
        + "request=parse(sys.stdin.buffer.read(4097),Request)\n"
        + "with tempfile.TemporaryDirectory() as private:\n"
        + " h=controller(Path(private))\n"
        + " h.runtime.project='prl-staging'\n"
        + " first=h.deploy(reference())\n"
        + " h.runtime.previous_stable=first.stable\n"
        + " h.registry.releases[reference(2)]=release(124,reference())\n"
        + " report=operate(request,h.control,'ghcr.io/example/releases')\n"
        + " print(canonical(report).decode())\n"
        + " sys.exit(0 if successful(request,report) else 1)\n",
        encoding="utf-8",
    )
    authorized = tmp_path / "authorized_keys"
    forced = shlex.quote(sys.executable) + " " + shlex.quote(str(script))
    authorized.write_text(
        'restrict,command="' + forced + '" ' + (tmp_path / "client.pub").read_text(),
        encoding="utf-8",
    )
    authorized.chmod(0o600)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    config = tmp_path / "sshd_config"
    config.write_text(
        f"Port {port}\nListenAddress 127.0.0.1\nHostKey {tmp_path/'host'}\n"
        f"PidFile {tmp_path/'sshd.pid'}\nAuthorizedKeysFile {authorized}\n"
        f"AllowUsers {getpass.getuser()}\n"
        "PasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM yes\n"
        "StrictModes yes\nPermitRootLogin no\nPermitTTY no\nAllowTcpForwarding no\n"
        "PrintMotd no\nPrintLastLog no\nPermitUserEnvironment no\n"
        "X11Forwarding no\nLogLevel ERROR\n",
        encoding="utf-8",
    )
    # sshd requires the privilege-separation directory even for a private listener.
    subprocess.run(["sudo", "mkdir", "-p", "/run/sshd"], check=True)
    process = subprocess.Popen(
        ["sudo", sshd, "-D", "-e", "-f", str(config)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        deadline = time.monotonic() + 10
        while True:
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=1):
                    break
            except OSError:
                assert time.monotonic() < deadline, "Private SSH daemon did not start"
                time.sleep(0.1)
        from tests.backend.unit.rollout_fixtures import reference

        request = Request(
            command="deploy",
            expected_stable=reference(),
            reference=reference(2),
            source_sha="a" * 40,
        )
        pinned = f"[127.0.0.1]:{port} " + (tmp_path / "host.pub").read_text()
        report = send(
            request,
            getpass.getuser() + "@127.0.0.1",
            str(port),
            (tmp_path / "client").read_text(),
            pinned,
        )
        assert successful(request, report)
        wrong_pin = f"[127.0.0.1]:{port} " + (tmp_path / "client.pub").read_text()
        with pytest.raises(ValueError):
            send(
                request,
                getpass.getuser() + "@127.0.0.1",
                str(port),
                (tmp_path / "client").read_text(),
                wrong_pin,
            )
    finally:
        # Kill only the private daemon whose exact PID was returned to this fixture.
        pidfile = tmp_path / "sshd.pid"
        if pidfile.exists():
            pid = int(pidfile.read_text().strip())
            assert pid > 1 and str(config).encode() in Path(f"/proc/{pid}/cmdline").read_bytes()
            subprocess.run(["sudo", "kill", "-TERM", str(pid)], check=True)
        else:
            process.terminate()
        process.wait(timeout=10)
