import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiHistory, ApiResult } from '@/features/api/api-appointments';
import { ApiProvider } from '@/features/api/api-provider';
import { ApiServices } from '@/services/api/client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('@/features/proposals/proposal-panel', () => ({ ProposalPanel: () => null }));

const user = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Fictional Student',
  email: 'student@example.invalid',
  session_generation: 'a'.repeat(43),
  role: 'STUDENT',
};
const context = {
  timezone: 'Asia/Ho_Chi_Minh',
  business_date: '2026-10-19',
  min_booking_date: '2026-10-20',
  max_booking_date: '2026-10-26',
  service_weekdays: [1, 2, 3, 4, 5, 6, 7],
  configuration_revision: '2026-10-19T09:08:07.123456Z',
};
const appointment = {
  id: 'appointment-a',
  purpose_id: 'purpose-a',
  purpose_code: 'HISTORY',
  purpose_name: 'Lịch sử tư vấn',
  staff_id: 'staff-a',
  staff_name: 'Cố vấn kiểm thử',
  duration_minutes: 30,
  starts_at: '2026-10-18T18:00:00Z',
  ends_at: '2026-10-18T18:30:00Z',
  created_at: '2026-10-17T02:00:00Z',
  location: null,
  status: 'CANCELLED',
  description: null,
  cancelled_at: null,
  cancel_reason: null,
};
const json = (value: unknown, status = 200) => Response.json(value, { status });
const failure = (code: string, status: number) => json({ error: { code } }, status);

function page(items = [appointment]) {
  return { items, page: 1, page_size: 20, total: items.length };
}

function renderHistory(fetcher: typeof fetch) {
  return render(
    <ApiProvider services={new ApiServices(fetcher)}>
      <ApiHistory />
    </ApiProvider>,
  );
}

function renderDetail(fetcher: typeof fetch) {
  return render(
    <ApiProvider services={new ApiServices(fetcher)}>
      <ApiResult bookingId="appointment-a" />
    </ApiProvider>,
  );
}

