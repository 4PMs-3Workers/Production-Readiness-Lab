import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiProvider } from '@/features/api/api-provider';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { NotificationInbox } from '@/features/notifications/notification-inbox';
import { NotificationRefreshProvider } from '@/features/notifications/notification-refresh';
import { ApiServices } from '@/services/api/client';

const navigation = vi.hoisted(() => ({ pathname: '/staff/notifications' }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));

beforeEach(() => {
  navigation.pathname = '/staff/notifications';
});

function renderPortal() {
  const owner = '10000000-0000-4000-8000-000000000001';
  const readAt = '2026-12-11T08:00:00Z';
  let cookieUser = { id: owner, role: 'STAFF', generation: 'a'.repeat(43) };
  let persistedReadAt: string | null = null;
  let finishRead: (() => void) | undefined;
  const countSnapshots: number[] = [];
  const fetcher = vi.fn<typeof fetch>(async (path, init) => {
    const url = new URL(String(path), 'http://localhost');
    if (url.pathname.endsWith('/auth/me'))
      return Response.json({
        id: cookieUser.id,
        name: 'Review staff',
        email: 'review-staff@example.invalid',
        role: cookieUser.role,
        session_generation: cookieUser.generation,
      });
    if (url.pathname.endsWith('/staff/me/context'))
      return Response.json({ timezone: 'Asia/Ho_Chi_Minh', business_date: '2026-12-11' });
    if (url.pathname.endsWith('/auth/csrf'))
      return Response.json({ csrf_token: 'signed-token', user_id: owner });
    if (url.pathname.endsWith('/notifications/notification-a/read')) {
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('X-Expected-User-ID')).toBe(owner);
      expect(new Headers(init?.headers).get('X-Expected-Role')).toBe('STAFF');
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
    return (
      <ApiProvider services={services}>
        <NotificationRefreshProvider>
          <NotificationBell />
          {inbox ? <NotificationInbox /> : <h1>Lịch được giao</h1>}
        </NotificationRefreshProvider>
      </ApiProvider>
    );
  }
  const view = render(<Portal inbox />);
  return {
    countSnapshots,
    services,
    persistedReadAt: () => persistedReadAt,
    startRead: async () => {
      await screen.findByRole('link', { name: 'Thông báo, 1 chưa đọc' });
      fireEvent.click(await screen.findByRole('button', { name: 'Đánh dấu đã đọc' }));
      await waitFor(() => expect(finishRead).toBeTypeOf('function'));
    },
    navigate: async () => {
      // The shared provider and bell survive while the inbox unmounts.
      navigation.pathname = '/staff/appointments';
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

it('refreshes the persistent STAFF bell after a confirmed read finishes on another route', async () => {
  const portal = renderPortal();
  await portal.startRead();
  await portal.navigate();
  expect(screen.getByRole('heading', { name: 'Lịch được giao' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Đánh dấu đã đọc' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Thông báo, 1 chưa đọc' })).toBeVisible();
  expect(portal.persistedReadAt()).toBeNull();

  await portal.finishRead();
  expect(await screen.findByRole('link', { name: 'Thông báo, 0 chưa đọc' })).toBeVisible();
  expect(portal.countSnapshots).toEqual([1, 1, 0]);
});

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
