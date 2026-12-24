import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import {
  FetchCookieTransport,
  MobileApiClient,
  type MobileFetcher,
} from '../../../src/mobile/lib/api/client';
import type { AuthenticatedUser } from '../../../src/mobile/lib/api/contracts';
import {
  MobileIntentStore,
  type IntentBarrierStore,
} from '../../../src/mobile/lib/session/intent-store';
import { MobileSessionProvider } from '../../../src/mobile/lib/session/session-provider';
import { NotificationInbox } from '../../../src/mobile/components/notification-inbox';
import { WorkspaceScreen } from '../../../src/mobile/components/workspace-screen';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual<typeof import('react')>('react').useEffect(callback, [callback]),
}));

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

const admin: AuthenticatedUser = {
  id: '30000000-0000-4000-8000-000000000001',
  email: 'admin@example.invalid',
  name: 'Fictional Admin',
  role: 'ADMIN',
  sessionGeneration: 'admin-session',
};

const notificationId = '40000000-0000-4000-8000-000000000001';

const emptyIntentStore = new MobileIntentStore({
  read: async () => null,
  write: async () => {},
  remove: async () => {},
} satisfies IntentBarrierStore);

function wireUser(user: AuthenticatedUser) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    session_generation: user.sessionGeneration,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function wirePage(readAt: string | null = null) {
  return {
    items: [
      {
        id: notificationId,
        event_type: 'APPOINTMENT_CREATED',
        summary: 'Một lịch tư vấn đã được tạo.',
        created_at: '2026-12-24T10:20:30Z',
        read_at: readAt,
        appointment_id: null,
        appointment_starts_at: null,
        appointment_status: null,
      },
    ],
    page: 1,
    page_size: 20,
    total: 1,
  };
}

function mockFetcher(implementation: MobileFetcher) {
  return jest.fn<Promise<Response>, Parameters<MobileFetcher>>(implementation);
}

function renderInbox(fetcher: MobileFetcher) {
  const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
  return render(
    <MobileSessionProvider api={api} intents={emptyIntentStore}>
      <NotificationInbox />
    </MobileSessionProvider>,
  );
}

