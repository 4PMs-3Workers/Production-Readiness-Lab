# Mandatory scope and freeze rules

Initial assessment **12 December 2026**, integration updated **24 December 2026**.
Coordinator **@nhungnt795**. QA/business
acceptance and independent release, backup and monitoring maintainers remain the
required reviewers. The scope below follows #150 as written; **no scope reduction,
waiver, new deadline or approved exception is recorded**.

This freezes the list of requirements for assessment, not an official candidate
or measurement window. Candidate/configuration freeze remains a separate reviewed
milestone for #149. An incomplete delivery cannot become optional because its
ticket is inconvenient, closed early or assigned to another maintainer.

## Committed delivery ledger

| Requirement                    | Observed delivery at the assessed source                                                                                                                                  | Remaining acceptance / accountable role                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #114 STAFF page recovery       | CLOSED; PR #152 merged as `1e7b5cf`, included in the assessed source. Fresh baseline re-verification passed 16 component cases and two API/MySQL desktop/mobile attempts. | Retain verification.md; final-runtime QA/business acceptance remains required.                                                                                                                |
| #119 intentional logout        | CLOSED; delivered implementation is included.                                                                                                                             | Bind account-switch/unknown-result acceptance to the final source and runtime; QA/business acceptance.                                                                                        |
| #120 header bells              | CLOSED; PR #153 merged as `05b7c6f`, included.                                                                                                                            | Verify owned counts, read/navigation refresh, errors and account switching on the final runtime; QA/business acceptance.                                                                      |
| #124 faculty/specialty routing | CLOSED; PR #154 merged as `9cb5c60`, included.                                                                                                                            | Verify explicit ADMIN mappings/scopes, missing legacy profiles, listing/booking/proposal eligibility and historical bookings; QA/business acceptance.                                         |
| #125 support intake            | CLOSED; PR #158 merged as `b55495c`, integrated with schema `20261212_1200_support`.                                                                                      | Bind delivered T01–T14/OTHER-cutover and role/inbox/retry evidence to the approved final candidate/target; independent acceptance remains unverified; @ngynneyu / QA/business.                |
| #126 demo handover             | CLOSED; PR #156 merged as `5a5f39d`. Guide and author-run evidence exist.                                                                                                 | The merged I1/I2 independent checklist still contains `NOT_RUN`; obtain the actual fresh-target execution and corrections, not another source approval; coordinator and independent executor. |
| #140 / PR #146 export lab      | CLOSED / merged foundation.                                                                                                                                               | Retain exact measured source/configuration and compare with the final candidate; the export burst criterion is separate from seven-day SLOs; QA/performance reviewer.                         |
| #148 effective merge gates     | CLOSED; PR #155 merged as `261c133`; producer implementation is integrated. Initial snapshots remain historical.                                                          | @ngynneyu and administrator verify main producers, bypass and hosted behavior. [Current rules](hosted-controls.md).                                                                           |
| #149 seven-day SLO             | Closed on 21 December UTC. [SLI and owner acceptance](slo-review.md) covers only dda9565.                                                                                 | Keep F149-01 and its limitations. QA and operations must establish both SLOs on the final candidate (B05).                                                                                    |
| #53 workload                   | CLOSED foundation.                                                                                                                                                        | Link the final-candidate workload and post-load consistency report, or an explicitly approved evidence decision; @ngoohung / QA.                                                              |
| #54 fault/recovery drills      | OPEN.                                                                                                                                                                     | Link the exact-candidate guarded scenario, cleanup, alert delivery, rollback and remote-recovery acceptance; @Duyhai2005 / independent operations maintainers.                                |

Reuse #34, #35, #36 and #44–#48. This issue does not rebuild their deployment,
monitoring, backup, immutable-release or probe implementations. It does not reopen
or reassign another maintainer's issue, implement optional F01–F15, or substitute
one kind of performance/recovery evidence for another.

## Intake requirements before freeze

The [13 December review](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/157#issuecomment-7668747322)
requires all four follow-ups under B01. Keep #125 closed and retain its full
T01–T14 and OTHER cutover obligations. [#163](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/163)
remains outside release scope unless the team explicitly approves a change.

| Issue                                                                                             | Responsible assignee | Delivery at this observation                                                                   | Outstanding before freeze                                                                                      |
| ------------------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [#159](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/159) stale assignment     | @Duyhai2005          | [#166](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/166) merged as `099587f` | Reconcile the current assignment with #160's slot metadata and verify the two-session retry on both viewports. |
| [#160](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/160) current requirements | @ngynneyu            | [#164](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/164) merged as `c50bcad` | Retest the combined API, parser and form with #159 for policy changes and persisted effects.                   |
| [#161](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/161) ADMIN advisor cursor | @nhungnt795          | [#170](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/170) merged as `74c0b41` | Verify changing eligibility, keyboard navigation and mobile behavior on the approved target.                   |
| [#162](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/162) session change       | @ngoohung            | [#165](https://github.com/4PMs-3Workers/Production-Readiness-Lab/pull/165) merged as `dda9565` | Preserve pending-key cleanup and same-session recovery after integrating the other flows.                      |

The coordinator records the reviewed merge SHAs and checks one combined
source against the [B01 integration handoff](intake-followup.md).
[The role matrix](acceptance.md#intake-follow-up-acceptance) tracks the
separate final-target obligations. Assignments identify the delivery contacts.
They do not imply acknowledgements or independent sign-off.

## Changes on the integrated base

[The merge inventory](integration-dec24.json) includes CI ownership (#174),
Grafana memory parity (#178), staging delivery and isolation (#181 and #187),
demo routing (#180 and #184), logout (#183), direct room changes (#186)
and elapsed status labels (#197). Recheck the [affected role cases](acceptance.md#integrated-role-checks)
on the approved target. The earlier #169 reminder delivery is also included.
Record any approved scope change separately. Session cleanup remains subject
to [#177](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/177).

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
unverified. The [22 December observation](hosted-controls.md) confirms environment settings. Trusted publication and consumption remain outstanding.

The coordinator retains these blockers with their existing tickets and roles.
Only actual GO approvals and completion of the agreed release handover permit
merging the closing delivery and closing #150.
