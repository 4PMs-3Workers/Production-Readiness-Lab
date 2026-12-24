# MOBILE-02 physical acceptance • handoff to #196

**BLOCKED on both platforms. 0/2 devices exercised.** No physical screenshots, development
builds or signed releases are supplied. The host is Windows. No adb, iOS tooling, attached
phone or approved phone-reachable target was identified. PR #198 examples use reserved
.invalid addresses and the scaffold is portrait-only. Do not use loopback as a phone URL.

## Preconditions

1. Re-fetch develop and record the integrated source, dependency lock, OpenAPI blob, deployed
   revision and PR merge candidate. Confirm #190 has passed its cookie/CSRF, logout, cold-start
   and invalid-origin device checks on this target. Wire the [shared host](../../tasks/mobile-student-workspace.md).
2. Use approved development identifiers and separate HTTPS API and application origins.
   Install the matching #190 development client on one real Android device and one iPhone.
   From the pinned checkout use `npm ci` and `npm run start -w @prl/mobile`. Open the dev-client
   URL with the installed app. Confirm the API is reachable from each handset and device
   timezones differ from the service. Record Wi-Fi/cellular and OS versions.
3. Use a disposable backend and isolated MySQL 8.4.11. Prepare synthetic students A/B with
   matching display names, an incomplete legacy profile, eligible and out-of-scope advisors,
   normal and text-required purposes, an ADMIN, historic OTHER, old proposals, and at least
   21 owned appointments across all five states. Never record real credentials or contents.
4. Record each screenshot as platform-case-step.png plus model, OS, build ID, environment
   alias, source SHA, scenario, expected and observed results, UTC timestamp and sanitized
   request ID. Capture synthetic information only. Keep session material and full payloads
   out of artifacts. A web viewport, exported bundle, emulator or Expo Go cannot fill a row.

| Cases on each device | Action and required evidence | Android | iOS |
|---|---|---|---|
| A1 | Sign in as A. Capture home and read-only profile. Confirm missing routing directs to ADMIN, without a global staff fallback. | BLOCKED | BLOCKED |
| A2 | Page through purposes and eligible staff. Capture empty states, disabled days, both valid boundaries, real slots and required text validation. Follow support only once #194 connects. | BLOCKED | BLOCKED |
| A3 | Edit then confirm exact text. Double tap. Capture result, current detail and list. Compare stored owner, advisor, purpose, UTC interval, snapshot and one audit plus two notices. | BLOCKED | BLOCKED |
| A4 | Compete for a preview from B, change weekdays/revision, revoke eligibility and test quota 2 then 4 using distinct slots. Capture stale/quota feedback and refresh. Compare zero creation deltas on rejection. | BLOCKED | BLOCKED |
| B1 | Interrupt before delivery and separately discard response after commit. Kill the app immediately after dispatch. Restart, review unresolved state, sign out, sign in as B, STAFF, ADMIN, then A. No auto replay. Capture recovery and identical receipt after explicit retry. | BLOCKED | BLOCKED |
| B2 | Inject storage failure, key loss, malformed response, timeout, 503 and revocation. Confirm replacement is gated. Verify a conflicted key stays blocked after restart. Check exact 1/1/2 creation counts after successful replay. | BLOCKED | BLOCKED |
| C1 | Capture all filters, last-page shrink, pull refresh, terminal statuses, empty room and direct room changes. Verify missing and foreign links are indistinguishable. | BLOCKED | BLOCKED |
| C2 | Use separate bookings. Have STAFF propose time then save a room. Accept at quota. Decline another after the cancellation warning. Cancel a third while pending. Verify history, list and preserved room, same-action replay and no repeated effects. | BLOCKED | BLOCKED |
| C3 | Test supersession, stale version, expired proposal and competing slot. Test before, at and after local midnight with the approved test clock. Capture conflict readback without applying an unconfirmed transition. | BLOCKED | BLOCKED |
| D1 | Delay reads and writes across account switches. Test small viewport, keyboard, accessibility labels, Android back, iOS swipe, rotation where supported, foreground, UTC rollover and meaningful seconds. | BLOCKED | BLOCKED |
| D2 | Open owned, missing and foreign notification destinations. Verify the badge after mutations and #194 help navigation. | BLOCKED | BLOCKED |

For each scenario compare expected and observed totals before declaring PASS. Preserve the
original issue until both runs and the actual hosted gates for the reviewed candidate exist.
Integrated signed APK and TestFlight distribution belong to #196.
