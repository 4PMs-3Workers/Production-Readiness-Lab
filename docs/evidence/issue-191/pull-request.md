# feat(mobile): deliver student booking and appointment workspace (#191)

Refs #191

**Draft for review. Target develop. Keep open until the host integration and both device runs are verified.**

## Scope

- Add Vietnamese native student home, read-only profile, eligible catalog, service calendar,
  available slots, text validation, confirmation, appointments, history and cancellation.
- Validate API responses, preserve offset timestamps, business timezone, meaningful seconds
  and server pagination. Keep the elapsed UPCOMING label separate from the recorded status.
- Require the exact pending proposal and version when reviewing a decision. Re-read the
  context before submitting {} to the student decision path. Warn that declining cancels
  the appointment. Preserve directly saved rooms by reloading authoritative detail.
- Freeze a confirmed booking before dispatch. Coalesce taps and retain one key/body through
  ambiguous errors. Allow explicit same-owner recovery only. Block on storage failures and
  idempotency conflicts. Refresh owned resources and signal the host after confirmed writes.

No backend, OpenAPI, database, CSRF, origin or quota policy changes. No new app, auth
transport, support workflow, inbox implementation, release credentials or distribution.

## Dependencies and integration

- #190 remains a prerequisite. The detached PR #198 scaffold supplies the tested shared UI
  and toolchain. The feature is unmounted on develop. Integrate the approved role navigator,
  verified session client and protected per-owner recovery store before enabling it.
- #194 and #195 can bind independent support and inbox callbacks, typed detail routes and
  mutation invalidation. See the [handoff and recovery contract](../../tasks/mobile-student-workspace.md).
- #196 owns signed distribution after the integrated candidate passes physical acceptance.

## Verification checklist

- [x] Local strict TypeScript, lint, formatting and 51 Jest cases with the #198 overlay.
- [x] 71 focused web regression cases against the refreshed scaffold overlay.
- [x] Local Android and iOS JS exports including the feature import.
- [x] Three real FastAPI/MySQL student journeys and three TypeScript-to-ASGI probes covering
      response loss, reauthentication, immutable replay, direct room, decisions and cancellation.
- [x] Backend ownership, quota, overlap and proposal regression suite (290/290, MySQL required).
- [ ] Approved native cookie, CSRF, role and durable recovery integration.
- [ ] Support and inbox integration, physical Android and iPhone evidence, including kill/restart.
- [ ] Current review, Required merge CI and Immutable candidate verified for the exact PR candidate.

Local feature HEAD and base cc88ac34145770cab08e465a30c773e0449ec19c plus uncommitted
changes, detached scaffold 95f4ce9aae12ac0fed97e1d064bde88b87a41592. No feature commit,
PR preview SHA or hosted results yet. Record the resulting SHAs and links when a candidate exists.
See the [execution record and sanitized SQL/HTTP checks](README.md).

## Device verification after integration

Install each approved development build, configure separate phone-reachable HTTPS origins,
run `npm run start -w @prl/mobile`, then follow the [Android/iPhone checklist](devices.md).
Use distinct appointments for acceptance, decline and pending cancellation. Interrupt a
committed create, restart and reauthenticate before explicitly recovering the exact intent.
Verify one appointment, one creation audit and two creation notices in the isolated database.
Physical screenshots are pending. No beta was built or released.
