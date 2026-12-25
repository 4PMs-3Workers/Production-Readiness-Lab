# Faculty and specialty routing — BIZ-03 / issue #124

## Approved decisions

On 11 December 2026 the accountable user approved the complete policy proposal in
the implementation chat, before dependent implementation. The integration baseline
is `develop 1e7b5cf787aa592f435261b2ddfe3918104a28c4`. Earlier report observations
describe predecessor behavior, not the contract introduced here.

| Decision              | Approved outcome                                                                                                                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staff cardinality     | A staff member may belong to multiple faculties. ADMIN explicitly assigns each faculty membership and each faculty/major/purpose scope.                                                                                      |
| Student cardinality   | A student has one authoritative major belonging to one faculty. Missing normalized data is explicitly incomplete.                                                                                                            |
| Default scope         | THESIS_RESEARCH, CAREER_INTERNSHIP and ACADEMIC_ADVISOR require the same faculty, explicitly assigned matching major/specialty and purpose, active catalog/accounts and accepting staff. Same faculty alone is insufficient. |
| General advice        | GENERAL_ADVICE and OTHER use the same explicit faculty/major scope. No school-wide or cross-faculty exception is enabled. A future exception needs a separate approved policy.                                               |
| Catalog ownership     | ADMIN manages stable faculty/major IDs and assignments. A major's faculty and stable code do not change; referenced records are deactivated rather than deleted.                                                             |
| Legacy mapping        | Only an explicit reviewed mapping is applied. NULL, unknown and ambiguous legacy strings are not guessed or compared at request time.                                                                                        |
| Existing appointments | Keep their participants, interval, status and duration. Do not cancel or reassign them automatically after a profile/scope edit. Legacy appointments have no invented routing snapshot.                                      |
| Proposals             | New proposal creation and acceptance revalidate current eligibility. An ineligible pending proposal remains pending and returns a clear conflict; decline, cancellation and normal expiry remain available.                  |
| Historical evidence   | New bookings store immutable routing evidence. Proposal audits record the evidence at the new decision without rewriting original booking history.                                                                           |
| Privacy               | Eligible student DTOs expose staff name, faculty and relevant expertise, never staff email. Staff sees only its own managed profile and existing login email. No duplicate contact-email column.                             |

The approved policy applies on the server. Disabling a button, a client-provided
faculty/major, old cached choices or a direct `staff_id` does not confer eligibility.

## Data and migration contract

Normalized catalogs use UUIDs and stable codes, with active flags and versioned
administrative writes. Student academic profiles reference a major/faculty pair;
staff faculty memberships and per-purpose scopes reference that same pair. Composite
foreign keys prevent a major from being assigned under a different faculty and
prevent expertise without staff membership. Original user identity/email, free-text
legacy profile and linked history are preserved by schema upgrade.

An additive nullable appointment JSON snapshot stores the faculty, major and scope
identity/revision established at creation. Existing rows remain NULL. It is not
accepted from API request bodies and cannot be changed through account management.

The routing administration revision is a bounded, monotonic singleton version.
Every catalog/profile/scope mutation requires `expected_revision`; stale writes
return 409 without data, audit or session side effects. Names may change while IDs
and historical snapshot labels remain stable.

Migration creates schema only and does not invent institution data. Controlled
backfill consumes an explicit mapping of user IDs, expected existing profile values
and reviewed catalog IDs. Preflight reports NULL/unmapped/ambiguous values; apply
refuses stale/conflicting rows rather than guessing. Backfill is transactional and
idempotent for the same reviewed values. It does not create accounts, alter emails,
rewrite appointments/proposals, or reset quota. Recovery after an uncertain commit
uses a read-only reconciliation before retrying. Downgrade must refuse populated new
data/snapshots; schema rollback cannot recover deleted business evidence.

## One eligibility boundary

All four entry points use the same authoritative policy:

1. Student staff listing filters eligible assignments in SQL using the authenticated
   student's normalized profile. An eligible staff member appears once even if it
   has multiple scopes. Pagination/count use the same predicate.
2. Slot requests reject a selected staff member outside that predicate.
3. New booking revalidates the predicate in its write transaction before creating
   appointment, routing snapshot, audit and both recipient notifications.
