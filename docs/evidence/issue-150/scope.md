# Mandatory scope and freeze rules

Assessment date: **12 December 2026**. Coordinator: **@nhungnt795**. QA/business
acceptance and independent release, backup and monitoring maintainers remain the
required reviewers. The scope below follows #150 as written; **no scope reduction,
waiver, new deadline or approved exception is recorded**.

This freezes the list of requirements for assessment, not an official candidate
or measurement window. Candidate/configuration freeze remains a separate reviewed
milestone for #149. An incomplete delivery cannot become optional because its
ticket is inconvenient, closed early or assigned to another maintainer.

## Committed delivery ledger

| Requirement                    | Observed delivery at the assessed source                                                                                                                                  | Remaining acceptance / accountable role                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #114 STAFF page recovery       | CLOSED; PR #152 merged as `1e7b5cf`, included in the assessed source. Fresh baseline re-verification passed 16 component cases and two API/MySQL desktop/mobile attempts. | Retain verification.md; final-runtime QA/business acceptance remains required.                                                                                                                     |
| #119 intentional logout        | CLOSED; delivered implementation is included.                                                                                                                             | Bind account-switch/unknown-result acceptance to the final source and runtime; QA/business acceptance.                                                                                             |
| #120 header bells              | CLOSED; PR #153 merged as `05b7c6f`, included.                                                                                                                            | Verify owned counts, read/navigation refresh, errors and account switching on the final runtime; QA/business acceptance.                                                                           |
| #124 faculty/specialty routing | CLOSED; PR #154 merged as `9cb5c60`, included.                                                                                                                            | Verify explicit ADMIN mappings/scopes, missing legacy profiles, listing/booking/proposal eligibility and historical bookings; QA/business acceptance.                                              |
| #125 support intake            | OPEN; no approved exception excludes it.                                                                                                                                  | Complete the committed intake/triage/linked-booking acceptance before final freeze; @ngynneyu / QA/business acceptance.                                                                            |
| #126 demo handover             | CLOSED; PR #156 merged as `5a5f39d`. Guide and author-run evidence exist.                                                                                                 | The merged I1/I2 independent checklist still contains `NOT_RUN`; obtain the actual fresh-target execution and corrections, not another source approval; coordinator and independent executor.      |
| #140 / PR #146 export lab      | CLOSED / merged foundation.                                                                                                                                               | Retain exact measured source/configuration and compare with the final candidate; the export burst criterion is separate from seven-day SLOs; QA/performance reviewer.                              |
| #148 effective merge gates     | OPEN; PR #155 remains open at this observation.                                                                                                                           | Effective required checks, freshness, conditional skips, bypass and approval invalidation need verified repository-policy evidence; @ngynneyu and repository administrator.                        |
| #149 seven-day SLO             | CLOSED tooling delivery; PR #151 explicitly reports no staging campaign.                                                                                                  | Obtain a complete source/configuration-bound 168-hour report and independent recomputation/approval. Closed tooling is not a passing measurement; @Duyhai2005 / independent QA and SLI maintainer. |
| #53 workload                   | CLOSED foundation.                                                                                                                                                        | Link the final-candidate workload and post-load consistency report, or an explicitly approved evidence decision; @ngoohung / QA.                                                                   |
| #54 fault/recovery drills      | OPEN.                                                                                                                                                                     | Link the exact-candidate guarded scenario, cleanup, alert delivery, rollback and remote-recovery acceptance; @Duyhai2005 / independent operations maintainers.                                     |

Reuse #34, #35, #36 and #44–#48. This issue does not rebuild their deployment,
monitoring, backup, immutable-release or probe implementations. It does not reopen
or reassign another maintainer's issue, implement optional F01–F15, or substitute
one kind of performance/recovery evidence for another.

## Source and scope changes

1. Resolve mandatory business and repository-gate deliveries through their existing
   reviewed PRs. Record the actual merged SHA and the reviewer responsible for each
   acceptance result. Review/merge status alone does not supply runtime evidence.
2. The coordinator and reviewers select one final integrated source and public
   configuration. Record all runtime replicas, resource/connection budgets and
   operational inputs before approving a campaign or release. The current source
   snapshot is an assessment baseline, not that approval.
3. Record each approved scope change with ticket, approving role/person, date,
   affected requirement and acceptance impact. No such change is currently supplied.
4. If source, schema, image digest, routing/intake behavior, profile or runtime
   configuration changes, retain this record and create a versioned replacement.
   Rebind/rerun affected acceptance, workload, drills and SLO protocol. Do not copy
   a previous PASS onto a different identity or discard an adverse interval.
5. A docs-only preparation CI run proves the checks it actually executed. The
   trusted publishing run and consumer retrieval must still bind the final exact
   merged source and immutable artifacts; PR-only candidate success is insufficient.

## Current closure conditions

NO-GO remains while any mandatory delivery, effective gate, trusted publication,
consumer digest retrieval, independent #126 run, final-candidate load/drills/SLO
evidence, compatible baseline/bootstrap decision or accountable approval is
unverified. Publication environment API HTTP 404 is recorded as unavailable or
inaccessible, rather than proof that no private environment/artifact exists.

The coordinator retains these blockers with their existing tickets and roles.
Only actual GO approvals and completion of the agreed release handover permit
merging the closing delivery and closing #150.
