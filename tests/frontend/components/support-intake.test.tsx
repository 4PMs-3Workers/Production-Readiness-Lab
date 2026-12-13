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
  it('refreshes a stale slot assignment and waits for the student to review it', async () => {
    state.params = { id: 'request' };
    const previous = {
      id: 'request',
      title: 'Study guidance',
      state: 'CLASSIFIED',
      version: 4,
      staff_name: 'Previous advisor',
      purpose_name: 'Study planning',
      guidance: 'Choose a suitable time',
      history: [],
    };
    const current = { ...previous, version: 5, staff_name: 'Current advisor' };
    let details = 0;
    state.services.supportRead.mockImplementation(async (_user, path) => {
      if (path.includes('/slots?')) {
        if (path.includes('expected_version=4')) throw new ApiError('STALE_VERSION', 409);
        return { timezone: 'Asia/Ho_Chi_Minh', slots: [] };
      }
      details++;
      return details === 1 ? previous : current;
    });

    render(<Support />);
    await screen.findByText(/Previous advisor/);
    fireEvent.click(screen.getByText('Chọn giờ tư vấn', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2027-01-05' } });

    await screen.findByRole('button', { name: 'Đã xem, chọn lại giờ' });
    expect(screen.getByText(/Current advisor/)).toBeVisible();
    expect(state.services.supportRead.mock.calls.map((call) => call[1])).toEqual([
      '/support-requests/request',
      '/support-requests/request/slots?expected_version=4&date=2027-01-05',
      '/support-requests/request',
    ]);
    expect(state.services.supportWrite).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Đã xem, chọn lại giờ' }));
    fireEvent.click(screen.getByText('Chọn giờ tư vấn', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2027-01-06' } });
    await waitFor(() =>
      expect(state.services.supportRead.mock.calls.map((call) => call[1])).toContain(
        '/support-requests/request/slots?expected_version=5&date=2027-01-06',
      ),
    );
    expect(state.services.supportWrite).not.toHaveBeenCalled();
  });
  it('keeps transient slot failures on the same read and does not refresh the detail', async () => {
    state.params = { id: 'request' };
    const row = {
      id: 'request',
      title: 'Study guidance',
      state: 'CLASSIFIED',
      version: 4,
      staff_name: 'Current advisor',
      purpose_name: 'Study planning',
      history: [],
    };
    state.services.supportRead.mockImplementation(async (_user, path) => {
      if (path.includes('/slots?')) {
        if (state.services.supportRead.mock.calls.filter((call) => call[1] === path).length === 1)
          throw new ApiError('SERVICE_UNAVAILABLE', 503);
        return { timezone: 'Asia/Ho_Chi_Minh', slots: [] };
      }
      return row;
    });

    render(<Support />);
    await screen.findByText(/Current advisor/);
    fireEvent.click(screen.getByText('Chọn giờ tư vấn', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2027-01-05' } });
    const retry = await screen.findByRole('button', { name: 'Thử lại' });
    fireEvent.click(retry);

    await waitFor(() => expect(state.services.supportRead).toHaveBeenCalledTimes(3));
    expect(state.services.supportRead.mock.calls.map((call) => call[1])).toEqual([
      '/support-requests/request',
      '/support-requests/request/slots?expected_version=4&date=2027-01-05',
      '/support-requests/request/slots?expected_version=4&date=2027-01-05',
    ]);
    expect(state.services.supportWrite).not.toHaveBeenCalled();
  });
  it('removes booking when a stale slot read refreshes to a closed request', async () => {
    state.params = { id: 'request' };
    const row = {
      id: 'request',
      title: 'Study guidance',
      state: 'CLASSIFIED',
      version: 4,
      staff_name: 'Previous advisor',
      history: [],
    };
    const closed = {
      ...row,
      state: 'CLOSED',
      version: 5,
      close_reason: 'No longer needed',
    };
    let details = 0;
    state.services.supportRead.mockImplementation(async (_user, path) => {
      if (path.includes('/slots?')) throw new ApiError('INVALID_STATE', 409);
      details++;
      return details === 1 ? row : closed;
    });

    render(<Support />);
    await screen.findByText(/Previous advisor/);
    fireEvent.click(screen.getByText('Chọn giờ tư vấn', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2027-01-05' } });

    await screen.findByText('Lý do đóng · No longer needed');
    expect(screen.queryByText('Chọn giờ tư vấn')).not.toBeInTheDocument();
    expect(state.services.supportWrite).not.toHaveBeenCalled();
  });
  it('keeps booking locked when refreshing the detail fails and retries the detail', async () => {
    state.params = { id: 'request' };
    const row = {
      id: 'request',
      title: 'Study guidance',
      state: 'CLASSIFIED',
      version: 4,
      staff_name: 'Previous advisor',
      history: [],
    };
    let details = 0;
    state.services.supportRead.mockImplementation(async (_user, path) => {
      if (path.includes('/slots?')) throw new ApiError('STALE_VERSION', 409);
      details++;
      if (details === 2) throw new ApiError('SERVICE_UNAVAILABLE', 503);
      return details === 1 ? row : { ...row, version: 5, staff_name: 'Current advisor' };
    });

    render(<Support />);
    await screen.findByText(/Previous advisor/);
    fireEvent.click(screen.getByText('Chọn giờ tư vấn', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2027-01-05' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));

    await screen.findByRole('button', { name: 'Đã xem, chọn lại giờ' });
    expect(screen.getByText(/Current advisor/)).toBeVisible();
    expect(state.services.supportRead.mock.calls.map((call) => call[1])).toEqual([
      '/support-requests/request',
      '/support-requests/request/slots?expected_version=4&date=2027-01-05',
      '/support-requests/request',
      '/support-requests/request',
    ]);
    expect(state.services.supportWrite).not.toHaveBeenCalled();
  });
  it('ignores an old date response after a newer date discovers a stale assignment', async () => {
    state.params = { id: 'request' };
    const row = {
      id: 'request',
      title: 'Study guidance',
      state: 'CLASSIFIED',
      version: 4,
      staff_name: 'Previous advisor',
      history: [],
    };
    let finishOld!: (slots: object) => void;
    const oldRead = new Promise((resolve) => {
      finishOld = resolve;
    });
    let details = 0;
    state.services.supportRead.mockImplementation(async (_user, path) => {
      if (path.includes('/slots?')) {
        if (path.includes('date=2027-01-05')) return oldRead;
        throw new ApiError('STALE_VERSION', 409);
      }
      details++;
      return details === 1 ? row : { ...row, version: 5, staff_name: 'Current advisor' };
    });

    render(<Support />);
    await screen.findByText(/Previous advisor/);
    fireEvent.click(screen.getByText('Chọn giờ tư vấn', { selector: 'summary' }));
    const date = screen.getByLabelText('Ngày tư vấn');
    fireEvent.change(date, { target: { value: '2027-01-05' } });
    await waitFor(() => expect(state.services.supportRead).toHaveBeenCalledTimes(2));
    const oldSignal = state.services.supportRead.mock.calls[1][2] as AbortSignal;
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), {
      target: { value: '2027-01-06' },
    });

    await screen.findByRole('button', { name: 'Đã xem, chọn lại giờ' });
    expect(oldSignal.aborted).toBe(true);
    await act(async () =>
      finishOld({
        timezone: 'Asia/Ho_Chi_Minh',
        slots: [{ starts_at: '2027-01-05T09:00:00+07:00', ends_at: '2027-01-05T09:45:00+07:00' }],
      }),
    );
    expect(screen.queryByText(/09:00/)).not.toBeInTheDocument();
    expect(state.services.supportWrite).not.toHaveBeenCalled();
  });
  it('aborts a pending slot read when the active account changes', async () => {
    state.params = { id: 'request' };
    const row = {
      id: 'request',
      title: 'Owner request',
      state: 'CLASSIFIED',
      version: 4,
      staff_name: 'Owner advisor',
      history: [],
    };
    const otherAccount = {
      ...row,
      title: 'Other account request',
      state: 'CLOSED',
      version: 2,
      staff_name: undefined,
      close_reason: 'Closed for this account',
    };
    let finishSlots!: (slots: object) => void;
    const oldSlots = new Promise((resolve) => {
      finishSlots = resolve;
    });
    state.services.supportRead.mockImplementation(async (user, path) => {
      if (user.id === 'owner' && path.includes('/slots?')) return oldSlots;
      return user.id === 'owner' ? row : otherAccount;
    });

    const view = render(<Support />);
    await screen.findByText(/Owner advisor/);
    fireEvent.click(screen.getByText('Chọn giờ tư vấn', { selector: 'summary' }));
    fireEvent.change(screen.getByLabelText('Ngày tư vấn'), { target: { value: '2027-01-05' } });
    await waitFor(() => expect(state.services.supportRead).toHaveBeenCalledTimes(2));
    const oldSignal = state.services.supportRead.mock.calls[1][2] as AbortSignal;

    state.session.user = { id: 'other', role: 'STUDENT', sessionGeneration: 'second' };
    view.rerender(<Support />);
    await screen.findByText('Lý do đóng · Closed for this account');
    expect(oldSignal.aborted).toBe(true);
    await act(async () =>
      finishSlots({
        timezone: 'Asia/Ho_Chi_Minh',
        slots: [{ starts_at: '2027-01-05T09:00:00+07:00', ends_at: '2027-01-05T09:45:00+07:00' }],
      }),
    );
    expect(screen.queryByText(/09:00/)).not.toBeInTheDocument();
    expect(screen.queryByText('Owner request')).not.toBeInTheDocument();
    expect(state.services.supportWrite).not.toHaveBeenCalled();
  });
});
