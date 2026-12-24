# Student workspace • MOBILE-02 / #191

Working matrix before implementation. Rows follow the seven scope and four acceptance
checkboxes in order. Paths below are relative to src/mobile/features/student.
See [execution record](../evidence/issue-191/README.md) for results.

| # | Contract under /api/v1 | Feature | Verification | Acceptance evidence |
|---|---|---|---|---|
| S1 | students/me, routing, catalog, booking-context, availability, appointments | workspace, booking | profile, select through receipt | device journey A |
| S2 | scoped GET and verified POST, typed DTOs | api, wire | malformed data, identity, pagination | A + session D |
| S3 | appointments, detail, change-proposals, cancel | appointments | filters, cutoff, room, pending cancel | device + SQL C |
| S4 | history.context and /{proposal_id}/{accept,decline} with {} | appointments, api | stale target, replay, direct room | C |
| S5 | server weekdays, revision, routing, conflicts, expiry | booking, calendar, errors | boundary, stale, quota | A + C |
| S6 | OTHER → #194 | workspace, booking | catalog exclusion and support navigation | A |
| S7 | POST appointments, Idempotency-Key, immutable 201/200 | recovery | lock, unknown, restart, isolation | fault injection B |
| A1 | sign-in through cancellation | #190 host + all screens | physical devices | A + C both platforms |
| A2 | slot/quota/routing transactional validation | booking | competing write, nondefault quota | A SQL deltas |
| A3 | same-key replay | recovery | lost response after commit | B count 1/1/2 |
| A4 | owned reads, read-only profile, business time | workspace, api, calendar | delayed A response after switch to B | D |

## Base review

Initially develop 1872f58, #190 open. PR #198 at 7b9ade2 supplies shared components, Expo Router
shell and checks only. No approved session client, durable recovery or role navigator yet.
Work against the scaffold in a detached overlay. Do not ship a second client, register
unguarded routes, copy the scaffold into develop or assume phone access to a loopback API.
#194 and #195 are open. #196 owns combined signed delivery.

