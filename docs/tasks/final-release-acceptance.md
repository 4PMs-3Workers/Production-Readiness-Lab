# Final release candidate acceptance — issue #150

Entry point: [dossier](../evidence/issue-150/README.md),
[24 December source and publication evidence](../evidence/issue-150/integration-checkpoint.md),
[scope](../evidence/issue-150/scope.md),
[role matrix](../evidence/issue-150/acceptance.md),
[operational handover](../evidence/issue-150/operations-handover.md) and
[decision/blockers](../evidence/issue-150/decision.json).

The dossier records a **NO-GO readiness recommendation** with unsigned accountable
decisions. It prepares the agreed release acceptance; final freeze, publication,
operational evidence, GO and handover are not inferred from repository CI.

1. Reconcile committed scope and current dependency delivery. Preserve required
   #125 and #148 unless an explicit reviewed scope change says otherwise. #125's
   [merged delivery](../evidence/issue-150/integration-intake.json) remains closed.
   Reconcile [#159–#162 under B01](../evidence/issue-150/intake-followup.md)
   before freeze and verify the combined source on the approved target, including
   T01–T14 and OTHER cutover. Retain #114's separate historical 21 → 20 proof.
2. Select and approve one integrated source/configuration and permitted runtime.
   Record PR head, checked-out CI source, actual merged/published source, release
   branch/main/tag relationship, schema, image and public configuration identities.
3. Verify effective merge/publish controls and trusted exact-source CI. Resolve
   registry/environment/access inputs without placing credentials in public
   evidence. PR-only candidate success does not establish publication.
4. At the approved intermediate freeze, publish through the existing trusted path,
   retain proofs and independently retrieve/consume exact digests. This step may
   enable the SLO campaign while final #150 operational GO remains pending.
5. Complete STUDENT/STAFF/ADMIN errors, retries, unknown outcomes, identity changes,
   quota/conflicts, current routing/intake, worker and notification acceptance.
   Another actual teammate records #126 fresh-target startup/reset/post-reset
   booking and cleanup/recovery. Mark missing results unverified.
6. Use the existing #53 workload, #54 drills and #149 seven-day tools. Bind their
   reports to the selected identity; keep export, short load, fault recovery and
   seven-day SLO evidence distinct. Follow the
   [target and measurement sequence](../evidence/issue-150/operations-handover.md#target-and-measurement-sequence):
   on a shared target, finish load/drills, clean up and reverify identity/telemetry
   before the pre-approved window; on separate targets, identify each and its
   attributable evidence. Preserve the full 168-hour window, adverse intervals,
   gaps, changes and failed attempts without retrospective trimming or shifting.
   Do not run unapproved faults/load or send unsolicited external notifications.
7. Verify actual runtime/connection/resource budgets, alert ownership, backup
   scheduling/store, age key custody, retention and compatible previous stable or
   explicit approved bootstrap. Preserve recovery state and original artifacts.
8. Record real QA/business/operations GO or NO-GO, date/version and approved
   exceptions. Keep unresolved blockers and prior evidence. Close #150 only after
   GO, required review/merge and completion of the agreed handover; promote main
   only through the approved Git Flow release process.

The coordinator owns the integrated record; this issue does not rebuild #44–#48,
reassign other owners' tickets or implement optional F01–F15. Update this record
when source, schema, profile, digests, runtime inputs or scope changes; review and
repeat affected acceptance rather than copying a PASS to a different identity.
