param(
    [Parameter(Mandatory = $true)][string] $SdkRoot,
    [Parameter(Mandatory = $true)][string] $BuildRoot,
    [Parameter(Mandatory = $true)][string] $SigningConfig,
    [Parameter(Mandatory = $true)][string] $ApplicationId,
    [Parameter(Mandatory = $true)][string] $ApiBaseUrl,
    [Parameter(Mandatory = $true)][string] $ApplicationOrigin,
    [Parameter(Mandatory = $true)][string] $NodePath,
    [int] $Issue = 190,
    [string] $Architectures = 'arm64-v8a'
)

$ErrorActionPreference = 'Stop'
$checkout = (Resolve-Path "$PSScriptRoot/../..").Path
$mobile = Join-Path $checkout 'src/mobile'
$SdkRoot = (Resolve-Path -LiteralPath $SdkRoot).Path
$BuildRoot = (Resolve-Path -LiteralPath $BuildRoot).Path
$NodePath = (Resolve-Path -LiteralPath $NodePath).Path
if ([IO.Path]::GetPathRoot($checkout) -ne [IO.Path]::GetPathRoot($BuildRoot)) { throw 'React Native codegen requires source/dependencies and native output on the same Windows drive. Stage a clean source snapshot and locked dependencies beside BuildRoot.' }
if ($ApplicationId -notmatch '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$') { throw 'Invalid approved Android application ID.' }
if ($Architectures -notmatch '^(arm64-v8a|armeabi-v7a|x86|x86_64)(,(arm64-v8a|armeabi-v7a|x86|x86_64))*$') { throw 'Invalid Android architectures.' }
foreach ($origin in @($ApiBaseUrl, $ApplicationOrigin)) {
    $parsed = [Uri]$origin
    if (!$parsed.IsAbsoluteUri -or $parsed.Scheme -ne 'https' -or $parsed.UserInfo -or $parsed.Query -or $parsed.Fragment -or $parsed.AbsolutePath -ne '/') { throw 'API inputs must be explicit HTTPS origins.' }
}
$owner = Get-Content (Join-Path $BuildRoot 'OWNER.json') -Raw | ConvertFrom-Json
if ($Issue -lt 1) { throw 'Issue must be a positive number.' }
if ($owner.repository -ne '4PMs-3Workers/Production-Readiness-Lab' -or $owner.issue -ne $Issue -or $owner.purpose -ne 'local Android APK build') { throw "Build directory ownership does not match Issue $Issue." }
$nodeVersion = (& $NodePath --version).TrimStart('v')
if ($LASTEXITCODE -ne 0 -or $nodeVersion -ne (Get-Content "$checkout/.nvmrc" -Raw).Trim()) { throw 'Use the repository-pinned Node version.' }
$signing = Get-Content -LiteralPath $SigningConfig -Raw | ConvertFrom-Json
foreach ($name in @('storeFile', 'storePassword', 'keyAlias', 'keyPassword')) {
    if ([string]::IsNullOrWhiteSpace($signing.$name)) { throw "Missing private signing field: $name" }
}
if (!(Test-Path -LiteralPath $signing.storeFile -PathType Leaf)) { throw 'Private signing keystore not found.' }
if (!(Test-Path "$env:JAVA_HOME/bin/java.exe" -PathType Leaf)) { throw 'Set JAVA_HOME to the JDK required by the generated Gradle toolchain.' }
$workletsCmake = Get-Content -LiteralPath "$checkout/node_modules/react-native-worklets/android/CMakeLists.txt" -Raw
$workletsApiVersion = [Regex]::Match(
    [Regex]::Match($workletsCmake, 'WORKLETS_STABLE_API_TARGET=.*').Value,
    '\d+\.\d+\.\d+'
).Value
if (!$workletsApiVersion) { throw 'Cannot read the supported native Worklets stable API target from the pinned dependency.' }
if (!(Test-Path -LiteralPath "$checkout/tools/mobile/issue-190-worklets.cmake" -PathType Leaf)) { throw 'The Expo Modules Core Worklets CMake hook is missing.' }

$values = @{
    'PATH' = "$(Split-Path $NodePath);$env:JAVA_HOME/bin;$env:PATH"
    'ANDROID_HOME' = $SdkRoot
    'ANDROID_SDK_ROOT' = $SdkRoot
    'ANDROID_USER_HOME' = "$BuildRoot/user"
    'GRADLE_USER_HOME' = "$BuildRoot/gradle"
    'TEMP' = "$BuildRoot/temp"
    'TMP' = "$BuildRoot/temp"
    'CI' = '1'
    'NODE_ENV' = 'production'
    'EXPO_NO_TELEMETRY' = '1'
    'EXPO_ANDROID_PACKAGE' = $ApplicationId
    'EXPO_PUBLIC_API_BASE_URL' = $ApiBaseUrl.TrimEnd('/')
    'EXPO_PUBLIC_APPLICATION_ORIGIN' = $ApplicationOrigin.TrimEnd('/')
    'PRL_ANDROID_BUILD_ROOT' = "$BuildRoot/build"
    'PRL_ANDROID_KEYSTORE' = $signing.storeFile
    'PRL_ANDROID_STORE_PASSWORD' = $signing.storePassword
    'PRL_ANDROID_KEY_ALIAS' = $signing.keyAlias
    'PRL_ANDROID_KEY_PASSWORD' = $signing.keyPassword
    'PRL_WORKLETS_CMAKE_HOOK' = "$checkout/tools/mobile/issue-190-worklets.cmake"
    'PRL_WORKLETS_STABLE_API_TARGET' = $workletsApiVersion
}
$previous = @{}
foreach ($name in $values.Keys) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
try {
    foreach ($name in $values.Keys) { [Environment]::SetEnvironmentVariable($name, $values[$name], 'Process') }
    foreach ($name in @('user', 'gradle', 'temp', 'build')) { New-Item -ItemType Directory -Path "$BuildRoot/$name" -Force | Out-Null }
    Push-Location $mobile
    try {
        & $NodePath "$checkout/node_modules/expo/bin/cli" prebuild --platform android --no-install
        if ($LASTEXITCODE -ne 0) { throw 'Expo Android prebuild failed.' }
        & "$mobile/android/gradlew.bat" -p "$mobile/android" :app:assembleRelease --no-daemon --console=plain --max-workers=2 -I "$PSScriptRoot/android-preview.init.gradle" "-PreactNativeArchitectures=$Architectures"
        if ($LASTEXITCODE -ne 0) { throw 'Local signed Android APK build failed.' }
    } finally { Pop-Location }
} finally {
    foreach ($name in $values.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
Write-Output "Signed local-test APK output is under $BuildRoot/build. Verify it with apksigner before handoff."
