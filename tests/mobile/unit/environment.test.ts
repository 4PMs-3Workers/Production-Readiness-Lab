import { readMobileEnvironment } from '../../../src/mobile/lib/environment';

const validSource = {
  EXPO_PUBLIC_API_BASE_URL: 'https://api.example.edu',
  EXPO_PUBLIC_APPLICATION_ORIGIN: 'https://portal.example.edu',
};

describe('readMobileEnvironment', () => {
  it('accepts two explicit HTTPS origins', () => {
    expect(readMobileEnvironment(validSource)).toEqual({
      apiBaseUrl: 'https://api.example.edu',
      applicationOrigin: 'https://portal.example.edu',
    });
  });

  it.each([
    ['missing API base URL', { ...validSource, EXPO_PUBLIC_API_BASE_URL: undefined }],
    ['missing application origin', { ...validSource, EXPO_PUBLIC_APPLICATION_ORIGIN: undefined }],
    ['HTTP API base URL', { ...validSource, EXPO_PUBLIC_API_BASE_URL: 'http://api.example.edu' }],
    ['API path', { ...validSource, EXPO_PUBLIC_API_BASE_URL: 'https://api.example.edu/v1' }],
    [
      'application credentials',
      {
        ...validSource,
        EXPO_PUBLIC_APPLICATION_ORIGIN: 'https://student:password@portal.example.edu',
      },
    ],
  ])('rejects %s', (_caseName, source) => {
    expect(() => readMobileEnvironment(source)).toThrow();
  });
});
