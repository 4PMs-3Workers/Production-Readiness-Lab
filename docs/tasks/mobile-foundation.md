# Mobile foundation — Issue #190

This task contract covers the shared Expo application foundation for the Android/iOS work in
[issue #190](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/190). It is one app
with `STUDENT`, `STAFF`, and `ADMIN` workspaces using the existing FastAPI API.

The user approved the delivery scope for this issue: a signed APK built locally for a physical
Android phone, and Expo Go on a physical iPhone. Standalone iOS IPA/TestFlight delivery is deferred.
`npm --workspace src/mobile run start` starts Expo Go; `start:dev-client` retains the native
development-client workflow. Expo Go startup does not need native registration IDs. Android uses
the approved `com.prl.consultation.dev` ID. Record Android APK and iPhone Expo Go observations
separately; iPhone Expo Go results do not establish standalone iOS behavior.

The user reports login, a protected action, logout and app reopen for STUDENT, STAFF and ADMIN on
both approved runtimes. Android was tested on Samsung S25 Ultra / Android 17; iPhone was tested on
iPhone 12 Pro Max / iOS 26.5.2 / Expo Go 58.0.9. The user approved moving advanced native session
lifecycle, race and recovery validation to follow-up #207 after the basic feature work in #191–#195.
That follow-up is not represented as passed evidence in this foundation issue.

## Boundaries

- Use the repository's Node/npm pins and the Expo SDK package set recorded in the mobile workspace
  manifest and root lockfile. Keep the web workspace and its React version working.
- Keep session credentials in the native cookie transport. Do not turn the `HttpOnly`
  `prl_session` cookie into a JavaScript bearer token or save credentials in public app storage.
- Preserve exact configured origin, signed CSRF, current server role/ownership checks, safe error
  envelopes, request IDs, and `private, no-store` responses. Navigation guards are a UI boundary;
  the API remains authoritative.
- Scope requests and private state to the validated user, role, server `session_generation`, and
  a local request epoch. Remove late results after session replacement or logout.
- Treat a dispatched write with a lost response as unknown. Retry only where the existing endpoint
  contract permits it, keeping the same key, payload, and preconditions. Do not replay an uncertain
  operation automatically during cold start or reauthentication.
- Suspend unresolved intents separately from ordinary drafts. A different user or role cannot
  recover an old intent. A same-student recovery must revalidate ownership and reconcile the
  original intent before enabling a replacement booking.
- Show Vietnamese loading, empty, error, and retry copy. Keep passwords and consultation content
  out of logs and evidence.

## Environment and device evidence

The API base and `APPLICATION_ORIGIN` are separate explicit HTTPS origins. The example file uses
reserved `.invalid` values for configuration checks; replace them with an operator-approved,
phone-reachable HTTPS environment before device testing. Do not assume a developer localhost or
the staging loopback listener is reachable from a phone. Native application identifiers must be
approved and configured before signed device builds.

The mobile client currently wires an injectable fetch cookie transport with `credentials: include`,
an explicit configured `Origin` for writes, `no-store` caching and redirect rejection. It never
reads or exposes `prl_session` or writes credentials to app storage. The user reports successful
basic role flows on both approved runtimes, while advanced cookie/session acceptance remains open
for #207. Keep the adapter replaceable. Login, logout and protected writes are sent once; an
uncertain response is reported as unknown and is never retried automatically. Cookie-sensitive
flows and protected write sequences are serialized, and queued requests are cancelled when their
local session generation is replaced.

The app checks `/auth/me` in memory on launch and resume, hides role content while checking, and
routes validated `STUDENT`, `STAFF` and `ADMIN` sessions to separate workspaces. A role route is a
navigation boundary only; backend permissions remain authoritative.

`MobileSessionProvider` exposes a `MobileIntentStore` for feature mutations. A feature keeps the
original key and immutable JSON payload in memory, marks the point where its POST is dispatched,
and resolves the entry only after an authoritative response. Before the feature can dispatch, the
store writes an owner-scoped recovery barrier to native SecureStore. The barrier contains only the
operation name, owner, role and idempotency key; it does not persist request payload, consultation
text, credentials or session material.

Session loss suspends an intent that may have reached the server. An undispatched entry is removed
when its barrier can be deleted. If secure storage is unavailable, dispatch is blocked; if deletion
fails, the barrier stays and the operation remains blocked. After `/auth/me` succeeds, the same
user and role can recover the in-memory payload even when `session_generation` changed. Other
users and roles have separate intent scopes. Reauthentication never replays an intent
automatically; an explicit feature action must revalidate the owner and authorize a same-key retry.

After process death, SecureStore restores only the barrier. The feature must reconcile with the
authoritative API before clearing that barrier or allowing a replacement operation; the payload is
not silently reconstructed. Android SecureStore and iPhone Expo Go storage behavior have not yet
been verified in every required scenario. Record the actual runtime in the storage evidence;
standalone iOS Keychain/uninstall acceptance remains deferred with standalone iOS delivery.

Authentication evidence uses the signed APK on Android and Expo Go on iPhone. For the #190 basic
smoke report, record the source SHA, APK hash/signing fingerprint or Expo Go version, model/OS,
environment name, roles and scenarios. Follow-up #207 records persisted state read-back and
advanced lifecycle/recovery results. Simulator or mock results do not establish native cookie
behavior. Never save passwords, cookies, CSRF values, private API bodies, or consultation text in
tracked evidence.

## #190 acceptance sequence

1. Run login, a protected action, logout and app reopen for each role in the approved physical
   runtimes. The user reports these basic flows passed; exact details are recorded in the evidence.
2. Keep the current CSRF and exact-origin backend contract. The desktop HTTPS preflight covers
   missing/invalid CSRF and disallowed-origin rejection.
3. Run mobile checks and affected web/backend/container checks from the pinned toolchain. Mobile CI
   must provide current SHA-bound proofs to the `Required merge CI` evaluator.

## Deferred validation — follow-up #207

After #191–#195 establish the basic feature flows, validate `/auth/me`, CSRF bootstrap and
persisted protected-write read-back on both devices; server-side revocation, cold restart and
background/resume; delayed responses during logout/account/session changes; private-state cleanup;
and unresolved-intent suspension/recovery. These tests are deferred by user approval and have not
been reported as run.

Booking workflow acceptance, including MySQL assertions for appointment/audit/notification
side-effects after an uncertain create, remains in the student booking workstream (#191).
