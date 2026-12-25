# Opacity and evidence-integrity follow-up — 09/12/2026

AI implementation review and observed local evidence for comments
[7543528961](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/138#issuecomment-7543528961)
and [7543610765](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/138#issuecomment-7543610765).
This is not human approval or evidence of deployed performance.

## Source and integration

- Review baseline: `29082b28bd98a082e5c8c80a7b5a562f6bada3ff`.
- Fetched and merged `origin/develop` at the start of this follow-up; merge `6043eca`
  preserves pushed history and includes current booking/calendar and auth fixes.
- `0019e21`: composite ancestor opacity in readability measurements.
- `d51e740`: reserve fresh capture output, refuse existing output before runtime,
  and update both current capture instruction sections.
- The previous cancellation race/lifecycle, HTTP fixture, staff-profile origin and
  delayed-breakpoint guards remain unchanged from the reviewed baseline. Exact
  source identities and comparisons are recorded in the adjacent JSON.

## Ancestor opacity

The callback now models two pixels, text and adjacent background. From the leaf
outward, it paints each child onto the ancestor's own background and then applies
that whole group's opacity once. Only after processing every group does it paint
onto the canvas. This also accounts for foreground/background alpha and placeholder
pseudo-element opacity without counting element opacity twice.

The initial 42-case browser set against the old callback produced **20 failed /
22 passed**. Both opaque and direct-opacity controls passed; the ancestor cases
reproduced the false 21:1 result. The final expanded suite passed **46/46** across
desktop/mobile Chromium. It covers nested groups, alpha colors, contrasting
backgrounds, placeholder/control/pseudo-element opacity, and readable translucent
positive controls. Size/contrast/clipping thresholds remain unchanged.

Black text under parent opacity 0.3 on white now measures **2.10848:1** and the
readability assertion rejects it. The opaque control remains **21:1**. Different
backgrounds are tested explicitly: nested groups yield foreground 127.5 and
background 204, rather than treating every opacity as text alpha over white.
This is a focused solid-color/opacity regression probe, not a complete accessibility
audit or screenshot pixel analysis. No production opacity defect was established
by these synthetic fixtures.

## Capture integrity and actual rerun

- The old CLI failed the new preflight test by attempting browser work when the
  explicit output directory already existed. The corrected suite passed **7/7**:
  distinct fresh defaults, explicit new paths, refusal of existing empty directories
  or files, byte-preserved sentinels, invalid/empty input, and actual CLI refusal
  before browser/fixture work.
- A real invocation targeting the tracked historical evidence directory was refused
  with exit 1. All **56 historical assets** remained byte-identical.
- A complete real-API/MySQL capture with `READABILITY_EVIDENCE_DIR` **unset** then
  succeeded, using a nondefault fictional fixture password. It created a fresh
  ignored directory under `build/readability-captures`, not the tracked evidence root.
  All 56 historical assets still matched afterward. Only the selected new output
  was copied into this dated supplement.
- `capture/`: 15 new screenshots and the unmodified browser measurement JSON.
  Three routes, widths 1536/1024/390/320, plus actual browser zoom 200% (768 CSS px).
  Windows Chromium 156.0.8078.4; no measured clipping, text below 13px, contrast below
  4.5:1, or horizontal page overflow. Minimum measured contrast **5.49625:1**.
  Staff card fills its parent with 25px/21px desktop/mobile inset; notification
  eyebrow uses 15 Arial-BoldMT glyphs. Mobile screenshots use browser emulation.
- Screenshot and browser JSON checksums are in `capture.sha256`. Local attributes
  enforce LF for this supplement's text evidence on Windows/Linux; earlier evidence
  is outside that rule and was not rewritten. Private raw logs and credentials stay
  outside tracked files.

Use the safe current instructions in the parent README. Each invocation gets its
own fresh output, including separate before/after runs. Failed partial captures
remain available for diagnosis; existing output is never silently replaced.

## Verification

Node 24.19.0, pinned npm 12.2.0, isolated Python 3.11.4 and MySQL 8.4.11.
Fresh `npm ci`: 270 installed packages, zero vulnerabilities. All npm/Python lock
roots audited with pinned pip-audit 2.10.1 in its own environment: approved, zero
findings and zero exceptions. Frontend format/lint/typecheck and API/mock builds
passed. Full frontend unit/component suite: **49 files, 619 tests passed**.
Complete mock E2E: **114 passed**, no retries/global errors.

Real MySQL regression families: **228 passed**, no skips, including all worker,
cancellation/booking/proposal, auth-failure and demo-login cases selected after the
base merge. Full rollout unit family: **197 passed**. Black (467 configured files),
Ruff and Pyright (zero errors/warnings) passed. Safe summaries record the final
affected real-API E2E results: **68/68 passed**, including admin configuration,
time precision, navigation, readability, staff detail and profile. The mobile
staff-profile resize case then passed **5/5 repetitions** on a fresh managed fixture.
Both runs used a nondefault fictional password, with zero retries/global errors.

CI must be checked at the final pushed head, including push duplicates. Old-head
green checks are not evidence for the new head. No new retry, skip, relaxed
assertion, global/production timeout increase, merge or deployment is included.
