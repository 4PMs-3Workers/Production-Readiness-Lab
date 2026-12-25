# MOBILE-06 · Personal notification inbox on Android and iOS

This record follows implementation work for [issue #195](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/195).
It records local verification separately from native device and live API evidence.

## Current implementation evidence

- Base: `origin/develop` at `a8e9943bb817424a5fdce2621a53097c9d01ba4a` after conflict resolution.
- Worktree branch: `feature/mobile-195-personal-inbox`.
- Toolchain: Node `24.19.0`, npm `12.2.0`.
- Environment: Windows 11 workspace; mock API responses in component/unit tests; no account data or secrets.
- `npm ci`: passed, 1,260 packages installed, npm reported 0 vulnerabilities. npm reported one blocked install script for `@parcel/watcher`; this package is not used to build the mobile bundles.
- Mobile commands passed after implementation and formatting:

```powershell
npm ci
npm --workspace src/mobile run format:check
npm --workspace src/mobile run lint
npm --workspace src/mobile run typecheck
npm --workspace src/mobile run test
npm --workspace src/mobile run check:dependencies
npm --workspace src/mobile run check:bundle
git diff --check
```

- Jest: 8 suites, 66 tests passed.
- Expo export: Android and iOS JavaScript bundles both exported successfully. These exports do not prove native cookie behavior or physical-device interaction.
- Existing API routes and OpenAPI were not changed. The client now parses notification fields and uses the existing student, staff, and admin timezone-context endpoints.

## Acceptance matrix status

| Area | Local evidence | Remaining evidence |
| --- | --- | --- |
| T1 identity and role scoping | API client checks expected owner/role headers, identity checks, session cancellation, and admin read access. | Complete account-switch and same-ID reauthentication matrix against the real API and on Android/iOS. |
| T2 totals and pagination | Component test covers 21 unread items, page 2, marking the last item read, and return to page 1. Badge uses `total` with a one-item unread query and renders `99+` for 100. | Run 0/1/99/100 and slow/error cases against the real API. |
| T3 read races | Per-scope shared POST promise, exact receipt validation, in-flight GET invalidation, and provider refresh after success are implemented. | Add/execute controlled late-GET, lost-ACK, and route-unmount cases with a real API. |
| T4 refresh lifecycle | Inbox refreshes on route focus, app foreground, pull-to-refresh, and confirmed mark-read. Student/staff badge polling schedules 30 seconds after the prior request and stops in background. | Verify request counts and app lifecycle on Android and iOS. |
| T5 timezone | Role-specific context parsing, explicit UTC fallback, context-only retry, seconds-preserving formatting, and reminder location display have component/API tests. | Test all roles, zone changes, session changes during context loads, and service failures against the real API and devices. |
| T6 destinations | The native `/notification-detail` screen uses a session-bound selection without URL parameters. It reloads owned or assigned appointments, paginated proposal history, student support details or admin intake from the role-specific API. Component tests exercise all six paths and remove links and private details on 403/404. Unknown events, unsafe or missing IDs and wrong roles have no destination. | Verify revoked access, reassignment and real navigation on devices against the live API. |
| T7 reminders | Existing notification fields are parsed and the current reminder time/location are displayed when returned by the API. | No worker, MySQL 8.4, reminder lifecycle, deduplication, or real-data test was run for this mobile change. |
| T8 accessibility and layout | Switch labels, alert text, badge accessible name, and flexible scroll layout are covered by source and component tests. | No VoiceOver/TalkBack, large-text, 320/390 px, keyboard, or physical-device test was run. |

## Device and live API record

No Android device, iPhone, FastAPI test environment, or MySQL 8.4 service was available to this worktree during local verification. No T1–T8 physical-device or real-API result is claimed. Expo exports are bundle evidence only. The PR checks must be read on the final PR head before reporting CI green.
