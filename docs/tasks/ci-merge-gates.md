# Required merge CI · #148

**Proposed policy. Hosted enforcement and approval tests remain open.**
Owner @ngynneyu coordinates. A repository administrator verifies and applies
policy. An independent maintainer reviews the implementation and evidence.

## Dated producer snapshot and handoff · 2026-12-12 07:29 UTC

Workflow emission is verified for PR #155 targeting develop. GitHub merge
enforcement on both branches remains unverified. OCI candidate acceptance is
verified, and publication was skipped. These are three separate conclusions.

The authenticated refresh at 07:29 UTC matched the Git refs at that time.
H is `d3069452d0ceb52b913c636e804429c9bedaaecf`, B is
`05b7c6fe8ae343d282dd82c19922980df1f193f2`, and M is
`34fc8b3ca776188d03a4647e9450d09fb6110349`. The actual two parents of M
are [B, H]. Its tree equals H's tree,
`960058edb30f024840b4019df79a3c7489e31db8`.
See [sanitized hosted evidence](evidence/issue-148/hosted.json) for all
snapshot check IDs, artifact digests and checkout log excerpts.
These successful runs do not replace the latest verdicts after a push or edited
event. Before merging, verify the latest pair on the current H/B/M and obtain
independent current-head approval. Base-advance and retarget canaries with
unchanged H remain NOT RUN on both targets.

