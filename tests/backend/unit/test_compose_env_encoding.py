"""Exercise the real fixture writer with UTF-8 mode disabled in a fresh process."""

import json
import os
import subprocess
import sys
import unicodedata
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
PROBE = r"""
import json
import os
import stat
import sys
from pathlib import Path
from urllib.parse import quote
from tests.containers import test_compose_acceptance as acceptance

scratch = Path(sys.argv[1])
sample = json.loads(sys.argv[2])
assert sys.flags.utf8_mode == 0
assert acceptance.RUN is False
with (scratch / 'default-encoding-control.txt').open('w') as control:
    default_encoding = control.encoding
    try:
        control.write(sample)
    except UnicodeEncodeError:
        legacy_rejected_unicode = True
    else:
        legacy_rejected_unicode = False
assert legacy_rejected_unicode, 'The probe must exercise a non-Unicode default encoding'

stack = acceptance.ComposeAcceptance.__new__(acceptance.ComposeAcceptance)
stack.scratch = scratch
stack.origin = 'https://app.example.invalid:23456'
stack.db_passwords = {
    role: 'fixture-' + role + '-' + sample for role in ('root', 'migration', 'runtime', 'seed')
}
stack.seed_passwords = {
    role: 'fixture-' + role + '-' + sample for role in ('ADMIN', 'STAFF', 'STUDENT')
}
files = stack._write_env_files()
assert set(files) == {
    'PRL_DB_ENV_FILE', 'PRL_RUNTIME_ENV_FILE', 'PRL_MIGRATION_ENV_FILE', 'PRL_SEED_ENV_FILE'
}
values = {}
for variable, name in files.items():
    path = Path(name)
    assert path.parent == scratch.resolve()
    raw = path.read_bytes()
    assert not raw.startswith(b'\xef\xbb\xbf')
    values[variable] = dict(line.split('=', 1) for line in raw.decode('utf-8').splitlines())
    if os.name != 'nt':
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
db = values['PRL_DB_ENV_FILE']
assert db['MYSQL_ROOT_PASSWORD'] == stack.db_passwords['root']
for role in ('migration', 'runtime', 'seed'):
    assert db['PRL_' + role.upper() + '_PASSWORD'] == stack.db_passwords[role]
    assert values['PRL_' + role.upper() + '_ENV_FILE']['DATABASE_URL'] == (
        'mysql+asyncmy://prl_' + role + ':'
        + quote(stack.db_passwords[role], safe='') + '@mysql/prl'
    )
assert values['PRL_RUNTIME_ENV_FILE']['APPLICATION_ORIGIN'] == stack.origin
seed = values['PRL_SEED_ENV_FILE']
for role, expected in stack.seed_passwords.items():
    assert seed['DEMO_' + role + '_PASSWORD'] == expected
print(json.dumps({'platform': sys.platform, 'utf8_mode': sys.flags.utf8_mode,
    'default_encoding': default_encoding, 'legacy_rejected_unicode': legacy_rejected_unicode,
    'utf8_env_files': len(files), 'roundtrip_exact': True}))
"""


@pytest.mark.parametrize("normalization", ["NFC", "NFD"])
def test_compose_env_roundtrip_under_non_utf8_default(tmp_path, normalization):
    sample = unicodedata.normalize(normalization, "Tư-vấn-sinh-viên-Đặng-🔐")
    env = {
        **os.environ,
        "PYTHONUTF8": "0",
        "PYTHONCOERCECLOCALE": "0",
        "RUN_COMPOSE_ACCEPTANCE": "0",
    }
    env.pop("PYTHONOPTIMIZE", None)
    if os.name != "nt":
        env.update(LC_ALL="C", LC_CTYPE="C", LANG="C")
    result = subprocess.run(
        [sys.executable, "-X", "utf8=0", "-c", PROBE, str(tmp_path), json.dumps(sample)],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=30,
        check=False,
    )
    # Environment files contain synthetic credentials and stay in private tmp_path;
    # do not forward child output/tracebacks if a fixture assertion fails.
    returncode = result.returncode
    assert returncode == 0, "Isolated non-UTF-8 fixture probe failed"
    try:
        report = json.loads(result.stdout)
    except json.JSONDecodeError:
        pytest.fail("Fixture probe did not return safe metadata", pytrace=False)
    assert report["utf8_mode"] == 0 and report["legacy_rejected_unicode"] is True
    assert report["utf8_env_files"] == 4 and report["roundtrip_exact"] is True
    stderr_empty = not result.stderr
    assert stderr_empty, "Fixture probe unexpectedly wrote to stderr"
    print("COMPOSE_ENV_ENCODING " + json.dumps({**report, "normalization": normalization}))
