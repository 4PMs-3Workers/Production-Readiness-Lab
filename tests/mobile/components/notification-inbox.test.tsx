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

import NotificationDetail from '../../../src/mobile/app/notification-detail';
import { notificationTarget } from '../../../src/mobile/lib/api/notification-target';
import { useMobileSession } from '../../../src/mobile/lib/session/session-provider';

function TestStack({ onOpenAppointment }: { onOpenAppointment?: (id: string) => void }) {
  const { selectedNotice } = useMobileSession();
  return selectedNotice ? (
    <NotificationDetail />
  ) : (
    <NotificationInbox onOpenAppointment={onOpenAppointment} />
  );
}

let mockBlur: (() => void) | undefined;
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, canGoBack: () => true, back: jest.fn() }),
  useFocusEffect: (callback: () => void | (() => void)) =>
    jest.requireActual<typeof import('react')>('react').useEffect(() => {
      const cleanup = callback();
      mockBlur = cleanup || undefined;
      return cleanup;
    }, [callback]),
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
        appointment_id: '60000000-0000-4000-8000-000000000001',
        appointment_starts_at: null,
        appointment_status: null,
      },
    ],
    page: 1,
    page_size: 20,
    total: 1,
  };
}

function adminPage(readAt: string | null = null) {
  const page = wirePage(readAt);
  return {
    ...page,
    items: [
      {
        ...page.items[0],
        event_type: 'SUPPORT_SUBMITTED',
        summary: 'Có đề nghị hỗ trợ mới',
        appointment_id: null,
        support_request_id: notificationId,
      },
    ],
  };
}
function mockFetcher(implementation: MobileFetcher) {
  return jest.fn<Promise<Response>, Parameters<MobileFetcher>>(implementation);
}

function renderInbox(fetcher: MobileFetcher, onOpenAppointment?: (id: string) => void) {
  const api = new MobileApiClient(environment, new FetchCookieTransport(fetcher));
  return render(
    <MobileSessionProvider api={api} intents={emptyIntentStore}>
      <TestStack onOpenAppointment={onOpenAppointment} />
    </MobileSessionProvider>,
  );
}

