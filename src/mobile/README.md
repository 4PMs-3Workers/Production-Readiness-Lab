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

`start` opens Expo Go. Install the compatible Expo Go version on the Android phone or iPhone,
then scan the development server QR code. The phone needs access to both Metro and the configured
HTTPS API. Use the same Wi-Fi for LAN mode or a development-server tunnel for remote access. See
the [Expo instructions](https://docs.expo.dev/get-started/start-developing/).

## Native beta profiles

`start:dev-client` retains the standalone development-client workflow. The EAS profile in
[`eas.json`](eas.json) provides an iOS store-distribution build for TestFlight. Android beta APKs
use the local signed build script to retain the #190 signing identity.

Beta identifiers are `com.prl.consultation.dev` on both platforms. Android version code and iOS
build number are explicit in `app.config.ts` and must increase for each distributed update.

For the local Android APK build, follow
[`tools/mobile/README.md`](../../tools/mobile/README.md). The APK includes its JavaScript bundle
and uses the configured HTTPS API without Metro. Keep its keystore and passwords private.
Pass `-ApiBaseUrl https://husbridge.id.vn -ApplicationOrigin https://husbridge.id.vn` to the
local build script for the shared web environment. Rebuild and install the APK after changing
these values; an installed APK retains its embedded server configuration. Accounts created in
a separate local demo database are not copied to the web server.

Before an EAS store build, configure the EAS project and account owner, App Store Connect app,
signing credentials, and the HTTPS API variables in the `preview` EAS environment. Keep Apple
credentials, keystores, passwords and session data outside Git. See the
[beta release checklist](../../docs/tasks/mobile-beta-release.md) for build and acceptance steps.

The Android APK builder and signature checks are documented in
[`tools/mobile/README.md`](../../tools/mobile/README.md). Reuse the #190 Android signing identity
for APK updates. TestFlight acceptance requires installation from TestFlight on a real iPhone.
Expo Go and simulator results remain useful during development, but do not prove that distribution.

## Local checks

```sh
npm --workspace src/mobile run format:check
npm --workspace src/mobile run lint
npm --workspace src/mobile run typecheck
npm --workspace src/mobile run test
npm --workspace src/mobile run check:dependencies
npm --workspace src/mobile run check:release-config
npm --workspace src/mobile run check:bundle
```

Android and iOS exports check the JavaScript module graph. They do not prove native signing,
cookie behavior or physical-device acceptance. See
[`issue-190 evidence`](../../docs/evidence/issue-190/README.md) and the
[`cookie transport decision`](../../docs/architecture/mobile-cookie-transport.md) for the current
session transport evidence.
