# Required merge CI · #148

**Proposed policy. Hosted enforcement and approval tests remain open.**
Owner @ngynneyu coordinates. A repository administrator verifies and applies
policy. An independent maintainer reviews the implementation and evidence.

## Read-only snapshot · 2026-12-12 UTC

Fetched [develop](https://github.com/4PMs-3Workers/Production-Readiness-Lab/commit/1e7b5cf787aa592f435261b2ddfe3918104a28c4)
and [main](https://github.com/4PMs-3Workers/Production-Readiness-Lab/commit/0cdfd82a59d98762867e0adf2d4920c3157fe745).
Anonymous GET paths below are relative to
[the repository API](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab)
unless absolute. Times are UTC. No credentials or private review payloads are included.

| Time | GET | HTTP | Observation |
|---|---|---|---|
| 03:49:07 | repository root | 200 | default develop |
| 03:49:08 | `/rulesets?includes_parents=true&per_page=100` | 200 | two active repository branch rulesets returned |
| 03:49:08 | [Protect main](https://github.com/4PMs-3Workers/Production-Readiness-Lab/rules/24492531) `/rulesets/24492531` | 200 | `~DEFAULT_BRANCH`, latest push approval on, stale dismissal off |
| 03:49:09 | [Protect develop](https://github.com/4PMs-3Workers/Production-Readiness-Lab/rules/24726339) `/rulesets/24726339` | 200 | `refs/heads/develop`, stale dismissal on, latest push approval off, dismissal restricted to one user |
| 03:49:10 | `/rules/branches/develop` | 200 | both IDs above |
| 03:49:10 | `/rules/branches/main` | 200 | empty array |
| 03:49:10 | `/branches/develop/protection` | 401 | classic settings unknown |
| 03:49:11 | `/branches/main/protection` | 401 | classic settings unknown |
| 03:49:11 | `/environments/release-publish` | 404 | environment, reviewers, restrictions and credentials unverified |
| 03:49:12 | https://api.github.com/orgs/4PMs-3Workers/rulesets?per_page=100 | 401 | organization inventory inaccessible |

Both visible rules require PRs with one approval, resolved conversations and
extra approval for unattributed changes. Both prevent deletion and force pushes,
allow merge, squash and rebase, and leave code-owner approval off. Neither
exposes required checks, App binding, strict freshness or a merge queue.
Bypass fields were omitted. Actual bypass actors, admin applicability and
effective combined settings remain unknown. Review dismissal permission alone
does not establish bypass authority. No exception is authorized by this change.

At 03:54:03 GET `/commits/a802abee9be270435bc842cc0eefbb8eb47f7cc6/check-runs?per_page=100`
and at 03:55:11 GET `/actions/runs?head_sha=a802abee9be270435bc842cc0eefbb8eb47f7cc6&per_page=100`
both returned 200. Historical App `github-actions` ID **15368** emitted two
`dependency-advisories` checks (149175385599 and 149175340330) alongside
[PR](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48553200580)
and [push](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48553187394)
runs. [Release PR run](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48553200679)
had source and candidate success and skipped dispatch stages. These results
explain why individual historical names are insufficient. Neither new context
has been observed yet.

## Contract for both protected targets

Require exactly these two new contexts after observing their spelling and
expected source **GitHub Actions** (`github-actions`, expected ID 15368).
Preserve unrelated existing requirements. No push, dispatch, individual
reusable job or path-filtered check should be selected in their place.

| Required context | Producer | Evidence for success |
|---|---|---|
| Required merge CI | `merge-ci.yml` → required | preflight, successful suites and every checkout proof, independently recomputed NFR decision |
| Immutable candidate verified | `release.yml` → verified | source and candidate success, matching source/head, both artifact IDs |

All rows below use that App. P = pull_request to develop or main on opened,
synchronize, reopened, edited (including retarget), or ready_for_review.
H is the event head. B is the target commit in the test merge. M is the event GitHub SHA
at `refs/pull/<number>/merge`. P rows require H/B and actual checkout M,
including called workflows. Verdict-only jobs use their dependencies' proof.
F = push on feature/**, fixbug/** or hotfix/**. D = release dispatch.
Push has no PR base or head requirement and checks out its push SHA.
D checks out the dispatch SHA with reviewed head metadata from source.
The table lists job IDs within files under `.github/workflows/`.

| Workflow | Jobs and mandatory scope on P | Other events | P head / base / checkout |
|---|---|---|---|
| merge-ci.yml | preflight, required on every P | none | H / B / M twice |
| backend-models.yml | models including real MySQL, migrations and OpenAPI | F, D | H / B / M |
| frontend.yml | frontend unit/mock and frontend-api real E2E | F, push develop/main, D | H / B / M both |
| dependency-security.yml | dependency-advisories for npm and Python | all pushes, PRs to other targets, D | H / B / M |
| containerized-demo.yml | env-fixture-contracts on Ubuntu and Windows, compose-acceptance | F, D | H / B / M all three |
| mysql-recovery.yml | recovery | F, D | H / B / M |
| offhost-backup.yml | offhost encrypted remote recovery | F | H / B / M |
| release-rollback.yml | rollback serialized rehearsal (#45) | F, D | H / B / M |
| nfr03-export-lab.yml | http-lab only when required | own dispatch on chosen SHA | H / B / M |
| release.yml | source and OCI candidate, verified verdict | D with separate summary name | H / B / M for both stages |

Preflight and release source compare actual HEAD and ordered parents [B, H]
before accepting M. Full checkout history supplies the remote-tracking ref for
the event target. Its tip must equal the first parent of M during preflight,
release source verification and final CI evaluation. The payload base SHA can
lag after another PR lands. For example, #155 still reported `1e7b5cf` while
merge `823a8b2` had parents `9cb5c60` (develop tip) and `81a7687` (PR head).
Log both base IDs. Accept a lagging value only with Git ancestry proof and
always diff from the verified first parent. Reject missing history, divergent
bases, wrong targets and stale test merges. Strict branch protection remains
necessary if the base moves after these checks.

Each suite reports actual HEAD after successful execution.
The aggregate requires exact success and matching outputs even for inner jobs
and both matrix legs. It runs with `always()` and repeats the diff. Missing
outputs or errors block success. The release verdict runs with `always()`
on PRs even after failure. Its dispatch name differs even when skipped.
Check-run metadata can identify H. Preserve logs of the actual checkout M
and parents for each attempt. Never infer M from the run title.

The [classifier](../../tools/scripts/merge_gate.py) preserves the previous 13
NFR patterns. It reads the full NUL-delimited B→M diff with rename detection
disabled, covering deletions and both sides of moves. Logs show changed and
matched counts. Only zero matches with explicit `not-applicable` and a skipped
lab pass. A match requires success and lab proof on M. Historically the PR
lab used H. Both baseline and three candidate reports now verify M. The
25-minute budget, diagnostic default baseline and candidate thresholds stand.
Manual/head-only evidence stays separate. See the [lab contract](nfr-03-export-load.md).

[Publication](immutable-releases.md) stays separate. Only dispatch on
`refs/heads/develop` can publish. Source and publish recheck exact merged
SHA, repository, base, independent current-head review and outstanding change
requests via `release_trust.py`. The candidate waits for dispatch checks
including rollback. Only publish uses `release-publish` registry access.
Verify environment branch restriction, reviewer, self-review and bypass
settings, scoped package permissions and retention inputs privately.
No PR receives registry secrets. [Host rollout](serialized-release-rollback.md)
requires a separate decision.

## Administrator sequence

1. Re-read the snapshot endpoints with authorized access, including parent
   rules, classic checks/strictness, review restrictions, Apps, administrators,
   bypass modes and environment policy. Export redacted before/after settings.
   Reconcile existing gates before adding requirements. Keep stricter controls.
2. Protect explicit refs. Preserve **both** last-push approval and stale dismissal
   on develop before moving 24492531 or adding main coverage. Leave the default
   branch unchanged. Require at least one independent approval on each branch,
   someone other than the last pusher for the latest reviewable push, resolved
   threads, dismissal restrictions and all existing protections. No direct push,
   force, deletion or routine bypass including admins. Record any separately
   approved exception with actor, scope, expiry, approver and audit link.
3. Require independent CI/release maintainer review for workflows, actions,
   evaluator, tests, path changes and ownership rules. Configure protected
   CODEOWNERS with an approved team and mandatory owner review. Inspect changes
   to triggers, names, skips, outputs, token scopes and secrets. App binding
   alone cannot distinguish a same-App impostor. If necessary require a trusted
   organization workflow. Do not certify coverage with unresolved spoofing.
4. Validate on an approved isolated equivalent first. For develop, observe
   both contexts on a reviewed producer PR before enabling. For main the
   snapshot contains only README.md. Coordinate a reviewed bootstrap PR from
   release integration containing workflows **and all dependencies**. Keep a
   manual merge hold until both actual producers run on that target. If the
   initial PR cannot emit them, use a separately authorized reviewed bootstrap
   with equivalent recorded checks and a follow-up validation PR. Never enable
   a context without a working producer on that target.
5. Per target confirm exact check names, App ID, event, M and absence of name
   collisions. Require both checks with the observed App and strict **Require
   branches to be up to date before merging**. Re-read effective policy. A
   successful event verifies only its B. Refresh stale branches and obtain fresh
   runs and reviews. Retargeting requires an edited run against the new base.
   No merge queue is assumed. Stop if one is active until merge_group is covered.
6. Verify the matrix below. [GitHub status semantics](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
   can accept neutral/skipped contexts and use head checks when merge checks
   are missing. Inspect the actual PR eligibility even for identical heads.
   If stale checks satisfy a different candidate, a final verdict itself skips,
   or an unexpected source satisfies a requirement, hold merges and escalate
   for a trusted rule or App. [Strict checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
   complement the event proof. If rollout deadlocks, freeze merging and repair
   producers through review. Any policy rollback requires admin authorization
   and a recorded comparison with the saved settings.

## Hosted acceptance ledger

Every row is **NOT RUN** on both targets. No approved isolated target or
authorized writes, no test merge. Run each variant independently on approved
canary PRs only. Start with a current approval and all unrelated checks green.
Use reviewed canary fixtures to vary one dependency or producer at a time.
Never break shared CI, push to protected refs, or dispatch a real publish.

| Case | Controlled change | Expected observation |
|---|---|---|
| 01 | hold required work pending | blocked |
| 02 | fail one required job | blocked |
| 03 | cancel one required run | blocked |
| 04 | omit one required producer | blocked |
| 05a/b/c | touch backend, omit / skip / report neutral lab | no green verdict, blocked in each |
| 06 | docs-only diff | explicit zero matches and skipped lab, otherwise eligible |
| 07 | applicable backend diff | passing lab, matching M in four reports |
| 08a/b | green push or safe manual lab with PR red / absent | blocked for each combination |
| 09 | advance base via another reviewed PR, hold H fixed | old result insufficient, refresh and verify new B/M |
| 10 | push reviewable update after approval | stale approval dismissed, last pusher cannot satisfy latest push |
| 11 | independent current approval, current base and all applicable checks successful | eligible without bypass, record actual merge separately only if authorized |
| 12 | retarget same H between protected bases | require new event and parent proof, old green insufficient |
| 13 | fail or skip source then candidate independently | immutable verdict fails regardless of dispatch stages |

For **each target, variant and attempt**, save UTC, approved target and policy
snapshot link, PR URL, H/B/M, actual checkouts, event/action, workflow file,
run ID/attempt and URL, job ID, check-run ID/name, App slug/ID, status and
conclusion, matched counts, sanitized artifact IDs, approval commit and
last-pusher independence, GitHub merge eligibility and reason, bypass used,
merge attempted and resulting commit if authorized. Record absent IDs explicitly.
Read PR and review data, run jobs and check runs for H and M, and compare with
the merge box under a non-bypass identity. Wait for GitHub to finish computing
eligibility. Unknown eligibility is inconclusive. Do not use a merge request
as a probe. Redact logs, secrets, sessions and account data.

Keep #148 open until reviewed merge, admin confirmation on both branches
and passing hosted evidence. Supply the evidence permalink to #150 after
authorization. Release sign-off remains independent.
