import { Staff } from '../../../src/mobile/features/support/staff';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { MobileApiClient } from '../../../src/mobile/lib/api/client';
import { MobileApiError } from '../../../src/mobile/lib/api/errors';
import {
  MobileIntentStore,
  type IntentBarrier,
} from '../../../src/mobile/lib/session/intent-store';
import { RequestDetail } from '../../../src/mobile/features/support/detail';
import { Submit } from '../../../src/mobile/features/support/queue';
import { dispatch, operation } from '../../../src/mobile/features/support/mutation';
import type { Host } from '../../../src/mobile/features/support/ui';
jest.mock('expo', () => ({
  uuid: {
    namespace: { url: 'url' },
    v5: () => 'scope',
    v4: jest.fn(() => '30000000-0000-4000-8000-000000000003'),
  },
}));
const id = '30000000-0000-4000-8000-000000000001';
const advisor = '30000000-0000-4000-8000-000000000002';
const date = '2026-12-25';
const c = {
  business_date: '2026-12-24',
  min_booking_date: date,
  max_booking_date: '2026-12-26',
  service_weekdays: [5, 6],
  timezone: 'Asia/Ho_Chi_Minh',
  configuration_revision: '2026-12-24T00:00:00Z',
};
const slot = { starts_at: '2026-12-25T08:00:21+07:00', ends_at: '2026-12-25T01:30:21Z' };
const preview = {
  date,
  timezone: c.timezone,
  configuration_revision: c.configuration_revision,
  slots: [slot],
  duration_minutes: 30,
  requires_free_text: true,
};
const row = {
  id,
  title: 'Test',
  description: 'Intake',
  needs_review: false,
  version: 4,
  state: 'CLASSIFIED',
  staff_name: 'A',
  purpose_name: 'P',
  duration_minutes: 60,
  requires_free_text: false,
  history: [{ version: 4, state: 'CLASSIFIED', action: 'classify' }],
};
function fixture(role: 'ADMIN' | 'STUDENT' = 'STUDENT') {
  let barrier: IntentBarrier | null = null;
  const storage = {
    read: async () => barrier,
    write: async (b: IntentBarrier) => {
      barrier = b;
    },
    remove: async () => {
      barrier = null;
    },
  };
  const api = new MobileApiClient({
    apiBaseUrl: 'https://api.example.invalid',
    applicationOrigin: 'https://app.example.invalid',
  });
  const request = jest.spyOn(api, 'supportRequest');
  const h: Host = {
    api,
    owner: { userId: id, role, sessionGeneration: 'one' },
    intents: new MobileIntentStore(storage),
    root: role === 'ADMIN' ? '/admin/support-requests' : '/support-requests',
    open: jest.fn(),
  };
  return { h, request, storage };
}
async function press(label: string) {
  await fireEvent.press(await screen.findByLabelText(label));
}
it('uses receipt id and normalized fields on submit', async () => {
  const { h, request } = fixture();
  request
    .mockResolvedValueOnce({ id, role: 'STUDENT', name: 'Test' })
    .mockResolvedValueOnce({
      user_id: id,
      is_complete: true,
      faculty_id: id,
      major_id: id,
      faculty_name: 'F',
      major_name: 'M',
    })
    .mockResolvedValueOnce({ id: advisor, version: 1, state: 'AWAITING_CLASSIFICATION' });
  await render(<Submit h={h} />);
  await fireEvent.changeText(await screen.findByLabelText('Tiêu đề'), ' Học ');
  await fireEvent.changeText(screen.getByLabelText('Lý do cần hỗ trợ'), ' Lý do ');
  await press('Gửi đề nghị');
  await waitFor(() => expect(h.open).toHaveBeenCalledWith(advisor, true));
  expect(request.mock.calls[2][3]?.body).toEqual({ title: 'Học', description: 'Lý do' });
});
it('refreshes once after stale slots and waits for explicit review', async () => {
  const { h, request } = fixture();
  request
    .mockResolvedValueOnce(row)
    .mockResolvedValueOnce(c)
    .mockRejectedValueOnce(
      new MobileApiError('STALE_VERSION', 409, undefined, undefined, 'rejected'),
    )
    .mockResolvedValueOnce({ ...row, staff_name: 'New' })
    .mockResolvedValueOnce(c);
  await render(<RequestDetail h={h} id={id} />);
  await press(date);
  expect(await screen.findByText(/New/)).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(4);
  expect(screen.queryByLabelText(date)).toBeNull();
  await press('Đã xem, chọn lại giờ');
  expect(await screen.findByLabelText(date)).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(5);
});
it('books with raw start and separate text, then reads committed duration', async () => {
  const { h, request } = fixture();
  request
    .mockResolvedValueOnce(row)
    .mockResolvedValueOnce(c)
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({
      id,
      state: 'BOOKED',
      version: 5,
      appointment: { id: advisor, status: 'UPCOMING', created_at: slot.starts_at },
    })
    .mockResolvedValueOnce({
      ...row,
      state: 'BOOKED',
      version: 5,
      appointment_id: advisor,
      history: [{ version: 5, state: 'BOOKED', action: 'book' }],
    })
    .mockResolvedValueOnce({
      id: advisor,
      status: 'UPCOMING',
      starts_at: slot.starts_at,
      duration_minutes: 42,
    })
    .mockResolvedValueOnce(c);
  await render(<RequestDetail h={h} id={id} />);
  await press(date);
  const field = await screen.findByLabelText('Nội dung tư vấn riêng');
  expect(field.props.value).toBe('');
  await fireEvent.changeText(field, 'Separate');
  await fireEvent.press(screen.getByText(/08:00:21/));
  await press('Kiểm tra lịch');
  await press('Xác nhận đặt lịch');
  expect(await screen.findByText(/42 phút/)).toBeTruthy();
  expect(request.mock.calls[3][3]?.body).toEqual({
    expected_version: 4,
    starts_at: slot.starts_at,
    description: 'Separate',
  });
  expect(screen.queryByLabelText('Rút đề nghị')).toBeNull();
});
it('restarts empty continuation with purpose retained and no previous selection', async () => {
  const { h, request } = fixture('ADMIN');
  const candidates = { items: [{ id: advisor, name: 'Advisor' }], next_cursor: 'opaque+/' };
  request
    .mockResolvedValueOnce({ ...row, current_profile: { faculty_name: 'F', major_name: 'M' } })
    .mockResolvedValueOnce({
      items: [
        { id, name: 'Active', is_active: true, code: 'P' },
        { id: advisor, name: 'Legacy', is_active: true, code: 'OTHER' },
      ],
      page: 1,
      total: 2,
    })
    .mockResolvedValueOnce(candidates)
    .mockResolvedValueOnce({ items: [], next_cursor: null })
    .mockResolvedValueOnce(candidates);
  await render(<RequestDetail h={h} id={id} />);
  await press('Active');
  expect(screen.queryByText('Legacy')).toBeNull();
  await press('Advisor');
  await press('Xem thêm ứng viên');
  expect(await screen.findByText(/Không có ứng viên/)).toBeTruthy();
  await press('Về đầu danh sách');
  expect((await screen.findByLabelText('Advisor')).props.accessibilityState.checked).toBe(false);
  expect(request.mock.calls[2][1]).toBe(request.mock.calls[4][1]);
  expect(request.mock.calls[3][1]).toContain('cursor=opaque%2B%2F');
});
it('suspends uncertain booking, protects a cold restart and retains original key after 429', async () => {
  const { h, request, storage } = fixture();
  const signal = new AbortController().signal;
  const cmd = { action: 'book' as const, body: { starts_at: slot.starts_at, expected_version: 4 } };
  const op = operation(h, id);
  request
    .mockRejectedValueOnce(
      new MobileApiError('COMMIT_UNKNOWN', 503, undefined, undefined, 'unknown'),
    )
    .mockRejectedValueOnce(new MobileApiError('RATE_LIMITED', 429, undefined, 2, 'rejected'))
    .mockResolvedValueOnce({
      id,
      state: 'BOOKED',
      version: 5,
      appointment: { id: advisor, status: 'UPCOMING', created_at: slot.starts_at },
    });
  await expect(dispatch(h, id, signal, cmd)).rejects.toThrow('COMMIT_UNKNOWN');
  cmd.body.expected_version = 6;
  await h.intents.suspendForSessionLoss();
  await expect(
    dispatch({ ...h, owner: { ...h.owner, userId: advisor } }, id, signal),
  ).rejects.toThrow();
  const cold = new MobileIntentStore(storage);
  expect((await cold.restore(op, h.owner))?.payload).toBeNull();
  await expect(dispatch({ ...h, intents: cold }, id, signal, cmd)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  h.intents.bindSession({ id, role: 'STUDENT' });
  await expect(dispatch(h, id, signal)).rejects.toThrow('RATE_LIMITED');
  await dispatch(h, id, signal);
  expect(request.mock.calls.map((call) => call[3])).toEqual(
    Array(3).fill(request.mock.calls[0][3]),
  );
  expect(request.mock.calls[2][3]?.body.expected_version).toBe(4);
  expect(h.intents.get(op, h.owner)).toBeNull();
});
it.each(['AWAITING_CLASSIFICATION', 'AWAITING_INFORMATION', 'CLASSIFIED'])(
  'confirms student withdrawal and admin close at %s',
  async (state) => {
    for (const role of ['STUDENT', 'ADMIN'] as const) {
      const { h, request } = fixture(role);
      const label = role === 'ADMIN' ? 'Đóng đề nghị' : 'Rút đề nghị';
      const action = role === 'ADMIN' ? 'close' : 'withdraw';
      request
        .mockResolvedValueOnce({ ...row, state, needs_review: state === 'CLASSIFIED' })
        .mockResolvedValueOnce({ id, state: 'CLOSED', version: 5 })
        .mockResolvedValueOnce({
          ...row,
          state: 'CLOSED',
          version: 5,
          history: [{ version: 5, state: 'CLOSED', action }],
        });
      const tree = await render(<RequestDetail h={h} id={id} />);
      await fireEvent.changeText(await screen.findByLabelText('Lý do'), ' Done ');
      expect(screen.queryByText('Chọn giờ tư vấn')).toBeNull();
      if (state === 'AWAITING_INFORMATION') expect(screen.queryByLabelText('Câu hỏi')).toBeNull();
      await press(label);
      expect(request).toHaveBeenCalledTimes(1);
      await press('Xác nhận · ' + label);
      expect(await screen.findByText('Đã đóng')).toBeTruthy();
      expect(screen.queryByText(/· v5/)).toBeNull();
      expect(request.mock.calls[1][1]).toBe(h.root + '/' + id + '/' + action);
      expect(request.mock.calls[1][3]?.body).toEqual({ expected_version: 4, reason: 'Done' });
      await tree.unmount();
    }
  },
);
it('resets selection and omits hidden consultation text after a date change', async () => {
  const { h, request } = fixture();
  const next = '2026-12-26';
  const later = {
    starts_at: slot.starts_at.replace(date, next),
    ends_at: slot.ends_at.replace(date, next),
  };
  request
    .mockResolvedValueOnce(row)
    .mockResolvedValueOnce(c)
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ ...preview, date: next, requires_free_text: false, slots: [later] })
    .mockRejectedValueOnce(
      new MobileApiError('BOOKING_CONFLICT', 409, undefined, undefined, 'rejected'),
    )
    .mockResolvedValueOnce(row);
  await render(<RequestDetail h={h} id={id} />);
  await press(date);
  await fireEvent.changeText(await screen.findByLabelText('Nội dung tư vấn riêng'), 'Hidden');
  await fireEvent.press(screen.getByText(/08:00:21/));
  await press('Kiểm tra lịch');
  await press(next);
  await screen.findByText(/Không cần nội dung/);
  expect(screen.queryByText('Hidden')).toBeNull();
  expect(screen.queryByLabelText('Xác nhận đặt lịch')).toBeNull();
  await fireEvent.press(screen.getByText(/08:00:21/));
  await press('Kiểm tra lịch');
  await press('Xác nhận đặt lịch');
  expect(await screen.findByText(/không còn khả dụng/)).toBeTruthy();
  expect(request.mock.calls[4][3]?.body).toEqual({
    expected_version: 4,
    starts_at: later.starts_at,
  });
  expect(request).toHaveBeenCalledTimes(6);
});
it('keeps an unresolved submit locked while reading every cursor before explicit reconciliation', async () => {
  const { h, request, storage } = fixture();
  await h.intents.prepare(operation(h, ''), h.owner, 'pending', { action: 'submit', body: {} });
  h.intents = new MobileIntentStore(storage);
  request
    .mockResolvedValueOnce({ items: [row], next_cursor: 'cursor/' })
    .mockResolvedValueOnce({ items: [{ ...row, id: advisor, title: 'Older' }], next_cursor: null });
  await render(<Submit h={h} />);
  await press('Kiểm tra kết quả');
  expect(await screen.findByText(/Older/)).toBeTruthy();
  expect(request.mock.calls[1][1]).toContain('cursor=cursor%2F');
  expect(screen.queryByLabelText('Gửi đề nghị')).toBeNull();
  expect(screen.queryByLabelText('Thử lại đúng thao tác cũ')).toBeNull();
});
it('drops the staff projection after a denied refresh', async () => {
  const { h, request } = fixture();
  h.owner.role = 'STAFF';
  request
    .mockResolvedValueOnce({ id, purpose_id: advisor, state: 'BOOKED' })
    .mockRejectedValueOnce(new MobileApiError('NOT_FOUND', 404, undefined, undefined, 'rejected'));
  const tree = await render(<Staff h={h} id={id} key="first" />);
  expect(await screen.findByText(/Mã nhu cầu/)).toBeTruthy();
  await tree.rerender(<Staff h={h} id={id} key="second" />);
  expect(await screen.findByText(/Không thể mở liên kết/)).toBeTruthy();
  expect(screen.queryByText(/Mã nhu cầu/)).toBeNull();
  expect(request.mock.calls.map((call) => call[1])).toEqual(
    Array(2).fill('/staff/me/support-requests/' + id),
  );
});
it('keeps the cold barrier after an empty reconciliation', async () => {
  const { h, request, storage } = fixture();
  await h.intents.prepare(operation(h, ''), h.owner, 'pending', { action: 'submit', body: {} });
  h.intents = new MobileIntentStore(storage);
  request.mockResolvedValueOnce({ items: [], next_cursor: null });
  await render(<Submit h={h} />);
  await press('Kiểm tra kết quả');
  await screen.findByText(/Chưa thấy đề nghị/);
  expect(screen.queryAllByLabelText(/Đã đối soát/).length).toBe(0);
  expect(h.intents.get(operation(h, ''), h.owner)).toBeTruthy();
});
