# Issue #191 • local verification, 2026-12-24

Refs #191. **Open, physical acceptance blocked.** See [design and requirement map](../../tasks/mobile-student-workspace.md),
[physical checklist](devices.md) and [PR draft](pull-request.md).

## Provenance

| Item | Observed value |
|---|---|
| Feature branch | feature/mobile-student-workspace, isolated worktree, uncommitted changes |
| Fetched develop and feature HEAD | cc88ac34145770cab08e465a30c773e0449ec19c (fast-forward after #197) |
| Feature commit / merge preview | None. No approved commit or PR yet. No hosted result can attest to this diff. |
| Detached scaffold used only for local checks | [PR #198](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/198) head 95f4ce9aae12ac0fed97e1d064bde88b87a41592, common base cc88ac3. Its GitHub merge ref belongs to #198 only. |
| API | develop /api/v1, docs/api/openapi.yaml Git blob d079b3b9c740700a76a99ff2e27a00a73ba622ba, Alembic 20261212_1200_support |
| JS | Windows, Node 24.19.0, npm 12.2.0, TS 6.0.3, Expo 58.1.5, React 19.3.0, RN 0.88.2, Jest 30.5.2, jest-expo 58.0.18 |
| Service | Linux Docker, Python 3.11.18, FastAPI 0.143.0, Pydantic 2.14.1, SQLAlchemy 2.0.44, pytest 9.0.3. PHP not applicable. |
| Docker images | Local test dependencies ed7e6ef285eeb4877bd2b30fc2a36a5de58ec430486af50c5e5cfb78e71e1683, mysql:8.4.11 0f51e63e537a1f176423fa03ef559aabe6fa4372a53160a44bc7e75da7d15364 |
| Device / OS / build ID | None. Android and iOS development builds BLOCKED. No screenshots, APK, TestFlight or production deployment. |

Reviewed #191 and related #190, #194–196 (open), #124, #125, #185 and PR #186 (closed).
Initial base 1872f58a581c18b0d4b74683500a1c222abe3cde and initial scaffold
7b9ade252bb7880b79b6ca0be24d19f9ed6b5a0c were superseded during verification.
Git diff confirms identical backend, backend tests and OpenAPI across the base update
and identical mobile scaffold and lockfile across the two preview heads. The elapsed-time
label from #197 is display-only. API state and query filters remain unchanged.
No issue comments were returned for #191. #198 explicitly excludes the session and device
slice. No backend, schema, cookie, origin, dependency, CI or web source changes.

## Checkbox status

PASS applies to the stated local layer only. A blocked device or host column remains open
regardless of the local results. File names reference src/mobile/features/student,
tests/mobile/student and tests/backend/integration.

| #191 checkbox | Implementation | Local test / result | Integrated status |
|---|---|---|---|
| S1 home, profile, booking to result | workspace, booking, use-booking | workspace.test, live probe PASS | BLOCKED #190 |
| S2 existing API through service | api, wire | api.test + live probe PASS | BLOCKED verified native transport |
| S3 list/filter/history/cancel/room | appointments, calendar | workspace.test, elapsed.test and test_mobile_student_journey PASS | BLOCKED devices |
| S4 pending ID/version, accept/decline | api.resolve, appointments | api.test + live probe PASS | BLOCKED devices |
| S5 missing profile, dates, empties, conflicts | errors, calendar, use-booking | api.test, workspace.test and backend policy suite PASS | BLOCKED physical refresh UX |
| S6 support and no new OTHER | separate support/new hooks | workspace.test PASS | BLOCKED #194 |
| S7 same key, uncertainty, duplicate taps, restart | recovery | recovery.test and live replay PASS with test storage | BLOCKED #190 protected storage and process kill |
| A1 complete real-phone journeys | all screens | service journeys PASS | BLOCKED 0/2 phones |
| A2 competing slot, quota, eligibility | stale controls, typed failures | workspace.test and policy/concurrency suite PASS | BLOCKED device walkthrough |
| A3 single persisted effect set | recovery, create | FastAPI + MySQL forced loss and replay PASS | BLOCKED native termination |
| A4 ownership, profile, timezone, switching | keyed host, active guard, wire | same-name user 404, late reads, scope and date tests PASS | BLOCKED native cookie lifecycle |
| #195 and #196 | inbox, changed, typed navigation, device plan | callbacks exercised with test host | NOT RUN actual inbox or beta |
| Required merge CI / Immutable candidate verified | unchanged | NOT RUN | BLOCKED pending approved head and specific candidate |

## Local execution

### Expo overlay

Create a detached checkout of the scaffold at the recorded SHA. Copy only the feature and
student test directories from the #191 worktree into the same paths. Use Git LF bytes for
the mobile workflow inputs. Example from the scaffold root with pinned Node/npm on PATH:

```sh
npm ci --no-audit --no-fund
npm audit --package-lock-only --audit-level=high
npm run format:check -w @prl/mobile
npm run lint -w @prl/mobile
npm run typecheck -w @prl/mobile
TZ=America/Los_Angeles npm test -w @prl/mobile
EXPO_OFFLINE=1 npm run check:dependencies -w @prl/mobile
EXPO_OFFLINE=1 npm run check:bundle -w @prl/mobile
```

- PASS 51/51 Jest cases in six suites, including 43 new and eight scaffold cases.
  Strict typecheck, lint and formatting PASS. Lock audit found zero vulnerabilities.
  npm reported the existing @parcel/watcher install script blocked. No scripts were approved.
  Expo offline compatibility PASS using the bundled map only.
- Bundle checks set EXPO_NO_TELEMETRY=1 and the four example config values for export only.
  To include unmounted code, temporarily import StudentWorkspace from
  ../features/student/workspace in the detached app/index.tsx and assert its type is function.
  Restore the file after export. Android a979c9ddd201b4034e2db4b659cdb6f3 and iOS
  f1f6ba3f7e70c05be30719b9e6e708ca PASS (Hermes bundle filenames).
  No login, protected write, screen interaction or HTTPS connection is implied by export.
- Earlier runs exposed an effect lint issue (fixed by keying the result by request), a
  first-render timeout (two consecutive 39/39 runs then expanded passing suites with the
  unchanged timeout) and CRLF formatting warnings on 18 original scaffold files. Verified
  index LF versus checkout CRLF, used the original LF bytes in the detached preview only.
- PASS 71/71 focused web tests across nine files on the refreshed preview. From src/frontend
  ran `vitest run --config vitest.config.ts api-appointments api-booking-recovery appointment-status-label booking-context-resource booking-resource booking-submission proposal-confirmation proposal-detail-sync proposal-panel --maxWorkers=2`
  with the pinned workspace binary. Full web suite, browser E2E and OpenAPI regeneration
  NOT RUN. No web or shared contract change in this patch.

### Real backend and database

Created an internal-only Docker network and a fresh MySQL 8.4.11 container with a generated
disposable password, no published ports or reused data. Pass MYSQL_TEST_URL via the test
environment only. Use a disposable MySQL account able to create and drop fixture schemas.
Never point the test runner at shared data. Each mysql_engine fixture checks the server
version, creates a unique schema, runs migrations and removes that schema on teardown.
The backend image provided dependencies only. Copied current src/backend, tests,
alembic.ini and pyproject.toml into a clean Linux directory. Set PYTHONPATH to that directory's
src/backend and root first. Tests call the real FastAPI app via HTTPX ASGITransport.

```bash
python -m pytest --require-mysql -q tests/backend/integration/test_mobile_student_journey.py
python -m pytest --require-mysql -q --tb=short \
  tests/backend/integration/test_{appointments_api,booking_quota_configuration,student_cancellation,student_appointment_history,change_proposal_http,appointment_location,routing_policy,student_profile,availability_endpoints,booking_context,change_proposal_boundaries,booking_concurrency,change_proposals,change_proposal_safety}.py
black --check tests/backend/integration/test_mobile_student_journey.py
ruff check tests/backend/integration/test_mobile_student_journey.py
pyright tests/backend/integration/test_mobile_student_journey.py
```

- PASS 3/3 new journeys, 35.81 s on the standalone run. Black, Ruff and Pyright PASS
  on the new test. Used Pyright 1.1.407 with Linux Node 24 and the image's Python executable
  because the offline image has no nodeenv download. The repository .venv was absent.
- PASS 6/6 combined run of the new journeys and the probe below on cc88ac3, 65.25 s.
- PASS 290/290 selected backend regression cases in 1,418.62 s, zero skips with --require-mysql. Started on 1872f58. The relevant input trees are byte-identical on cc88ac3. The isolated MySQL container and network were removed after verification.
- Initial Windows bind-mounted run stopped at 49 passed and one deadline failure before
  handler entry in test_appointments_api. Re-ran the complete selection in the Linux
  filesystem without modifying app settings, tests or deadlines. During test development
  corrected the persisted description column reference to other_reason.

### TypeScript against FastAPI

PASS 3/3 additional contract probes (27.47 s). [Node driver](live.cjs) runs compiled
StudentApi and BookingRecovery. [Fixture bridge](test_live.py) uses the existing authenticated
HTTPX test client and actual MySQL data. Only the local subprocess pipe carries synthetic
request/response data. Do not run the driver standalone, capture the pipe or use real accounts.
This is a test-only transport with an in-memory record and synthetic session generations.
The production host must supply verified native transport and durable storage.

In a disposable copy with the scaffold dependencies, Python dependencies, Linux Node on PATH
and isolated MYSQL_TEST_URL, run from the root. Keep generated JS out of the feature diff.

```bash
dest=tests/backend/integration
node src/mobile/node_modules/typescript/bin/tsc --strict --skipLibCheck --target es2022 \
  --module commonjs --outDir "$dest" src/mobile/features/student/{api,recovery}.ts
cp docs/evidence/issue-191/{live.cjs,test_live.py} "$dest/"
python -m pytest --require-mysql -q --show-capture=no "$dest/test_live.py"
```

### Sanitized HTTP and SQL observations

The table summarizes asserted responses and SQLAlchemy reads in the isolated fixture.
IDs are replaced by A (student), B (same-name different student), X (appointment) and P
(proposal). No headers, cookies, key values, notes or real data retained.

| Request sequence | Expected and observed |
|---|---|
| A login, profile/routing, purposes, eligible staff, context, availability | 200, complete routing, matching revision, first D+1 slot at 08:00 Asia/Ho_Chi_Minh |
| POST appointments, discard 201 at transport after commit | One owned row before retry, fixture staff/purpose, 01:00–01:30 UTC, 30 minutes, UPCOMING, text unchanged |
| Logout, GET appointments, sign in again, replay same payload and key | 204, 401, 200, 200 with original X. New key competing for that start returns 409 BOOKING_CONFLICT. Creation totals remain 1/1/2 |
| STAFF creates P then PUT location while pending | 201 then 200, history version 2, pending ID still P. B sees 404 for X and its history |
| Separate fixtures at quota 1, POST P/accept or P/decline with {} or X/cancel with {} | 200. ACCEPTED moves X to 01:30 UTC and preserves room. DECLINED or CANCELLED leaves X cancelled at original start. Direct room survives |
| Repeat each operation and creation replay after mutation | Equal resolution/receipt, stable counts. One resolution audit and two notices for that action, seven notices overall including the one room notice |
| Change quota to 2 with UPCOMING and CHANGE_PENDING, then raise to 4 and lower to 2 | 409 BOOKING_QUOTA_EXCEEDED at two with no added creation audit or notices. Fourth distinct booking returns 201 at four. Lowering to two preserves all four and rejects another create |

Equivalent aggregate checks for a dedicated schema before proposal creation, after replay
and conflict, use bound test IDs only. The tests also compare the exact recipient set and
re-read the current room, status and interval after the final mutation.

```sql
SELECT COUNT(*) FROM appointments;
SELECT COUNT(*) FROM audit_events WHERE action = 'APPOINTMENT_CREATED';
SELECT COUNT(*) FROM notifications WHERE event_type = 'APPOINTMENT_CREATED';
SELECT status, starts_at, ends_at, duration_minutes, location
FROM appointments WHERE id = :binary_appointment_id;
```

For the single-booking journeys the first three counts are 1, 1 and 2. The additional
nondefault quota fixture starts with two pre-seeded rows, so its rejection deltas are
measured independently. No raw server logs are included. Test transport interruption is injected at the ASGI response boundary. There is no claim of a physical network outage or OS-level termination.
