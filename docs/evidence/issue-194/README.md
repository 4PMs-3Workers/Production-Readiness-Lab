# MOBILE-05 verification · 2026-12-25

Refs #194. [Requirements and test map](../../tasks/mobile-support-intake.md) · [Proposed PR](pull-request.md).
Local results only. Android and iOS acceptance remain open.

## Provenance

- Planning commit 1872f58a581c18b0d4b74683500a1c222abe3cde. Fetched develop a8e9943bb817424a5fdce2621a53097c9d01ba4a.
- Feature branch feature/mobile-194-completion. See the PR checks for current head and candidate identities.
- Windows, Node 24.19.0, npm 12.2.0, TypeScript 6.0.3, Expo 58.1.5, RN 0.88.2, app 0.1.0. CI sample origins and identifiers for export only. No signed build.
- Local Linux Docker, disposable internal network, no published ports. Python 3.11.18, FastAPI 0.143.0, pytest 9.0.3 (test image ed7e6ef285ee), mysql:8.4.11. Alembic head 20261212_1200_support. OpenAPI blob d079b3b9c740700a76a99ff2e27a00a73ba622ba. No hosted test target used.

Previous local suite and SQL evidence on 2453bb555ed0e2a33603267797db928986996780 after #190 PR #199 and Expo Go PR #202 merged. PR #206 remains on integration/mobile-portal-base and is not part of develop.

## Redacted results and rerun

Run from repository root with LF checkout and repository pins. The CI workflow defines the four sample Expo environment variables in src/mobile/.env.example.

| Command                                                                                                                                                                                                                              | Observed                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| npm ci --prefer-offline --no-audit --no-fund                                                                                                                                                                                         | 1260 packages, unchanged lock. npm blocked the unapproved @parcel/watcher install script. No policy changes. |
| npm --workspace src/mobile run format:check                                                                                                                                                                                          | Initial Windows checkout warned on 33 existing CRLF files. Passed on LF source.                              |
| npm --workspace src/mobile run lint                                                                                                                                                                                                  | Passed                                                                                                       |
| npm --workspace src/mobile run typecheck                                                                                                                                                                                             | Passed after annotating the recovery cursor result                                                           |
| npm --workspace src/mobile run test                                                                                                                                                                                                  | 10 suites, 77 passed, 0 failed or skipped on 2453bb5                                                         |
| npm --workspace src/mobile run check:dependencies                                                                                                                                                                                    | Dependencies up to date                                                                                      |
| npm --workspace src/mobile run check:bundle                                                                                                                                                                                          | Android and iOS JS exports, no device runtime                                                                |
| python -m pytest --require-mysql -q --tb=short --show-capture=no -p no:cacheprovider tests/backend/integration/test_support_intake.py tests/backend/integration/test_support_timeouts.py tests/backend/unit/test_support_contract.py | 45 passed in 271.81s, zero failed or skipped                                                                 |
| [Adapter driver](live.cjs) and [fixture bridge](test_live.py)                                                                                                                                                                        | 1 passed in 12.75s with --require-mysql, zero failed or skipped                                              |

RED on the new duplicate service weekday assertion with [5,5]. The context validator accepted an invalid calendar. GREEN after checking strict order, range and D+1.
[Unit](../../../tests/mobile/unit/support.test.ts) covers slot metadata, offsets, Unicode, receipts, history, link permissions and redacted errors.
[Component](../../../tests/mobile/components/support.test.tsx) covers normalized submit, stale review, booking and duration readback, text removal, candidate restart, terminal actions, staff denial, uncertain retries and barrier restoration.
These tests use a mock mobile transport or mock request method. They do not exercise a platform vault.

### API and database

Run only on a disposable checkout with synthetic accounts from the existing people fixture, a fresh MySQL 8.4 server and MYSQL_TEST_URL supplied privately. The fixture creates and drops its own UUID schema. No demo reset. The probe ran in a throwaway container with the tests copied to /tmp/tests, the checkout mounted read-only at /workspace and Node 24.15.0 from the local Linux image for the subprocess only. Compile with the pinned workspace compiler on the host.

```sh
dest=$(mktemp -d)
node src/mobile/node_modules/typescript/bin/tsc --ignoreConfig --strict --skipLibCheck --target es2022 --module commonjs --outDir "$dest" src/mobile/lib/api/client.ts src/mobile/features/support/model.ts
cp docs/evidence/issue-194/{test_live.py,live.cjs} "$dest/"
# Mount dest as /probe in the disposable test container with node on PATH
cp -r /workspace/tests /tmp/tests
cp -r /probe/* /tmp/tests/backend/integration/
PYTHONPATH=/tmp:/workspace/src/backend python -m pytest --require-mysql -q --tb=short --show-capture=no -p no:cacheprovider -c /workspace/pyproject.toml /tmp/tests/backend/integration/test_live.py
```

The injected transport exchanges fixture traffic privately with HTTPX ASGI. Do not log the pipe. Actual adapter identity, CSRF and expected headers run against FastAPI. HTTPX owns lab cookies. This does not exercise native TLS or native cookie persistence.

| Observation via independent DB sessions        | Result                                                                                                                                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| v1 submit → v2 ask → v3 resubmit → v4 classify | Appointments +0, decisions +4, receipts +4, audits +4. Submit/resubmit addressed to each active admin, inquiry/classification to owner.                                                                     |
| v4 slots → v5 book and replay                  | One linked UPCOMING appointment for owner (+1 active quota), decisions +1, receipts +1, audits +2 (SUPPORT_BOOK and APPOINTMENT_CREATED), notices +2 (student and assigned staff). No extra support notice. |
| Readback                                       | BOOKED v5, five versions, actual duration, staff appointment link and three-field summary. Admin detail excludes appointment link. Original submit receipt replayed after booking.                          |

The existing support suite separately checks response loss, policy races, quota, storage constraints, historical OTHER and linked appointment lifecycle. No fresh whole-system upgrade, demo reseed or full T02/T14 rehearsal.

## Device runbook and integration gaps

Both Android and iPhone are **not run**. No approved reachable HTTPS pair, application identifiers, installed PRL development clients or connected test devices were verified. No OS versions, build IDs, screenshots or native passes are available. #196 owns distribution.

1. Recheck #190 transport on both devices. Bind #191 host.support to studentTarget and Host.appointment to the owner detail route with server ID. Bind #192 assigned detail to staffTarget. Preserve #193 admin entry and #195 recipient links. The current workspace exposes student and admin routes and foundation inbox links. The other appointment workspaces are absent on this branch.
2. With approved test configuration and Android dev APK and iPhone Expo Go run npm --workspace src/mobile run start. Verify cookie, identity, CSRF, logout and reauthentication per #190 before testing. Use the isolated [intake runbook](../../tasks/support-intake-runbook.md).
3. On each OS capture build/OS/model, source and API SHA, redacted screenshots of submit, admin queue/profile, ask, supplement/history, candidate choice, slot metadata, confirmation, readback, staff summary and inbox. Repeat stale review, authorization loss, empty/error, keyboard/back, double press, background and process death. Match fresh DB deltas above and verify all open-state closes/withdrawals and older OTHER links.
4. Retain redacted evidence only. Recheck both required merge checks against the actual current merge candidate and request independent approval after the final push.
