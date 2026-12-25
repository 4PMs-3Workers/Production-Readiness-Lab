# Appointment reminder verification · #169

Local verification on 15–16 December 2026 (UTC+07). All participants and consultation
data were synthetic. See the [functional matrix](../../tasks/appointment-reminder-acceptance.md)
and [operating limits](../../tasks/appointment-reminders.md).

## Tested identity

| Item | Identity |
| --- | --- |
| Base and tested source | `develop` at `c50bcad56c0a039af910feabef87bccb9fac1e3e`, application and tests at `22676dc9ad84630aa0c6a3e3ab13481fb16fe3d2` with the patched lockfile below for the final build and browser run |
| Backend | CPython 3.12.14, editable installation on Windows. Git tree `src/backend` = `093d5a4c0bdc8f4e9485af256fb92c42d7d1175b`. Worker and tests at `ba78e2e4a10adf176f4dec8db46c1715650abc7a` |
| Live inputs | Git blobs for scanner `aca2c8cd32827b8db7c475f308aaf7378800872f`, polling `f914fd8eae835625c7f6d3708619a65d3003de09`, delivery `96af5c13faf2976820a16684fcec98f29a8b3cee`, discovery `d76a2e7fe369ca0b2e1ae0e024fd83bce8cae92d` and rehearsal `c369303857107bacb92c77aa423633a4e4910ba9`. Captured before the run and compared with the committed files |
| Contract | Git blob `docs/api/openapi.yaml` = `63826cb4c1339d159deee162460a8cd64b6fd891` |
| Database | Docker `mysql:8.4.11` at `mysql@sha256:24989179f58856db763f418010c1169fecc944e3ec1ea7e921572d83eb070f70`, disposable MySQL server on loopback with an isolated database per fixture, Alembic and accepted revision `20261212_1200_support` |
| Frontend | Node 24.19.0, npm 12.2.0, Next 16.4.6, Playwright 1.64.0. Git tree `src/frontend` = `6d45fbbe8ccdf2d80c11775306e996c0ee112e8b`, lockfile Git blob `3c0a3454e52eec42f43eaebcdc8cabe688e2e81a` |
| Served artifact | Local Next production build ID `zzXi-9fZWTt_y7tQ7Ts-U`, SHA-256 of `.next/build-manifest.json` = `503fd0b680868a7363aceb4e27cd9606f24833410ba17674cbf86056a6292dae` |

## Live boundary · real clock

The explicit [live rehearsal](../../../tests/backend/integration/worker/live_reminder.py)
created a valid appointment through the booking service, verified the persisted
start and ran the continuous worker without a browser. MySQL supplied real UTC
time throughout. The isolated service used `Etc/GMT-12` (UTC+12), a 00:15–02:00
window on the following business day, a 15-minute grid, a 30-minute purpose,
seven-day horizon and a quota of three. This lets the booking satisfy the
next-day rule while the observer waits across midnight. No host clock or
appointment timestamp was adjusted. Worker polling was 5 s, batch size 100,
heartbeat 15 s, grace 30 s and request/query/lock budgets 3/1/0.5 s.

| MySQL UTC on 2026-12-15 | Observation |
| --- | --- |
| 11:57:22.041284 | Booking service created the upcoming appointment for 12:15:00 UTC |
| 11:59:58.027992 | Last check with no reminder rows |
| 12:00:00.000000 | Scheduled boundary |
| 12:00:02.435684 | Worker scan |
| 12:00:02.485516 | Equal creation timestamps on two rows, one per verified participant |
| 12:00:02.660390 | Separate session had observed both committed rows |

**Passed** in 164.66 s with 33 successful scans, two sends, zero errors and
2.485516 s creation lag. [Sanitized timestamps and counters](live.json) come
from this run after the session cleanup change. The earlier rehearsal with a
different scanner build is excluded from these figures. The 60-second target
concerns creation, independent of when someone opens the inbox.

## Controlled tests and browser checks

| Check | Observed result |
| --- | --- |
| Worker, reminder and notification selection with required MySQL | 125 passed, zero skips in 460.87 s. Includes controlled UTC boundaries, actual InnoDB lock waits in both orders, lost commit acknowledgement, process restarts, expiry and shutdown |
| Worker unit files | 64 passed, including polling tests also present in the selection above |
| Notification component and adapter selection | 62 passed across six files, including confirmed timezone rendering and non-overlapping badge refresh |
| Real API inbox browser suite | [22 passed](api-summary.json), 11 per Chromium desktop/mobile project, no retries or global errors. The four reminder runs are at `notification-inbox.spec.ts:60:7` |
| Static checks and production build | Ruff and Black clean, Pyright zero errors/warnings, exported OpenAPI matched, Prettier, lint, TypeScript and Next build succeeded |

