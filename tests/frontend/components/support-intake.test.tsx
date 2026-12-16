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

describe('ADMIN advisor pagination', () => {
  const path = '/admin/support-requests/one/candidates?purpose_id=';
  const first = { items: [{ id: 'a', name: 'Advisor A' }], next_cursor: 'after+/=' };
  const replacement = { items: [{ id: 'b', name: 'Advisor B' }], next_cursor: null };
  const empty = { items: [], next_cursor: null };
  const back = () => screen.getByRole('button', { name: 'Về đầu danh sách' });
  const advisor = () => screen.getByRole('combobox', { name: 'Người tư vấn' });
  const more = () => screen.getByRole('button', { name: 'Xem thêm người tư vấn' });

  beforeEach(() => {
    vi.resetAllMocks();
    state.params = { id: 'one' };
    state.session.user = { id: 'admin', role: 'ADMIN', sessionGeneration: 'first' };
    state.services.supportRead.mockResolvedValueOnce({
      id: 'one',
      title: 'Request',
      state: 'AWAITING_CLASSIFICATION',
      version: 1,
      history: [],
    });
    state.services.listAdminPurposes.mockResolvedValue({
      items: [
        { id: 'p', name: 'Purpose P' },
        { id: 'q', name: 'Purpose Q' },
      ],
      total: 2,
    });
  });

  async function openPicker() {
    const user = userEvent.setup();
    render(<Support />);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Nhu cầu' }), 'p');
    return user;
  }

  it('refetches the same first page from an empty continuation without classifying', async () => {
    state.services.supportRead
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce({ ...first, next_cursor: null });
    const user = await openPicker();
    await user.selectOptions(advisor(), 'a');
    await user.click(more());
    expect(screen.getByRole('status')).toHaveTextContent('trang này');
    expect(screen.queryByText(/Kiểm tra hồ sơ/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lưu phân loại' })).not.toBeInTheDocument();
    await user.tab();
    expect(back()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(advisor()).toHaveValue('');
    expect(screen.queryByText('Về đầu danh sách')).not.toBeInTheDocument();
    expect(state.services.supportRead.mock.calls.slice(1).map((call) => call[1])).toEqual([
      path + 'p',
      path + 'p&cursor=after%2B%2F%3D',
      path + 'p',
    ]);
    await user.selectOptions(advisor(), 'a');
    expect(advisor()).toHaveValue('a');
    expect(state.services.supportWrite).not.toHaveBeenCalled();
  });

  it('only gives profile and assignment guidance on an empty first page', async () => {
    state.services.supportRead.mockResolvedValueOnce(empty);
    await openPicker();
    expect(screen.getByRole('status')).toHaveTextContent(/Kiểm tra hồ sơ và phân công/);
    expect(screen.queryByText('Về đầu danh sách')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lưu phân loại' })).not.toBeInTheDocument();
  });

  it('offers retry for a failed continuation and keeps the independent return action', async () => {
    state.services.supportRead
      .mockResolvedValueOnce(first)
      .mockRejectedValueOnce(new ApiError('UNAVAILABLE', 503))
      .mockResolvedValueOnce(replacement);
    const user = await openPicker();
    await user.click(more());
    expect(screen.getByRole('alert')).toHaveFocus();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(back()).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(state.services.supportRead.mock.calls[3][1]).toBe(path + 'p&cursor=after%2B%2F%3D');
    expect(screen.getByRole('option', { name: 'Advisor B' })).toBeInTheDocument();
    expect(advisor()).toHaveValue('');
    expect(back()).toBeEnabled();
    expect(state.services.supportWrite).not.toHaveBeenCalled();
  });

  it('retries a failed first read without suggesting that no advisor matches', async () => {
    state.services.supportRead.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(first);
    const user = await openPicker();
    expect(screen.getByRole('alert')).toHaveFocus();
    expect(screen.queryByText(/Không có người tư vấn|trang này/)).not.toBeInTheDocument();
    expect(screen.queryByText('Về đầu danh sách')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(advisor()).toHaveValue('');
    expect(state.services.supportRead.mock.calls[2][1]).toBe(path + 'p');
  });

  it.each(['return', 'change purpose'])(
    'ignores the late continuation after %s',
    async (action) => {
      const pending = Promise.withResolvers<typeof first>();
      state.services.supportRead
        .mockResolvedValueOnce(first)
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce(replacement);
      const user = await openPicker();
      await user.selectOptions(advisor(), 'a');
      await user.click(more());
      expect(screen.queryByRole('combobox', { name: 'Người tư vấn' })).not.toBeInTheDocument();
      expect(back()).toBeEnabled();
      if (action === 'return') await user.click(back());
      else await user.selectOptions(screen.getByRole('combobox', { name: 'Nhu cầu' }), 'q');
      const calls = state.services.supportRead.mock.calls;
      expect(calls[2][2].aborted).toBe(true);
      expect(calls[3][1]).toBe(path + (action === 'return' ? 'p' : 'q'));
      expect(advisor()).toHaveValue('');
      await user.selectOptions(advisor(), 'b');
      await act(async () => pending.resolve(first));
      expect(advisor()).toHaveValue('b');
      expect(screen.queryByRole('option', { name: 'Advisor A' })).not.toBeInTheDocument();
      expect(screen.queryByText('Về đầu danh sách')).not.toBeInTheDocument();
      expect(state.services.supportWrite).not.toHaveBeenCalled();
    },
  );

  it('rejects an obsolete option and refreshes the current page before another save', async () => {
    state.services.supportRead
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(replacement)
      .mockResolvedValueOnce(replacement);
    const user = await openPicker();
    await user.selectOptions(advisor(), 'a');
    await user.click(more());
    expect(advisor()).toHaveValue('');
    // Simulate a stale option retained by the browser outside React's current page.
    advisor().append(new Option('Obsolete', 'a'));
    await user.selectOptions(advisor(), 'a');
    await user.type(screen.getByLabelText('Lý do và hướng dẫn'), 'Review');
    await user.click(screen.getByRole('button', { name: 'Lưu phân loại' }));
    expect(state.services.supportWrite).not.toHaveBeenCalled();
    expect(state.services.supportRead.mock.calls[3][1]).toBe(path + 'p&cursor=after%2B%2F%3D');
    expect(advisor()).toHaveValue('');
  });

  it('clears the picker if eligibility changes between the read and classification', async () => {
    state.services.supportRead.mockResolvedValueOnce(first);
    state.services.supportWrite.mockRejectedValueOnce(new ApiError('STAFF_NOT_ELIGIBLE', 409));
    const user = await openPicker();
    await user.selectOptions(advisor(), 'a');
    await user.type(screen.getByLabelText('Lý do và hướng dẫn'), 'Review');
    await user.click(screen.getByRole('button', { name: 'Lưu phân loại' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Phân công tư vấn đã thay đổi/);
    expect(screen.getByRole('button', { name: 'Tải lại và xem xét' })).toBeEnabled();
    expect(screen.queryByRole('option', { name: 'Advisor A' })).not.toBeInTheDocument();
    expect(state.services.supportWrite).toHaveBeenCalledTimes(1);
  });
});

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
