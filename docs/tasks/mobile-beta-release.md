# Mobile beta release — Issue #196

This task covers signed beta delivery of the shared Expo app for STUDENT, STAFF and ADMIN. The
release outputs are a signed Android APK and an iOS App Store distribution build installed through
TestFlight. Public Google Play and App Store publication is a separate decision.

## Release identifiers and versions

The beta configuration uses application ID and iOS bundle identifier
`com.prl.consultation.dev`, app version `0.1.0`, Android version code `2`, and iOS build number
`1`. The [#190 Android evidence](../evidence/issue-190/README.md) records its APK at version
`0.1.0`, version code `1`, and signing-certificate SHA-256
`fafaefefc8e488bae6739095a4f6c6d56ab5e02cb5e6fcefb29083766ff64442`. The #196 version code allows
the APK to update that install when signed by the same certificate. Keep the Android package and
signing certificate unchanged across APK updates. Increase the Android version code and iOS build
number in `src/mobile/app.config.ts` for each subsequent distributed build.

## Build prerequisites

- An Expo account with access to the EAS project and the named release owner.
- An active Apple Developer Program membership, App Store Connect access, a registered matching
  bundle identifier, and an app record.
- EAS-managed or locally managed iOS distribution credentials authorized for that App Store Connect
  app.
- An approved HTTPS API base URL and application origin, configured as EAS `preview` environment
  values `EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_APPLICATION_ORIGIN`.
- Fictional test identities for STUDENT, STAFF and ADMIN, with isolated test data.
- Android SDK/JDK prerequisites and the existing signing configuration for the locally signed APK.
  Reuse the #190 signing identity to permit installation as an update. Keep the keystore and
  password file outside Git with restricted access.

The repository records the target identifiers and build profiles. EAS account ownership, the
project link, App Store Connect app record and signing credentials are external setup and must be
verified before starting a native store build.

## Quality checks

From the repository root with Node 24.19.0 and npm 12.2.0:

```sh
npm ci
npm --workspace src/mobile run format:check
npm --workspace src/mobile run lint
npm --workspace src/mobile run typecheck
npm --workspace src/mobile run test
npm --workspace src/mobile run check:dependencies
npm --workspace src/mobile run check:release-config
npm --workspace src/mobile run check:bundle
```

The release configuration check validates the local Android APK identifier and resolves Expo's
dynamic iOS config using the TestFlight profile. Bundle exports and tests do not prove native
signing, TestFlight processing, device installation or API acceptance.

## Android APK

Use `tools/mobile/build-android-preview.ps1` with the repository-pinned Node version. For a new
#196 build directory, create its `OWNER.json` with repository
`4PMs-3Workers/Production-Readiness-Lab`, issue `196`, and purpose `local Android APK build`,
then pass `-Issue 196`. Preserve the existing #190 owner record if reusing its build directory.
The signing JSON and keystore remain outside the checkout.

After build:

1. Run `apksigner verify --verbose --print-certs` and confirm the certificate fingerprint matches
   the #190 APK.
2. Run `zipalign -c -P 16 -v 4` on the APK.
3. Confirm package, version, non-debuggable release mode and embedded JavaScript bundle.
4. Compute SHA-256 and record it with source SHA and build environment.
5. Install on a physical Android device with Metro stopped.
6. Test clean installation and update installation if a prior APK is present.

## iOS TestFlight

The iOS beta profile is `beta-ios`. Pin EAS CLI to version 28.5.0 for these steps. Once the EAS
project and App Store Connect setup are verified, run from `src/mobile` in PowerShell:

```powershell
npx.cmd --yes eas-cli@28.5.0 whoami
npx.cmd --yes eas-cli@28.5.0 project:info
npx.cmd --yes eas-cli@28.5.0 build --platform ios --profile beta-ios
npx.cmd --yes eas-cli@28.5.0 build:list --limit 10
$buildId = '<exact build ID printed by EAS Build>'
npx.cmd --yes eas-cli@28.5.0 submit --platform ios --id $buildId
```

Capture the exact build ID returned by the build command. Confirm that ID and its source SHA in the
build details before submitting it. Do not use `--latest`, which can select a different build if
another iOS build was created after this one.

Complete Apple account authentication and any signing or submission prompts in the user's secure
terminal session. Do not put Apple passwords, API keys, certificates, provisioning profiles or
session data in the repository. Record the EAS build ID and source SHA, then confirm processing in
App Store Connect and add the build to the internal TestFlight group. Test external distribution
only if required, after the first-build beta review is approved.

Install the distributed build from TestFlight on a physical iPhone.
Expo Go, a simulator, a local IPA archive or an EAS build without TestFlight
installation does not satisfy this acceptance.

## Device acceptance

Use the approved HTTPS backend and distinguish test identities by role. Record each test as PASS,
FAIL, BLOCKED or NOT RUN. Cover:

- Student booking, booking conflict/quota, proposal accept and decline, support intake and personal
  inbox.
- Staff consultation details, room updates, outcomes, availability, assigned support work and inbox.
- Admin account and catalog administration, quota/policy changes, support classification/routing and
  inbox.
- Object-level access isolation, logout, session expiry/revocation, account switching, cold start,
  background/resume, network loss and uncertain write recovery.
- Keyboard and safe-area behavior, long forms, small-screen layout and Android back navigation.
- Server-persisted state and required audit/notification side effects for database-sensitive flows
  against MySQL 8.4.

Run the critical journeys on both distributed builds. Results from Expo Go or an earlier source SHA
must not be substituted for TestFlight or candidate APK evidence.

## Evidence record

Create `docs/evidence/issue-196/README.md` after actual builds and tests exist. Include:

| Field                                         | Evidence |
| --------------------------------------------- | -------- |
| Android app version / version code            |          |
| APK SHA-256 and signing fingerprint           |          |
| Android source SHA / device / OS              |          |
| iOS app version / build number / EAS build ID |          |
| TestFlight source SHA / device / iOS version  |          |
| API environment and backend revision          |          |
| Scenarios and persisted state checks          |          |
| CI checks and merge candidate                 |          |
| Failures, blocked cases and known limitations |          |

Never record credentials, private keys, cookies, account passwords or consultation content.

## Recovery and follow-up

If a beta is faulty, pause its distribution and publish a corrected compatible build after review.
Preserve server data. Do not promise an automatic iOS downgrade or database rollback. Record the
compatible recovery steps and any necessary API compatibility window.

Public-store follow-up includes Play/App Store developer accounts, final AAB and iOS submission,
store listings and screenshots, privacy declarations and policy URLs, review access, and
store-specific eligibility and review checks. These items are outside the closure criteria for #196.

## Closure criteria

Keep #196 open until the signed Android APK and TestFlight build are installed on real devices,
critical role journeys and isolation checks pass on both, current PR and merge-candidate gates pass,
and release evidence and handover instructions are recorded. The EAS setup or CI checks alone do
not close the device acceptance items.
