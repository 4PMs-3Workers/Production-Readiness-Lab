import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { NotificationBellLink } from '@/features/notifications/notification-bell-link';
import {
  NotificationRefreshProvider,
  useNotificationRefresh,
} from '@/features/notifications/notification-refresh';

function RefreshButton() {
  const { refresh } = useNotificationRefresh();
  return <button onClick={refresh}>Refresh</button>;
}

const api = vi.hoisted(() => ({
  pathname: '/home',
  session: { status: 'authenticated', user: { id: 'a', role: 'STUDENT' } },
  revision: 1,
  services: { notificationPage: vi.fn() },
}));

vi.mock('next/navigation', () => ({ usePathname: () => api.pathname }));
vi.mock('@/features/api/api-provider', () => ({ useApi: () => api }));

describe('NotificationBell', () => {
  beforeEach(() => {
    api.pathname = '/home';
    api.session = { status: 'authenticated', user: { id: 'a', role: 'STUDENT' } };
    api.revision = 1;
    api.services.notificationPage.mockReset();
  });

  it('refreshes a participant badge without overlapping reads and stops on logout', async () => {
    vi.useFakeTimers();
    try {
      let finish!: (value: { total: number }) => void;
      api.services.notificationPage
        .mockResolvedValueOnce({ total: 0 })
        .mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      const view = render(<NotificationBell />);
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole('link', { name: 'Thông báo, 0 chưa đọc' })).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(90_000));
      expect(api.services.notificationPage).toHaveBeenCalledTimes(2);
      await act(async () => finish({ total: 1 }));
      expect(screen.getByRole('link', { name: 'Thông báo, 1 chưa đọc' })).toBeVisible();
      api.session.status = 'anonymous';
      view.rerender(<NotificationBell />);
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(api.services.notificationPage).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('link')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the personal ADMIN unread total and drops a late response on role change', async () => {
    api.session = { status: 'authenticated', user: { id: 'admin', role: 'ADMIN' } };
    api.pathname = '/admin/support-requests';
    let finish!: (page: { total: number }) => void;
    api.services.notificationPage
      .mockResolvedValueOnce({ total: 104 })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce({ total: 1 });
    const view = render(<NotificationBell />);
    const link = await screen.findByRole('link', { name: 'Thông báo, 104 chưa đọc' });
    expect(link).toHaveAttribute('href', '/admin/notifications');
    expect(link).toHaveTextContent('99+');
    expect(api.services.notificationPage).toHaveBeenCalledWith(
      { page: 1, pageSize: 1, unreadOnly: true },
      expect.objectContaining({ expectedUserId: 'admin', expectedRole: 'ADMIN' }),
    );
    api.pathname = '/admin/notifications';
    view.rerender(<NotificationBell />);
    api.session = { status: 'authenticated', user: { id: 'b', role: 'STAFF' } };
    view.rerender(<NotificationBell />);
    await screen.findByRole('link', { name: 'Thông báo, 1 chưa đọc' });
    await act(async () => finish({ total: 40 }));
    expect(screen.getByRole('link', { name: 'Thông báo, 1 chưa đọc' })).toHaveAttribute(
      'href',
      '/staff/notifications',
    );
  });

  it('exposes the bell view for another inbox without coupling it to the personal API', () => {
    api.session.status = 'anonymous';
    const view = render(<NotificationBellLink href="/another-inbox" count="error" isCurrent />);
    const link = screen.getByRole('link', { name: 'Thông báo, không tải được số chưa đọc' });
    expect(link).toHaveAttribute('href', '/another-inbox');
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(link).toHaveTextContent('?');

    view.rerender(<NotificationBellLink href="/another-inbox" count={100} />);
    expect(screen.getByRole('link', { name: 'Thông báo, 100 chưa đọc' })).toHaveTextContent('99+');
    expect(link).not.toHaveAttribute('aria-current');
    expect(api.services.notificationPage).not.toHaveBeenCalled();
  });

  it.each([
    [0, ''],
    [1, '1'],
    [99, '99'],
    [100, '99+'],
  ])('renders total %s independently of page length', async (total, badge) => {
    api.services.notificationPage.mockResolvedValue({ items: [], total });
    render(<NotificationBell />);
    const link = await screen.findByRole('link', {
      name: `Thông báo, ${total} chưa đọc`,
    });
    expect(link).toHaveAttribute('href', '/notifications');
    expect(link).toHaveTextContent(badge);
    if (!badge) expect(link.textContent).toBe('');
    expect(api.services.notificationPage).toHaveBeenCalledWith(
      { page: 1, pageSize: 1, unreadOnly: true },
      { expectedUserId: 'a', expectedRole: 'STUDENT', signal: expect.any(AbortSignal) },
    );
  });

  it('keeps the inbox accessible after a failed navigation refresh', async () => {
    api.services.notificationPage
      .mockResolvedValueOnce({ total: 7 })
      .mockRejectedValueOnce(new Error('offline'));
    const view = render(<NotificationBell />);
    await screen.findByRole('link', { name: 'Thông báo, 7 chưa đọc' });
    api.pathname = '/notifications';
    view.rerender(<NotificationBell />);
    const link = await screen.findByRole('link', { name: 'Thông báo, không tải được số chưa đọc' });
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(link).toHaveAttribute('href', '/notifications');
  });

  it('refreshes once per explicit invalidation and recovers to a confirmed zero', async () => {
    api.services.notificationPage
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ total: 0 });
    render(
      <NotificationRefreshProvider>
        <NotificationBell />
        <RefreshButton />
      </NotificationRefreshProvider>,
    );
    const failed = await screen.findByRole('link', {
      name: 'Thông báo, không tải được số chưa đọc',
    });
    expect(failed).toHaveTextContent('?');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByRole('link', { name: 'Thông báo, 0 chưa đọc' });
    expect(api.services.notificationPage).toHaveBeenCalledTimes(2);
  });

  it('ignores an old recipient response and removes the bell on logout', async () => {
    let resolveOld!: (result: { total: number }) => void;
    api.services.notificationPage
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
      )
      .mockResolvedValueOnce({ total: 2 });
    const view = render(<NotificationBell />);
    const signal = api.services.notificationPage.mock.calls[0][1].signal;
    api.session = { status: 'authenticated', user: { id: 'b', role: 'STAFF' } };
    api.pathname = '/staff/appointments';
    api.revision += 1;
    view.rerender(<NotificationBell />);
    expect(signal.aborted).toBe(true);
    const link = await screen.findByRole('link', { name: 'Thông báo, 2 chưa đọc' });
    expect(link).toHaveAttribute('href', '/staff/notifications');
    await act(async () => resolveOld({ total: 57 }));
    expect(screen.queryByText('57')).not.toBeInTheDocument();
    api.session.status = 'anonymous';
    view.rerender(<NotificationBell />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
