export interface MobileEnvironmentSource {
  EXPO_PUBLIC_API_BASE_URL?: string;
  EXPO_PUBLIC_APPLICATION_ORIGIN?: string;
}

export interface MobileEnvironment {
  apiBaseUrl: string;
  applicationOrigin: string;
}

function secureOrigin(name: string, value: string | undefined): string {
  if (!value?.trim()) throw new Error(`${name} is required.`);

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid HTTPS origin.`);
  }

  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error(
      `${name} must be an HTTPS origin without credentials, path, query, or fragment.`,
    );
  }

  return url.origin;
}

export function readMobileEnvironment(source: MobileEnvironmentSource): MobileEnvironment {
  return {
    apiBaseUrl: secureOrigin('EXPO_PUBLIC_API_BASE_URL', source.EXPO_PUBLIC_API_BASE_URL),
    applicationOrigin: secureOrigin(
      'EXPO_PUBLIC_APPLICATION_ORIGIN',
      source.EXPO_PUBLIC_APPLICATION_ORIGIN,
    ),
  };
}
