import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text, View } from 'react-native';
import {
  FetchCookieTransport,
  MobileApiClient,
  type MobileFetcher,
} from '../../../src/mobile/lib/api/client';
import type { AuthenticatedUser } from '../../../src/mobile/lib/api/contracts';
import { userMessageFor } from '../../../src/mobile/lib/api/errors';
import {
  MobileIntentStore,
  type IntentBarrier,
  type IntentBarrierStore,
  type IntentOwner,
} from '../../../src/mobile/lib/session/intent-store';
import {
  MobileSessionProvider,
  useMobileSession,
} from '../../../src/mobile/lib/session/session-provider';

const environment = {
  apiBaseUrl: 'https://api.example.invalid',
  applicationOrigin: 'https://app.example.invalid',
};

const student: AuthenticatedUser = {
  id: '10000000-0000-4000-8000-000000000001',
  email: 'student@example.invalid',
  name: 'Fictional Student',
  role: 'STUDENT',
  sessionGeneration: 'student-session',
};

const staff: AuthenticatedUser = {
  id: '20000000-0000-4000-8000-000000000001',
  email: 'staff@example.invalid',
  name: 'Fictional Staff',
  role: 'STAFF',
  sessionGeneration: 'staff-session',
};

class TestIntentBarrierStore implements IntentBarrierStore {
  private barriers = new Map<string, IntentBarrier>();

  async read(operation: string, owner: IntentOwner): Promise<IntentBarrier | null> {
    return this.barriers.get(`${owner.role}:${owner.userId}:${operation}`) ?? null;
  }

  async write(barrier: IntentBarrier): Promise<void> {
    this.barriers.set(`${barrier.role}:${barrier.userId}:${barrier.operation}`, barrier);
  }

  async remove(operation: string, owner: IntentOwner, key: string): Promise<void> {
    const id = `${owner.role}:${owner.userId}:${operation}`;
    if (this.barriers.get(id)?.key === key) this.barriers.delete(id);
  }
}

function makeIntentStore() {
  return new MobileIntentStore(new TestIntentBarrierStore());
}

function wireUser(user: AuthenticatedUser) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    session_generation: user.sessionGeneration,
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function mockFetcher(implementation: MobileFetcher) {
  return jest.fn<Promise<Response>, Parameters<MobileFetcher>>(implementation);
}

function SessionProbe() {
  const { session, refreshSession, login, logout, changePassword } = useMobileSession();

  return (
    <View>
      <Text>session:{session.status}</Text>
      {session.status === 'authenticated' ? (
        <Text>
          private:{session.user.name}:{session.user.role}
        </Text>
      ) : null}
      {session.status === 'error' ? <Text>{userMessageFor(session.error)}</Text> : null}
      <Text onPress={() => void refreshSession()}>refresh</Text>
      <Text
        onPress={() => void login({ email: student.email, password: 'temporary' }).catch(() => {})}
      >
        login
      </Text>
      <Text onPress={() => void logout().catch(() => {})}>logout</Text>
      <Text
        onPress={() =>
          void changePassword({
            current_password: 'old-password',
            new_password: 'new-private-password',
          }).catch(() => {})
        }
      >
        change password
      </Text>
    </View>
  );
}

