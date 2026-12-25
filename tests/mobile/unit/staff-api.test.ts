import {
  FetchCookieTransport,
  MobileApiClient,
  type MobileFetcher,
} from '../../../src/mobile/lib/api/client';
import type { AuthenticatedUser, SessionIdentity } from '../../../src/mobile/lib/api/contracts';
import { MobileApiError } from '../../../src/mobile/lib/api/errors';

const environment = {
  apiBaseUrl: 'https://api.example.invalid',
  applicationOrigin: 'https://app.example.invalid',
};

const staff: AuthenticatedUser = {
  id: '20000000-0000-4000-8000-000000000001',
  email: 'staff@example.invalid',
  name: 'Fictional Staff',
  role: 'STAFF',
  sessionGeneration: 'session-generation-staff',
};

const identity: SessionIdentity = {
  userId: staff.id,
  role: staff.role,
  sessionGeneration: staff.sessionGeneration,
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function clientWith(fetcher: MobileFetcher): MobileApiClient {
  return new MobileApiClient(environment, new FetchCookieTransport(fetcher));
}

describe('staff API request guard', () => {
  it('rejects a non-staff identity before dispatch', async () => {
    const fetcher = jest.fn<Promise<Response>, Parameters<MobileFetcher>>();
    const client = clientWith(fetcher);
    const student: SessionIdentity = { ...identity, role: 'STUDENT' };

    await expect(client.staffRequest(student, '/staff/me/context')).rejects.toMatchObject({
      code: 'FORBIDDEN_ROLE',
      outcome: 'not-dispatched',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('checks current identity before reading an assigned staff resource', async () => {
    const fetcher = jest.fn<Promise<Response>, Parameters<MobileFetcher>>(async (input) => {
      if (String(input).endsWith('/auth/me'))
        return response({
          id: staff.id,
          email: staff.email,
          name: staff.name,
          role: staff.role,
          session_generation: staff.sessionGeneration,
        });
      return response({ timezone: 'Asia/Ho_Chi_Minh', business_date: '2027-01-15' });
    });
    const client = clientWith(fetcher);

    await expect(client.staffRequest(identity, '/staff/me/context')).resolves.toMatchObject({
      timezone: 'Asia/Ho_Chi_Minh',
      business_date: '2027-01-15',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(String(fetcher.mock.calls[1]?.[0])).toBe(
      'https://api.example.invalid/api/v1/staff/me/context',
    );
  });

  it('checks owner, role and CSRF before a staff mutation', async () => {
    const fetcher = jest.fn<Promise<Response>, Parameters<MobileFetcher>>(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/csrf'))
        return response({
          csrf_token: 'staff-csrf',
          user_id: staff.id,
          session_generation: staff.sessionGeneration,
        });
      if (path.endsWith('/auth/me'))
        return response({
          id: staff.id,
          email: staff.email,
          name: staff.name,
          role: staff.role,
          session_generation: staff.sessionGeneration,
        });
      return response({ id: 'purpose-id', is_accepting: false });
    });
    const client = clientWith(fetcher);

    await client.staffRequest(identity, '/staff/me/purposes/purpose-id', {
      method: 'PUT',
      body: { is_accepting: false },
    });

    expect(fetcher).toHaveBeenCalledTimes(3);
    const [url, init] = fetcher.mock.calls[2]!;
    expect(String(url)).toBe('https://api.example.invalid/api/v1/staff/me/purposes/purpose-id');
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBe(JSON.stringify({ is_accepting: false }));
    const headers = new Headers(init?.headers);
    expect(headers.get('Origin')).toBe(environment.applicationOrigin);
    expect(headers.get('X-CSRF-Token')).toBe('staff-csrf');
    expect(headers.get('Authorization')).toBeNull();
  });

  it('does not send a write if the server session belongs to another identity', async () => {
    const fetcher = jest.fn<Promise<Response>, Parameters<MobileFetcher>>(async (input) => {
      if (String(input).endsWith('/auth/csrf'))
        return response({
          csrf_token: 'staff-csrf',
          user_id: staff.id,
          session_generation: staff.sessionGeneration,
        });
      return response({
        id: '20000000-0000-4000-8000-000000000002',
        email: 'other@example.invalid',
        name: 'Other Staff',
        role: 'STAFF',
        session_generation: staff.sessionGeneration,
      });
    });
    const client = clientWith(fetcher);
    const error = await client
      .staffRequest(identity, '/staff/me/unavailability', {
        method: 'POST',
        body: { starts_at: '2027-01-15T01:00:00Z', ends_at: '2027-01-15T02:00:00Z' },
      })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(MobileApiError);
    expect(error).toMatchObject({ code: 'ACCOUNT_CHANGED', outcome: 'not-dispatched' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
