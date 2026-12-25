# MOBILE-05 · Support intake

Refs #194. Pre-implementation map. [BIZ-04](support-intake.md) and [acceptance](support-intake-acceptance.md) govern this slice.
[Evidence](../evidence/issue-194/README.md) is split by layer. Every device row is pending.

| #194                      | API and policy                                        | Native module                   | Test and evidence to collect                    |
| ------------------------- | ----------------------------------------------------- | ------------------------------- | ----------------------------------------------- |
| S1 Student                | D1 owner requests, history, resubmit, withdraw, book  | queue, detail, booking          | T01/03/12, v1–5 and terminal screenshots        |
| S2 Admin                  | D1/3 snapshot filters, candidates, ask/classify/close | queue, detail, classification   | T01/05/07, two admins and empty page            |
| S3 Staff                  | D2 staff/me summary only                              | staff                           | T04/09, former assignee denial                  |
| S4 Replay                 | D4/7 expected_version, receipts                       | mutation, #190 adapter          | T03/06/07/08, key reuse and cold restart        |
| S5 Slot policy            | D7 context and current slots                          | booking, model                  | T05/09, drift, seconds and separate description |
| S6 Links                  | D5/6 role routes, inbox target                        | support route, workspace, inbox | T10–13, #191–195 and historical OTHER           |
| A1 Both platforms         | real role sequence                                    | all                             | T01/12/14, isolated fixtures and two devices    |
| A2 Persistence            | link, quota, audit, notices                           | existing service                | T02/08/10, MySQL deltas                         |
| A3 Eligibility and replay | D3/4 revalidation                                     | detail, mutation                | T05/07–09, lost response and policy races       |
| A4 Privacy                | authorized projection                                 | detail, staff                   | T04/06/09, role switch and revoked links        |

Planning base 1872f58a → cc88ac3 changed elapsed web labels only. Historical #125 describes OTHER before cutover.
D5 and current services exclude new OTHER. #160 supersedes detail metadata for previews. #159 requires explicit stale review and #161 preserves candidate restart.
Base a8e9943 includes #190. The appointment workspaces are still pending on develop.

## Integration and recovery

Use the existing authenticated Expo stack. Open /support for the student list or admin queue. The name support-new maps to /support?id=new and support-detail takes a server UUID. The visible destination rechecks the active role. Only recognized support events for that role get inbox actions. Unknown and unauthorized targets do not trigger a lookup across roles.

The student host in #191 accepts the union handled by studentTarget. Forward valid destinations to Expo Router. When the appointment host is present, bind Host.appointment to its detail route using the appointment ID. The #192 host should pass its assigned detail to staffTarget and expose the resulting link only when non-null. A staff target fetches only the protected summary. Keep the #193 admin button and #195 inbox event mapping when combining workspaces.

An opaque UUID v5 derived from the two configured origins and resource identifies the operation in the #190 owner/role store. A different UUID v4 is used for each new Idempotency-Key. Session generation is checked at dispatch. The in-memory command is frozen. The vault contains the barrier only. On loss of the process, reopen the same request or the new-request screen and reconcile against detail or all list cursors. An empty reconciliation keeps the barrier. A missing row never proves rollback. Only explicitly choose a different operation after verifying the outcome. With retained memory, the revalidated owner can explicitly replay the original command. Ordinary drafts do not survive leaving the screen.