Use the current router, schemas and OpenAPI over older flow notes. Routing is server-filtered
(#124), new OTHER goes through #125, historical OTHER remains readable/replayable. A direct
room write (#185/#186) advances the shared counter without requesting a student decision.
Re-read context before deciding, never send STAFF preconditions. History and receipts are
snapshots. Only owned detail supplies current room, time, status and cancellation data.
No outcome note, editable eligibility or numeric quota is available to this role.

After #197 merged, fast-forwarded to cc88ac3 and refreshed the preview to 95f4ce9.
For UPCOMING only, the label changes after ends_at and refreshes on foreground. This
presentation rule cannot set an outcome, change a filter, expire a proposal or bypass cutoff.

## Integration seam

This slice is intentionally unmounted until #190 supplies its approved adapters. The following
are proposed input interfaces for the shared host, not a claim that #190 has accepted them.

- Create one `createStudentHost(session, store, links)` per validated STUDENT scope. Pass
  `host`, a typed `route` and monotonic `refreshEpoch` to `StudentWorkspace`. The navigator
  owns stack gestures, Android back, focus and session teardown. Invalidate and unmount the
  entire private stack immediately on logout, role/account change, 401 or invalid generation.
  Do not persist React navigation or draft state. Gate foreground display on revalidation.
  Increment refreshEpoch on focus, revalidated foreground and the next business midnight.
  This resets selection validity and re-reads server data without serializing a draft.
- `Session` in api.ts is scoped to the approved API environment, user UUID, STUDENT role,
  public session_generation and local request epoch. The host must never mutate a scope in
  place. current() must become false synchronously on invalidation. Abort all associated
  requests, independently of component abort signals. URLs are relative to /api/v1.
  Return status and decoded JSON including the error envelope. Throw on transport loss.
  Never attach a server message, private request data or credentials to diagnostics.
- verifiedPost must verify the live user, role and generation, obtain the corresponding signed
  CSRF, enforce the approved origin and native HttpOnly cookie transport, then synchronously
  invoke onDispatch exactly once immediately before sending. If the callback throws, do not
  send. Before this point a failed bootstrap is unsent. After it, abort is ambiguous. Never
  silently substitute a new session or auto-retry POST. No platform transport lives here.
- `wire.ts` projects required fields, UUIDs, enums, safe integers, ISO dates, offset timestamps
  and pagination. `api.ts` validates scope, path targets, page metadata and receipts.
  `calendar.ts` uses UTC only for date arithmetic. Intl formatting always specifies the server
  zone. Exact wire strings including microseconds are retained for requests and comparisons.
- `use-booking.ts` invalidates slots on changed choices, refresh and resume. It reloads stale
  previews once, and rechecks context and exact start/end before creating the intent.
  The availability endpoint does not reserve time. D+1 and the last configured day are inclusive.
  Quota, eligibility, duration and concurrent conflicts remain transactional server decisions.
- `appointments.tsx` reads the server-ordered page with page_size 20, restores the last valid
  page after shrinkage, and derives cutoff visibility from business_date and the local start
  date. Cancellation sends {} or the original reason. History binds the pending ID, version and
  appointment. A changed version or target requires review. Accept/decline sends {}. Explicit
  retries preserve the exact path and action. Re-read detail and history after responses or loss.
  Uncertain cancellation and decision controls are in-memory for that screen only. After leaving,
  read current state again. There is no background replay. Server expiry and status take priority.

### Navigation handoff

| Caller | Destination or signal | Ownership |
|---|---|---|
| #190 | navigate({name: 'home' / 'profile' / 'booking' / 'appointments'}) | STUDENT stack |
| #195 | navigate({name: 'detail', id, proposalId?}) | #191 validates the owned resource. A supplied proposal ID restricts actions to that item |
| #191 | support({name: 'support-new'}) or support({name: 'support'}) | #194 intake and list |
| #195 | support({name: 'support-detail', id}) | #194 validates support_request_id |
| #191 | inbox() and changed() | #195 opens personal inbox and invalidates badge. Host also invalidates appointment lists on confirmed mutations |

The notification DTO currently contains appointment_id and optional support_request_id, no
proposal_id. Open owned appointment history for those events. Never derive a target from the
first item or summary. Use an explicit proposalId only from a trusted typed route with that ID.
Unknown events stay generic in #195. No URL grants permissions or supplies a receipt. Optional
support and inbox hooks are independently disabled until supplied. changed() must be a
nonthrowing, session-scoped invalidation signal, including after route unmount.

## Recovery and threat model

Risks include OS termination on either side of commit, unreadable responses, stale closures,
shared phones, key/body substitution, restored backups and lost device keys. A process-local
promise only coalesces taps. It does not protect against a restart.

1. Keep ordinary drafts in component memory. On explicit confirmation validate required text
   and at most 2,000 Unicode code points. Preserve null, empty and whitespace verbatim.
   Freeze only purpose_id, staff_id, starts_at and description. Scope the fixed POST path,
   unique nonblank key (1–128), schema and conflict flag by API environment, role and user ID.
2. #190 must provide the ProtectedBookings interface. newKey must use a native secure random
   source. exclusive must serialize per owner across all screens and generations. replace must
   durably and atomically commit before returning. Bind authenticated encryption to the owner
   and schema, use device-protected keys, exclude backups, logs, analytics and ordinary storage.
   A platform unable to protect the full UTF-8 record must refuse the write. Never truncate it.
   The feature checks the stored copy before dispatch.
3. A verified empty partition is the only valid null. Key loss, corruption, uncertain deletion,
   rollback or inaccessible storage must reject. An ambiguous record suspends replacement even
   if no appointment appears in a list. A lost key cannot be reconstructed. Escalate to an
   authorized operator for an authoritative lookup and reviewed clearance. This release has
   no student key-lookup API, local override, automatic timeout or offline queue.
4. On restart or reauthentication inspect only. Never display or send a different owner's
   record. The original owner must explicitly choose recovery. Verify its key is still the
   inspected key, revalidate the new session and send the same payload and key. Do not validate
   replay against today's availability or new OTHER rules. Keep unresolved records across
   logout, 401, background, transport errors, malformed replies, 503 and ambiguous replay errors.
5. A valid 201/200 receipt permits cleanup and a fresh owned detail read. A definitive
   post-lookup business rejection releases the intent. A first unsent attempt or definitive
   first validation/not-found rejection permits correction. A bootstrap failure during replay
   cannot clear an earlier dispatch. IDEMPOTENCY_CONFLICT durably blocks automatic replacement.
   Purge resolved material immediately. Never retain a password, session secret or CSRF in it.

The interface and Jest vault exercise these semantics. Physical durability, tamper detection,
device deletion/reinstallation, cross-process locking, and secure storage capacity require
#190 implementation and device evidence. A device wipe or another phone cannot be reconciled
from client memory. Do not enable this flow if storage can silently return empty after loss.
