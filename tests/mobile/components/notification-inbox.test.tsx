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

function renderInbox(fetcher: MobileFetcher, onOpenAppointment?: (id: string) => void) {
  const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
  return render(
    <MobileSessionProvider api={api} intents={emptyIntentStore}>
      <NotificationInbox onOpenAppointment={onOpenAppointment} />
    </MobileSessionProvider>,
  );
}

describe('NotificationInbox', () => {
  it('loads safe summaries and marks one owned notification as read', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'signed-csrf-token',
          user_id: student.id,
          session_generation: student.sessionGeneration,
        });
      if (path.includes('/notifications?')) return jsonResponse(wirePage());
      return jsonResponse({ id: notificationId, read_at: '2026-12-24T10:30:00Z' });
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
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (path.includes('/notifications?')) {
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

  it('marks the admin own notification as read with CSRF and owner headers', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(admin));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'admin-csrf-token',
          user_id: admin.id,
          session_generation: admin.sessionGeneration,
        });
      if (path.includes('/notifications?')) return jsonResponse(wirePage());
      return jsonResponse({ id: notificationId, read_at: '2026-12-24T10:30:00Z' });
    });
    await renderInbox(fetcher);

    expect(await screen.findByText('Một lịch tư vấn đã được tạo.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    expect(await screen.findByText('Đã đọc')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Đánh dấu đã đọc' })).toBeNull();
    const writes = fetcher.mock.calls.filter(([input]) => String(input).endsWith('/read'));
    expect(writes).toHaveLength(1);
    const headers = new Headers(writes[0]![1]?.headers);
    expect(headers.get('X-CSRF-Token')).toBe('admin-csrf-token');
    expect(headers.get('X-Expected-User-ID')).toBe(admin.id);
    expect(headers.get('X-Expected-Role')).toBe('ADMIN');
  });

  it('keeps an admin notification unread when the API refuses its ownership', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(admin));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'admin-csrf-token',
          user_id: admin.id,
          session_generation: admin.sessionGeneration,
        });
      if (path.includes('/notifications?')) return jsonResponse(wirePage());
      return jsonResponse(
        { error: { code: 'NOT_FOUND', message: 'private server notification text' } },
        404,
      );
    });
    await renderInbox(fetcher);

    await fireEvent.press(await screen.findByRole('button', { name: 'Đánh dấu đã đọc' }));
    expect(
      await screen.findByText('Trạng thái thao tác chưa được cập nhật trong ứng dụng.'),
    ).toBeTruthy();
    expect(screen.getByText('Chưa đọc')).toBeTruthy();
    expect(screen.queryByText('Đã đọc')).toBeNull();
    expect(screen.queryByText('private server notification text')).toBeNull();
    expect(fetcher.mock.calls.filter(([input]) => String(input).endsWith('/read'))).toHaveLength(1);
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

it('opens the server appointment ID through the STUDENT integration callback', async () => {
  const target = '50000000-0000-4000-8000-000000000001';
  const open = jest.fn();
  const fetcher = mockFetcher(async (input) => {
    if (String(input).endsWith('/auth/me')) return jsonResponse(wireUser(student));
    const page = wirePage();
    return jsonResponse({
      ...page,
      items: page.items.map((item) => ({ ...item, appointment_id: target })),
    });
  });
  await renderInbox(fetcher, open);
  await fireEvent.press(await screen.findByRole('button', { name: 'Mở lịch hẹn' }));
  expect(open).toHaveBeenCalledWith(target);
});