4. New change proposals and acceptance revalidate before changing business state.

The lock order remains service configuration, ordered participant users, then
appointment/proposal rows as required by the existing service. Routing ADMIN writes
take the exclusive configuration lock; booking/proposal operations hold a shared
configuration lock while validating normalized data and committing. A concurrent
assignment change therefore precedes or follows the entire booking/acceptance;
it cannot commit between the final eligibility check and business commit.

Existing booking/proposal idempotent receipts remain immutable: replaying an already
committed operation creates no new reservation or side effects. Current session and
object access checks still apply. The current `max_active_appointments`, half-open
overlap rules, saved duration, proposal versions/pending IDs and deadlines remain
authoritative.

## API and role contract

Routing catalog/profile/scope administration is a private ADMIN resource under
`/api/v1/admin/routing`. Reads require a current ADMIN session; writes also require
the existing origin/CSRF controls and version precondition. There is no student or
staff write route for academic scope.

Example scope intent (UUID values below are illustrative):

```json
{
  "expected_revision": 4,
  "faculty_id": "10000000-0000-4000-8000-000000000001",
  "major_id": "20000000-0000-4000-8000-000000000001",
  "purpose_id": "30000000-0000-4000-8000-000000000001",
  "is_active": true
}
```

The existing STUDENT catalog and availability APIs remain the read path. Staff
profile enrichment is a private self resource under `/api/v1/staff/me/routing`,
derived from the authenticated identity. Staff contact email remains the existing
private account field.

| Situation                                                | Result and guidance                                                                                                        |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Missing/unmapped student profile                         | Explicit `STUDENT_ROUTING_PROFILE_REQUIRED` conflict; contact ADMIN to complete academic information. No broad staff list. |
| Valid profile, no eligible assignment                    | Empty paginated staff result with clear no-match guidance; contact ADMIN.                                                  |
| Direct ineligible staff/slot request                     | Safe `STAFF_NOT_ELIGIBLE` denial without disclosing foreign staff contact data.                                            |
| Assignment revoked before booking/proposal write         | Conflict before mutation; refresh eligibility. Existing appointments are unchanged.                                        |
| Stale administrative revision                            | 409; reload and review current assignments before retrying.                                                                |
| Wrong role, missing/invalid session, CSRF/origin failure | Existing private authentication/authorization error contract.                                                              |
| Dependency/policy failure                                | Existing bounded 503 behavior; never a successful empty fallback.                                                          |

The generated OpenAPI describes concrete DTOs, enums and validation once the
implementation is present. Architecture/database documentation must agree with it.

## Acceptance and handoff matrix

| Case                                                             | Required evidence                                                                                                                                  |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thesis, same faculty/major/purpose                               | Listed, valid slots, saved booking and proposal acceptance with routing evidence.                                                                  |
| Career, same faculty/major/purpose                               | Independent positive case; career is not implicitly school-wide.                                                                                   |
| Same faculty, wrong major                                        | Hidden and denied through direct slot/booking/acceptance requests.                                                                                 |
| Other faculty or wrong purpose                                   | Hidden/denied even when the staff ID is known.                                                                                                     |
| Missing profile, inactive/deleted account/catalog, stopped staff | Explicit denial or no match; no fallback or side effects.                                                                                          |
| Multi-unit staff                                                 | Only explicitly assigned matching unit/major/purpose permits access.                                                                               |
| Concurrent profile/scope edits                                   | Real MySQL barriers show a consistent serialized outcome and unchanged quota/side effects on refusal.                                              |
| Historical/pending activity                                      | Existing rows survive reassignment; stale pending acceptance refuses without silent cancellation or reassignment.                                  |
| ADMIN/student/staff UI                                           | Version conflicts, loading/error/empty/retry, switching identities and no self-edit escalation. Desktop, 320px and 390px keyboard behavior.        |
| Migration/backfill                                               | Fresh and exact-predecessor schema, FK/uniqueness failures, NULL/unknown values, reconciliation, rollback/failure and repeat behavior.             |
| Optional routing demo                                            | Reviewed fictional faculties/majors and scoped assignments extend DEMO-02 separately. Core insert-only seed and reset remain independently usable. |

