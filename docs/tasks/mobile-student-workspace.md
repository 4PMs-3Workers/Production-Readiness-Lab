# Student workspace — issue #191 completion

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

## Integration baseline

Develop base is now a8e9943, after #203 merged. The current branch preserves its
session, cleanup/stale-401 fixes, signed APK tools and final intent-store behavior.
The earlier 2453bb5 preparation notes are retained in the evidence history.

PR #206 (`46fadf1`) still targets `integration/mobile-portal-base`, not develop.
Its source snapshot `48465aa` contains STUDENT, support and inbox work. Preserve
the original untracked work in `mobile191`; do not merge that snapshot wholesale.
This branch extracts only STUDENT source, its UI dependencies and tests. The support
feature and preview app remain outside this PR; #206 remains a stacked UI reference. Reuse the existing client and
retain its cleanup/identity checks.

## Acceptance matrix

All rows remain unaccepted on the final develop-based candidate. Snapshot tests
and historical MySQL evidence do not establish acceptance of that candidate.
Paths below are under `src/mobile/features/student` unless otherwise stated.

| ID  | Current source                                       | Tests / evidence                                           | Remaining work                                                                  |
| --- | ---------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------- |
| S1  | `booking.tsx`, `workspace.tsx` extracted from #206   | `tests/mobile/student/workspace.test.tsx`                  | Integrate host; physical booking journey                                        |
| S2  | `api.ts`, `wire.ts`, `native.ts` extracted from #206 | `api.test.ts`, `native.test.ts`; session/client regression | Verify final client, identity and resume                                        |
| S3  | `appointments.tsx` extracted from #206               | workspace tests; historical API journey                    | Five states, pagination, current detail and cutoff on candidate                 |
| S4  | `api.ts`, `appointments.tsx` extracted from #206     | historical proposal/API journey                            | Repeat direct-room version conflict and exact decision replay                   |
| S5  | `calendar.ts`, `booking.tsx`, `errors.ts`            | API/workspace tests; historical quota tests                | Real competing slot, routing and 2 → 4 → 2 quota checks                         |
| S6  | support callback in host                             | workspace tests                                            | Connect approved #194 route without duplicating support scope                   |
| S7  | `native.ts`, `recovery.ts`, `use-booking.ts`         | recovery and native tests                                  | Final durable-store contract; restart, storage failure and loss                 |
| A1  | Android APK and iPhone Expo Go                       | Physical #191 evidence not yet collected                   | Rebuild APK with candidate; booking, accept, decline, cancel on both devices    |
| A2  | backend transactional validation                     | Historical journey only                                    | Repeat conflicts on candidate; verify zero rejection side effects               |
| A3  | immutable booking recovery                           | Historical 1/1/2 counts; mock vault tests                  | Real MySQL replay and process restart; physical termination recorded separately |
| A4  | owned API reads and session-scoped host              | API/session tests                                          | Two same-name students, role switch, delayed GET, timezone and cutoff           |

## Runtime and evidence rules

Approved Android runtime: locally signed APK `com.prl.consultation.dev`, Samsung
S25 Ultra / Android 17. Approved iPhone runtime: Expo Go, iPhone 12 Pro Max /
iOS 26.5.2; record the actual Expo Go version (previous user report: 58.0.9).
Foundation login smoke reports do not prove these STUDENT journeys.

Keep historical evidence intact. Record source and backend SHAs, APK hash or Expo
Go version, test time, result and sanitized artifacts for each final-candidate
check. Advanced lifecycle work in #207 does not waive S7/A3 or account isolation.
Apply the revised merge scope above; retain unexecuted device checks as deferred.
