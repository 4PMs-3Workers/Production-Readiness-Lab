import {
  FetchCookieTransport,
  MobileApiClient,
  type MobileFetcher,
} from '../../../src/mobile/lib/api/client';
import { MobileApiError } from '../../../src/mobile/lib/api/errors';
import type { AuthenticatedUser } from '../../../src/mobile/lib/api/contracts';

const environment = {
  apiBaseUrl: 'https://api.example.invalid',
  applicationOrigin: 'https://app.example.invalid',
};

const user: AuthenticatedUser = {
  id: '10000000-0000-4000-8000-000000000001',
  email: 'student@example.invalid',
  name: 'Fictional Student',
  role: 'STUDENT',
  sessionGeneration: 'session-generation-a',
};

const wireUser = {
  id: user.id,
  email: user.email,
  name: user.name,
  role: user.role,
  session_generation: user.sessionGeneration,
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function clientWith(fetcher: MobileFetcher): MobileApiClient {
  return new MobileApiClient(environment, new FetchCookieTransport(fetcher));
}

function mockFetcher(implementation: MobileFetcher) {
  return jest.fn<Promise<Response>, Parameters<MobileFetcher>>(implementation);
}

describe('mobile authenticated API client', () => {
  it('changes the current account password using an identity-bound CSRF token without retries', async () => {
    const fetcher = mockFetcher(async (input) => {
      if (String(input).endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed',
          user_id: user.id,
          session_generation: user.sessionGeneration,
        });
      if (String(input).endsWith('/auth/me')) return jsonResponse(wireUser);
      return new Response(null, { status: 204 });
    });
    const client = clientWith(fetcher);
    const body = { current_password: 'current-secret', new_password: 'new-private-secret' };
    await expect(
      client.changePassword(body, {
        userId: user.id,
        role: user.role,
        sessionGeneration: user.sessionGeneration,
      }),
    ).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(3);
    const [url, init] = fetcher.mock.calls[2]!;
    expect(String(url)).toBe('https://api.example.invalid/api/v1/auth/password');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('signed');
    expect(new Headers(init?.headers).get('Origin')).toBe(environment.applicationOrigin);
    expect(init?.body).toBe(JSON.stringify(body));
  });

  it('does not dispatch a password change after account identity drift', async () => {
    const fetcher = mockFetcher(async () =>
      jsonResponse({
        csrf_token: 'signed',
        user_id: 'another-user',
        session_generation: 'another-session',
      }),
    );
    await expect(
      clientWith(fetcher).changePassword(
        { current_password: 'old', new_password: 'new-private-secret' },
        { userId: user.id, role: user.role, sessionGeneration: user.sessionGeneration },
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED', outcome: 'not-dispatched' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('ignores a stale 401 when the session changes during error parsing', async () => {
    const stale = jsonResponse({ error: { code: 'INVALID_SESSION' } }, 401);
    const fetcher = mockFetcher(async () => jsonResponse(wireUser));
    fetcher.mockResolvedValueOnce(stale);
    const client = clientWith(fetcher);
    const invalidate = jest.fn(() => client.clearSession());
    client.setInvalidSessionHandler(invalidate);
    const parse = stale.json.bind(stale);
    let fresh: Promise<AuthenticatedUser> | undefined;
    jest.spyOn(stale, 'json').mockImplementation(() => {
      const body = parse();
      client.clearSession();
      fresh = client.me();
      return body;
    });

    const error = await client.me().catch((reason: unknown) => reason);
    await expect(fresh).resolves.toEqual(user);
    expect(error).toMatchObject({ code: 'REQUEST_CANCELLED' });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('sends login credentials with the configured origin and native cookie mode', async () => {
    const fetcher = mockFetcher(async () => jsonResponse(wireUser));
    const client = clientWith(fetcher);

    await expect(client.login({ email: user.email, password: 'not-logged' })).resolves.toEqual(
      user,
    );

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [input, init] = fetcher.mock.calls[0]!;
    expect(String(input)).toBe('https://api.example.invalid/api/v1/auth/login');
    expect(init?.credentials).toBe('include');
    expect(init?.cache).toBe('no-store');
    expect(init?.redirect).toBe('error');
    const headers = new Headers(init?.headers);
    expect(headers.get('Origin')).toBe(environment.applicationOrigin);
    expect(headers.get('Authorization')).toBeNull();
    expect(init?.body).toBe(JSON.stringify({ email: user.email, password: 'not-logged' }));
  });

  it('bootstraps CSRF and rechecks user, role and generation before a protected write', async () => {
    const notificationId = '30000000-0000-4000-8000-000000000001';
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed-csrf-token',
          user_id: user.id,
          session_generation: user.sessionGeneration,
        });
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser);
      return jsonResponse({ id: notificationId, read_at: '2026-12-24T10:30:00Z' });
    });
    const client = clientWith(fetcher);

    await expect(
      client.markNotificationRead(notificationId, {
        userId: user.id,
        role: user.role,
        sessionGeneration: user.sessionGeneration,
      }),
    ).resolves.toEqual({ id: notificationId, readAt: '2026-12-24T10:30:00Z' });

    expect(fetcher).toHaveBeenCalledTimes(3);
    const [writeUrl, writeInit] = fetcher.mock.calls[2]!;
    expect(String(writeUrl)).toBe(
      `https://api.example.invalid/api/v1/notifications/${notificationId}/read`,
    );
    expect(writeInit?.method).toBe('POST');
    expect(writeInit?.body).toBe('{}');
    expect(writeInit?.credentials).toBe('include');
    const headers = new Headers(writeInit?.headers);
    expect(headers.get('Origin')).toBe(environment.applicationOrigin);
    expect(headers.get('X-CSRF-Token')).toBe('signed-csrf-token');
    expect(headers.get('X-Expected-User-ID')).toBe(user.id);
    expect(headers.get('X-Expected-Role')).toBe('STUDENT');
    expect(headers.get('Authorization')).toBeNull();
  });

  it('rechecks the current identity and scopes notification reads to that user and role', async () => {
    const notificationId = '30000000-0000-4000-8000-000000000001';
    const fetcher = mockFetcher(async (input) => {
      if (String(input).endsWith('/auth/me')) return jsonResponse(wireUser);
      return jsonResponse({
        items: [
          {
            id: notificationId,
            event_type: 'APPOINTMENT_CREATED',
            summary: 'Một lịch tư vấn đã được tạo.',
            created_at: '2026-12-24T10:20:30Z',
            read_at: null,
            appointment_id: null,
            appointment_starts_at: null,
            appointment_status: null,
          },
        ],
        page: 1,
        page_size: 20,
        total: 1,
      });
    });
    const client = clientWith(fetcher);

    await expect(
      client.listNotifications({
        userId: user.id,
        role: user.role,
        sessionGeneration: user.sessionGeneration,
      }),
    ).resolves.toMatchObject({
      page: 1,
      pageSize: 20,
      total: 1,
      items: [{ id: notificationId, summary: 'Một lịch tư vấn đã được tạo.', readAt: null }],
    });

    expect(fetcher).toHaveBeenCalledTimes(3);
    const [inboxUrl, inboxInit] = fetcher.mock.calls[1]!;
    expect(String(inboxUrl)).toContain('/notifications?page=1&page_size=20&unread_only=false');
    const headers = new Headers(inboxInit?.headers);
    expect(headers.get('X-Expected-User-ID')).toBe(user.id);
    expect(headers.get('X-Expected-Role')).toBe('STUDENT');
    expect(headers.get('X-CSRF-Token')).toBeNull();
    expect(headers.get('Origin')).toBeNull();
  });

  it('does not dispatch a protected write after the CSRF identity changes', async () => {
    const fetcher = mockFetcher(async () =>
      jsonResponse({
        csrf_token: 'signed-csrf-token',
        user_id: '10000000-0000-4000-8000-000000000002',
        session_generation: user.sessionGeneration,
      }),
    );
    const client = clientWith(fetcher);

    await expect(
      client.markNotificationRead('notification-id', {
        userId: user.id,
        role: user.role,
        sessionGeneration: user.sessionGeneration,
      }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED', outcome: 'not-dispatched' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(['STUDENT', 'ADMIN'] as const)(
    'does not dispatch a %s write when auth/me reports another role',
    async (role) => {
      const fetcher = mockFetcher(async (input) => {
        if (String(input).endsWith('/auth/csrf'))
          return jsonResponse({
            csrf_token: 'signed-csrf-token',
            user_id: user.id,
            session_generation: user.sessionGeneration,
          });
        return jsonResponse({ ...wireUser, role: 'STAFF' });
      });
      const client = clientWith(fetcher);

      await expect(
        client.markNotificationRead('notification-id', {
          userId: user.id,
          role,
          sessionGeneration: user.sessionGeneration,
        }),
      ).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED', outcome: 'not-dispatched' });
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );

  it('sends admin-owned notification writes through the identity and CSRF checks', async () => {
    const fetcher = mockFetcher(async (input) => {
      if (String(input).endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'admin-csrf-token',
          user_id: user.id,
          session_generation: user.sessionGeneration,
        });
      if (String(input).endsWith('/auth/me')) return jsonResponse({ ...wireUser, role: 'ADMIN' });
      return jsonResponse({ id: 'notification-id', read_at: '2026-12-24T10:30:00Z' });
    });
    const client = clientWith(fetcher);

    await expect(
      client.markNotificationRead('notification-id', {
        userId: user.id,
        role: 'ADMIN',
        sessionGeneration: user.sessionGeneration,
      }),
    ).resolves.toEqual({ id: 'notification-id', readAt: '2026-12-24T10:30:00Z' });
    expect(fetcher).toHaveBeenCalledTimes(3);
    const [url, init] = fetcher.mock.calls[2]!;
    expect(String(url)).toContain('/notifications/notification-id/read');
    expect(init?.method).toBe('POST');
    const headers = new Headers(init?.headers);
    expect(headers.get('X-CSRF-Token')).toBe('admin-csrf-token');
    expect(headers.get('X-Expected-User-ID')).toBe(user.id);
    expect(headers.get('X-Expected-Role')).toBe('ADMIN');
    expect(headers.get('Origin')).toBe(environment.applicationOrigin);
  });

  it('rejects a student write after a change to admin', async () => {
    const fetcher = mockFetcher(async (input) => {
      if (String(input).endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'admin-csrf-token',
          user_id: user.id,
          session_generation: user.sessionGeneration,
        });
      if (String(input).endsWith('/auth/me')) return jsonResponse({ ...wireUser, role: 'ADMIN' });
      return jsonResponse({ id: 'notification-id', read_at: '2026-12-24T10:30:00Z' });
    });
    const client = clientWith(fetcher);

    await expect(
      client.markNotificationRead('notification-id', {
        userId: user.id,
        role: user.role,
        sessionGeneration: user.sessionGeneration,
      }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED', outcome: 'not-dispatched' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('allows an admin to mark a recipient-owned notification as read', async () => {
    const notificationId = '30000000-0000-4000-8000-000000000001';
    const fetcher = mockFetcher(async (input) => {
      if (String(input).endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed-csrf-token',
          user_id: user.id,
          session_generation: user.sessionGeneration,
        });
      if (String(input).endsWith('/auth/me')) return jsonResponse({ ...wireUser, role: 'ADMIN' });
      return jsonResponse({ id: notificationId, read_at: '2026-12-24T10:30:00Z' });
    });
    const client = clientWith(fetcher);

    await expect(
      client.markNotificationRead(notificationId, {
        userId: user.id,
        role: 'ADMIN',
        sessionGeneration: user.sessionGeneration,
      }),
    ).resolves.toEqual({ id: notificationId, readAt: '2026-12-24T10:30:00Z' });
    expect(fetcher.mock.calls.some(([input]) => String(input).endsWith('/read'))).toBe(true);
  });

  it('loads and validates role-specific business timezone context', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser);
      return jsonResponse({ timezone: 'Pacific/Auckland', business_date: '2026-12-25' });
    });
    const client = clientWith(fetcher);
    await expect(
      client.notificationTimezone({
        userId: user.id,
        role: user.role,
        sessionGeneration: user.sessionGeneration,
      }),
    ).resolves.toEqual({ timezone: 'Pacific/Auckland' });
    expect(String(fetcher.mock.calls[1]?.[0])).toBe(
      'https://api.example.invalid/api/v1/booking-context',
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('keeps error codes and request IDs while dropping server message text', async () => {
    const fetcher = mockFetcher(async () =>
      jsonResponse(
        { error: { code: 'INVALID_CREDENTIALS', message: 'private server detail' } },
        401,
        { 'X-Request-ID': 'request-123' },
      ),
    );
    const client = clientWith(fetcher);

    try {
      await client.login({ email: user.email, password: 'secret-value' });
      throw new Error('Expected login to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(MobileApiError);
      expect(error).toMatchObject({
        code: 'INVALID_CREDENTIALS',
        status: 401,
        requestId: 'request-123',
      });
      expect((error as Error).message).not.toContain('private server detail');
      expect((error as Error).message).not.toContain('secret-value');
    }
  });

  it('does not automatically retry an uncertain login request', async () => {
    const fetcher = mockFetcher(async () => {
      throw new TypeError('network failed after dispatch');
    });
    const client = clientWith(fetcher);

    await expect(
      client.login({ email: user.email, password: 'secret-value' }),
    ).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      outcome: 'unknown',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('clears in-flight reads when the session scope ends and rejects late data', async () => {
    let finish!: (response: Response) => void;
    const fetcher = mockFetcher(
      async () =>
        await new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const client = clientWith(fetcher);
    const pending = client.me();

    await Promise.resolve();
    client.clearSession();
    finish(jsonResponse(wireUser));

    await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  });

  it('does not dispatch a queued login after its session scope has been replaced', async () => {
    let finishMe!: (response: Response) => void;
    let signalMeStarted!: () => void;
    const meStarted = new Promise<void>((resolve) => {
      signalMeStarted = resolve;
    });
    const fetcher = mockFetcher(async (input) => {
      if (String(input).endsWith('/auth/me')) {
        signalMeStarted();
        return await new Promise<Response>((resolve) => {
          finishMe = resolve;
        });
      }
      return jsonResponse(wireUser);
    });
    const client = clientWith(fetcher);
    const previousRead = client.me();
    await meStarted;
    const queuedLogin = client.login({ email: 'second@example.invalid', password: 'secret' });

    expect(fetcher).toHaveBeenCalledTimes(1);
    client.clearSession();
    finishMe(jsonResponse(wireUser));

    await expect(previousRead).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
    await expect(queuedLogin).rejects.toMatchObject({
      code: 'REQUEST_CANCELLED',
      outcome: 'not-dispatched',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('keeps CSRF validation and its protected write together ahead of a new login', async () => {
    const notificationId = '30000000-0000-4000-8000-000000000001';
    let finishMe!: (response: Response) => void;
    let signalMeStarted!: () => void;
    const meStarted = new Promise<void>((resolve) => {
      signalMeStarted = resolve;
    });
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed-csrf-token',
          user_id: user.id,
          session_generation: user.sessionGeneration,
        });
      if (path.endsWith('/auth/me')) {
        signalMeStarted();
        return await new Promise<Response>((resolve) => {
          finishMe = resolve;
        });
      }
      if (path.endsWith('/auth/login')) return jsonResponse(wireUser);
      return jsonResponse({ id: notificationId, read_at: '2026-12-24T10:30:00Z' });
    });
    const client = clientWith(fetcher);
    const identity = {
      userId: user.id,
      role: user.role,
      sessionGeneration: user.sessionGeneration,
    };
    const write = client.markNotificationRead(notificationId, identity);
    await meStarted;
    const login = client.login({ email: 'next@example.invalid', password: 'secret' });

    expect(fetcher.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      '/api/v1/auth/csrf',
      '/api/v1/auth/me',
    ]);
    finishMe(jsonResponse(wireUser));
    await expect(write).resolves.toMatchObject({ id: notificationId });
    await expect(login).resolves.toEqual(user);

    const paths = fetcher.mock.calls.map(([input]) => new URL(String(input)).pathname);
    expect(paths).toEqual([
      '/api/v1/auth/csrf',
      '/api/v1/auth/me',
      `/api/v1/notifications/${notificationId}/read`,
      '/api/v1/auth/login',
    ]);
  });

  it('clears an expired server cookie through the no-session logout path', async () => {
    const fetcher = mockFetcher(async (input) => {
      if (String(input).endsWith('/auth/csrf'))
        return jsonResponse({ error: { code: 'INVALID_SESSION' } }, 401);
      return new Response(null, { status: 204 });
    });
    const client = clientWith(fetcher);
    client.setInvalidSessionHandler(() => client.clearSession());

    await expect(
      client.logout({
        userId: user.id,
        role: user.role,
        sessionGeneration: user.sessionGeneration,
      }),
    ).resolves.toBeUndefined();

    expect(fetcher).toHaveBeenCalledTimes(2);
    const [, logoutInit] = fetcher.mock.calls[1]!;
    const headers = new Headers(logoutInit?.headers);
    expect(logoutInit?.method).toBe('POST');
    expect(headers.get('Origin')).toBe(environment.applicationOrigin);
    expect(headers.get('X-CSRF-Token')).toBeNull();
  });
});