describe('NotificationInbox', () => {
  it.each([
    ['STUDENT', 'APPOINTMENT_CREATED', '/appointments/', 'Xem lịch hẹn'],
    ['STAFF', 'APPOINTMENT_CANCELLED', '/staff/me/appointments/', 'Xem lịch hẹn'],
    ['STUDENT', 'CHANGE_PROPOSAL_ACCEPTED', '/appointments/', 'Xem lịch sử đề xuất'],
    ['STAFF', 'CHANGE_PROPOSAL_REPLACED', '/staff/me/appointments/', 'Xem lịch sử đề xuất'],
    ['ADMIN', 'SUPPORT_RESUBMITTED', '/admin/support-requests/', 'Xem đề nghị tiếp nhận'],
    ['STUDENT', 'SUPPORT_CLOSED', '/support-requests/', 'Xem đề nghị hỗ trợ'],
  ] as const)('opens %s %s using fresh authorized data', async (role, event, prefix, label) => {
    const support = event.startsWith('SUPPORT_');
    let zoneAvailable = false;
    const actor = { ...student, role };
    const fetcher = mockFetcher(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(actor));
      if (path.endsWith('/notifications'))
        return jsonResponse({
          ...wirePage(),
          items: [
            {
              ...wirePage().items[0],
              event_type: event,
              appointment_id: support ? null : notificationId,
              support_request_id: support ? notificationId : null,
            },
          ],
        });
      if (
        zoneAvailable &&
        path.endsWith(role === 'STAFF' ? '/staff/me/context' : '/booking-context')
      )
        return jsonResponse({ timezone: 'Asia/Ho_Chi_Minh' });
      if (path.includes(prefix)) {
        const headers = new Headers(init?.headers);
        expect(headers.get('X-Expected-Role')).toBe(role);
        expect(headers.get('X-Expected-User-ID')).toBe(actor.id);
        if (path.endsWith('/change-proposals'))
          return jsonResponse({
            page: 1,
            page_size: 20,
            total: 1,
            items: [
              {
                id: 'proposal',
                appointment_id: notificationId,
                status: 'EXPIRED',
                proposed_starts_at: '2026-12-25T10:00:00Z',
              },
            ],
          });
        if (path.endsWith(prefix + notificationId))
          return jsonResponse(
            support
              ? {
                  id: notificationId,
                  title: 'Đề nghị hiện tại',
                  description: 'Nội dung',
                  state: 'CLOSED',
                }
              : {
                  id: notificationId,
                  purpose_name: 'Tư vấn hiện tại',
                  status: 'COMPLETED',
                  starts_at: '2026-12-25T10:00:00Z',
                },
          );
      }
      return jsonResponse({}, 503);
    });
    await renderInbox(fetcher);
    await fireEvent.press(await screen.findByRole('button', { name: label }));
    expect(mockPush).toHaveBeenCalledWith('/notification-detail');
    expect(await screen.findByText(support ? 'Đề nghị hiện tại' : 'Tư vấn hiện tại')).toBeTruthy();
    if (!support) {
      expect(await screen.findByText('Chưa tải được thời gian. Vui lòng thử lại.')).toBeTruthy();
      expect(screen.queryByText(/10:00:00/)).toBeNull();
      zoneAvailable = true;
      await fireEvent.press(screen.getByRole('button', { name: 'Tải lại thời gian' }));
      expect((await screen.findAllByText(/17:00:00/)).length).toBeGreaterThan(0);
      expect(screen.queryByText(/Asia\/Ho_Chi_Minh|UTC tạm thời/)).toBeNull();
      expect(screen.queryByText('Chưa tải được thời gian. Vui lòng thử lại.')).toBeNull();
    }
    if (event.startsWith('CHANGE_')) expect(await screen.findByText('Đã hết hạn')).toBeTruthy();
    if (role === 'ADMIN')
      expect(fetcher.mock.calls.some(([url]) => String(url).includes('/appointments'))).toBe(false);
  });
  it.each([403, 404])('removes a revoked link and private reminder after %i', async (status) => {
    const fetcher = mockFetcher(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (path.endsWith('/notifications'))
        return jsonResponse({
          ...wirePage(),
          items: [
            {
              ...wirePage().items[0],
              event_type: 'APPOINTMENT_REMINDER_15M',
              appointment_starts_at: '2026-12-25T10:00:00Z',
              appointment_location: 'Phòng riêng',
            },
          ],
        });
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'private payload' } }, status);
    });
    await renderInbox(fetcher);
    expect(await screen.findByText(/Phòng riêng/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Xem lịch hẹn'));
    expect(await screen.findByText('Không thể xem chi tiết này.')).toBeTruthy();
    expect(screen.queryByText(/private payload/)).toBeNull();
    await fireEvent.press(screen.getByText('Quay lại hộp thư'));
    expect(await screen.findByText('Bạn có một thông báo mới')).toBeTruthy();
    expect(screen.queryByText(/Phòng riêng|Xem lịch hẹn|Một lịch tư vấn/)).toBeNull();
  });
  it('rejects unknown events, missing or unsafe IDs and cross-role links', () => {
    const base = {
      id: notificationId,
      appointmentId: notificationId,
      eventType: 'APPOINTMENT_CREATED',
      supportRequestId: null,
    };
    expect(notificationTarget('ADMIN', base)).toBeNull();
    expect(
      notificationTarget('STAFF', {
        ...base,
        appointmentId: null,
        supportRequestId: notificationId,
        eventType: 'SUPPORT_SUBMITTED',
      }),
    ).toBeNull();
    expect(notificationTarget('STUDENT', { ...base, eventType: 'UNKNOWN' })).toBeNull();
    for (const appointmentId of [null, '../admin', 'https://example.invalid'])
      expect(notificationTarget('STUDENT', { ...base, appointmentId })).toBeNull();
  });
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
      if (!path.endsWith('/read')) return jsonResponse({ timezone: 'UTC' });
      readAt = '2026-12-24T10:30:00Z';
      return jsonResponse({ id: notificationId, read_at: readAt });
    });
    await renderInbox(fetcher);

    expect(await screen.findByText('Một lịch tư vấn đã được tạo.')).toBeTruthy();
    expect(screen.getByText('Thông báo của tôi')).toBeTruthy();
    expect(screen.queryByText('Tóm tắt an toàn từ máy chủ.')).toBeNull();
    expect(screen.queryByText(/Giờ hiển thị theo múi giờ/)).toBeNull();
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

  it('marks the admin own notification as read with CSRF and owner headers', async () => {
    let readAt: string | null = null;
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(admin));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'admin-csrf-token',
          user_id: admin.id,
          session_generation: admin.sessionGeneration,
        });
      if (path.includes('/notifications?')) return jsonResponse(adminPage(readAt));
      if (path.endsWith('/read')) readAt = '2026-12-24T10:30:00Z';
      return jsonResponse({ id: notificationId, read_at: '2026-12-24T10:30:00Z' });
    });
    await renderInbox(fetcher);

    expect(await screen.findByText('Có đề nghị hỗ trợ mới')).toBeTruthy();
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

  it('releases the read action if the request fails while the inbox is blurred', async () => {
    const fetcher = mockFetcher(async (input) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return jsonResponse(wireUser(student));
      if (path.endsWith('/auth/csrf'))
        return jsonResponse({
          csrf_token: 'csrf',
          user_id: student.id,
          session_generation: student.sessionGeneration,
        });
      if (path.includes('/notifications?')) return jsonResponse(wirePage());
      if (path.endsWith('/read')) {
        mockBlur?.();
        return jsonResponse({}, 503);
      }
      return jsonResponse({ timezone: 'UTC' });
    });
    await renderInbox(fetcher);
    await fireEvent.press(await screen.findByRole('button', { name: 'Đánh dấu đã đọc' }));
    await waitFor(() => expect(screen.getByLabelText('Chỉ xem thông báo chưa đọc')).toBeEnabled());
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/read'))).toBe(true);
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
      if (path.includes('/notifications?')) return jsonResponse(adminPage());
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
    expect(await screen.findByText('Chưa tải được thời gian. Vui lòng thử lại.')).toBeTruthy();
    expect(screen.queryByText(/Tạo lúc/)).toBeNull();
    expect(screen.queryByText(/Lịch hiện tại:/)).toBeNull();
    const initialListRequests = listRequests;
    await fireEvent.press(screen.getByRole('button', { name: 'Tải lại thời gian' }));
    await waitFor(() => expect(contextRequests).toBe(2));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Tải lại thời gian' })).toBeEnabled(),
    );
    expect(screen.getByText('Chưa tải được thời gian. Vui lòng thử lại.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Tải lại thời gian' }));
    expect(await screen.findByText(/Tạo lúc.*02:20:30/)).toBeTruthy();
    expect(await screen.findByText(/Lịch hiện tại:.*03:00:00/)).toBeTruthy();
    expect(screen.queryByText(/America\/Los_Angeles|UTC tạm thời/)).toBeNull();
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
