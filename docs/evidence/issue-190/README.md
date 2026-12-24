# Issue #190 mobile foundation evidence

## Current status

The Expo workspace, role routes, API/session adapter, protected intent barrier, mobile test suite
and SHA-bound mobile CI integration are implemented. The native fetch cookie transport remains a
candidate. No real-device result is claimed: the implementation environment did not provide an
approved phone-reachable HTTPS API, approved Android/iOS application identifiers or physical
devices. The configured `.invalid` values are placeholders only.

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

| Check | Result |
| ----- | ------ |
| Mobile format check | Passed |
| Mobile lint | Passed |
| Mobile typecheck | Passed |
| Mobile Jest | Passed, 7 suites and 39 tests |
| Expo dependency check | Passed using the local SDK dependency map; network access was unavailable, so this is not registry verification |
| Android and iOS Expo exports | Passed; JavaScript bundles only, not native builds or cookie persistence |
| Frontend typecheck | Passed |
| `git diff --check` | Passed |

These checks were run locally against the source commit above. Record the exact PR head and CI
job outcomes separately when the branch is pushed. Android/iOS `expo export` validates JavaScript
bundles only, not a native build or cookie persistence.

## Physical-device matrix

Do not mark a row passed until the device, API and persisted server state have been observed.

| Platform | Role    | Login, `/auth/me`, CSRF, protected write, logout | Cold restart and revocation | Evidence                             |
| -------- | ------- | ------------------------------------------------ | --------------------------- | ------------------------------------ |
| Android  | STUDENT | Not run                                          | Not run                     | API endpoint and device not supplied |
| Android  | STAFF   | Not run                                          | Not run                     | API endpoint and device not supplied |
| Android  | ADMIN   | Not run                                          | Not run                     | API endpoint and device not supplied |
| iOS      | STUDENT | Not run                                          | Not run                     | API endpoint and device not supplied |
| iOS      | STAFF   | Not run                                          | Not run                     | API endpoint and device not supplied |
| iOS      | ADMIN   | Not run                                          | Not run                     | API endpoint and device not supplied |

For each run, add a supplemental record with source SHA, Expo/Node/npm versions, build profile and
ID, device model/OS, API environment name, scenario, sanitized request ID and persisted read-back.
Do not add passwords, cookies, CSRF values, private response bodies, consultation text or signing
material.

## Handoff

- Student booking (#191) must connect real key/payload idempotency to the recovery barrier and test
  uncertain create/replay against authoritative appointment and side-effect state.
- A full inbox, pagination and unread totals remain separate work. The notification read mutation
  here is only the protected-write transport slice.
- Native cookie behavior and all six physical-device role rows remain open acceptance items.
