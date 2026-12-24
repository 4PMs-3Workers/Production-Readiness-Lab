import createExpoConfig from '../../../src/mobile/app.config';

describe('mobile launch configuration', () => {
  const keys = [
    'EXPO_ANDROID_PACKAGE',
    'EXPO_IOS_BUNDLE_IDENTIFIER',
    'EAS_BUILD_PLATFORM',
  ] as const;
  const originalValues = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

  beforeEach(() => {
    for (const key of keys) delete process.env[key];
  });

  afterEach(() => {
    for (const key of keys) {
      if (originalValues[key] === undefined) delete process.env[key];
      else process.env[key] = originalValues[key];
    }
  });

  it('launches in Expo Go on either platform without native registration IDs', () => {
    const config = createExpoConfig();
    expect(config.android?.package).toBeUndefined();
    expect(config.ios?.bundleIdentifier).toBeUndefined();
    expect(config.plugins).toEqual(expect.arrayContaining(['expo-router', 'expo-secure-store']));
  });

  it.each([
    ['android', 'EXPO_ANDROID_PACKAGE'],
    ['ios', 'EXPO_IOS_BUNDLE_IDENTIFIER'],
  ])('still refuses a native %s build without its approved ID', (platform, key) => {
    process.env.EAS_BUILD_PLATFORM = platform;
    expect(() => createExpoConfig()).toThrow(key);
  });

  it('keeps approved native identifiers when provided', () => {
    process.env.EXPO_ANDROID_PACKAGE = 'com.prl.consultation.dev';
    process.env.EXPO_IOS_BUNDLE_IDENTIFIER = 'com.example.prl.mobile';
    const config = createExpoConfig();
    expect(config.android?.package).toBe('com.prl.consultation.dev');
    expect(config.ios?.bundleIdentifier).toBe('com.example.prl.mobile');
  });

  it.each(['EXPO_ANDROID_PACKAGE', 'EXPO_IOS_BUNDLE_IDENTIFIER'])(
    'rejects a malformed provided %s even in Expo Go',
    (key) => {
      process.env[key] = 'invalid native identifier';
      expect(() => createExpoConfig()).toThrow(key);
    },
  );
});
