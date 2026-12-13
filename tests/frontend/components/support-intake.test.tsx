import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Support } from '@/features/support/support';
import { ApiError } from '@/services/api/errors';

const state = vi.hoisted(() => ({
  params: {} as { id?: string },
  push: vi.fn(),
  services: {
    serviceTimezone: vi.fn(async () => 'Asia/Ho_Chi_Minh'),
    getAdminBookingConfiguration: vi.fn(async () => ({ timezone: 'Asia/Ho_Chi_Minh' })),
    supportRead: vi.fn(),
    supportWrite: vi.fn(),
    myStudentRouting: vi.fn(),
    listAdminPurposes: vi.fn(),
  },
  session: {
    status: 'authenticated',
    verifying: false,
    user: { id: 'owner', role: 'STUDENT', sessionGeneration: 'first' },
  },
  revision: 0,
}));
vi.mock('next/navigation', () => ({
  useParams: () => state.params,
  useRouter: () => ({ push: state.push }),
}));
vi.mock('@/features/api/api-provider', () => ({ useApi: () => state }));

describe('Support intake identity and replay', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sessionStorage.clear();
    state.params = {};
    state.session.verifying = false;
    state.session.user = { id: 'owner', role: 'STUDENT', sessionGeneration: 'first' };
    state.services.myStudentRouting.mockResolvedValue({
      is_complete: true,
      faculty_name: 'Faculty',
      major_name: 'Major',
    });
    state.services.supportRead.mockResolvedValue({ items: [], next_cursor: null });
    state.services.listAdminPurposes.mockResolvedValue({ items: [], total: 0 });
  });
  it('retains a single key and original intent across uncertain submission', async () => {
    let reject!: (e: Error) => void;
    state.services.supportWrite
      .mockReturnValueOnce(
        new Promise((_, no) => {
          reject = no;
        }),
      )
      .mockResolvedValueOnce({ id: 'saved' });
    const view = render(<Support />);
    fireEvent.click(screen.getByText('Gửi đề nghị hỗ trợ'));
    fireEvent.change(await screen.findByLabelText('Tiêu đề'), { target: { value: 'Title' } });
    fireEvent.change(screen.getByLabelText('Mô tả ngắn'), { target: { value: 'Description' } });
    const send = screen.getByRole('button', { name: 'Gửi đề nghị' });
    fireEvent.click(send);
    expect(send).toBeDisabled();
    await act(async () => reject(new ApiError('TIMEOUT')));
    await screen.findByRole('button', { name: 'Thử lại' });
    state.session.verifying = true;
    view.rerender(<Support />);
    state.session.verifying = false;
    state.session.user = { ...state.session.user };
    view.rerender(<Support />);
    expect(await screen.findByLabelText('Tiêu đề')).toHaveValue('Title');
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(state.push).toHaveBeenCalledWith('/support-requests/saved'));
    const calls = state.services.supportWrite.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0].slice(0, 4)).toEqual(calls[1].slice(0, 4));
  });
  it('pins the key before dispatch, even on unmount and conflicting re-entry', async () => {
    state.services.supportWrite
      .mockReturnValueOnce(new Promise(() => {}))
      .mockRejectedValueOnce(new ApiError('IDEMPOTENCY_CONFLICT', 409))
      .mockResolvedValueOnce({ id: 'saved' });
    async function send(title: string) {
      const view = render(<Support />);
      fireEvent.click(screen.getByText('Gửi đề nghị hỗ trợ'));
      fireEvent.change(await screen.findByLabelText('Tiêu đề'), { target: { value: title } });
      fireEvent.change(screen.getByLabelText('Mô tả ngắn'), { target: { value: 'Private' } });
      fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));
      return view;
    }
    (await send('First')).unmount();
    const retry = await send('Different');
    await screen.findByText(/Mã yêu cầu đã gắn/);
    retry.unmount();
    await send('First');
    await waitFor(() => expect(state.push).toHaveBeenCalled());
    const keys = state.services.supportWrite.mock.calls.map((call) => call[3]);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    expect(sessionStorage.length).toBe(0);
  });
  it('explains unavailable recovery storage before submission', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error();
    });
    try {
      render(<Support />);
      fireEvent.click(screen.getByText('Gửi đề nghị hỗ trợ'));
      await screen.findByText(/quyền lưu trữ/);
      expect(state.services.supportWrite).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });
  it('blocks dispatch if the recovery key cannot be persisted', async () => {
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error();
    });
    try {
      render(<Support />);
      fireEvent.click(screen.getByText('Gửi đề nghị hỗ trợ'));
      fireEvent.change(await screen.findByLabelText('Tiêu đề'), { target: { value: 'Title' } });
      fireEvent.change(screen.getByLabelText('Mô tả ngắn'), { target: { value: 'Private' } });
      fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));
      await screen.findByText(/quyền lưu trữ/);
      expect(state.services.supportWrite).not.toHaveBeenCalled();
    } finally {
      write.mockRestore();
    }
  });
  it.each(['😀'.repeat(120), 'e\u0301'.repeat(120)])(
    'accepts a valid Unicode title without browser truncation',
    async (title) => {
      state.services.supportWrite.mockResolvedValue({ id: 'saved' });
      const controls = userEvent.setup();
      render(<Support />);
      fireEvent.click(screen.getByText('Gửi đề nghị hỗ trợ'));
      const input = await screen.findByLabelText('Tiêu đề');
      await controls.click(input);
      await controls.paste(title);
      expect(input).toHaveValue(title);
      fireEvent.change(screen.getByLabelText('Mô tả ngắn'), { target: { value: 'Description' } });
      await controls.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));
      await waitFor(() => expect(state.services.supportWrite).toHaveBeenCalledTimes(1));
      expect(state.services.supportWrite.mock.calls[0][2].title).toBe(title);
    },
  );
  it('requires review of a newer decision before another mutation', async () => {
    state.params = { id: 'one' };
    state.session.user = { id: 'admin', role: 'ADMIN', sessionGeneration: 'a' };
    const row = {
      id: 'one',
      title: 'Original',
      state: 'AWAITING_CLASSIFICATION',
      version: 1,
      history: [],
    };
    state.services.supportRead
      .mockResolvedValueOnce(row)
      .mockResolvedValue({ ...row, title: 'Revised', state: 'CLOSED', version: 2 });
    state.services.supportWrite.mockRejectedValue(new ApiError('STALE_VERSION', 409));
    render(<Support />);
    fireEvent.click(await screen.findByText('Đóng đề nghị', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'ngoài phạm vi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đóng đề nghị' }));
    const review = await screen.findByRole('button', { name: 'Tải lại và xem xét' });
    expect(screen.getByRole('button', { name: 'Đóng đề nghị' })).toBeDisabled();
    fireEvent.click(review);
    await screen.findByText('Revised');
    expect(state.services.supportWrite).toHaveBeenCalledTimes(1);
  });
  it('ignores a late create receipt after a session replacement', async () => {
    const receipt = Promise.withResolvers<{ id: string }>();
    state.services.supportWrite.mockReturnValueOnce(receipt.promise);
    const view = render(<Support />);
    fireEvent.click(screen.getByText('Gửi đề nghị hỗ trợ'));
    fireEvent.change(await screen.findByLabelText('Tiêu đề'), { target: { value: 'Title' } });
    fireEvent.change(screen.getByLabelText('Mô tả ngắn'), { target: { value: 'Private' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));
    const next = 'prl:support-submit:owner:new';
    sessionStorage.setItem(next, 'pending');
    state.session.user = { ...state.session.user, sessionGeneration: 'new' };
    view.rerender(<Support />);
    expect(state.services.supportWrite.mock.calls[0][4].aborted).toBe(true);
    await act(async () => receipt.resolve({ id: 'saved' }));
    expect(state.push).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue('Private')).not.toBeInTheDocument();
    expect(sessionStorage.getItem(next) === 'pending').toBe(true);
    expect(state.services.supportWrite).toHaveBeenCalledTimes(1);
  });
  it('discards late private data after a generation change', async () => {
    state.params = { id: 'one' };
    let finish!: (d: object) => void;
    state.services.supportRead
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockRejectedValue(new ApiError('NOT_FOUND', 404));
    const view = render(<Support />);
    state.session.user = { ...state.session.user, sessionGeneration: 'new' };
    view.rerender(<Support />);
    await screen.findByRole('alert');
    expect(state.services.supportRead.mock.calls[0][2].aborted).toBe(true);
    await act(async () => finish({ id: 'one', title: 'Private', history: [] }));
    expect(screen.queryByText('Private')).not.toBeInTheDocument();
  });
});

