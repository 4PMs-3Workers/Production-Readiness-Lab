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

export default (): ExpoConfig => ({
  name: 'PRL Consultation',
  slug: 'prl-consultation',
  scheme: 'prl-consultation',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: nativeIdentifier('EXPO_IOS_BUNDLE_IDENTIFIER', 'ios'),
    supportsTablet: false,
  },
  android: {
    package: nativeIdentifier('EXPO_ANDROID_PACKAGE', 'android'),
  },
  plugins: ['expo-router', 'expo-secure-store'],
  experiments: {
    typedRoutes: true,
  },
});
