# Issue #191 integration evidence

## User-approved merge scope — 2026-12-25

The user explicitly deferred the remaining acceptance items so they no longer
block merging PR #211 or completing #191 under this revised scope. This decision
supersedes earlier statements below requiring all physical A1–A4 evidence and
the #194 support route before merge/closure.

- Physical Android/iPhone journeys, candidate APK signing/device validation and
  physical process-termination recovery are deferred to the #196 delivery handoff,
  with advanced native lifecycle/recovery validation tracked by #207.
- The unavailable support entry point remains follow-up integration with #194.
- These checks are NOT RUN/deferred, not PASS. Mocked storage, bundle exports and
  API harnesses do not prove physical behavior. Whole-vault-loss detection remains
  a disclosed limitation for native recovery follow-up.
- Current-head CI, preserved tests/security contracts and independent review still
  apply. No self-approval or self-merge is authorized. #191 may be closed after the
  reviewed implementation merges under this revised scope.

## Review corrections on develop bdfe956

Three findings reviewed at a417760 were reproduced before correction: purpose
duration mismatch surfaced as INVALID_RESPONSE; uncertain replay retained a
definitively rejected 404 intent; acceptance confirmation omitted the effective
room after a direct room save. Duration mismatch now resets the catalog selection
through CATALOG_STALE. Booking replay NOT_FOUND releases its intent; ambiguous
responses retain their protection. Acceptance shows the version-selected effective
room while historical proposal text remains unchanged.

Current regression results: mobile 109/109 in 13 suites, 8.825 seconds; format,
lint and typecheck pass. MySQL 8.4.11 journey/room/booking selection passes 47/47
in 320.67 seconds, including four catalog-deactivation cases proving that committed
keys still return their original receipt and absent keys reject without side
effects. Live TypeScript/FastAPI/MySQL probes pass 3/3 on pinned Node 24.19.0 in
30.89 seconds. Python formatting and Ruff pass. New fixture type/pagination errors
were corrected without loosening assertions, timeouts or production validation.
Earlier results below remain historical observations of their recorded candidate.

Base: develop a8e9943 (includes #190/#203). Source reused: STUDENT from
PR #206 at 46fadf1. The shared session store remains the current develop version.
No support feature, application preview or unrelated workflow/backend changes are
imported. The synthetic transport exists only under tests/mobile/student.

## Current candidate checks

- Locked installation: Node 24.19.0, npm 12.2.0, npm ci.
- Mobile format, lint and strict typecheck: PASS.
- Mobile unit/component regression: PASS, 13 suites / 102 tests, 8.885 seconds.
- Expo dependency compatibility: PASS.
- Android and iOS Hermes bundle exports: PASS (1191 / 1197 modules).
- MySQL regression selection: PASS, 58/58, 420.10 seconds; journey, concurrency,
  failures, booking service, timeouts and quota configuration.
- Live TypeScript StudentApi/BookingRecovery to current FastAPI and isolated MySQL
  8.4.11: PASS, 3/3, 26.19 seconds. The fixture verifies original receipts, replay
  after lost committed responses and 1 appointment / 1 creation audit / 2 creation
  notifications. Generated JS exists only in disposable build/container storage.

The live harness uses synthetic verified-session transport, not native networking.
Native tests mock SecureStore. Neither proves physical process termination.

## Reproduced failures and corrections

- Native recovery returned empty after a pending payload disappeared. A separate
  durable guard now blocks replacement when the payload or guard is missing or
  inconsistent. The new test failed before the change and passed afterward (4/4
  native tests). Simultaneous loss of the entire platform vault is not detected.
- The copied dashboard pagination fixture supplied UPCOMING rows while asserting
  the CHANGE_PENDING label. Corrected the fixture status; preserved the assertion.
  The card now has an explicit accessible detail action used by its navigation test.
- Host lint rejected synchronous route state updates in an effect. Route identity
  now remounts on target/session changes and initializes state from route params.
- Initial backend test setup selected nonexistent schema unused. Corrected the
  isolated test URL to omit a database; fixtures still own unique temporary schemas.
- Old Windows working-tree CRLF was normalized under the base LF attributes.

- A valid creation receipt was hidden when durable cleanup failed. A new regression
  first returned blocked, then passed after preserving the confirmed receipt while
  any retained record still gates replacement. The updated live probes passed 3/3.

No assertion, test, timeout, SQL deadline or CI gate was weakened.

## Remaining acceptance

Physical A1–A4 are BLOCKED: no candidate #191 journey has been run on either
approved phone. #194 support-route integration is pending; its UI callbacks remain
explicitly unavailable until that feature lands. #207 does not waive S7/A3.
This PR must not close #191 solely on automated checks. See the
[current runtime checklist](devices.md) and [matrix](../../tasks/mobile-student-workspace.md).

Historical scaffold results remain in [README-historical.md](README-historical.md)
and [devices-historical.md](devices-historical.md). They are not candidate evidence.

## Reproduce live probes

Compile api.ts and recovery.ts using the root TypeScript installation with strict,
skipLibCheck, target es2022 and module commonjs. Copy the generated sibling JS files
and [live.cjs](live.cjs), [test_live.py](test_live.py) into a disposable clean checkout's
backend integration-test directory. Run pytest --require-mysql with the isolated
MYSQL_TEST_URL and Node 24 on PATH. Do not commit generated JS or capture the
private subprocess pipe. Use synthetic accounts only.
