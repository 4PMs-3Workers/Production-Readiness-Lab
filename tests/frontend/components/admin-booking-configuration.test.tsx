import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiServices } from '@/services/api/client';
import { AdminSessionGate, safeAdminReturnPath } from '@/features/admin/admin-session-gate';
import { AdminWorkspace } from '@/features/admin/admin-workspace';
import { AdminRecovery } from '@/features/admin/admin-recovery';
import { AdminBookingConfiguration } from '@/features/admin/booking-configuration/admin-booking-configuration';
import { adminActor as actor, deferred } from '../admin-fixtures';
import { configurationFixture } from '../admin-configuration-fixtures';

const context = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/features/api/api-provider', () => ({ useApi: () => context.value }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/admin/booking-settings',
}));
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
let configuration = structuredClone(configurationFixture);
const actorSession = (generation = actor.session_generation) => ({
  status: 'authenticated',
  user: { ...actor, displayName: actor.name, sessionGeneration: generation },
  verifying: false,
});
beforeEach(() => {
  configuration = structuredClone(configurationFixture);
  fetcher = vi.fn<typeof fetch>(async (path, init) => {
    if (String(path).endsWith('/auth/me')) return Response.json(actor);
    if (String(path).endsWith('/auth/csrf'))
      return Response.json({
        user_id: actor.id,
        session_generation: actor.session_generation,
        csrf_token: 'csrf',
      });
    if (init?.method === 'PUT')
      configuration = {
        ...JSON.parse(String(init.body)),
        updated_at: '2026-11-09T01:00:00.123457Z',
      };
    return Response.json(configuration);
  });
  context.value = {
    services: new ApiServices(fetcher),
    session: actorSession(),
    revision: 0,
    refreshSession: vi.fn(),
    logout: vi.fn(),
  };
});
function Harness({ section = 'settings' }: { section?: 'settings' | 'hours' }) {
  return (
    <AdminSessionGate>
      <AdminWorkspace>
        <AdminRecovery />
        <AdminBookingConfiguration section={section} />
      </AdminWorkspace>
    </AdminSessionGate>
  );
}
const writes = () => fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT');
const settingsReady = () => screen.findByLabelText('Múi giờ nghiệp vụ');
const quotaInput = () =>
  screen.getByRole('spinbutton', { name: 'Số lịch hẹn đang hoạt động tối đa mỗi sinh viên' });
async function changeQuota(value = '5') {
  await settingsReady();
  fireEvent.change(quotaInput(), { target: { value } });
}
async function changeStep(value = '20') {
  await settingsReady();
  fireEvent.change(screen.getByLabelText('Khoảng cách giữa các giờ bắt đầu (phút)'), {
    target: { value },
  });
}
async function confirm() {
  await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
  await userEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu cấu hình' }));
}

