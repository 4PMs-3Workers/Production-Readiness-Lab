# Local signed Android beta APK

Issue #190 established a locally signed Android APK workflow. Issue #196 reuses it for the beta
APK and requires the same signing identity for update installs. The APK includes its JavaScript
bundle and reaches the configured HTTPS API without Metro. iOS TestFlight build and device checks
are documented in [the beta release checklist](../../docs/tasks/mobile-beta-release.md).

## Prerequisites

- Use the repository-pinned Node/npm and root workspace lockfile.
- Install the JDK supported by the generated Gradle wrapper (JDK 21 is used for this delivery).
- Install the Android platform/build tools, NDK and CMake selected by the pinned Expo/React Native
  template. The current template selects compile SDK 37, build tools 37.0.0, NDK 27.1.12297006 and
  CMake 3.22.1. The official platform package is named `platforms;android-37.0`.
- Use a separate build directory with enough free disk space. SDK, Gradle caches and native output
  can live outside the source checkout. On Windows, source, installed dependencies and native
  output must be on the same drive: React Native codegen calculates relative paths between them.
  Stage a committed source snapshot and locked dependencies on the build drive if necessary.
  The Gradle init script caps each CMake/Ninja compile pool at two jobs and limits generated object
  paths to 240 characters for Windows Ninja. The app's CMake staging directory uses a short,
  build-identity-scoped path because React Native codegen includes dependency source paths in object
  names. Library Gradle output stays beside each module so app CMake can find generated codegen
  headers; the app output keeps its required `android` segment for Expo.
  It also forwards the stable Worklets C++ API target declared by the pinned native dependency to
  Expo Modules Core's Worklets bridge, whose CMake target otherwise omits that required definition.
  Set the owner issue number to the task that owns this build directory. For #196 use:

```json
{
  "repository": "4PMs-3Workers/Production-Readiness-Lab",
  "issue": 196,
  "purpose": "local Android APK build"
}
```

Create a dedicated test keystore with the JDK's `keytool`; use `-storepass:env` and `-keypass:env`
so passwords are not command-line arguments. Keep the keystore and a private JSON file outside
Git and the Metro project. Restrict their filesystem permissions. The JSON fields are `storeFile`,
`storePassword`, `keyAlias` and `keyPassword`; never put actual passwords into a tracked example.
Retain the same key for subsequent APKs installed as updates.

## Build

The approved Android application ID is `com.prl.consultation.dev`. Supply the real HTTPS API and
exact server application origin privately; checked-in `.invalid` sample URLs cannot serve a phone.

From the repository root, with your own paths and origins:

```powershell
$env:JAVA_HOME = 'C:/Program Files/Java/jdk-21'
./tools/mobile/build-android-preview.ps1 `
  -SdkRoot $androidSdk `
  -BuildRoot $localBuildDirectory `
  -SigningConfig $privateSigningJson `
  -ApplicationId com.prl.consultation.dev `
  -ApiBaseUrl $httpsApiOrigin `
  -ApplicationOrigin $serverApplicationOrigin `
  -NodePath $pinnedNodeExecutable `
  -Issue 196 `
  -Architectures arm64-v8a
```

The ARM64 target is selected for the user's Samsung S25 Ultra. The script runs Expo prebuild
without changing dependency versions, then `assembleRelease` with an external Gradle init script.
It replaces the template's debug signing key for this local release and redirects build/CMake
subproject/native output into the owned build directory. The small root autolinking metadata stays
at React Native's expected path. Signing inputs exist only in the build process environment;
the script restores the caller's environment afterward. Generated Android source is ignored by Git.

## Verify and hand off

Before giving the APK to a tester:

1. Run build-tools `apksigner verify --verbose --print-certs` and compare the certificate fingerprint
   to the intended test key.
2. Run `zipalign -c -P 16 -v 4` and check native libraries for 16 KiB page compatibility.
3. Inspect package/version, minimum SDK, ARM64 ABI, a non-debuggable release manifest and the
   embedded JavaScript bundle. Confirm the approved HTTPS API URL is in the bundle.
4. Record source SHA, APK SHA-256, resolved tool versions, certificate fingerprint and limitations
   in sanitized evidence. Keep build logs, signing JSON and keystore private.
5. Copy the APK to the physical Android phone, allow installation from the chosen file source,
   install and open it. Record actual role/session/protected-write tests; build and signature
   verification alone do not establish device acceptance.

If reusing a build directory owned by #190, keep its OWNER.json unchanged and pass `-Issue 190`.
For a separate #196 directory, set the owner issue to 196 and pass `-Issue 196`. In both cases,
use the same private keystore as the #190 APK and verify the certificate fingerprint before
installing an update. If a temporary API hostname changes, rebuild with the approved HTTPS origin.
Do not disable TLS, exact-origin or CSRF checks to keep an old APK working. Public-store
publication and production signing-key management are separate delivery work.