The first expanded run had a failure in the unread-pipe shutdown test while
other builds were running. It detected a connection outstanding at shutdown.
Reminder sessions now use the worker's bounded cleanup and shutdown deadline.
The final run includes the unchanged pipe assertions and a new blocked-reminder
shutdown and restart test.

The MySQL service fixtures use request/query/lock budgets of 20/10/5 s for
business operations and lock barriers. Deadline tests set their own budgets.
Controlled clocks substitute the repository clock only inside the relevant tests.
The browser suite creates a booking through the UI, shifts that isolated row into
the next ten minutes and invokes the worker twice. API reads, writes, cookies,
authorization and notifications are real. These fixtures prove behavior and
deduplication. The live run above supplies the timing measurement.

The initial GitHub dependency check flagged the inherited `semver` versions
under [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6).
Only the three affected lockfile entries changed, to 6.3.2 and 7.8.6. The local
lockfile audit returned zero findings. Rebuild and browser verification used
the patched dependencies. No policy or advisory exception was changed.

## Commands

Run from the repository root after the normal editable backend and locked
frontend setup. Supply `MYSQL_TEST_URL` privately for a dedicated, permitted,
disposable MySQL server with schema creation and lock-observer access. Local
wrappers provisioned a fresh labeled container and network for each database
suite, passed the URL by environment, then removed only the owned resources.
The commands below are the underlying checks. Keep the live file explicit
and allow up to an hour for its next business-day slot.

```powershell
$py = '.venv/Scripts/python.exe'
& $py -m pytest tests/backend/integration/worker/live_reminder.py -s -q --junitxml=build/issue169/live2.xml --require-mysql
& $py -m pytest tests/backend/integration/worker tests/backend/unit/test_worker_polling.py tests/backend/unit/test_reminders.py tests/backend/unit/test_notification_openapi.py tests/backend/unit/test_notification_service.py tests/backend/unit/test_notification_schemas.py tests/backend/unit/test_notification_repository.py tests/backend/integration/test_notifications.py -q -ra --junitxml=build/issue169/worker2.xml --require-mysql
& $py -m pytest -q tests/backend/unit/test_worker_alert_probe.py tests/backend/unit/test_worker_cli.py tests/backend/unit/test_worker_metric_semantics.py tests/backend/unit/test_worker_observability.py tests/backend/unit/test_worker_polling.py tests/backend/unit/test_worker_publishing.py tests/backend/unit/test_worker_reporting.py tests/backend/unit/test_worker_resources.py tests/backend/unit/test_worker_shutdown.py tests/backend/unit/test_worker_telemetry_ownership.py --junitxml=build/issue169/workerunit.xml
& $py -m ruff check src/backend tests/backend tools/scripts/frontend_e2e_backend.py
& $py -m black --workers 2 --check src/backend tests/backend tools/scripts/frontend_e2e_backend.py
& $py tools/scripts/export_openapi.py --output build/issue169/openapi.yaml
if ((git hash-object build/issue169/openapi.yaml) -ne (git rev-parse HEAD:docs/api/openapi.yaml)) { throw 'OpenAPI mismatch' }
npm exec --yes --package=pyright@1.1.407 -- pyright --pythonpath .venv/Scripts/python.exe
```

```powershell
$env:FRONTEND_E2E_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
$env:PYTHONPATH = 'src/backend'
$env:PYTHONUTF8 = '1'
$env:NEXT_PUBLIC_APP_MODE = 'api'
$env:API_UPSTREAM_URL = 'http://127.0.0.1:8101'
$env:NEXT_TELEMETRY_DISABLED = '1'
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm update semver --package-lock-only --ignore-scripts --no-audit --no-fund --prefer-online
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm audit --package-lock-only --json > build/issue169/npm-audit.json
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm install --ignore-scripts --no-audit --no-fund
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm ls semver --all
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm --workspace src/frontend run build
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm --workspace src/frontend run test:e2e:api -- notification-inbox.spec.ts
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm --workspace src/frontend run format:check
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm --workspace src/frontend run lint
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm --workspace src/frontend run typecheck
npm exec --yes --package=node@24.19.0 --package=npm@12.2.0 -- npm --workspace src/frontend run test -- notification --maxWorkers=2
```

The API harness serves the app on loopback port 3101 with the API on 8101,
one Playwright worker, browser timezone `America/Los_Angeles`, no retries and
no traces. Only the safe reporter summary is preserved here. No deployment
or registry publication was performed in this verification. Review, CI on the
PR head, release digest selection and capacity checks on the intended target
remain separate steps. A single live appointment cannot establish sustained
latency or availability under production load.