describe('NotificationInbox', () => {
  it('loads safe summaries and marks one owned notification as read', async () => {
    let readAt: string | null = null;
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed-csrf-token',
          user_id: student.id,
          session_generation: student.sessionGeneration,
        });
      if (path.includes('/notifications?')) return jsonResponse(wirePage(readAt));
      readAt = '2026-12-24T10:30:00Z';
      return jsonResponse({ id: notificationId, read_at: readAt });
    });
    await renderInbox(fetcher);

    expect(await screen.findByText('Một lịch tư vấn đã được tạo.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    expect(await screen.findByText('Đã đọc')).toBeTruthy();

    const write = fetcher.mock.calls.find(([input]) => String(input).endsWith('/read'));
    expect(write).toBeDefined();
    const [writeUrl, writeInit] = write!;
    expect(String(writeUrl)).toContain(`/notifications/${notificationId}/read`);
    expect(writeInit?.method).toBe('POST');
    const headers = new Headers(writeInit?.headers);
    expect(headers.get('X-CSRF-Token')).toBe('signed-csrf-token');
    expect(headers.get('X-Expected-User-ID')).toBe(student.id);
    expect(headers.get('X-Expected-Role')).toBe('STUDENT');
  });

  it('shows a safe load error and only retries after an explicit press', async () => {
    let pageRequests = 0;
    const fetcher = mockFetcher(async (input) => {
      const url = new URL(String(input));
      const path = url.pathname;
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (path.endsWith('/notifications')) {
        if (url.searchParams.get('page_size') === '1') {
          return jsonResponse({ items: [], page: 1, page_size: 1, total: 0 });
        }
        pageRequests += 1;
        if (pageRequests === 1)
          return jsonResponse({ error: { code: 'SERVICE_UNAVAILABLE' } }, 503);
        return jsonResponse(wirePage());
      }
      return jsonResponse({});
    });
    await renderInbox(fetcher);

    expect(await screen.findByText('Không thể tải thông báo')).toBeTruthy();
    expect(pageRequests).toBe(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Thử tải lại' }));
    expect(await screen.findByText('Một lịch tư vấn đã được tạo.')).toBeTruthy();
    expect(pageRequests).toBe(2);
  });

  it('allows an admin to mark a recipient-owned inbox notification as read', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(admin));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'csrf',
          user_id: admin.id,
          session_generation: admin.sessionGeneration,
        });
      if (path.includes('/notifications?')) return jsonResponse(wirePage());
      return jsonResponse({ id: notificationId, read_at: '2026-12-24T10:30:00Z' });
    });
    await renderInbox(fetcher);

    expect(await screen.findByText('Một lịch tư vấn đã được tạo.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Đánh dấu đã đọc' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    await waitFor(() =>
      expect(fetcher.mock.calls.some(([input]) => String(input).endsWith('/read'))).toBe(true),
    );
  });

  it('filters unread notifications and moves back when the last result is marked read', async () => {
    let last = 21;
    const requested: URL[] = [];
    const fetcher = mockFetcher(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (url.pathname.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'csrf',
          user_id: student.id,
          session_generation: student.sessionGeneration,
        });
      if (url.pathname.endsWith('/notifications') && init?.method !== 'POST') {
        requested.push(url);
        const page = Number(url.searchParams.get('page'));
        const unread = url.searchParams.get('unread_only') === 'true';
        return jsonResponse({
          ...wirePage(),
          page,
          page_size: Number(url.searchParams.get('page_size')),
          total: unread ? last : 21,
          items:
            page === 2 && unread
              ? [{ ...wirePage().items[0], id: `item-${last}` }]
              : wirePage().items,
        });
      }
      if (url.pathname.endsWith('/read')) {
        last = 20;
        return jsonResponse({ id: `item-21`, read_at: '2026-12-24T10:30:00Z' });
      }
      return jsonResponse({});
    });
    await renderInbox(fetcher);
    expect(await screen.findByText('Một lịch tư vấn đã được tạo.')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Chỉ xem thông báo chưa đọc' })).toBeTruthy();
    fireEvent(
      screen.getByRole('switch', { name: 'Chỉ xem thông báo chưa đọc' }),
      'valueChange',
      true,
    );
    await waitFor(() =>
      expect(requested.some((url) => url.searchParams.get('unread_only') === 'true')).toBe(true),
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Trang sau' }));
    await waitFor(() =>
      expect(requested.some((url) => url.searchParams.get('page') === '2')).toBe(true),
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    await waitFor(() =>
      expect(
        requested
          .filter((url) => url.searchParams.get('unread_only') === 'true')
          .at(-1)
          ?.searchParams.get('page'),
      ).toBe('1'),
    );
  });

  it('keeps the inbox usable through timezone failures and retries only context until the service zone loads', async () => {
    let contextRequests = 0;
    let listRequests = 0;
    const fetcher = mockFetcher(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (url.pathname.endsWith('/notifications')) {
        listRequests += 1;
        return jsonResponse({
          ...wirePage(),
          items: [
            {
              ...wirePage().items[0],
              event_type: 'APPOINTMENT_REMINDER_15M',
              appointment_id: '60000000-0000-4000-8000-000000000001',
              appointment_starts_at: '2026-12-24T11:00:00Z',
              appointment_status: 'UPCOMING',
              appointment_location: 'Phòng A',
            },
          ],
        });
      }
      if (url.pathname.endsWith('/booking-context')) {
        contextRequests += 1;
        if (contextRequests < 3)
          return jsonResponse({ error: { code: 'SERVICE_UNAVAILABLE' } }, 503);
        return jsonResponse({ timezone: 'America/Los_Angeles' });
      }
      return jsonResponse({});
    });
    await renderInbox(fetcher);
    expect(await screen.findByText('Một lịch tư vấn đã được tạo.')).toBeTruthy();
    expect(await screen.findByText(/UTC tạm thời/)).toBeTruthy();
    const initialListRequests = listRequests;
    await fireEvent.press(screen.getByRole('button', { name: 'Thử lại múi giờ' }));
    expect(await screen.findByText(/Không thể tải múi giờ/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Thử lại múi giờ' }));
    expect(screen.getAllByText(/America\/Los_Angeles/).length).toBeGreaterThan(0);
    expect(await screen.findByText(/Địa điểm: Phòng A/)).toBeTruthy();
    expect(listRequests).toBe(initialListRequests);
    expect(contextRequests).toBe(3);
  });

  it('uses the full unread total for the workspace badge and keeps the inbox link enabled', async () => {
    const fetcher = mockFetcher(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (url.pathname.endsWith('/notifications')) {
        const size = Number(url.searchParams.get('page_size'));
        return jsonResponse({ items: [], page: 1, page_size: size, total: 100 });
      }
      return jsonResponse({});
    });
    const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
    await render(
      <MobileSessionProvider api={api} intents={emptyIntentStore}>
        <WorkspaceScreen role="STUDENT" />
      </MobileSessionProvider>,
    );
    expect(await screen.findByText('99+')).toBeTruthy();
    expect(screen.getByLabelText('100 thông báo chưa đọc')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Thông báo của tôi' }));
    expect(mockPush).toHaveBeenCalledWith('/notifications');
    const unreadRequest = fetcher.mock.calls.find(([input]) =>
      String(input).includes('page=1&page_size=1&unread_only=true'),
    );
    expect(unreadRequest).toBeDefined();
  });

  it('cancels an in-flight private inbox read when the route unmounts', async () => {
    let requestSignal: AbortSignal | undefined;
    const fetcher = mockFetcher(async (input, init) => {
      if (String(input).endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (String(input).includes('/notifications?')) {
        requestSignal = init?.signal ?? undefined;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('request aborted')), {
            once: true,
          });
        });
      }
      return jsonResponse({});
    });
    const view = await renderInbox(fetcher);

    await waitFor(() => expect(requestSignal).toBeDefined());
    await view.unmount();

    expect(requestSignal?.aborted).toBe(true);
  });
});