describe('Support booking requirements', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    sessionStorage.clear();
    state.session.verifying = false;
  });
  it.each([true, false])('uses current slots rather than stale detail (%s)', async (required) => {
    state.params = { id: 'one' };
    state.session.user = { id: 'owner', role: 'STUDENT', sessionGeneration: 'first' };
    const row = {
      id: 'one',
      title: 'Consultation',
      state: 'CLASSIFIED',
      version: 4,
      history: [],
      staff_name: 'Advisor',
      purpose_name: 'Purpose',
      duration_minutes: 30,
      requires_free_text: !required,
      needs_review: false,
    };
    state.services.supportRead.mockImplementation(async (_user, path) =>
      path.includes('/slots?')
        ? {
            date: '2026-12-15',
            timezone: 'Asia/Ho_Chi_Minh',
            configuration_revision: '2026-12-13T01:00:00Z',
            duration_minutes: 45,
            requires_free_text: required,
            slots: [{ starts_at: '2026-12-15T02:00:00Z', ends_at: '2026-12-15T02:45:00Z' }],
          }
        : row,
    );
    render(<Support />);
    fireEvent.click(await screen.findByText('Chọn giờ tư vấn'));
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2026-12-15' } });
    await screen.findByLabelText(/Giờ trống/);
    expect(screen.queryByLabelText('Nội dung gửi người tư vấn') !== null).toBe(required);
    expect(screen.getByText(/45 phút/)).toBeInTheDocument();
    expect(screen.queryByText(/30 phút/)).not.toBeInTheDocument();
    state.services.supportWrite.mockResolvedValue({ id: 'one', version: 5 });
    fireEvent.change(screen.getByLabelText(/Giờ trống/), {
      target: { value: '2026-12-15T02:00:00Z' },
    });
    if (required) {
      fireEvent.change(screen.getByLabelText('Nội dung gửi người tư vấn'), {
        target: { value: '   ' },
      });
      fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form')!);
      expect(state.services.supportWrite).not.toHaveBeenCalled();
      fireEvent.input(screen.getByLabelText('Nội dung gửi người tư vấn'), {
        target: { value: ' Academic advice ' },
      });
    }
    fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form')!);
    await waitFor(() => expect(state.services.supportWrite).toHaveBeenCalledTimes(1));
    expect(state.services.supportWrite.mock.calls[0][2]).toEqual({
      expected_version: 4,
      starts_at: '2026-12-15T02:00:00Z',
      ...(required ? { description: 'Academic advice' } : {}),
    });
  });
});

