# PRL Consultation Mobile

The mobile workspace is one Expo app with `STUDENT`, `STAFF` and `ADMIN` routes. API base URL and
application origin are required HTTPS origins. The sample configuration and EAS preview profile
both use `https://husbridge.id.vn`, sharing the web portal's accounts, passwords and data.

## Local setup

Use the repository pins: Node 24.19.0 and npm 12.2.0. From the repository root, install the root
workspace lock, copy `.env.example` to `.env.local`, and keep both origins set to the web server
when testing shared accounts. Native application identifiers are optional for Expo Go:

```sh
npm ci
cp src/mobile/.env.example src/mobile/.env.local
npm --workspace src/mobile run start
```

`start` opens Expo Go mode. Install the compatible Expo Go version on the Android phone or iPhone,
then scan the development server QR code. On iPhone, sign in to Expo Go and the CLI with the same
free Expo account (`npx expo login`). The phone needs access to both Metro and the configured HTTPS
API. Use the same Wi-Fi for LAN mode, or a development-server tunnel for remote access. See the
[Expo instructions](https://docs.expo.dev/get-started/start-developing/).

`start:dev-client` retains the standalone development-client path. The `development` and `preview`
profiles in [`eas.json`](eas.json) use internal distribution; preview builds produce an Android APK.
Set the selected platform's approved native identifier before an EAS build. An iPhone development
build additionally needs signing and an EAS project. Do not put passwords, signing material or
session data in environment files.

The approved #190 delivery is a locally built signed Android APK plus iPhone Expo Go. Record the
runtime for each test; Expo Go evidence does not prove Android APK or standalone iOS behavior.
Standalone iOS IPA/TestFlight delivery is deferred.

For the local Android APK build, follow
[`tools/mobile/README.md`](../../tools/mobile/README.md). The APK includes its JavaScript bundle
and uses the configured HTTPS API without Metro. Keep its keystore and passwords private.
Pass `-ApiBaseUrl https://husbridge.id.vn -ApplicationOrigin https://husbridge.id.vn` to the
local build script for the shared web environment. Rebuild and install the APK after changing
these values; an installed APK retains its embedded server configuration. Accounts created in
a separate local demo database are not copied to the web server.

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
