# Final release acceptance dossier — #150

**Readiness recommendation: NO-GO. Accountable QA/business/operations sign-off is pending.**
This is the integrated release preparation record for the requirements in
[issue #150](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/150).
Its initial assessed baseline is `develop 5a5f39d3cad3a29db640514c0405385712cf5de9`, including
the merged #114 fix and #126 guide. It does not declare a final candidate freeze,
published release, approved exception or production promotion.

Latest integration base: `261c133e351e78345f075017ac69cc26c88d21c6` after PR #155.
[The integration update](integration-update.json) records the delivered producer
contexts and a fresh policy observation. Production application tree, schema and
all public configuration hashes match the initial assessment; CI/workflow and
fixture changes are integrated. The initial snapshots/results below remain dated
historical evidence, rather than claims about the new producer's final verdict.

| Record                                                    | Purpose                                                                                 |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [Mandatory scope](scope.md)                               | Required deliveries, owners, scope-change rules and remaining blockers                  |
| [Source identity](source-identity.json)                   | Exact assessed source/tree/schema, public template hashes and unverified release fields |
| [Publication policy observation](publication-policy.json) | Dated, read-only GitHub workflow/protection/environment observations                    |

The [role acceptance matrix](acceptance.md) maps the criteria to actual evidence.
[Observed verification](verification.md) and its [machine record](verification.json)
retain fresh pagination results and the exact baseline CI run inventory.
The [CI follow-up](ci-followup.md) retains preparation failures and the controlled
test-setup/privacy checks used to address them.
The [review continuation](review-followup.md) and its
[dated observation](review-followup.json) retain the selected full-acceptance path,
fresh dependency/policy observations and the owner handoffs still outstanding.
The [operational handover](operations-handover.md) gives the publication/consumer,
resource, monitoring, backup/key/retention and recovery procedure; the
[decision ledger](decision.json) retains linked blockers and unsigned decisions.

The source record distinguishes PR head `f40f898`, checked-out CI source
`26f1b703` and actual merge `5a5f39d`. Their repository trees match, but OCI source
labels bind the source SHA used to build an image. A PR candidate cannot be
relabelled as publication proof for a different SHA. Unknown final image digests,
manifest reference, runtime profile, release branch and tag remain `null`.

Read-only inspection found the release workflow active on the default branch,
with publishing restricted to a trusted `workflow_dispatch` on `develop`. The
`release-publish` environment and classic develop protection reads returned HTTP 404. Visible rulesets do not list required-status-check rules; the ruleset named
"Protect main" targets `~DEFAULT_BRANCH`, which currently resolves to `develop`,
and the main branch metadata reports `protected=false`. Effective policy and
publishing usability therefore remain unverified under #148. No GitHub release,
tag or dispatch run was returned; an external/private registry remains unverified.

Issue closure requires the agreed final source/artifact/configuration identities,
all mandatory evidence, actual GO approvals and completed handover. A closed
implementation ticket, source review or successful short lab run has its own
evidence scope; it does not fill missing operational acceptance. Keep the delivery
PR in draft while the NO-GO blockers remain.
Its `Closes #150` keyword applies to the eventual complete reviewed delivery;
this PR is not selected for an early preparation merge.

Reuse [immutable releases](../../tasks/immutable-releases.md),
[serialized deployment/rollback](../../tasks/serialized-release-rollback.md) and
the [system release contract](../../architecture/system-design.md#92-quy-trình-phát-hành).
No release, deployment, fault injection, external notification or repository
protection change is performed by this dossier.
