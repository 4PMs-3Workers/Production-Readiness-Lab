# PRL Consultation Mobile

The mobile workspace is one Expo app with `STUDENT`, `STAFF` and `ADMIN` routes. API base URL and
application origin are required HTTPS origins; the sample values are reserved `.invalid` domains
and cannot connect to a backend.

## Local setup

Use the repository pins: Node 24.19.0 and npm 12.2.0. From the repository root, install the root
workspace lock, copy `.env.example` to `.env.local`, then replace both origins and both application
identifiers with values approved for your environment:

```sh
npm ci
cp src/mobile/.env.example src/mobile/.env.local
npm --workspace src/mobile run start
```

`start` expects an installed Expo development client. The `development` and `preview` profiles in
[`eas.json`](eas.json) use internal distribution; preview builds produce an Android APK. Apple
signing, the approved bundle identifier, an EAS project and a phone-reachable API are required for
an iPhone development build. Do not put passwords, signing material or session data in environment
files.

To validate locally without a native build:

```sh
npm --workspace src/mobile run format:check
npm --workspace src/mobile run lint
npm --workspace src/mobile run typecheck
npm --workspace src/mobile run test
npm --workspace src/mobile run check:dependencies
npm --workspace src/mobile run check:bundle
```

Android and iOS exports check the JavaScript module graph. They do not prove native cookie
behavior or replace signed physical-device testing. See
[`issue-190 evidence`](../../docs/evidence/issue-190/README.md) and the
[`cookie transport decision`](../../docs/architecture/mobile-cookie-transport.md) for the current
acceptance status.
