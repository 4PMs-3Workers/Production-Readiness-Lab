# Issue #191 physical acceptance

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

The approved runtime contract supersedes the historical dev-client/TestFlight
checklist in [the preserved device record](devices-historical.md).

| Runtime | Approved target                                                              | #191 journey result                                                          |
| ------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Android | Locally signed `com.prl.consultation.dev` APK; Samsung S25 Ultra, Android 17 | BLOCKED: candidate APK and physical execution not yet recorded               |
| iPhone  | Expo Go; iPhone 12 Pro Max, iOS 26.5.2; previously reported Expo Go 58.0.9   | BLOCKED: actual current runtime and physical #191 execution not yet recorded |

Issue #190 records user-reported role login/protected-action/logout/reopen smoke
tests. Those reports are foundation evidence; they do not pass the #191 cases.
Record the actual Expo Go version. TestFlight is not required for this scope.

For each runtime, use a candidate containing #191, an approved reachable HTTPS
backend and isolated MySQL 8.4 synthetic data. Record source SHA, backend SHA,
APK SHA-256/package/version or Expo Go version, device/OS, execution time, steps,
expected result, actual result, PASS/FAIL/BLOCKED and sanitized log/image links.

| Case | Required observation                                                                                                                                                                      | Android | iPhone  |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| A1   | Login, read-only profile, purpose/staff/day/slot, confirmation and saved detail; separate accept/decline/cancel bookings; current room/history; support/inbox links                       | BLOCKED | BLOCKED |
| A2   | Competing slot, quota and routing conflict; choose again; verify no rejected-write side effects                                                                                           | BLOCKED | BLOCKED |
| A3   | Terminate before send, after send and after commit; authenticate same student and explicitly replay original key/body; verify 1 appointment / 1 creation audit / 2 creation notifications | BLOCKED | BLOCKED |
| A4   | Same-name distinct student IDs, incomplete routing, another role, delayed reads on account switch, device/service timezone difference and midnight cutoff; no private-data leakage        | BLOCKED | BLOCKED |

Native-store mocks, harness response interruption and physical process termination
are separate evidence. #207 defers advanced lifecycle work, but does not waive
#191 recovery or account isolation. No physical #191 result is claimed here.