describe('appointment status filter', () => {
  it.each([renderHistory, renderDetail])(
    'shows an elapsed appointment as awaiting its recorded outcome',
    async (renderView) => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-24T02:00:00Z'));
      const elapsed = { ...appointment, status: 'UPCOMING' };
      renderView(
        vi.fn<typeof fetch>(async (path) => {
          const url = String(path);
          if (url.endsWith('/auth/me')) return json(user);
          if (url.endsWith('/booking-context')) return json(context);
          if (url.endsWith('/appointments/appointment-a')) return json(elapsed);
          if (url.includes('/appointments?')) return json(page([elapsed]));
          throw new Error(`Unexpected request: ${url}`);
        }),
      );
      expect(await screen.findByText('Đã qua giờ · Chờ ghi nhận kết quả')).toBeVisible();
    },
  );

  it.each([renderHistory, renderDetail])(
    'preserves nonzero seconds in saved student views',
    async (renderView) => {
      const precise = {
        ...appointment,
        starts_at: '2026-10-18T18:00:30Z',
        ends_at: '2026-10-18T18:30:45Z',
      };
      renderView(
        vi.fn<typeof fetch>(async (path) => {
          const url = String(path);
          if (url.endsWith('/auth/me')) return json(user);
          if (url.endsWith('/booking-context')) return json(context);
          if (url.endsWith('/appointments/appointment-a')) return json(precise);
          if (url.includes('/appointments?'))
            return json({ items: [precise], page: 1, page_size: 20, total: 1 });
          throw new Error(`Unexpected request: ${url}`);
        }),
      );
      expect(await screen.findByText(/01:00:30 – 01:30:45/)).toBeVisible();
      expect(screen.getByText('19/10/2026')).toBeVisible();
    },
  );

  it('filters saved appointments, resets page two and recovers from an empty result', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-24T02:00:00Z'));
    const items = Array.from({ length: 24 }, (_, index) => ({
      ...appointment,
      id: `appointment-${index}`,
      status: index < 22 ? 'CANCELLED' : 'UPCOMING',
    }));
    const reads: { page: number; status: string | null }[] = [];
    const fetcher = vi.fn<typeof fetch>(async (path) => {
      const url = new URL(String(path), 'http://localhost');
      if (url.pathname.endsWith('/auth/me')) return json(user);
      if (url.pathname.endsWith('/booking-context')) return json(context);
      if (url.pathname.endsWith('/appointments')) {
        const currentPage = Number(url.searchParams.get('page'));
        const status = url.searchParams.get('status');
        reads.push({ page: currentPage, status });
        const filtered = items.filter((item) => !status || item.status === status);
        return json({
          items: filtered.slice((currentPage - 1) * 20, currentPage * 20),
          page: currentPage,
          page_size: 20,
          total: filtered.length,
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    const controls = userEvent.setup();
    renderHistory(fetcher);
    const filter = screen.getByRole('combobox', { name: 'Trạng thái lịch hẹn' });

    expect(await screen.findByText('Trang 1 · 24 kết quả')).toBeVisible();
    await controls.click(screen.getByRole('button', { name: 'Trang sau' }));
    expect(await screen.findByText('Trang 2 · 24 kết quả')).toBeVisible();
    expect(screen.getAllByRole('link', { name: /Xem chi tiết/ })).toHaveLength(4);

    await controls.selectOptions(filter, 'CANCELLED');
    expect(await screen.findByText('Trang 1 · 22 kết quả')).toBeVisible();
    expect(reads.at(-1)).toEqual({ page: 1, status: 'CANCELLED' });
    expect(screen.getAllByText('Đã hủy', { selector: 'article span' })).toHaveLength(20);
    await controls.click(screen.getByRole('button', { name: 'Trang sau' }));
    expect(await screen.findByText('Trang 2 · 22 kết quả')).toBeVisible();

    await controls.selectOptions(filter, 'UPCOMING');
    expect(await screen.findByText('Trang 1 · 2 kết quả')).toBeVisible();
    expect(reads.at(-1)).toEqual({ page: 1, status: 'UPCOMING' });
    expect(
      screen.getAllByText('Đã qua giờ · Chờ ghi nhận kết quả', { selector: 'article span' }),
    ).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Trang trước' })).toBeDisabled();

    await controls.selectOptions(filter, 'NO_SHOW');
    expect(await screen.findByRole('heading', { name: 'Chưa có lịch hẹn phù hợp.' })).toBeVisible();
    expect(screen.queryAllByRole('link', { name: /Xem chi tiết/ })).toHaveLength(0);
    await controls.selectOptions(filter, '');
    expect(await screen.findByText('Trang 1 · 24 kết quả')).toBeVisible();
    expect(reads.at(-1)).toEqual({ page: 1, status: null });
  });
});

describe('saved appointments and service timezone recovery', () => {
  it('uses the timezone from a base API context without calendar metadata', async () => {
    const fetcher = vi.fn<typeof fetch>(async (path) => {
      const url = String(path);
      if (url.endsWith('/auth/me')) return json(user);
      if (url.endsWith('/booking-context'))
        return json({
          timezone: 'Asia/Ho_Chi_Minh',
          business_date: '2026-10-18',
          min_booking_date: '2026-10-19',
          max_booking_date: '2026-10-25',
        });
      if (url.includes('/appointments?')) return json(page());
      throw new Error(`Unexpected request: ${url}`);
    });
    renderHistory(fetcher);

    expect(await screen.findByText('19/10/2026')).toBeVisible();
    expect(
      screen.queryByText('Đang hiển thị giờ UTC vì chưa lấy được múi giờ dịch vụ.'),
    ).not.toBeInTheDocument();
  });

  it('keeps history visible in explicitly labeled UTC when context is unavailable, then refreshes only timezone', async () => {
    let contextAttempts = 0;
    const fetcher = vi.fn<typeof fetch>(async (path) => {
      const url = String(path);
      if (url.endsWith('/auth/me')) return json(user);
      if (url.endsWith('/booking-context'))
        return ++contextAttempts === 1 ? failure('SERVICE_UNAVAILABLE', 503) : json(context);
      if (url.includes('/appointments?')) return json(page());
      throw new Error(`Unexpected request: ${url}`);
    });
    const controls = userEvent.setup();
    renderHistory(fetcher);

    expect(
      await screen.findByText('Đang hiển thị giờ UTC vì chưa lấy được múi giờ dịch vụ.'),
    ).toBeVisible();
    expect(screen.getByText('18:00 – 18:30 · 30 phút')).toBeVisible();
    expect(screen.getByText(/1 lịch hẹn.*UTC/)).toBeVisible();

    await controls.click(screen.getByRole('button', { name: 'Thử lại múi giờ' }));

    expect(await screen.findByText('19/10/2026')).toBeVisible();
    expect(screen.getByText('01:00 – 01:30 · 30 phút')).toBeVisible();
    expect(
      fetcher.mock.calls.filter(([path]) => String(path).includes('/appointments?')),
    ).toHaveLength(1);
  });

  it('keeps appointment detail visible through a context outage and formats with the recovered timezone', async () => {
    let contextAttempts = 0;
    const fetcher = vi.fn<typeof fetch>(async (path) => {
      const url = String(path);
      if (url.endsWith('/auth/me')) return json(user);
      if (url.endsWith('/booking-context'))
        return ++contextAttempts === 1 ? failure('SERVICE_UNAVAILABLE', 503) : json(context);
      if (url.endsWith('/appointments/appointment-a')) return json(appointment);
      throw new Error(`Unexpected request: ${url}`);
    });
    const controls = userEvent.setup();
    renderDetail(fetcher);

    expect(await screen.findByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
    expect(
      screen.getByText('Đang hiển thị giờ UTC vì chưa lấy được múi giờ dịch vụ.'),
    ).toBeVisible();
    expect(screen.getByText('18:00 – 18:30')).toBeVisible();

    await controls.click(screen.getByRole('button', { name: 'Thử lại múi giờ' }));

    expect(await screen.findByText('19/10/2026')).toBeVisible();
    expect(screen.getByText('01:00 – 01:30')).toBeVisible();
    expect(
      fetcher.mock.calls.filter(([path]) => String(path).endsWith('/appointments/appointment-a')),
    ).toHaveLength(1);
  });

  it.each([
    ['401', 'INVALID_SESSION', 401],
    ['403', 'FORBIDDEN_ROLE', 403],
  ])(
    'keeps a context %s visible as an error instead of labeling UTC as a fallback',
    async (_label, code, status) => {
      const fetcher = vi.fn<typeof fetch>(async (path) => {
        const url = String(path);
        if (url.endsWith('/auth/me')) return json(user);
        if (url.endsWith('/booking-context')) return failure(code, status);
        if (url.includes('/appointments?')) return json(page());
        throw new Error(`Unexpected request: ${url}`);
      });
      renderHistory(fetcher);

      expect(await screen.findByText('Lịch sử tư vấn')).toBeVisible();
      await waitFor(() => expect(screen.getByRole('alert')).toBeVisible());
      expect(
        screen.queryByText('Đang hiển thị giờ UTC vì chưa lấy được múi giờ dịch vụ.'),
      ).not.toBeInTheDocument();
    },
  );

  it.each([
    ['401', 'INVALID_SESSION', 401],
    ['403', 'FORBIDDEN_ROLE', 403],
  ])(
    'keeps a detail context %s visible as an error instead of UTC fallback',
    async (_label, code, status) => {
      const fetcher = vi.fn<typeof fetch>(async (path) => {
        const url = String(path);
        if (url.endsWith('/auth/me')) return json(user);
        if (url.endsWith('/booking-context')) return failure(code, status);
        if (url.endsWith('/appointments/appointment-a')) return json(appointment);
        throw new Error(`Unexpected request: ${url}`);
      });
      renderDetail(fetcher);

      await waitFor(() => expect(screen.getByRole('alert')).toBeVisible());
      expect(
        screen.queryByText('Đang hiển thị giờ UTC vì chưa lấy được múi giờ dịch vụ.'),
      ).not.toBeInTheDocument();
    },
  );
});
