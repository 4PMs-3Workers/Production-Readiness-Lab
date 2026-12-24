# Issue #190 mobile foundation evidence

## Current status

The Expo workspace, role routes, API/session adapter, protected intent barrier, mobile test suite
and SHA-bound mobile CI integration are implemented. The native fetch cookie transport remains a
candidate. A separate fictional HTTPS test environment has now passed the desktop API preflight
below. No real-device result is claimed: approved Android/iOS application identifiers, signed native
builds and physical-device verification remain outstanding. Checked-in `.invalid` values remain
placeholders; the active test URL is supplied only through ignored local configuration.

The implementation keeps session cookies out of JavaScript and stores only an owner-scoped
idempotency recovery barrier in SecureStore. It does not persist passwords, consultation payloads,
CSRF values or session cookies. After app process death, a feature must reconcile the barrier with
the authoritative API before allowing a replacement operation.

## Local verification

Run from the repository root with Node 24.19.0 and npm 12.2.0:

```sh
npm --workspace src/mobile run format:check
npm --workspace src/mobile run lint
npm --workspace src/mobile run typecheck
npm --workspace src/mobile run test
npm --workspace src/mobile run check:dependencies
npm --workspace src/mobile run check:bundle
```

Verified source commit: `3d03356cd0316d58e17bcc95d46094d08ae6a8a3`.

| Check                        | Result                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Mobile format check          | Passed                                                                                                          |
| Mobile lint                  | Passed                                                                                                          |
| Mobile typecheck             | Passed                                                                                                          |
| Mobile Jest                  | Passed, 7 suites and 39 tests                                                                                   |
| Expo dependency check        | Passed using the local SDK dependency map; network access was unavailable, so this is not registry verification |
| Android and iOS Expo exports | Passed; JavaScript bundles only, not native builds or cookie persistence                                        |
| Frontend typecheck           | Passed                                                                                                          |
| `git diff --check`           | Passed                                                                                                          |

These checks were run locally against the source commit above. Record the exact PR head and CI
job outcomes separately when the branch is pushed. Android/iOS `expo export` validates JavaScript
bundles only, not a native build or cookie persistence.

## Physical-device matrix

Do not mark a row passed until the device, API and persisted server state have been observed.

The user subsequently reported that a physical iOS phone returned `{"status":"ready"}` from the
HTTPS readiness endpoint over both Wi-Fi and 4G. This confirms user-reported phone connectivity;
it does not establish native app authentication. Device model and OS version were not supplied.
Both platform targets remain in scope. Expo Go was selected as the current preview workflow;
record its results separately from the native development-build matrix below.
The [Expo Go preview record](expo-go-preview.json) includes the local checks and desktop HTTPS
manifest/bundle probes for both platforms. Physical Expo Go execution is still pending a user run.

| Platform | Role    | Login, `/auth/me`, CSRF, protected write, logout | Cold restart and revocation | Evidence                         |
| -------- | ------- | ------------------------------------------------ | --------------------------- | -------------------------------- |
| Android  | STUDENT | Not run                                          | Not run                     | Native build/device not verified |
| Android  | STAFF   | Not run                                          | Not run                     | Native build/device not verified |
| Android  | ADMIN   | Not run                                          | Not run                     | Native build/device not verified |
| iOS      | STUDENT | Not run                                          | Not run                     | Native build/device not verified |
| iOS      | STAFF   | Not run                                          | Not run                     | Native build/device not verified |
| iOS      | ADMIN   | Not run                                          | Not run                     | Native build/device not verified |

For each run, add a supplemental record with source SHA, Expo/Node/npm versions, build profile and
ID, device model/OS, API environment name, scenario, sanitized request ID and persisted read-back.
Do not add passwords, cookies, CSRF values, private response bodies, consultation text or signing
material.

## HTTPS API environment preflight

The operator-authorized phone-test preparation uses source
`79c0d9e933585d86b77382f64d7c676f00161e92`, a distinct `prl-mobile-190` Docker
project, a new MySQL 8.4.11 volume and freshly generated fictional account credentials. The existing
local frontend remains running. No existing application database was adopted or reset.

The gateway binds only `127.0.0.1:19443`; API, frontend, worker and MySQL have no published ports.
The original local gateway subnet was already allocated, so generated test-only gateway files
replace its fixed addresses with `172.30.190.0/29` and preserve the reviewed routes. The runtime
trusts only its gateway peer `172.30.190.2/32`.

Cloudflare Quick Tunnel provides the temporary public HTTPS endpoint. The connector verifies the
local HTTPS gateway with an explicit short-lived private CA and hostname validation. The application
keeps `ENVIRONMENT=demo`, Secure/HttpOnly/SameSite=Lax cookies and the exact public
`APPLICATION_ORIGIN`; no TLS-verification bypass is used. The hostname changes when the tunnel is
recreated and depends on the host and connector remaining running, as documented by
[Cloudflare](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).

The [sanitized API preflight](https-api-preflight.json) records successful public readiness and
STUDENT/STAFF/ADMIN login, `/auth/me`, CSRF bootstrap, rejection of missing/invalid CSRF and wrong
origin, and logout. Both a new unauthenticated request and replay of the old cookie return `401`
after logout. These are desktop HTTP checks, not native fetch or physical-device evidence. A Windows
curl probe to the private origin returned Schannel's unknown-revocation error; the explicit-CA
Python probe then validated the chain and hostname and independently rejected the untrusted origin.

The temporary URL, local Compose inputs, CA/key, process ownership record and test account handoff
are under ignored `build/mobile-api/`. Mobile origins are set in ignored `src/mobile/.env.local`.
Credentials and session material are excluded from the sanitized evidence. Native notification
writes with persisted read-back, signed builds and all six device rows remain to be verified.

## Handoff

- Student booking (#191) must connect real key/payload idempotency to the recovery barrier and test
  uncertain create/replay against authoritative appointment and side-effect state.
- A full inbox, pagination and unread totals remain separate work. The notification read mutation
  here is only the protected-write transport slice.
- Native cookie behavior and all six physical-device role rows remain open acceptance items.