it('blocks malformed slots and recovers through retry', async () => {
  state.params = { id: 'one' };
  state.session.user = { id: 'owner', role: 'STUDENT', sessionGeneration: 'first' };
  const detail = {
    id: 'one',
    title: 'Request',
    state: 'CLASSIFIED',
    version: 2,
    history: [],
    needs_review: false,
  };
  let valid = false;
  state.services.supportRead.mockImplementation(async (_user, path) =>
    !path.includes('/slots?')
      ? detail
      : {
          date: '2026-12-15',
          timezone: 'Asia/Ho_Chi_Minh',
          configuration_revision: '2026-12-13T01:00:00Z',
          duration_minutes: 45,
          ...(valid ? { requires_free_text: false } : {}),
          slots: [],
        },
  );
  render(<Support />);
  fireEvent.click(await screen.findByText('Chọn giờ tư vấn'));
  fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2026-12-15' } });
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: 'Xác nhận đặt lịch' })).not.toBeInTheDocument();
  valid = true;
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  await screen.findByText('Không còn giờ trống. Hãy chọn ngày khác.');
});

it.each([false, true])(
  'recovers a booking failure without changing an uncertain intent (%s)',
  async (unknown) => {
    state.params = { id: 'one' };
    state.session.user = { id: 'owner', role: 'STUDENT', sessionGeneration: 'first' };
    const row = {
      id: 'one',
      title: 'Request',
      state: 'CLASSIFIED',
      version: 2,
      history: [],
      needs_review: false,
    };
    state.services.supportRead.mockImplementation(async (_user, path) =>
      !path.includes('/slots?')
        ? row
        : {
            date: '2026-12-15',
            timezone: 'Asia/Ho_Chi_Minh',
            configuration_revision: '2026-12-13T01:00:00Z',
            duration_minutes: 45,
            requires_free_text: false,
            slots: [{ starts_at: '2026-12-15T02:00:00Z', ends_at: '2026-12-15T02:45:00Z' }],
          },
    );
    state.services.supportWrite
      .mockRejectedValueOnce(
        new ApiError(unknown ? 'SERVICE_UNAVAILABLE' : 'VALIDATION_ERROR', unknown ? 503 : 422),
      )
      .mockResolvedValue({ id: 'one', version: 3 });
    render(<Support />);
    fireEvent.click(await screen.findByText('Chọn giờ tư vấn'));
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2026-12-15' } });
    fireEvent.change(await screen.findByLabelText(/Giờ trống/), {
      target: { value: '2026-12-15T02:00:00Z' },
    });
    fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form')!);
    fireEvent.click(
      await screen.findByRole('button', { name: unknown ? 'Thử lại' : 'Tải lại và xem xét' }),
    );
    if (unknown) {
      await waitFor(() => expect(state.services.supportWrite).toHaveBeenCalledTimes(2));
      const calls = state.services.supportWrite.mock.calls;
      expect(calls[1].slice(0, 4)).toEqual(calls[0].slice(0, 4));
    } else {
      await screen.findByText('Chọn giờ tư vấn');
      expect(screen.queryByRole('button', { name: 'Xác nhận đặt lịch' })).not.toBeInTheDocument();
      expect(state.services.supportWrite).toHaveBeenCalledTimes(1);
    }
  },
);