describe('mobile session provider', () => {
  it('clears private session state and suspends intents after a confirmed password change', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed',
          user_id: student.id,
          session_generation: student.sessionGeneration,
        });
      if (path.endsWith('/auth/password')) return new Response(null, { status: 204 });
      return jsonResponse(wireUser(student));
    });
    const intents = makeIntentStore();
    const suspend = jest.spyOn(intents, 'suspendForSessionLoss');
    await render(
      <MobileSessionProvider
        api={new MobileApiClient(environment, new FetchCookieTransport(fetcher))}
        intents={intents}
      >
        <SessionProbe />
      </MobileSessionProvider>,
    );
    expect(await screen.findByText('private:Fictional Student:STUDENT')).toBeTruthy();
    await fireEvent.press(screen.getByText('change password'));
    expect(await screen.findByText('session:anonymous')).toBeTruthy();
    expect(screen.queryByText('private:Fictional Student:STUDENT')).toBeNull();
    expect(suspend).toHaveBeenCalled();
  });

  it('retains the current session after a rejected password change', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed',
          user_id: student.id,
          session_generation: student.sessionGeneration,
        });
      if (path.endsWith('/auth/password'))
        return jsonResponse({ error: { code: 'CURRENT_PASSWORD_INVALID' } }, 400);
      return jsonResponse(wireUser(student));
    });
    await render(
      <MobileSessionProvider
        api={new MobileApiClient(environment, new FetchCookieTransport(fetcher))}
        intents={makeIntentStore()}
      >
        <SessionProbe />
      </MobileSessionProvider>,
    );
    expect(await screen.findByText('private:Fictional Student:STUDENT')).toBeTruthy();
    await fireEvent.press(screen.getByText('change password'));
    expect(screen.getByText('session:authenticated')).toBeTruthy();
    expect(screen.getByText('private:Fictional Student:STUDENT')).toBeTruthy();
  });
  it('routes the in-memory session to the server-provided role and clears it on login', async () => {
    let loginComplete = false;
    const fetcher = mockFetcher(async (input) => {
      if (String(input).endsWith('/auth/me')) {
        if (loginComplete) return jsonResponse(wireUser(student));
        return jsonResponse({ error: { code: 'INVALID_SESSION' } }, 401);
      }
      if (String(input).endsWith('/auth/login')) {
        loginComplete = true;
        return jsonResponse(wireUser(student));
      }
      return jsonResponse({ items: [], page: 1, page_size: 1, total: 0 });
    });
    const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
    await render(
      <MobileSessionProvider api={api} intents={makeIntentStore()}>
        <SessionProbe />
      </MobileSessionProvider>,
    );

    expect(await screen.findByText('session:anonymous')).toBeTruthy();
    await fireEvent.press(screen.getByText('login'));
    expect(await screen.findByText('private:Fictional Student:STUDENT')).toBeTruthy();
    expect(
      fetcher.mock.calls.filter(([input]) => String(input).endsWith('/auth/login')),
    ).toHaveLength(1);
  });

  it('hides the previous user while a resume check loads a different session', async () => {
    let finishRefresh!: (response: Response) => void;
    let meCalls = 0;
    const fetcher = mockFetcher(async (input, init) => {
      if (!String(input).endsWith('/auth/me')) return jsonResponse({});
      meCalls += 1;
      if (meCalls === 1) return jsonResponse(wireUser(student));
      return await new Promise<Response>((resolve) => {
        finishRefresh = resolve;
        init?.signal?.addEventListener('abort', () => resolve(jsonResponse({})), { once: true });
      });
    });
    const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
    await render(
      <MobileSessionProvider api={api} intents={makeIntentStore()}>
        <SessionProbe />
      </MobileSessionProvider>,
    );

    expect(await screen.findByText('private:Fictional Student:STUDENT')).toBeTruthy();
    await fireEvent.press(screen.getByText('refresh'));
    expect(screen.getByText('session:checking')).toBeTruthy();
    expect(screen.queryByText('private:Fictional Student:STUDENT')).toBeNull();

    await act(async () => {
      finishRefresh(jsonResponse(wireUser(staff)));
    });
    expect(await screen.findByText('private:Fictional Staff:STAFF')).toBeTruthy();
    expect(screen.queryByText('private:Fictional Student:STUDENT')).toBeNull();
  });

  it('keeps private UI hidden and does not claim logout success after a server failure', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed-csrf-token',
          user_id: student.id,
          session_generation: student.sessionGeneration,
        });
      return jsonResponse(
        { error: { code: 'SERVICE_UNAVAILABLE', message: 'private backend details' } },
        503,
        { 'X-Request-ID': 'logout-request-123' },
      );
    });
    const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
    await render(
      <MobileSessionProvider api={api} intents={makeIntentStore()}>
        <SessionProbe />
      </MobileSessionProvider>,
    );

    expect(await screen.findByText('private:Fictional Student:STUDENT')).toBeTruthy();
    await fireEvent.press(screen.getByText('logout'));
    expect(await screen.findByText('session:error')).toBeTruthy();
    expect(screen.queryByText('private:Fictional Student:STUDENT')).toBeNull();
    expect(screen.queryByText(/private backend details/)).toBeNull();
    expect(screen.getByText(/logout-request-123/)).toBeTruthy();
  });

  it('clears the in-memory identity after a confirmed logout', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed-csrf-token',
          user_id: student.id,
          session_generation: student.sessionGeneration,
        });
      return new Response(null, { status: 204 });
    });
    const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
    await render(
      <MobileSessionProvider api={api} intents={makeIntentStore()}>
        <SessionProbe />
      </MobileSessionProvider>,
    );

    expect(await screen.findByText('private:Fictional Student:STUDENT')).toBeTruthy();
    await fireEvent.press(screen.getByText('logout'));
    expect(await screen.findByText('session:anonymous')).toBeTruthy();
    expect(screen.queryByText('private:Fictional Student:STUDENT')).toBeNull();
    const logoutCall = fetcher.mock.calls.find(([input]) => String(input).endsWith('/auth/logout'));
    expect(logoutCall).toBeDefined();
    const [, logoutInit] = logoutCall!;
    const headers = new Headers(logoutInit?.headers);
    expect(logoutInit?.method).toBe('POST');
    expect(headers.get('Origin')).toBe(environment.applicationOrigin);
    expect(headers.get('X-CSRF-Token')).toBe('signed-csrf-token');
  });

  it('reconciles an uncertain login with auth/me without replaying the login request', async () => {
    let meCalls = 0;
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) {
        meCalls += 1;
        return meCalls === 1
          ? jsonResponse({ error: { code: 'INVALID_SESSION' } }, 401)
          : jsonResponse(wireUser(student));
      }
      if (path.endsWith('/auth/login')) throw new TypeError('response lost after dispatch');
      return jsonResponse({});
    });
    const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
    await render(
      <MobileSessionProvider api={api} intents={makeIntentStore()}>
        <SessionProbe />
      </MobileSessionProvider>,
    );

    expect(await screen.findByText('session:anonymous')).toBeTruthy();
    await fireEvent.press(screen.getByText('login'));
    expect(await screen.findByText('private:Fictional Student:STUDENT')).toBeTruthy();
    expect(
      fetcher.mock.calls.filter(([input]) => String(input).endsWith('/auth/login')),
    ).toHaveLength(1);
    expect(meCalls).toBe(4);
  });
});
