# Mobile foundation — Issue #190

This task contract covers the shared Expo application foundation for the Android/iOS work in
[issue #190](https://github.com/4PMs-3Workers/Production-Readiness-Lab/issues/190). It is one app
with `STUDENT`, `STAFF`, and `ADMIN` workspaces using the existing FastAPI API.

The user confirmed that both Android and iOS remain in scope and selected Expo Go for the current
preview workflow. `npm --workspace src/mobile run start` starts Expo Go; `start:dev-client` retains
the native development-client workflow. Expo Go startup does not need native registration IDs.
EAS builds still require the selected platform's approved ID. Record Expo Go observations as
preview evidence; the signed-development-build and native transport acceptance below remain
separate and must not be marked passed from Expo Go results.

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
reads or exposes `prl_session` or writes credentials to app storage. This is a candidate transport,
not verified native cookie behavior. Keep the adapter replaceable and require the Android and iOS
round-trip evidence below before treating it as accepted or enabling role features that depend on
it. Login, logout and protected writes are sent once; an uncertain response is reported as unknown
and is never retried automatically. Cookie-sensitive flows and protected write sequences are
serialized, and queued requests are cancelled when their local session generation is replaced.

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
not silently reconstructed. iOS Keychain and Android SecureStore uninstall/backup behavior has not
yet been verified on physical devices and must be recorded in the transport/storage evidence.

Authentication evidence needs development builds on an Android device and an iPhone. Record the
source SHA, SDK/tool versions, build profile/ID, model/OS, environment name, scenario, sanitized
request ID, and persisted state read-back. Simulator or mock results do not establish native cookie
behavior. Never save passwords, cookies, CSRF values, private API bodies, or consultation text in
tracked evidence.

## Acceptance sequence

1. Login, read `/auth/me`, bootstrap `/auth/csrf`, and confirm user/role/session generation.
2. Perform one protected write on an owned notification and read back its saved state.
3. Confirm missing/invalid CSRF and disallowed origins remain rejected by the backend.
4. Test logout, revocation, cold restart, background/resume, delayed cookie-setting responses, and
   user/session changes on each physical platform.
5. Test private-state cleanup and unresolved-intent suspension/recovery; assert a request already
   dispatched is not mistaken for a server-side rollback.
6. Run mobile checks and affected web/backend/container checks from the pinned toolchain. Mobile CI
   must provide current SHA-bound proofs to the `Required merge CI` evaluator.

Booking workflow acceptance, including MySQL assertions for appointment/audit/notification
side-effects after an uncertain create, remains in the student booking workstream (#191).
