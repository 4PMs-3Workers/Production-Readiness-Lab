import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mobileRoot = path.join(repositoryRoot, 'src', 'mobile');
const easPath = path.join(mobileRoot, 'eas.json');
const expoCliPath = path.join(repositoryRoot, 'node_modules', 'expo', 'bin', 'cli');
const eas = JSON.parse(readFileSync(easPath, 'utf8'));

assert.equal(eas.cli?.appVersionSource, 'local', 'Release versions must come from the source.');
assert.equal(eas.build?.preview?.distribution, 'internal');
assert.equal(eas.build?.preview?.android?.buildType, 'apk');

const betaAndroid = eas.build?.['beta-android'];
assert.equal(betaAndroid?.distribution, 'internal');
assert.equal(betaAndroid?.environment, 'preview');
assert.equal(betaAndroid?.env?.EXPO_ANDROID_PACKAGE, 'com.prl.consultation.dev');
assert.equal(betaAndroid?.android?.buildType, 'apk');

const betaIos = eas.build?.['beta-ios'];
assert.equal(betaIos?.distribution, 'store');
assert.equal(betaIos?.environment, 'preview');
assert.equal(betaIos?.env?.EXPO_IOS_BUNDLE_IDENTIFIER, 'com.prl.consultation.dev');
assert.notEqual(betaIos?.ios?.simulator, true, 'TestFlight builds cannot target the simulator.');

assert.ok(existsSync(expoCliPath), 'Install locked workspace dependencies before this check.');

function resolveExpoConfig(platform, profile) {
  const result = spawnSync(process.execPath, [expoCliPath, 'config', '--json'], {
    cwd: mobileRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...profile.env,
      EAS_BUILD_PLATFORM: platform,
      EXPO_NO_TELEMETRY: '1',
    },
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Expo config failed for ${platform}:\n${result.stderr}`);
  }
  return JSON.parse(result.stdout);
}

const android = resolveExpoConfig('android', betaAndroid);
assert.equal(android.android?.package, 'com.prl.consultation.dev');
assert.equal(android.android?.versionCode, 2);

const ios = resolveExpoConfig('ios', betaIos);
assert.equal(ios.ios?.bundleIdentifier, 'com.prl.consultation.dev');
assert.equal(ios.ios?.buildNumber, '1');

console.log('Android APK and iOS TestFlight release profiles are valid.');
