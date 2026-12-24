# Direct appointment room updates

Approved in [issue #185](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/185).

The assigned lecturer saves a room before the appointment starts. The student receives an
in-app notification and does not confirm the appointment again. This operation preserves the
stored start, end, duration and status, including `CHANGE_PENDING`. It creates no change
proposal or response deadline. Rescheduling time continues through the proposal workflow.

## API and transaction

`PUT /api/v1/staff/me/appointments/{appointment_id}/location` requires an active `STAFF`
session, same-origin CSRF protection and no query parameters. Other assignments return 404.
The strict JSON body contains all three fields:

```json
{
  "location": "Phòng B204",
  "expected_location": null,
  "expected_proposal_version": 0
}
```

`location` is a nonblank string of at most 500 characters, preserved exactly. Clearing a room
is not part of this flow. `expected_location` is the previously read string or null;
`expected_proposal_version` is a strict integer in `[0, 9007199254740991]`, read from proposal
history context. The response contains `id`, `location`, `status` and `proposal_version`.

Lock order is shared service settings, participant accounts sorted by UUID bytes, appointment,
then pending proposal. Recheck the assigned active lecturer, consistent pending state,
`UPCOMING`/`CHANGE_PENDING` status and database time strictly before `starts_at` under those
locks. No slot or eligibility revalidation is needed because the occupied interval is unchanged.
Compare both expected fields before a real write; stale context returns
`409 APPOINTMENT_LOCATION_CONFLICT`. Terminal states return `APPOINTMENT_STATE_CONFLICT`;
an appointment that has started returns `APPOINTMENT_ALREADY_STARTED`.

A real change increments the existing `proposal_version` counter and commits the room, one
`APPOINTMENT_LOCATION_UPDATED` audit and one notification addressed to the student together.
The audit stores only the revision, without room text or consultation content. Inbox rendering
reads the current room through the existing authorized appointment join. A same-room retry is
a no-op even with stale expected fields, after ownership/status/start checks; it does not add
another notice or audit. Different room writes require fresh expected context. Known aborted
deadlocks have bounded retries; uncertain commit results return 503 and require readback.
Private responses, including errors, use `Cache-Control: private, no-store`.
The shared request predicate includes this PUT: body buffering, authentication and routing
spend the ASGI-entry deadline, and the configured body-size limit applies before routing.

## Pending proposals and compatibility

`proposal_version` now advances on proposal creation/replacement **and** direct room changes.
Decisions, cancellation and expiry still do not increment it. It is not a general appointment
revision. `ChangeProposal.created_version` and replay receipts remain immutable. No migration
is required and counter values may have gaps between successive proposal creation versions.

When accepting a pending time proposal, apply its historical `proposed_location` only when the
appointment counter still equals its creation version (null legacy creation version means 0).
If a direct room save has advanced the counter, keep the current appointment room instead.
The pending confirmation displays that effective room. Historical proposal values stay intact.
The current UI only proposes time changes and sends the loaded room as the compatibility field;
legacy API location proposals remain readable and acceptable when no newer room save exists.
Deploy the new writer and this acceptance rule together; an older acceptance service can
overwrite a newer room and is not a safe concurrent writer.

## Browser behavior and verification

The staff detail offers `Cập nhật phòng`, a required room input and `Lưu phòng và thông báo`.
It refreshes detail and version before editing, then refreshes the saved detail and proposal
context. There is no confirmation dialog. A failed or lost response requires `Kiểm tra lại
phòng` before another change; the client does not silently retry a mutation. The editor is
scoped to account, session and appointment and aborts requests on unmount.
Legacy seeded room labels (`Phòng tư vấn mô phỏng` and numbered `Phòng mô phỏng` values)
are presented as `Chưa cập nhật phòng`, as are unset rooms. The editor starts empty for these
placeholders but retains the original value for stale-write checks. Actual lecturer-entered
rooms are displayed verbatim. This presentation rule preserves immutable demo receipts/history.

Real MySQL integration tests cover exact schedule preservation, same-value retries, concurrent
stale writes, rollback atomicity, ownership/CSRF/validation, terminal/start guards, notifications,
and modern/legacy pending proposal room precedence. Real API browser tests cover desktop and
mobile saves, student inbox, lost-response readback, pending time acceptance and seconds/timezone
preservation. Existing proposal tests continue to cover immutable replay and time decisions.
