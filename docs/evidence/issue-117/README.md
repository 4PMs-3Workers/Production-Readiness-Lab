# Issue #117 — appointment status filter

Verified on 7 December 2026 in an isolated worktree based on current `develop`
`15514dd2fded5c083664d8bd76678a3e619865a8`. The original dirty checkout and its staff-detail/UX-03 repair were
preserved. All displayed accounts and appointments are fictional E2E fixtures.

## Problem and scoped fix

`ApiHistory` used a native select with only inherited 14px typography and the
existing focus rule. It had no control-sizing class, padding or minimum height.
Fresh Chromium measurements were 20px high; the planning report's approximately
19.5px measurement is historical and is not substituted for the current result.

Add `statusFilter` to this select only. Reuse the existing `.demoControls select`
padding, border, radius, foreground/background and width constraints by grouping
the selectors. The new class adds a 44px minimum height, block placement below
the label and 6px vertical spacing, including room for the existing focus ring.
Other select rules and all filter/pagination logic are unchanged.

The shared module's callers include booking/demo, API booking/history, staff and
proposal screens. The new class is used only by the student history filter;
the existing demo selector declarations are unchanged. UX-03 (#118) has no open
implementation PR at inspection. This change avoids typography, history-card,
staff-detail and portal-navigation rules that belong to that workstream.

## Rendered measurements and screenshots

Production API-mode Next.js 16.4.6, Playwright 1.64.0 Chromium on Windows,
FastAPI and a new isolated MySQL 8.4.13 instance. The repository harness creates
an Alembic-initialized disposable schema at `20261127_1200_quota_acct_merge`.
No API transport was mocked for these browser checks. The baseline/API initial
build used Node 24.22.1; final verification uses CI-pinned Node 24.19.0 and npm
12.2.0. The lockfile and dependencies were not changed.

| Viewport   | Before width × height | After width × height | Horizontal overflow |
| ---------- | --------------------- | -------------------- | ------------------- |
| 320 × 760  | 155 × 20px            | 171 × 44px           | 0px before/after    |
| 390 × 844  | 155 × 20px            | 171 × 44px           | 0px before/after    |
| 1440 × 900 | 155 × 20px            | 171 × 44px           | 0px before/after    |

Measurements use `getBoundingClientRect()` after rendering, not CSS literals.
See [before.json](before.json) and [after.json](after.json). After padding is 8px,
font size remains 14px, and keyboard focus is a visible 3px blue outline with a
3px offset. The existing label's `for` matches the select ID. The longest status
label fits the native select, and the desktop two-column list remains intact.

| Viewport   | Before                        | After                        |
| ---------- | ----------------------------- | ---------------------------- |
| 320 × 760  | [Screenshot](before-320.png)  | [Screenshot](after-320.png)  |
| 390 × 844  | [Screenshot](before-390.png)  | [Screenshot](after-390.png)  |
| 1440 × 900 | [Screenshot](before-1440.png) | [Screenshot](after-1440.png) |

[Keyboard focus at 390px](after-390-focus.png). Screenshots capture the viewport;
the appointment list continues below the fold. Fixtures are reset between E2E
runs, so generated appointment IDs/timestamps can differ across captures.

## Acceptance criteria

- [x] Actual interactive height is at least 44px at 320/390px.
- [x] Readable content, no clipping/overlap and no horizontal overflow at all three sizes.
- [x] Desktop control uses the existing select design; list layout is preserved.
- [x] Clicking the associated label focuses the select.
- [x] Tab/Shift+Tab reaches the select with visible keyboard focus.
- [x] ArrowDown changes the native selection and loads the matching result.
- [x] Status changes from page two request page one and display page one.
- [x] Matching rows, empty results and recovery to all appointments work.
- [x] No uncaught JavaScript errors or post-login API failures in the visual probe.
      The initial anonymous `/auth/me` probe correctly returns 401 before sign-in.
- [x] Existing shared control declarations, backend, API contract and business logic are unchanged.

## Automated checks

The new rendered-browser test was run before the CSS fix and failed at the
intended assertion: expected height >=44px, received 20px. It also exercises
label activation, keyboard focus/selection, empty results and recovery, rather
than asserting a CSS declaration. Component coverage adds mixed-status results,
page-two resets for different filters, empty results and clearing the filter.
The existing real-API pagination test now explicitly asserts page one.

Local results: formatting, lint, typecheck, API/mock production builds and
533 component/unit tests passed. All 68 mock E2E tests passed on desktop/mobile
with two workers and zero retries. Real API touch/keyboard and pagination tests
passed in both projects (4 tests); the explicit final pagination assertion also
passed separately (2 tests). Existing timezone recovery passed in both projects
(2 tests). Latest-head CI results and links are recorded separately in the PR.

Local commands run from
the repository root with pinned Node/npm on PATH:

```text
npm ci --ignore-scripts --cache D:/SE/tmp/bt3-npm-cache
npm --workspace src/frontend run format:check
npm --workspace src/frontend run lint
npm --workspace src/frontend run typecheck
npm --workspace src/frontend run test
npm --workspace src/frontend run test -- tests/frontend/components/booking-submission.test.tsx tests/frontend/components/api-appointments.test.tsx --maxWorkers=2
npm --workspace src/frontend run test -- --maxWorkers=2
NEXT_PUBLIC_APP_MODE=api API_UPSTREAM_URL=http://127.0.0.1:8101 npm --workspace src/frontend run build
NEXT_PUBLIC_APP_MODE=mock npm --workspace src/frontend run build
npm --workspace src/frontend run test:e2e -- --retries=0 --workers=2
git diff --check
```

API browser verification uses the existing production frontend and real E2E
backend started manually against loopback MySQL port 3317. A temporary Playwright
config retains the repository's desktop/mobile projects, one worker, 45-second
test timeout and zero retries, with no duplicate web-server startup or teardown.
It selects the new touch/keyboard test, existing pagination/deep-link test and
saved-appointment timezone test in `tests/frontend/api-e2e/portal.spec.ts`.
CI runs the full checked-in API configuration on Linux/MySQL.

The first default-concurrency unit run had 532 passes and one 5-second timeout
in the unchanged `booking-submission` lifecycle test. PR #127 records the same
timeout before this change. The timed-out file plus appointment components passed
10/10 with two workers and unchanged assertions/timeouts; the full rerun passed
533/533 tests in 44 files with two workers. Resource contention is a hypothesis, not a proven cause.
No test was disabled, skipped or given a longer timeout.

Probe setup failures were resolved before collecting the final evidence: the
first screenshot probe treated the expected anonymous-session 401 as an error;
it now explicitly expects that response before sign-in and checks for zero API
failures afterward. An overlapping fixture reset initially returned an empty
list, and reseeding an already seeded history hit its unique key. Final capture
serializes reset, history seeding and browser verification. No application
behavior was changed for these harness setup errors.

## Limitations and review

Local browser evidence covers Chromium on Windows and emulated mobile viewports,
not Safari, Firefox or physical touch hardware. Backend business rules were not
changed; full backend/container verification is delegated to the required CI.
Human review and merge remain required. This work does not close #118 or merge
the PR. No new dependency was added.

AI assistance: OpenAI Codex assisted with issue/code analysis, implementation,
regression tests, browser measurements, screenshots and PR preparation.
