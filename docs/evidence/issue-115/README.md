# QA-02 / issue #115 — Compose fixture encoding

Fresh local observations on **8 December 2026**, starting from latest `develop`
`4027eef0b91be3796908be7b81d71881f49d5272`. This change fixes a test-harness file boundary;
it does not demonstrate or repair application data corruption.

## Contract and scope

`ComposeAcceptance._write_env_files()` writes its four private `.env` fixtures with
explicit `encoding="utf-8"`. Host locale and Python UTF-8 mode do not determine the
file encoding. TLS origin, role credentials and percent-encoded database URLs remain
unchanged. Existing private-file `chmod(0o600)`, target/ownership checks and full
acceptance opt-in behavior are preserved. No deployment/business code, schema,
database encoding, timeout or system locale is changed.

The named TLS-origin unit test already reads its runtime fixture explicitly as UTF-8;
it additionally decodes seed bytes as UTF-8 and compares the original Unicode value.
The separate regression uses Vietnamese text, an emoji and NFC/NFD forms in a fresh
Python process with `-X utf8=0`, `PYTHONUTF8=0` and locale coercion disabled. On Windows
it inherits the actual default encoding; on Linux its **child process only** selects
the C locale. A control write without an encoding must reject the same Unicode sample,
preventing a passing regression that accidentally relies on a Unicode default.

The real fixture writer then creates all four files. Tests assert strict UTF-8 decode,
no BOM, exact raw/percent-encoded values and requested HTTPS origin, owned scratch
paths, and POSIX file mode where applicable. Docker is not invoked. The probe explicitly
disables Compose acceptance in its own environment and reports only safe metadata.
Synthetic fixture values and generated env files remain in private temporary paths;
they are not copied into reports or uploaded as artifacts.

## Observed Windows verification

The isolated interpreter reported `platform=win32`, `utf8_mode=0`, and default encoding
`cp1252`. Before the fix, the issue's named focused test failed with `UnicodeEncodeError`
in `Path.write_text` before its intended assertion (one failure, 0.54 seconds).
`PYTHONUTF8=1` was not used for the fix or the checks below.

| Verification | Result |
|---|---|
| Named TLS-origin test and backup-job fixture unit family after the boundary fix | 8 passed, 0.48 seconds. |
| Isolated NFC/NFD regressions | Both report CP1252, UTF-8 mode off, failing legacy control, four UTF-8 env files and exact round trips. |
| Complete affected fixture/Compose contract unit families | 69 passed, zero skipped, 1.68 seconds. |
| Exact portable CI smoke selection | 4 passed, zero skipped, 1.16 seconds. |
| Black/Ruff workflow scope plus the changed container harness | 454 files unchanged / passed. |
| Whole-project Pyright | Zero errors, warnings or informations. |
| Changed workflow | Prettier passed; existing full acceptance flags unchanged. |

Fixed fixture/regression source is `eabbbdb7ab3b093301255f877f04e171568188c0`.
The [source and safe metadata record](source-and-results.json) identifies exact Git
blob bytes, declared schema pin and the focused CI matrix. The matrix runs these
fixture tests on Windows and Ubuntu with UTF-8 mode disabled, independently of Docker.
Inspect CI on the final PR head for fresh Linux/Windows results; the local observations
above are Windows results, not a claim about an uncompleted GitHub run.

## Reproduction and checks

From the repository root with the pinned dependencies installed:

```sh
python -X utf8=0 -m pytest tests/backend/unit/test_task6_compose_contracts.py::test_compose_acceptance_writes_requested_tls_origin_into_runtime_env -q
python -X utf8=0 -m pytest tests/backend/unit/test_compose_env_encoding.py tests/backend/unit/test_task6_compose_contracts.py tests/backend/unit/test_backup_job.py -q
python -X utf8=0 -m pytest tests/backend/unit/test_compose_env_encoding.py tests/backend/unit/test_task6_compose_contracts.py::test_compose_acceptance_writes_requested_tls_origin_into_runtime_env tests/backend/unit/test_backup_job.py::test_compose_acceptance_writes_host_job_compatible_secret_files -q -s
```

The first command reproduces the original failure on the baseline under Windows
CP1252 and succeeds on the fixed source. `-X utf8=0` overrides an inherited
`PYTHONUTF8=1`; no machine-wide locale changes are necessary. The second command is
the complete affected local unit family; the third is the Windows/Linux CI smoke.

Local verification did not run the full Docker acceptance suite because no application
or deployment runtime path changed. The pre-existing mandatory container acceptance
job and its opt-in controls remain unchanged. The new portable fixture job requires
at least four tests and zero skips, and does not archive env files or raw child failures.
