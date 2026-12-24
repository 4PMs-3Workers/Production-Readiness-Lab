import type { ExpoConfig } from 'expo/config';

function requiredIdentifier(name: string): string {
  const value = process.env[name]?.trim();
  if (!value || !/^[A-Za-z0-9]+(?:[.-][A-Za-z0-9-]+)+$/.test(value)) {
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
    bundleIdentifier: requiredIdentifier('EXPO_IOS_BUNDLE_IDENTIFIER'),
    supportsTablet: false,
  },
  android: {
    package: requiredIdentifier('EXPO_ANDROID_PACKAGE'),
  },
  plugins: ['expo-router', 'expo-secure-store'],
  experiments: {
    typedRoutes: true,
  },
});
