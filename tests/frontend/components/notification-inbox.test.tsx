import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationInbox } from '@/features/notifications/notification-inbox';
import { ApiError } from '@/services/api/errors';
import type { NotificationPage } from '@/services/notification-contracts';

const mockedApi = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/features/api/api-provider', () => ({ useApi: () => mockedApi.value }));

const page: NotificationPage = {
  items: [
    {
      id: 'notification-a',
      eventType: 'APPOINTMENT_CREATED',
      summary: 'Lịch hẹn đã được tạo',
      createdAt: '2026-10-22T03:00:00Z',
      readAt: null,
      appointmentId: 'appointment-a',
      appointmentStartsAt: '2026-10-23T03:00:00Z',
      appointmentStatus: 'UPCOMING',
    },
  ],
  page: 1,
  pageSize: 20,
  total: 1,
};

describe('NotificationInbox', () => {
  let services: {
    notificationPage: ReturnType<typeof vi.fn>;
    markNotificationRead: ReturnType<typeof vi.fn>;
    sessionSignal: AbortSignal;
    context: ReturnType<typeof vi.fn>;
    staffContext: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    services = {
      notificationPage: vi.fn().mockResolvedValue(page),
      markNotificationRead: vi.fn().mockResolvedValue({
        id: 'notification-a',
        readAt: '2026-10-22T03:04:05Z',
      }),
      sessionSignal: new AbortController().signal,
      context: vi.fn().mockResolvedValue({
        timezone: 'Asia/Ho_Chi_Minh',
        businessDate: '2026-10-22',
        minBookingDate: '2026-10-23',
        maxBookingDate: '2026-11-22',
        serviceWeekdays: [1, 2, 3, 4, 5, 6, 7],
        configurationRevision: '2026-10-22T09:08:07.123456Z',
      }),
      staffContext: vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
    };
    mockedApi.value = {
      services,
      session: {
        status: 'authenticated',
        user: { id: 'student-a', role: 'STUDENT' },
      },
    };
  });

  it('renders a reminder in the confirmed zone with the current room as plain text', async () => {
    services.notificationPage.mockResolvedValue({
      ...page,
      items: [
        {
          ...page.items[0],
          eventType: 'APPOINTMENT_REMINDER_15M',
          summary: 'Nhắc lịch hẹn trước 15 phút',
          createdAt: '2026-10-22T16:45:30Z',
          appointmentStartsAt: '2026-10-22T17:00:30Z',
          appointmentLocation: 'Phòng <B>',
        },
      ],
    });
    render(<NotificationInbox />);
    expect(await screen.findByText('Nhắc lịch hẹn trước 15 phút')).toBeVisible();
    expect(await screen.findByText('Giờ hẹn hiện tại: 00:00:30 23 thg 10, 2026')).toBeVisible();
    expect(screen.getByText('Địa điểm: Phòng <B>')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Xem lịch hẹn' })).toHaveAttribute(
      'href',
      '/appointments/appointment-a',
    );
  });

  it('preserves the current inbox filter when focus rechecks the same session', async () => {
    const user = { id: 'student-a', role: 'STUDENT' };
    const view = render(<NotificationInbox />);
    await screen.findByText('Lịch hẹn đã được tạo');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' }));
    await screen.findByText('Lịch hẹn đã được tạo');

    mockedApi.value = { services, session: { status: 'authenticated', user, verifying: true } };
    view.rerender(<NotificationInbox />);
    mockedApi.value = { services, session: { status: 'authenticated', user } };
    view.rerender(<NotificationInbox />);

    expect(screen.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' })).toBeChecked();
    expect(services.notificationPage).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['UTC', '17:00:30 22 thg 10, 2026', '17:45:45 22 thg 10, 2026'],
    ['Asia/Ho_Chi_Minh', '00:00:30 23 thg 10, 2026', '00:45:45 23 thg 10, 2026'],
  ])(
    'keeps creation and appointment seconds at day boundaries in %s',
    async (timezone, created, appointment) => {
      services.context.mockResolvedValue({
        timezone,
        businessDate: '2026-10-22',
        minBookingDate: '2026-10-23',
        maxBookingDate: '2026-11-22',
        serviceWeekdays: [1, 2, 3, 4, 5, 6, 7],
        configurationRevision: '2026-10-22T09:08:07.123456Z',
      });
      services.notificationPage.mockResolvedValue({
        ...page,
        items: [
          {
            ...page.items[0],
            createdAt: '2026-10-22T17:00:30Z',
            appointmentStartsAt: '2026-10-22T17:45:45Z',
          },
        ],
      });
      render(<NotificationInbox />);
      await screen.findByText(`Múi giờ dịch vụ đã xác nhận: ${timezone}.`);
      expect(await screen.findByText(created, { selector: 'time' })).toHaveAttribute(
        'dateTime',
        '2026-10-22T17:00:30Z',
      );
      expect(screen.getByText(`Lịch hẹn: ${appointment}`)).toBeVisible();
      expect(screen.getByRole('link', { name: 'Xem lịch hẹn' })).toHaveAttribute(
        'href',
        '/appointments/appointment-a',
      );
    },
  );

  it('shows the notification, authorized appointment link, and persists read state', async () => {
    services.notificationPage.mockResolvedValueOnce(page).mockResolvedValue({
      ...page,
      items: [{ ...page.items[0], readAt: '2026-10-22T03:04:05Z' }],
    });
    render(<NotificationInbox />);

    expect(await screen.findByText('Lịch hẹn đã được tạo')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Xem lịch hẹn' }).getAttribute('href')).toBe(
      '/appointments/appointment-a',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));

    await waitFor(() =>
      expect(services.markNotificationRead).toHaveBeenCalledWith('notification-a', {
        expectedUserId: 'student-a',
        expectedRole: 'STUDENT',
        signal: services.sessionSignal,
      }),
    );
    expect(await screen.findByText('Đã đọc')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Đánh dấu đã đọc' })).toBeNull();
  });

  it('provides an empty-state message and unread filter', async () => {
    services.notificationPage.mockResolvedValue({ ...page, items: [], total: 0 });
    render(<NotificationInbox />);

    expect(await screen.findByText('Bạn chưa có thông báo nào.')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' }));
    await waitFor(() =>
      expect(services.notificationPage).toHaveBeenLastCalledWith(
        { page: 1, pageSize: 20, unreadOnly: true },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
  });

  it('keeps API failures visible with a manual retry action', async () => {
    services.notificationPage.mockRejectedValue(new Error('unavailable'));
    render(<NotificationInbox />);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Thử tải lại' })).toBeTruthy();
  });

  it('retries a failed inbox request without substituting demo content', async () => {
    services.notificationPage.mockRejectedValueOnce(new Error('network')).mockResolvedValue(page);
    render(<NotificationInbox />);

    fireEvent.click(await screen.findByRole('button', { name: 'Thử tải lại' }));

    expect(await screen.findByText('Lịch hẹn đã được tạo')).toBeTruthy();
    expect(services.notificationPage).toHaveBeenCalledTimes(2);
  });

  it('loads the next page and shows only its items', async () => {
    services.notificationPage.mockResolvedValueOnce({ ...page, total: 21 }).mockResolvedValueOnce({
      ...page,
      page: 2,
      total: 21,
      items: [{ ...page.items[0], id: 'notification-b', summary: 'Thông báo trang hai' }],
    });
    render(<NotificationInbox />);

    fireEvent.click(await screen.findByRole('button', { name: 'Trang sau' }));

    expect(await screen.findByText('Thông báo trang hai')).toBeTruthy();
    expect(screen.queryByText('Lịch hẹn đã được tạo')).toBeNull();
  });

  it('ignores an old account response after the authenticated user changes', async () => {
    let resolveOld!: (value: NotificationPage) => void;
    let resolveNew!: (value: NotificationPage) => void;
    services.notificationPage
      .mockImplementationOnce(
        () => new Promise<NotificationPage>((resolve) => (resolveOld = resolve)),
      )
      .mockImplementationOnce(
        () => new Promise<NotificationPage>((resolve) => (resolveNew = resolve)),
      );
    const view = render(<NotificationInbox />);
    mockedApi.value = {
      services,
      session: { status: 'authenticated', user: { id: 'student-b', role: 'STUDENT' } },
    };
    view.rerender(<NotificationInbox />);
    await waitFor(() => expect(services.notificationPage).toHaveBeenCalledTimes(2));

    await act(async () => {
      resolveNew({
        ...page,
        items: [{ ...page.items[0], id: 'notification-b', summary: 'Thông báo của B' }],
      });
      resolveOld(page);
    });

    expect(await screen.findByText('Thông báo của B')).toBeTruthy();
    expect(screen.queryByText('Lịch hẹn đã được tạo')).toBeNull();
  });

  it('clears an uncertain read warning after reloading confirmed state', async () => {
    services.markNotificationRead.mockRejectedValue(new Error('connection dropped'));
    services.notificationPage.mockResolvedValueOnce(page).mockResolvedValueOnce({
      ...page,
      items: [{ ...page.items[0], readAt: '2026-10-22T03:04:05Z' }],
    });
    render(<NotificationInbox />);

    fireEvent.click(await screen.findByRole('button', { name: 'Đánh dấu đã đọc' }));
    expect(await screen.findByText(/Chưa thể xác nhận trạng thái đã đọc/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại trạng thái' }));

    expect(await screen.findByText('Đã đọc')).toBeTruthy();
    expect(screen.queryByText(/Chưa thể xác nhận trạng thái đã đọc/)).toBeNull();
  });

  it('reconciles a successful read when an older refresh finishes before the write', async () => {
    let finishRead!: (value: { id: string; readAt: string }) => void;
    services.markNotificationRead.mockImplementation(
      () => new Promise((resolve) => (finishRead = resolve)),
    );
    services.notificationPage
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce({
        ...page,
        items: [{ ...page.items[0], readAt: '2026-10-22T03:04:05Z' }],
      });
    render(<NotificationInbox />);
    await screen.findByText('Lịch hẹn đã được tạo');

    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }));
    await waitFor(() => expect(services.notificationPage).toHaveBeenCalledTimes(2));
    await screen.findByText('Chưa đọc');
    await act(async () => finishRead({ id: 'notification-a', readAt: '2026-10-22T03:04:05Z' }));

    expect(await screen.findByText('Đã đọc')).toBeVisible();
    expect(screen.queryByText('Chưa đọc')).not.toBeInTheDocument();
  });

  it('ignores an older unread refresh response after a successful write', async () => {
    let finishRead!: (value: { id: string; readAt: string }) => void;
    let finishOldRefresh!: (value: NotificationPage) => void;
    services.markNotificationRead.mockImplementation(
      () => new Promise((resolve) => (finishRead = resolve)),
    );
    services.notificationPage
      .mockResolvedValueOnce(page)
      .mockImplementationOnce(() => new Promise((resolve) => (finishOldRefresh = resolve)))
      .mockResolvedValueOnce({
        ...page,
        items: [{ ...page.items[0], readAt: '2026-10-22T03:04:05Z' }],
      });
    render(<NotificationInbox />);
    await screen.findByText('Lịch hẹn đã được tạo');

    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }));
    await waitFor(() => expect(services.notificationPage).toHaveBeenCalledTimes(2));
    await act(async () => finishRead({ id: 'notification-a', readAt: '2026-10-22T03:04:05Z' }));
    await act(async () => finishOldRefresh(page));

    expect(await screen.findByText('Đã đọc')).toBeVisible();
    expect(screen.queryByText('Chưa đọc')).not.toBeInTheDocument();
  });

  it('returns to the last valid unread page after reading its only item', async () => {
    const firstPageItems = Array.from({ length: 20 }, (_, index) => ({
      ...page.items[0],
      id: `notification-${index}`,
      summary: `Thông báo ${index}`,
    }));
    let markedRead = false;
    services.notificationPage.mockImplementation(
      async (query: { page: number; unreadOnly: boolean }) =>
        query.page === 2
          ? {
              ...page,
              page: 2,
              total: markedRead ? 20 : 21,
              items: markedRead ? [] : [{ ...page.items[0], id: 'last-unread' }],
            }
          : { ...page, total: markedRead ? 20 : 21, items: firstPageItems },
    );
    services.markNotificationRead.mockImplementation(async () => {
      markedRead = true;
      return { id: 'last-unread', readAt: '2026-10-22T03:04:05Z' };
    });
    render(<NotificationInbox />);
    await screen.findByText('Thông báo 0');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Trang sau' }));
    expect(await screen.findByText('Trang 2 / 2')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));

    expect(await screen.findByText('Trang 1 / 1')).toBeVisible();
    expect(screen.getByText('Thông báo 0')).toBeVisible();
    expect(screen.queryByText('Trang 2 / 1')).not.toBeInTheDocument();
  });

  describe.each(['STUDENT', 'STAFF'] as const)('%s timezone state', (role) => {
    const timestampPage: NotificationPage = {
      ...page,
      items: [
        {
          ...page.items[0],
          createdAt: '2026-12-07T08:00:30Z',
          appointmentStartsAt: '2026-12-08T08:00:30Z',
        },
      ],
    };
    const context = (timezone: string) => ({
      timezone,
      businessDate: '2026-12-07',
      minBookingDate: '2026-12-08',
      maxBookingDate: '2026-12-14',
      serviceWeekdays: [1, 2, 3, 4, 5, 6, 7],
      configurationRevision: '2026-12-07T09:08:07.123456Z',
    });
    const format = (timestamp: string, timezone: string) =>
      new Intl.DateTimeFormat('vi-VN', {
        dateStyle: 'medium',
        timeStyle: 'medium',
        timeZone: timezone,
      }).format(new Date(timestamp));
    const expectTimes = (timezone: string) => {
      const item = timestampPage.items[0];
      const created = screen.getByText(format(item.createdAt, timezone), { selector: 'time' });
      expect(created).toHaveAttribute('dateTime', item.createdAt);
      expect(
        screen.getByText(`Lịch hẹn: ${format(item.appointmentStartsAt!, timezone)}`),
      ).toBeVisible();
    };
    const timezoneRequest = () => (role === 'STAFF' ? services.staffContext : services.context);

    beforeEach(() => {
      mockedApi.value = {
        services,
        revision: 0,
        session: { status: 'authenticated', user: { id: 'account-a', role } },
      };
      services.notificationPage.mockResolvedValue(timestampPage);
    });

    it('labels temporary UTC while context is loading and keeps the inbox readable', async () => {
      let resolveContext!: (value: ReturnType<typeof context>) => void;
      timezoneRequest().mockImplementation(
        () => new Promise((resolve) => (resolveContext = resolve)),
      );
      render(<NotificationInbox />);

      expect(screen.getByText(/Đang tải múi giờ dịch vụ.*UTC/)).toBeVisible();
      expect(screen.queryByText(/Múi giờ dịch vụ đã xác nhận/)).not.toBeInTheDocument();
      await screen.findByText('Lịch hẹn đã được tạo');
      expectTimes('UTC');
      expect(screen.getByRole('button', { name: 'Đánh dấu đã đọc' })).toBeEnabled();

      await act(async () => resolveContext(context('America/New_York')));
      expectTimes('America/New_York');
      expect(screen.getByText('Múi giờ dịch vụ đã xác nhận: America/New_York.')).toBeVisible();
    });

    it.each(['UTC', 'America/New_York'])(
      'uses confirmed %s for appointment and creation times',
      async (timezone) => {
        timezoneRequest().mockResolvedValue(context(timezone));
        render(<NotificationInbox />);

        expect(await screen.findByText(`Múi giờ dịch vụ đã xác nhận: ${timezone}.`)).toBeVisible();
        await screen.findByText('Lịch hẹn đã được tạo');
        expectTimes(timezone);
        expect(role === 'STAFF' ? services.context : services.staffContext).not.toHaveBeenCalled();
        expect(screen.getByRole('link', { name: 'Xem lịch hẹn' })).toHaveAttribute(
          'href',
          role === 'STAFF' ? '/staff/appointments/appointment-a' : '/appointments/appointment-a',
        );
      },
    );

    it.each(['UTC', 'America/New_York'])(
      'keeps UTC explicitly temporary on 503 and restores %s on retry without changing inbox state',
      async (timezone) => {
        const original = structuredClone(timestampPage);
        let resolveRetry!: (value: ReturnType<typeof context>) => void;
        timezoneRequest()
          .mockRejectedValueOnce(new ApiError('SERVICE_UNAVAILABLE', 503))
          .mockImplementationOnce(() => new Promise((resolve) => (resolveRetry = resolve)));
        services.notificationPage.mockImplementation(async (query: { page: number }) => ({
          ...timestampPage,
          page: query.page,
          total: 21,
        }));
        render(<NotificationInbox />);

        expect(await screen.findByText(/Không tải được múi giờ dịch vụ/)).toBeVisible();
        expect(
          screen.getByText(/Đang hiển thị giờ UTC vì chưa lấy được múi giờ dịch vụ/),
        ).toBeVisible();
        expectTimes('UTC');
        fireEvent.click(screen.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' }));
        await screen.findByText('Trang 1 / 2');
        fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
        await screen.findByText('Trang 2 / 2');
        const listCalls = services.notificationPage.mock.calls.length;
        fireEvent.click(screen.getByRole('button', { name: 'Thử lại múi giờ' }));

        expect(screen.getByText(/Đang tải múi giờ dịch vụ.*UTC/)).toBeVisible();
        expectTimes('UTC');
        await act(async () => resolveRetry(context(timezone)));

        expect(screen.getByText(`Múi giờ dịch vụ đã xác nhận: ${timezone}.`)).toBeVisible();
        expectTimes(timezone);
        expect(screen.getByText('Trang 2 / 2')).toBeVisible();
        expect(screen.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' })).toBeChecked();
        expect(screen.getByText('Chưa đọc')).toBeVisible();
        expect(screen.queryByText(/Không tải được múi giờ dịch vụ/)).not.toBeInTheDocument();
        expect(timezoneRequest()).toHaveBeenCalledTimes(2);
        expect(services.notificationPage).toHaveBeenCalledTimes(listCalls);
        expect(services.markNotificationRead).not.toHaveBeenCalled();
        expect(timestampPage).toEqual(original);
      },
    );

    it('keeps a repeated failure visible and allows read actions during the outage', async () => {
      timezoneRequest().mockRejectedValue(new ApiError('SERVICE_UNAVAILABLE', 503));
      services.notificationPage.mockResolvedValueOnce(timestampPage).mockResolvedValue({
        ...timestampPage,
        items: [{ ...timestampPage.items[0], readAt: '2026-12-07T09:00:00Z' }],
      });
      render(<NotificationInbox />);
      fireEvent.click(await screen.findByRole('button', { name: 'Thử lại múi giờ' }));

      expect(await screen.findByText(/Không tải được múi giờ dịch vụ/)).toBeVisible();
      expectTimes('UTC');
      expect(timezoneRequest()).toHaveBeenCalledTimes(2);
      expect(services.notificationPage).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
      expect(await screen.findByText('Đã đọc')).toBeVisible();
      expect(services.markNotificationRead).toHaveBeenCalledWith('notification-a', {
        expectedUserId: 'account-a',
        expectedRole: role,
        signal: services.sessionSignal,
      });
    });

    it.each(['account', 'revision'])(
      'clears confirmed timezone and stale notifications on %s change',
      async (change) => {
        timezoneRequest()
          .mockResolvedValueOnce(context('America/New_York'))
          .mockImplementationOnce(() => new Promise(() => {}));
        services.notificationPage
          .mockResolvedValueOnce(timestampPage)
          .mockImplementationOnce(() => new Promise(() => {}));
        const view = render(<NotificationInbox />);
        await screen.findByText('Múi giờ dịch vụ đã xác nhận: America/New_York.');
        await screen.findByText('Lịch hẹn đã được tạo');

        mockedApi.value = {
          services,
          revision: change === 'revision' ? 1 : 0,
          session: {
            status: 'authenticated',
            user: { id: change === 'account' ? 'account-b' : 'account-a', role },
          },
        };
        view.rerender(<NotificationInbox />);

        expect(screen.getByText(/Đang tải múi giờ dịch vụ.*UTC/)).toBeVisible();
        expect(screen.queryByText(/Múi giờ dịch vụ đã xác nhận/)).not.toBeInTheDocument();
        expect(screen.queryByText('Lịch hẹn đã được tạo')).not.toBeInTheDocument();
        expect(timezoneRequest().mock.calls[0][0].signal.aborted).toBe(true);
      },
    );

    it('ignores old context and inbox responses after switching accounts', async () => {
      let resolveOldContext!: (value: ReturnType<typeof context>) => void;
      let resolveOldList!: (value: NotificationPage) => void;
      timezoneRequest()
        .mockImplementationOnce(() => new Promise((resolve) => (resolveOldContext = resolve)))
        .mockResolvedValue(context('America/New_York'));
      services.notificationPage
        .mockImplementationOnce(() => new Promise((resolve) => (resolveOldList = resolve)))
        .mockResolvedValue({
          ...timestampPage,
          items: [{ ...timestampPage.items[0], summary: 'Thông báo của B' }],
        });
      const view = render(<NotificationInbox />);
      mockedApi.value = {
        services,
        revision: 1,
        session: { status: 'authenticated', user: { id: 'account-b', role } },
      };
      view.rerender(<NotificationInbox />);
      await screen.findByText('Thông báo của B');
      await screen.findByText('Múi giờ dịch vụ đã xác nhận: America/New_York.');
      await act(async () => {
        resolveOldContext(context('Asia/Ho_Chi_Minh'));
        resolveOldList(timestampPage);
      });

      expectTimes('America/New_York');
      expect(screen.getByText('Thông báo của B')).toBeVisible();
      expect(screen.queryByText('Lịch hẹn đã được tạo')).not.toBeInTheDocument();
      expect(screen.queryByText(/Asia\/Ho_Chi_Minh/)).not.toBeInTheDocument();
    });
  });
});