describe('ADMIN booking configuration workspace', () => {
  it('focuses the quota hash target on arrival without stealing focus during later edits', async () => {
    const previousUrl = window.location.href;
    window.history.replaceState(null, '', '#configuration-max_active_appointments');
    try {
      render(<Harness />);
      await settingsReady();
      expect(quotaInput()).toHaveFocus();
      const timezone = screen.getByLabelText('Múi giờ nghiệp vụ');
      timezone.focus();
      fireEvent.change(timezone, { target: { value: 'UTC' } });
      expect(timezone).toHaveFocus();
    } finally {
      window.history.replaceState(null, '', previousUrl);
    }
  });
  it('edits a nondefault active appointment quota only after full-state confirmation', async () => {
    configuration = { ...configuration, max_active_appointments: 5 };
    render(<Harness />);
    const quota = await screen.findByRole('spinbutton', {
      name: 'Số lịch hẹn đang hoạt động tối đa mỗi sinh viên',
    });
    expect(quota).toHaveValue(5);
    expect(
      screen.queryByText(
        /Thay đổi áp dụng cho khả dụng|đã tải từ backend|draft được giữ|Có thay đổi chưa lưu/,
      ),
    ).not.toBeInTheDocument();
    fireEvent.change(quota, { target: { value: '7' } });
    expect(screen.getByText('Có thay đổi chưa lưu.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    const confirmation = screen.getByRole('region', { name: 'Xác nhận cấu hình đặt lịch' });
    const original = within(confirmation).getByRole('heading', { name: 'Bản gốc' }).parentElement!;
    const desired = within(confirmation).getByRole('heading', {
      name: 'Cấu hình sẽ lưu',
    }).parentElement!;
    expect(within(original).getByText('5')).toBeVisible();
    expect(within(desired).getByText('7')).toBeVisible();
    expect(quota).toBeDisabled();
    expect(writes()).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu cấu hình' }));
    await screen.findByText('Đã lưu thay đổi.');
    expect(writes()).toHaveLength(1);
    expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({
      timezone: configurationFixture.timezone,
      start_step_minutes: configurationFixture.start_step_minutes,
      booking_horizon_days: configurationFixture.booking_horizon_days,
      max_active_appointments: 7,
      windows: configurationFixture.windows,
      expected_updated_at: configurationFixture.updated_at,
    });
    expect(quota).toHaveValue(7);
  });
  it('preserves the shared draft across pages and saves the complete policy with second precision', async () => {
    configuration = { ...configuration, max_active_appointments: 7 };
    const view = render(<Harness />);
    await changeStep();
    await changeQuota();
    view.rerender(<Harness section="hours" />);
    await screen.findByLabelText('Mở cửa Thứ Hai, khoảng 1');
    view.rerender(<Harness />);
    expect(quotaInput()).toHaveValue(5);
    view.rerender(<Harness section="hours" />);
    expect(screen.getAllByText('Đóng cửa', { selector: 'p' })).toHaveLength(6);
    await confirm();
    await screen.findByText('Đã lưu thay đổi.');
    expect(writes()).toHaveLength(1);
    expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({
      timezone: configurationFixture.timezone,
      start_step_minutes: 20,
      booking_horizon_days: 7,
      max_active_appointments: 5,
      windows: configurationFixture.windows,
      expected_updated_at: configurationFixture.updated_at,
    });
  });
  it.each(['timezone', 'step', 'horizon', 'hours'] as const)(
    'preserves a nondefault quota when editing only %s',
    async (field) => {
      configuration = { ...configuration, max_active_appointments: 7 };
      render(<Harness section={field === 'hours' ? 'hours' : 'settings'} />);
      const label = {
        timezone: 'Múi giờ nghiệp vụ',
        step: 'Khoảng cách giữa các giờ bắt đầu (phút)',
        horizon: 'Số ngày được đặt trước',
        hours: 'Mở cửa Thứ Hai, khoảng 1',
      }[field]!;
      fireEvent.change(await screen.findByLabelText(label), {
        target: { value: field === 'timezone' ? 'UTC' : field === 'hours' ? '08:01:15' : '20' },
      });
      await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
      const review = screen.getByRole('region', { name: 'Xác nhận cấu hình đặt lịch' });
      expect(within(review).getAllByText('7')).toHaveLength(2);
      await userEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu cấu hình' }));
      await screen.findByText('Đã lưu thay đổi.');
      expect(JSON.parse(String(writes()[0][1]?.body)).max_active_appointments).toBe(7);
    },
  );
  it.each(['', '0', '-1', '2.5', '32768', 'invalid'])(
    'blocks invalid quota %j before confirmation or mutation',
    async (value) => {
      render(<Harness />);
      await changeQuota(value);
      await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
      expect(quotaInput()).toHaveAttribute('aria-invalid', 'true');
      expect(quotaInput()).toHaveAttribute('min', '1');
      expect(quotaInput()).toHaveAttribute('max', '32767');
      expect(quotaInput()).toHaveAttribute('step', '1');
      expect(quotaInput()).toHaveAccessibleDescription(/Nhập số nguyên từ 1 đến 32767/);
      const summary = screen.getByRole('alert');
      expect(summary).toHaveFocus();
      expect(within(summary).getByRole('link')).toHaveAttribute(
        'href',
        '#configuration-max_active_appointments',
      );
      expect(
        screen.queryByRole('region', { name: 'Xác nhận cấu hình đặt lịch' }),
      ).not.toBeInTheDocument();
      expect(writes()).toHaveLength(0);
    },
  );
  it('links an invalid shared quota draft from hours back to its settings field', async () => {
    const view = render(<Harness />);
    await changeQuota('');
    view.rerender(<Harness section="hours" />);
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    expect(screen.getByRole('link', { name: 'Nhập số nguyên từ 1 đến 32767.' })).toHaveAttribute(
      'href',
      '/admin/booking-settings#configuration-max_active_appointments',
    );
    expect(
      screen.queryByRole('region', { name: 'Xác nhận cấu hình đặt lịch' }),
    ).not.toBeInTheDocument();
    expect(writes()).toHaveLength(0);
    view.rerender(<Harness />);
    expect(quotaInput()).toHaveValue(null);
  });
  it.each([
    ['1', 1],
    ['32767', 32767],
  ] as const)('saves quota boundary %s as a JSON number', async (value, expected) => {
    render(<Harness />);
    await changeQuota(value);
    await confirm();
    await screen.findByText('Đã lưu thay đổi.');
    expect(JSON.parse(String(writes()[0][1]?.body)).max_active_appointments).toBe(expected);
  });
  it('retains a quota draft on return to edit, discards only on confirmation, and avoids no-op writes', async () => {
    configuration = { ...configuration, max_active_appointments: 7 };
    render(<Harness />);
    await changeQuota();
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    await userEvent.click(screen.getByRole('button', { name: 'Quay lại chỉnh sửa' }));
    expect(quotaInput()).toHaveValue(5);
    expect(quotaInput()).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại cấu hình' }));
    expect(quotaInput()).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ thay đổi và tải bản mới' }));
    await waitFor(() => expect(quotaInput()).toHaveValue(7));
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    expect(screen.getByText('Không có thay đổi.')).toBeVisible();
    expect(writes()).toHaveLength(0);
  });
  it('validates cross-field overlap and permits adjacent windows without auto merging', async () => {
    render(<Harness section="hours" />);
    const opening = await screen.findByLabelText('Mở cửa Thứ Hai, khoảng 2');
    fireEvent.change(opening, { target: { value: '09:00:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    expect(screen.getByText(/Các khoảng cùng ngày bị trùng/)).toBeVisible();
    expect(opening).toHaveAttribute('aria-invalid', 'true');
    expect(writes()).toHaveLength(0);
    fireEvent.change(opening, { target: { value: '11:30:15' } });
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    expect(screen.getByText('Không có thay đổi.')).toBeVisible();
    expect(writes()).toHaveLength(0);
  });
  it('supports closing the whole week with an explicit full-state review', async () => {
    render(<Harness section="hours" />);
    await screen.findByLabelText('Mở cửa Thứ Hai, khoảng 1');
    await userEvent.click(screen.getByRole('button', { name: 'Xóa Thứ Hai, khoảng 2' }));
    await userEvent.click(screen.getByRole('button', { name: 'Xóa Thứ Hai, khoảng 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    expect(screen.getByText(/Cả tuần sẽ đóng cửa/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận lưu cấu hình' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(JSON.parse(String(writes()[0][1]?.body)).windows).toEqual([]);
  });
  it('blocks invalid integer values and does not silently replace dirty drafts on reload', async () => {
    render(<Harness />);
    await changeStep('0');
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    expect(screen.getByText('Nhập số nguyên từ 1 đến 32767.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Tải lại cấu hình' }));
    expect(screen.getByLabelText('Khoảng cách giữa các giờ bắt đầu (phút)')).toHaveValue(0);
    await userEvent.click(screen.getByRole('button', { name: 'Tiếp tục chỉnh sửa' }));
    expect(screen.getByLabelText('Khoảng cách giữa các giờ bắt đầu (phút)')).toHaveValue(0);
    expect(writes()).toHaveLength(0);
  });
  it('blocks repeated submissions and waits for the actual receipt', async () => {
    const held = deferred<Response>();
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation((path, init) =>
      init?.method === 'PUT' ? held.promise : original(path, init),
    );
    render(<Harness />);
    await changeStep();
    await changeQuota();
    await userEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }));
    const button = screen.getByRole('button', { name: 'Xác nhận lưu cấu hình' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(screen.queryByText('Đã lưu thay đổi.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lưu cấu hình' })).toBeDisabled();
    expect(quotaInput()).toBeDisabled();
    await act(async () =>
      held.resolve(
        Response.json({ ...configuration, start_step_minutes: 20, max_active_appointments: 5 }),
      ),
    );
    await screen.findByText('Đã lưu thay đổi.');
  });
  it('reviews a stale conflict and never rebases or writes automatically', async () => {
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation((path, init) =>
      init?.method === 'PUT'
        ? Promise.resolve(
            Response.json(
              { error: { code: 'BOOKING_CONFIGURATION_VERSION_CONFLICT' } },
              { status: 409 },
            ),
          )
        : original(path, init),
    );
    render(<Harness />);
    await changeStep();
    await changeQuota();
    await confirm();
    await screen.findByRole('heading', { name: 'Dữ liệu đã thay đổi' });
    expect(quotaInput()).toBeDisabled();
    configuration = {
      ...configuration,
      booking_horizon_days: 10,
      max_active_appointments: 7,
      updated_at: '2026-11-09T02:00:00.123456Z',
    };
    await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra trạng thái hiện tại' }));
    await screen.findByRole('button', { name: 'Tôi đã xem kết quả, bắt đầu chỉnh sửa mới' });
    expect(writes()).toHaveLength(1);
    await userEvent.click(
      screen.getByRole('button', { name: 'Tôi đã xem kết quả, bắt đầu chỉnh sửa mới' }),
    );
    expect(quotaInput()).toHaveValue(7);
    expect(screen.getByLabelText('Số ngày được đặt trước')).toHaveValue(10);
    expect(screen.getByLabelText('Khoảng cách giữa các giờ bắt đầu (phút)')).toHaveValue(15);
    expect(writes()).toHaveLength(1);
  });
  it('recovers a lost receipt by comparing every submitted field and windows', async () => {
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (path, init) => {
      const response = await original(path, init);
      if (init?.method === 'PUT') {
        configuration = { ...configuration, max_active_appointments: 4 };
        throw new TypeError('lost after commit');
      }
      return response;
    });
    render(<Harness />);
    await changeStep();
    await changeQuota();
    await confirm();
    await screen.findByRole('heading', { name: 'Chưa xác định kết quả lưu' });
    expect(screen.getByRole('button', { name: 'Lưu cấu hình' })).toBeDisabled();
    expect(quotaInput()).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra trạng thái hiện tại' }));
    const recovery = screen.getByRole('region', { name: 'Xem xét kết quả quản trị' });
    expect(await within(recovery).findAllByText('Lịch đang giữ chỗ tối đa')).toHaveLength(2);
    expect(within(recovery).getByText('5')).toBeInTheDocument();
    expect(within(recovery).getByText('4')).toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Tôi đã xem kết quả, bắt đầu chỉnh sửa mới',
      }),
    );
    expect(writes()).toHaveLength(1);
    expect(quotaInput()).toHaveValue(4);
    expect(screen.getByLabelText('Khoảng cách giữa các giờ bắt đầu (phút)')).toHaveValue(20);
  });
  it('keeps uncertainty locked after recovery reads fail, then replays exactly the original body', async () => {
    const original = fetcher.getMockImplementation()!;
    let failRead = false;
    let attempts = 0;
    fetcher.mockImplementation(async (path, init) => {
      if (String(path).includes('/booking-configuration') && !init?.method && failRead)
        return Response.json({ error: { code: 'SERVICE_UNAVAILABLE' } }, { status: 503 });
      const result = await original(path, init);
      if (init?.method === 'PUT' && ++attempts === 1) throw new TypeError('lost');
      return result;
    });
    render(<Harness />);
    await changeStep();
    await changeQuota();
    await confirm();
    await screen.findByRole('heading', { name: 'Chưa xác định kết quả lưu' });
    failRead = true;
    await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra trạng thái hiện tại' }));
    const recovery = screen.getByRole('region', { name: 'Xem xét kết quả quản trị' });
    await within(recovery).findByText(/Dịch vụ tạm thời chưa sẵn sàng/);
    expect(screen.queryByRole('button', { name: /Tôi đã xem/ })).not.toBeInTheDocument();
    failRead = false;
    await userEvent.click(screen.getByRole('button', { name: 'Gửi lại đúng yêu cầu cũ' }));
    await screen.findByText('Đã lưu thay đổi.');
    expect(writes()).toHaveLength(2);
    expect(writes()[0][1]?.body).toBe(writes()[1][1]?.body);
    expect(JSON.parse(String(writes()[1][1]?.body)).max_active_appointments).toBe(5);
  });
  it('keeps drafts on same-session verification and clears them for a replacement session', async () => {
    const view = render(<Harness />);
    await changeStep('98');
    await changeQuota('99');
    const quota = quotaInput();
    context.value.session = { ...actorSession(), verifying: true };
    view.rerender(<Harness />);
    expect(quota).toBeDisabled();
    expect(quota).not.toBeVisible();
    context.value.session = actorSession();
    view.rerender(<Harness />);
    expect(quotaInput()).toHaveValue(99);
    expect(screen.getByLabelText('Khoảng cách giữa các giờ bắt đầu (phút)')).toHaveValue(98);
    context.value.session = actorSession('b'.repeat(43));
    view.rerender(<Harness />);
    // The actual transport denies the old session's marker; its old draft is gone.
    expect(screen.queryByDisplayValue('99')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('98')).not.toBeInTheDocument();
  });
  it.each(['STUDENT', 'STAFF'])('does not read private configuration for %s', (role) => {
    context.value.session = { ...actorSession(), user: { ...actor, role } };
    render(<Harness />);
    expect(screen.getByRole('heading', { name: 'Không có quyền quản trị' })).toBeVisible();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(['/admin/purposes', '/admin/service-hours', '/admin/booking-settings'])(
    'allows the exact new return path %s',
    (path) => {
      expect(safeAdminReturnPath(path)).toBe(path);
      expect(safeAdminReturnPath(`${path}/evil`)).toBe('/admin/accounts');
    },
  );
});