BIZ-04 may consume the same authenticated-student eligibility result and routing
snapshot interface. It cannot supply a trusted faculty/major or reserve capacity
through a support request. BIZ-03 does not implement support classification/queues.

Only the final integrated delivery closes #124. Phase evidence distinguishes actual
local and current-head CI results; incomplete prerequisites are not skipped or
reported as successful acceptance.

## Delivered HTTP contract

All routes are below `/api/v1`, private/no-store and bounded by the existing request
and database budgets. ADMIN writes require the current role/session, same-origin
CSRF and JSON content type. Unknown query/body fields are rejected. There is no
student/staff assignment write endpoint.

| Method / resource                                    | Contract                                                                                                                                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/routing?kind=faculties` or `kind=majors` | `revision`, paginated `items`, `page`, `page_size`, `total`; stable `id/code`, name/active and a major's `faculty_id`.                                                            |
| `PUT /admin/routing/faculties/{id}`                  | Create/update a client-known stable UUID using `expected_revision`, `code`, `name`, `is_active`. Existing code is immutable.                                                      |
| `PUT /admin/routing/majors/{id}`                     | Same contract plus `faculty_id`; an existing major cannot change faculty or code.                                                                                                 |
| `GET /admin/routing/students/{id}`                   | Normalized pair, labels, completeness and revision for a current STUDENT.                                                                                                         |
| `PUT /admin/routing/students/{id}`                   | Assign an active verified `faculty_id/major_id` pair; both NULL explicitly clears it.                                                                                             |
| `GET /admin/routing/staff/{id}`                      | Memberships and per-purpose specialty scopes, including catalog/acceptance state and revision.                                                                                    |
| `PUT /admin/routing/staff/{id}`                      | Desired `memberships` and `scopes` plus `expected_revision`. Omitted old assignments become inactive, retaining their IDs/history. A new staff-purpose link starts not accepting. |
| `GET /staff/me/routing`, `GET /students/me/routing`  | Read-only managed data for the authenticated account, without another account's profile or contact email.                                                                         |

Successful writes return `200 {"revision": 1}`. A genuine change increments the
revision and writes one routing audit atomically; a current-version no-op writes
nothing. `ROUTING_VERSION_CONFLICT` is 409; reload/review before saving again.
Stable-key changes return `ROUTING_ID_IMMUTABLE`; conflicting codes return
`ROUTING_CODE_CONFLICT`; invalid catalog/role relationships return a sanitized
`ROUTING_ASSIGNMENT_INVALID`. Invalid JSON fields/types return 422. Body limits
remain enforced with 413 and no mutation.

The staff form retains inactive assignment rows for display but counts only active
assignments toward its 50-faculty and 200-scope limits. It submits the desired active
configuration with the current revision; omitted assignments become inactive on the
server, preserving their original IDs/history. Reactivation reuses the existing scope
instead of creating another historical row. HTTP request-array limits remain unchanged.

Catalog deactivation can leave an existing scope dormant. Keeping that exact
already-active assignment while editing another scope is allowed; it remains
ineligible while its catalog is inactive. New/reactivated grants still require an
active faculty, major, purpose and membership. This does not create an exception
to the eligibility rule. Historical inactive rows are retained rather than deleted.

Example student-facing eligible row (only the relevant expertise is returned):

```json
{
  "id": "30000000-0000-4000-8000-000000000001",
  "name": "Fictional Advisor",
  "faculty_id": "10000000-0000-4000-8000-000000000001",
  "faculty_name": "Fictional Science Faculty",
  "major_id": "20000000-0000-4000-8000-000000000001",
  "major_name": "Fictional Computer Science"
}
```

Missing/inactive normalized student data returns 409
`STUDENT_ROUTING_PROFILE_REQUIRED`. A valid profile with no matching staff produces
an explicit empty page. Direct slot/new-booking/proposal attempts outside an active
scope return `STAFF_NOT_ELIGIBLE` (409); unavailable/inactive base catalog items
retain their existing 404 behavior. Dependency errors remain 503. A complete
routing denial is a rejected operation, so the UI does not mislabel it as an
uncertain committed booking/proposal.

## Operator procedure: migration and reviewed backfill

1. Keep the source/release identity, database identity, backup and current quota/lifecycle
   reconciliation outside the repo. The exact integration predecessor is develop
   `1e7b5cf787aa592f435261b2ddfe3918104a28c4` at schema
   `20261127_1200_quota_acct_merge`. Do not run this procedure against a shared or
   production target as part of a development test.
2. Use the explicit migration job (`python -m app.deploy migrate` or `alembic upgrade head`).
   Verify one head `20261212_1200_support` (routing predecessor `20261211_1200_faculty_routing`), the complete reviewed table/column
   catalog and unchanged quota/lifecycle/history. Normal completed re-upgrade is a no-op.
   API/worker startup never migrates. Release catalogs retain exact historical shapes;
   a revision stamp alone cannot authorize a partial migration.
3. MySQL DDL commits implicitly. If interrupted, stop and inspect/restore the owned
   pre-migration backup using the existing recovery procedure. The old stamp can coexist
   with partial new tables; blind re-upgrade refuses existing tables and the release
   schema gate refuses that partial catalog. No code drops/adopts partial tables to hide
   this state. The acceptance fault injects an interruption at `CREATE TABLE staff_scopes`.
4. ADMIN creates the reviewed catalog IDs. Author a private plan with an explicit review
   reference, user UUID, **exact expected legacy strings**, approved faculty/major UUIDs
   and `expected_revision`. Each batch contains at most 200 distinct users; NULL/unknown
   values remain incomplete unless an administrator explicitly verifies an assignment.

```json
{
  "expected_revision": 4,
  "review_reference": "reviewed-fictional-mapping-2026-12-11",
  "mappings": [
    {
      "user_id": "40000000-0000-4000-8000-000000000001",
      "expected_faculty": "Fictional Science Faculty",
      "expected_major": "Fictional Computer Science",
      "faculty_id": "10000000-0000-4000-8000-000000000001",
      "major_id": "20000000-0000-4000-8000-000000000001"
    }
  ]
}
```

5. Run `python tools/scripts/backfill_routing.py <private-plan.json>` to preview. The CLI
   verifies the supported/accepted schema. It reports plan hash/review reference, changes,
   revision and counts for missing, unmatched, ambiguous and uniquely matching **unreviewed**
   legacy text. Binary text matching is diagnostic only: even a unique text match never
   selects an authorization ID or creates a profile. Output excludes account email/passwords.
6. Review the counts, then add `--apply` for one transaction. The exclusive policy lock,
   ordered users, expected legacy values, active catalog pair and revision are rechecked
   before inserting profiles. The batch, revision and audit commit together. A bad row or
   known-aborted failure rolls back the entire batch. Proceed to the next reviewed batch
   using its current revision; do not run blind concurrent batches.
7. After an uncertain commit, preview the **same plan** and reconcile the actual pairs/audit.
   Exact already-mapped pairs report zero changes without increasing revision or adding an
   audit, even when the original expected revision predates that completed batch. Conflicts
   require a newly reviewed plan; they are not overwritten. Reconcile preserved identity,
   quota, appointments/proposals and missing-profile counts before opening new bookings.
8. Downgrade refuses any normalized configuration, nonzero routing revision or booking
   snapshot. It never deletes these to make an old release fit. Rollout preflight also
   refuses a downgrade that would lose routing state before stopping services. An older
   merge-head release cannot run on the new catalog by merely changing accepted pins.

For managed releases, follow the [routing rollout checkpoint](serialized-release-rollback.md#upgrade-the-actual-develop-host-to-facultyspecialty-routing).
The real rollout CLI pauses with nonzero `routing-preparation-required` after migration
and readiness when its dedicated student's reviewed eligibility is missing. ADMIN can
apply the catalog, student mapping and staff scopes before resuming the same digest with
`--resume`. Promotion still requires the complete mutating business smoke; a 409 or
empty staff page never counts as success. A pre-configuration fallback can remove only
the routing revision with `app.deploy rollback-routing`, preserving the merge head's
quota and soft-delete fields. Configured routing/history refuses that downgrade and
retains forward recovery.

See [the optional routing walkthrough](demo-routing.md) and
[issue #124 acceptance evidence](../evidence/issue-124/README.md) for actual isolated
results and source identities. No institution's production mapping is included.
