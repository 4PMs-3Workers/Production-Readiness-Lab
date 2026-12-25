# Issue #191 PR handoff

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

[Draft PR #211](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/211)
targets develop. It references #191 without closing it. Independent review was
requested from Duyhai2005; no approval or merge is claimed.

## Source and scope

The implementation was tested at `59426f1`, based on `a8e9943`. STUDENT source
was extracted from #206 at `46fadf1`, with its UI dependencies and regression
tests. The current develop session store and cleanup protections were preserved.
No support feature, application preview or unrelated workflow changes were copied.
The follow-up recovery cleanup fix is covered by the current 102-test selection
and repeat live probes. Final source identity is recorded on the PR.

## Observed local results

| Check                                              | Result                           |
| -------------------------------------------------- | -------------------------------- |
| Locked npm installation                            | PASS, Node 24.19.0 / npm 12.2.0  |
| Mobile format, lint, typecheck, Expo compatibility | PASS                             |
| Mobile unit/components                             | PASS, 102/102 in 13 suites       |
| Android/iOS Hermes exports                         | PASS on both platforms           |
| MySQL 8.4.11 regression selection                  | PASS, 58/58                      |
| TypeScript/FastAPI/MySQL replay probes             | PASS, 3/3, creation totals 1/1/2 |
| Diff whitespace                                    | PASS                             |

See [execution evidence](README.md) for failed attempts, corrections and the
limits of mocked storage and harness fault injection. Historical scaffold tests
are kept separately and do not establish acceptance of this PR.

## CI identity and review

Use the latest PR head H, current develop base B and merge ref M, verifying that
M has ordered parents [B,H]. Inspect the latest workflow attempts for that pair,
including **Required merge CI**, **Immutable candidate verified**, Mobile and all
applicable suites. Earlier heads, pending checks or cancelled attempts do not prove
the final candidate. Final run URLs and identities belong in the PR handoff comment
after CI finishes; this document does not claim a result before that observation.

## Remaining acceptance / handoff to #196

The [device checklist](devices.md) remains BLOCKED for physical #191 A1–A4 on
Samsung S25 Ultra / Android 17 with a newly signed candidate APK, and iPhone 12 Pro
Max / iOS 26.5.2 using the actual recorded Expo Go version. No connected devices or
configured SDK/JDK/signing inputs were identified in this session. Bundle export
does not establish APK signing, physical networking or OS termination recovery.

The #194 support route has not landed on develop; its integration callback remains
unavailable. #207 does not waive #191 S7/A3 or account isolation. Simultaneous loss
of the entire native vault remains a documented limitation. Apply the revised merge scope above; physical acceptance remains deferred.
