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
