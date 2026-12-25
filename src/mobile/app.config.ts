import type { ExpoConfig } from 'expo/config';

function nativeIdentifier(name: string, platform: 'android' | 'ios'): string | undefined {
  const value = process.env[name]?.trim();
  if (!value) {
    if (process.env.EAS_BUILD_PLATFORM === platform) {
      throw new Error(`${name} must be set before a native ${platform} build.`);
    }
    return undefined;
  }
  if (!/^[A-Za-z0-9]+(?:[.-][A-Za-z0-9-]+)+$/.test(value)) {
    throw new Error(`${name} must be set to an approved native application identifier.`);
  }
  return value;
}

function androidVersionCode(): number {
  const value = process.env.EXPO_ANDROID_VERSION_CODE?.trim() ?? '2';
  const versionCode = Number(value);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
    throw new Error('EXPO_ANDROID_VERSION_CODE must be a positive safe integer.');
  }
  return versionCode;
}

function iosBuildNumber(): string {
  const value = process.env.EXPO_IOS_BUILD_NUMBER?.trim() ?? '1';
  if (!/^\d+(?:\.\d+)*$/.test(value)) {
    throw new Error('EXPO_IOS_BUILD_NUMBER must contain dot-separated decimal integers.');
  }
  return value;
}

export default (): ExpoConfig => ({
  name: 'PRL Consultation',
  slug: 'prl-consultation',
  scheme: 'prl-consultation',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: nativeIdentifier('EXPO_IOS_BUNDLE_IDENTIFIER', 'ios'),
    buildNumber: iosBuildNumber(),
    supportsTablet: false,
  },
  android: {
    package: nativeIdentifier('EXPO_ANDROID_PACKAGE', 'android'),
    versionCode: androidVersionCode(),
  },
  plugins: ['expo-router', 'expo-secure-store'],
  experiments: {
    typedRoutes: true,
  },
});
