# Final release acceptance dossier — #150

**Readiness recommendation: NO-GO. Accountable QA/business/operations sign-off is pending.**
Start with the [22 December closure checklist](closure.md) and [verified seven-day results](slo-review.md).
#149 closed for the measured deployment at `dda9565`. B05 remains open for the later integrated candidate.

This is the integrated release preparation record for the requirements in
[issue #150](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/150).
Its initial assessed baseline is `develop 5a5f39d3cad3a29db640514c0405385712cf5de9`, including
the merged #114 fix and #126 guide. It does not declare a final candidate freeze,
published release, approved exception or production promotion.

The [combined B01 record](integration-combined.json) covers develop `214335b`
and the tested #157 head `9352912`. All four follow-ups (#159 through #162)
are merged. [Intake acceptance](intake-followup.md) still requires independent
verification on the approved target. The [13 December snapshot](integration-b01.json)
preserves the earlier previews and failures. [The #158 integration](integration-intake.json) retains
#125's original delivery, schema `20261212_1200_support` and public configuration
hashes. [The earlier #155 integration](integration-update.json) retains its
`261c133` producer/policy observation. Initial snapshots/results remain dated
historical evidence; neither old CI nor equal content in another revision is a
final verdict for this new source/schema/configuration.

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