| Context                      | PR run / attempt                                                                                      | Job and check-run ID                                                                                                | App                    | Result  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------- |
| Required merge CI            | [48942272332 / 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48942272332) | [150542683927](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48942272332/job/150542683927) | github-actions / 15368 | success |
| Immutable candidate verified | [48942272321 / 1](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48942272321) | [150530768482](https://github.com/4PMs-3Workers/Production-Readiness-Lab/actions/runs/48942272321/job/150530768482) | github-actions / 15368 | success |

Both events are `pull_request`. Check and run metadata attach to H.
The preflight, source and final CI logs instead prove actual checkout M and
ordered parents [B, H]. The release verdict consumes source/candidate outputs
and does not checkout code itself. Source artifact 16603286764 records M as
`source_sha` and H as `pr_head_sha`; its `pr_merge_sha=null` is not used
as a checkout attestation. The log and Git parents provide that proof.
The candidate job 150529910855 succeeded and produced OCI artifact 16603735007.
Publish job 150530769773 was skipped. No published digest or release approval
is established by this artifact.

NFR-03 job 150529861528 succeeded. Artifact 16603083413 was downloaded and
its ZIP SHA-256 matched Actions metadata
`f307ab6b615e4f499de4a18ba6c43459e361b73a64a2ec73d2f630dc54d45492`.
All four reports contain M and `source_dirty=false`. The diagnostic default
baseline completed, and all three candidate40 reports completed and passed.
The final CI diff logged 22 changed paths, four matches, `nfr=required`.
This proves applicable execution on this develop candidate. It does not
complete the controlled approval or GitHub merge-blocking matrix.

The authenticated [policy refresh](evidence/issue-148/policy.json) supersedes
the historical anonymous snapshot below. Default branch remains develop.

| UTC on 12 December | Endpoint                                           | HTTP | Current finding                                             |
| ------------------ | -------------------------------------------------- | ---- | ----------------------------------------------------------- |
| 07:29:22           | repo rulesets including parents                    | 200  | active 24492531 and 24726339 returned                       |
| 07:29:22–23        | each ruleset by ID                                 | 200  | selectors and review settings unchanged                     |
| 07:29:24           | effective rules for develop                        | 200  | both repository rulesets apply                              |
| 07:29:24           | effective rules for main                           | 200  | empty list                                                  |
| 07:29:25           | classic protection for each branch                 | 404  | unverified, admin must establish absence or supply settings |
| 07:29:26           | release-publish and its deployment branch policies | 404  | environment existence and policy unverified                 |
| 07:29:27           | organization rulesets                              | 404  | full parent inventory unverified                            |

Visible rules expose no required status checks, strict freshness or merge_queue.
Both return `current_user_can_bypass=never` for this reader. They omit
`bypass_actors`, so this does not identify every authorized bypass actor or
prove that administrators cannot bypass. Review dismissal actor 144946600
is not a bypass inventory. No named exception is approved in this handoff.
PR #155 was open, ready for review, unmerged and `mergeable_state=blocked`;
there were no reviews or requested reviewers. That state alone cannot
establish that checks block merging.

An administrator must provide redacted exports or dated screenshots for
classic protection, parent/org rules, check/App/strict settings, admin and
bypass actors/modes, and merge queue configuration on both branches.
For release-publish provide environment reviewers, prevention of self-review,
admin bypass, branch restriction and scoped registry principal permissions.
Do not include credential values. If a merge queue is active, defer enabling
these contexts until reviewed `merge_group` production and its SHA contract
are verified. Current workflows have no merge_group trigger.

## Historical anonymous snapshot · 2026-12-12 UTC

Fetched [develop](https://github.com/4PMs-3Workers/Production-Readiness-Lab/commit/1e7b5cf787aa592f435261b2ddfe3918104a28c4)
and [main](https://github.com/4PMs-3Workers/Production-Readiness-Lab/commit/0cdfd82a59d98762867e0adf2d4920c3157fe745).
Anonymous GET paths below are relative to
[the repository API](https://api.github.com/repos/4PMs-3Workers/Production-Readiness-Lab)
unless absolute. Times are UTC. No credentials or private review payloads are included.

| Time     | GET                                                                                                              | HTTP | Observation                                                                                          |
| -------- | ---------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------- |
| 03:49:07 | repository root                                                                                                  | 200  | default develop                                                                                      |
| 03:49:08 | `/rulesets?includes_parents=true&per_page=100`                                                                   | 200  | two active repository branch rulesets returned                                                       |
| 03:49:08 | [Protect main](https://github.com/4PMs-3Workers/Production-Readiness-Lab/rules/24492531) `/rulesets/24492531`    | 200  | `~DEFAULT_BRANCH`, latest push approval on, stale dismissal off                                      |
| 03:49:09 | [Protect develop](https://github.com/4PMs-3Workers/Production-Readiness-Lab/rules/24726339) `/rulesets/24726339` | 200  | `refs/heads/develop`, stale dismissal on, latest push approval off, dismissal restricted to one user |
| 03:49:10 | `/rules/branches/develop`                                                                                        | 200  | both IDs above                                                                                       |
| 03:49:10 | `/rules/branches/main`                                                                                           | 200  | empty array                                                                                          |
| 03:49:10 | `/branches/develop/protection`                                                                                   | 401  | classic settings unknown                                                                             |
| 03:49:11 | `/branches/main/protection`                                                                                      | 401  | classic settings unknown                                                                             |
| 03:49:11 | `/environments/release-publish`                                                                                  | 404  | environment, reviewers, restrictions and credentials unverified                                      |
| 03:49:12 | https://api.github.com/orgs/4PMs-3Workers/rulesets?per_page=100                                                  | 401  | organization inventory inaccessible                                                                  |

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
explain why individual historical names are insufficient. The current producer observation above supersedes this historical inventory.

## Contract for both protected targets

Require these two contexts after observing their spelling and source on each
target. The develop PR observation confirms **GitHub Actions**
(`github-actions`, ID 15368). Main producers remain unverified.
Preserve unrelated existing requirements. No push, dispatch, individual
reusable job or path-filtered check should be selected in their place.

| Required context             | Producer                  | Evidence for success                                                                         |
| ---------------------------- | ------------------------- | -------------------------------------------------------------------------------------------- |
| Required merge CI            | `merge-ci.yml` → required | preflight, successful suites and every checkout proof, independently recomputed NFR decision |
| Immutable candidate verified | `release.yml` → verified  | source and candidate success, matching source/head, both artifact IDs                        |

All rows below use that App. P = pull_request to develop or main on opened,
synchronize, reopened, edited (including retarget), or ready_for_review.
H is the event head. B is the target commit in the test merge. M is the event GitHub SHA
at `refs/pull/<number>/merge`. P rows require H/B and actual checkout M,
including called workflows. Verdict-only jobs use their dependencies' proof.
F = push on feature/**, fixbug/** or hotfix/**. D = release dispatch.
Push CI now routes the push checks below through `push-ci.yml`. It checks out
the push SHA. For an open same-repository PR to develop/main, it defers to
a queued, pending, running or successful `merge-ci.yml` PR run for that
branch, PR number and SHA. Missing evidence or an API error keeps the
normal push checks. Pushes to develop/main always select frontend, mobile
and security. Tags select security. New pushes supersede older push runs
on the same ref. Push results never satisfy the required PR verdict.
D checks out the dispatch SHA with reviewed head metadata from source.
The table lists job IDs within files under `.github/workflows/`.

| Workflow                | Jobs and mandatory scope on P                                   | Other events                        | P head / base / checkout  |
| ----------------------- | --------------------------------------------------------------- | ----------------------------------- | ------------------------- |
| merge-ci.yml            | preflight, required on every P                                  | none                                | H / B / M twice           |
| backend-models.yml      | models including real MySQL, migrations and OpenAPI             | F, D                                | H / B / M                 |
| frontend.yml            | frontend unit/mock and frontend-api real E2E                    | F, push develop/main, D             | H / B / M both            |
| dependency-security.yml | dependency-advisories for npm and Python                        | all pushes, PRs to other targets, D | H / B / M                 |
| containerized-demo.yml  | env-fixture-contracts on Ubuntu and Windows, compose-acceptance | F, D                                | H / B / M all three       |
| mysql-recovery.yml      | recovery                                                        | F, D                                | H / B / M                 |
| offhost-backup.yml      | offhost encrypted remote recovery                               | F                                   | H / B / M                 |
| release-rollback.yml    | rollback serialized rehearsal (#45)                             | F, D                                | H / B / M                 |
| nfr03-export-lab.yml    | http-lab only when required                                     | own dispatch on chosen SHA          | H / B / M                 |
| release.yml             | source and OCI candidate, verified verdict                      | D with separate summary name        | H / B / M for both stages |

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

Every controlled acceptance row is **NOT RUN** on both targets.
Use [the 46-row ledger](evidence/issue-148/canary.csv) for per-target variants. No approved isolated target or
authorized writes, no test merge. Run each variant independently on approved
canary PRs only. Start with a current approval and all unrelated checks green.
Use reviewed canary fixtures to vary one dependency or producer at a time.
Never break shared CI, push to protected refs, or dispatch a real publish.

| Case    | Controlled change                                                               | Expected observation                                                       |
| ------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 01      | hold required work pending                                                      | blocked                                                                    |
| 02      | fail one required job                                                           | blocked                                                                    |
| 03      | cancel one required run                                                         | blocked                                                                    |
| 04      | omit one required producer                                                      | blocked                                                                    |
| 05a/b/c | touch backend, omit / skip / report neutral lab                                 | no green verdict, blocked in each                                          |
| 06      | docs-only diff                                                                  | explicit zero matches and skipped lab, otherwise eligible                  |
| 07      | applicable backend diff                                                         | passing lab, matching M in four reports                                    |
| 08a/b   | green push or safe manual lab with PR red / absent                              | blocked for each combination                                               |
| 09      | advance base via another reviewed PR, hold H fixed                              | old result insufficient, refresh and verify new B/M                        |
| 10      | push reviewable update after approval                                           | stale approval dismissed, last pusher cannot satisfy latest push           |
| 11      | independent current approval, current base and all applicable checks successful | eligible without bypass, record actual merge separately only if authorized |
| 12      | retarget same H between protected bases                                         | require new event and parent proof, old green insufficient                 |
| 13      | fail or skip source then candidate independently                                | immutable verdict fails regardless of dispatch stages                      |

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

## Before, after and rollback ownership

| Stage           | Performer                                      | Before                                                                   | Required after evidence                                                                 | Rollback or stop condition                            |
| --------------- | ---------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Inventory       | repository admin and org admin                 | the dated 07:29 snapshot above                                           | redacted effective settings for both refs, including bypass and queue                   | stop on inaccessible policy or unexplained exceptions |
| Protect reviews | repo admin, independent maintainer observes    | latest-push and dismissal protections split between two rules on develop | explicit develop rule has both, conversations resolved, existing restrictions preserved | keep existing rules active until replacement verified |
| Main bootstrap  | release maintainer, reviewer, repo admin       | main contains only README at 0cdfd82                                     | reviewed workflow/dependency bootstrap and both real PR contexts on main                | hold main merges if producer missing                  |
| Bind contexts   | repo admin after approval                      | no publicly visible check rule                                           | exact two names, App 15368, strict freshness on each ref, reread effective policy       | freeze merges if unexpected source or deadlock        |
| Acceptance      | admin and an independent reviewer              | isolated target has explicit owner approval and equivalent policy        | completed ledger with actual merge eligibility under a non-bypass identity              | stop if bypass was needed or any result is unknown    |
| Sign-off        | Uyên, admin, independent CI/release maintainer | PR implementation and local handoff reviewed                             | merged PR, both policies confirmed, all matrix cases evidenced                          | leave #148 open otherwise                             |

An admin can first strengthen 24726339 on explicit develop to preserve
last-push approval alongside dismissal. Only after confirming that effective
combination should 24492531 be retargeted to explicit main. Retain deletion,
force-push, dismissal restrictions and resolved-thread protections. Never change
the default branch to repair a selector. Do not apply an automated settings
replacement that would discard restrictions from another rule.

Save the approved before export and compare the after export per ref.
On failure, hold merges while the admin repairs producers or restores the
last approved settings. A rollback of settings requires Uyên/admin approval,
an audit link and independent confirmation that develop retains both review
protections. A bypass can invalidate a canary result and must be recorded
with actor, mode, scope, expiry and approver. Leave bypass-dependent acceptance
unverified until repeated without bypass.

Uyên must name an independent CI/release maintainer who did not author or
last push these changes. Request review on #155 for workflows, actions,
evaluator, conditional paths and tests. Require protected ownership review
under an approved team or an appropriate trusted workflow rule. App 15368
identifies GitHub Actions across many workflows, so inspect workflow path,
event, run attempt, M and changes to the verdict producers as well.

The proposed isolated repository name remains
`4PMs-3Workers/Production-Readiness-Lab-ci-canary`. It has not been approved
or created. Before any canary write, record its owner approval, allowed refs,
reviewer identities and isolated secrets policy. Use one changed condition per
row and test both target branches. Dispatch controls must use a safe fixture
that cannot publish. Base-advance and retarget cases keep H unchanged.
Only perform the all-green merge itself after separate authorization, and
record observing eligibility separately from executing a merge.
