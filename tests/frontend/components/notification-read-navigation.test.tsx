import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AppointmentsLayout from '@/app/appointments/layout';
import NotificationsLayout from '@/app/notifications/layout';
import StaffLayout from '@/app/staff/layout';
import { ApiProvider } from '@/features/api/api-provider';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { NotificationInbox } from '@/features/notifications/notification-inbox';
import { ApiServices } from '@/services/api/client';

const navigation = vi.hoisted(() => ({
  pathname: '/staff/notifications',
  router: { replace: vi.fn() },
  search: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => navigation.router,
  useSearchParams: () => navigation.search,
}));
vi.mock('@/lib/application-mode', () => ({ APPLICATION_MODE: 'api', isMockMode: () => false }));

function renderPortal({
  role = 'STAFF',
  useRouteLayouts = false,
}: { role?: 'STUDENT' | 'STAFF'; useRouteLayouts?: boolean } = {}) {
  const owner = '10000000-0000-4000-8000-000000000001';
  const readAt = '2026-12-11T08:00:00Z';
  const prefix = role === 'STAFF' ? '/staff' : '';
  const destination = role === 'STAFF' ? 'Lịch được giao' : 'Lịch đã đặt';
  navigation.pathname = `${prefix}/notifications`;
  let cookieUser: { id: string; role: 'STUDENT' | 'STAFF'; generation: string } = {
    id: owner,
    role,
    generation: 'a'.repeat(43),
  };
  let persistedReadAt: string | null = null;
  let finishRead: (() => void) | undefined;
  const countSnapshots: number[] = [];
  const fetcher = vi.fn<typeof fetch>(async (path, init) => {
    const url = new URL(String(path), 'http://localhost');
    if (url.pathname.endsWith('/auth/me'))
      return Response.json({
        id: cookieUser.id,
        name: 'Test recipient',
        email: 'recipient@example.invalid',
        role: cookieUser.role,
        session_generation: cookieUser.generation,
      });
    if (url.pathname.endsWith('/staff/me/context') || url.pathname.endsWith('/booking-context'))
      return Response.json({ timezone: 'Asia/Ho_Chi_Minh', business_date: '2026-12-11' });
    if (url.pathname.endsWith('/auth/csrf'))
      return Response.json({ csrf_token: 'signed-token', user_id: owner });
    if (url.pathname.endsWith('/notifications/notification-a/read')) {
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('X-Expected-User-ID')).toBe(owner);
      expect(new Headers(init?.headers).get('X-Expected-Role')).toBe(role);
      return new Promise<Response>((resolve) => {
        finishRead = () => {
          persistedReadAt = readAt;
          resolve(Response.json({ id: 'notification-a', read_at: persistedReadAt }));
        };
      });
    }
    if (url.pathname.endsWith('/notifications')) {
      const unreadOnly = url.searchParams.get('unread_only') === 'true';
      const pageSize = Number(url.searchParams.get('page_size'));
      const total = cookieUser.id !== owner ? 7 : unreadOnly && persistedReadAt ? 0 : 1;
      if (pageSize === 1) countSnapshots.push(total);
      return Response.json({
        page: 1,
        page_size: pageSize,
        total,
        items: total
          ? [
              {
                id: 'notification-a',
                event_type: 'APPOINTMENT_CREATED',
                summary: 'Notification to mark read',
                created_at: '2026-12-11T07:00:00Z',
                read_at: persistedReadAt,
                appointment_id: null,
                appointment_starts_at: null,
                appointment_status: null,
              },
            ]
          : [],
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const services = new ApiServices(fetcher);
  const pageRequests = vi.spyOn(services, 'notificationPage');
  const readRequests = vi.spyOn(services, 'markNotificationRead');
  function Portal({ inbox }: { inbox: boolean }) {
    const child = inbox ? <NotificationInbox /> : <h1>{destination}</h1>;
    if (useRouteLayouts) {
      const Layout =
        role === 'STAFF' ? StaffLayout : inbox ? NotificationsLayout : AppointmentsLayout;
      return (
        <ApiProvider services={services}>
          <Layout>{child}</Layout>
        </ApiProvider>
      );
    }
    return (
      <ApiProvider services={services}>
        <NotificationBell />
        {child}
      </ApiProvider>
    );
  }
  const view = render(<Portal inbox />);
  return {
    countSnapshots,
    destination,
    services,
    persistedReadAt: () => persistedReadAt,
    startRead: async () => {
      await screen.findByRole('link', { name: 'Thông báo, 1 chưa đọc' });
      fireEvent.click(await screen.findByRole('button', { name: 'Đánh dấu đã đọc' }));
      await waitFor(() => expect(finishRead).toBeTypeOf('function'));
    },
    navigate: async () => {
      navigation.pathname = `${prefix}/appointments`;
      view.rerender(<Portal inbox={false} />);
      await waitFor(() => expect(countSnapshots).toEqual([1, 1]));
      await act(async () => {
        await Promise.all(pageRequests.mock.results.map((result) => result.value));
      });
    },
    changeSession: (change: Partial<typeof cookieUser>) => {
      cookieUser = { ...cookieUser, ...change };
      fireEvent.focus(window);
    },
    finishRead: async (cancelled = false) => {
      await act(async () => {
        finishRead!();
        const result = expect(readRequests.mock.results[0].value);
        if (cancelled) await result.rejects.toHaveProperty('name', 'AbortError');
        else await result.resolves.toEqual({ id: 'notification-a', readAt });
      });
      expect(persistedReadAt).toBe(readAt);
    },
  };
}

it.each(['STUDENT', 'STAFF'] as const)(
  'refreshes the %s bell after a confirmed read on another route',
  async (role) => {
    const portal = renderPortal({ role, useRouteLayouts: true });
    await portal.startRead();
    await portal.navigate();
    expect(screen.getByRole('heading', { name: portal.destination })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Đánh dấu đã đọc' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Thông báo, 1 chưa đọc' })).toBeVisible();
    expect(portal.persistedReadAt()).toBeNull();

    await portal.finishRead();
    expect(await screen.findByRole('link', { name: 'Thông báo, 0 chưa đọc' })).toBeVisible();
    expect(portal.countSnapshots).toEqual([1, 1, 0]);
  },
);

it.each([
  ['account', { id: '10000000-0000-4000-8000-000000000002' }, 7],
  ['role', { role: 'STUDENT' }, 1],
  ['session generation', { generation: 'b'.repeat(43) }, 1],
] as const)(
  'does not invalidate another %s after an old read response arrives',
  async (_, change, count) => {
    const portal = renderPortal();
    await portal.startRead();
    await portal.navigate();
    portal.changeSession(change);
    await screen.findByRole('link', { name: `Thông báo, ${count} chưa đọc` });
    await waitFor(() => expect(portal.countSnapshots).toHaveLength(3));

    await portal.finishRead(true);

    expect(portal.countSnapshots).toHaveLength(3);
    expect(screen.getByRole('link', { name: `Thông báo, ${count} chưa đọc` })).toBeVisible();
    expect(screen.queryByText('Notification to mark read')).not.toBeInTheDocument();
  },
);

it('does not restore the bell after the session expires during a pending read', async () => {
  const portal = renderPortal();
  await portal.startRead();
  await portal.navigate();
  act(() => portal.services.invalidateSession());
  expect(screen.queryByRole('link', { name: /Thông báo/ })).not.toBeInTheDocument();

  await portal.finishRead(true);

  expect(portal.countSnapshots).toEqual([1, 1]);
  expect(screen.queryByRole('link', { name: /Thông báo/ })).not.toBeInTheDocument();
});
