import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import {
  StudentWorkspace,
  createStudentHost,
} from '../../../src/mobile/features/student/workspace';
import {
  appointment,
  body,
  context,
  history,
  id,
  mockSession,
  ok,
  page,
  preview,
  proposal,
  purpose,
  receipt,
  routing,
  staff,
  userId,
  vault,
} from './fixtures';

function setup() {
  const navigate = jest.fn();
  const changed = jest.fn();
  const partner = jest.fn();
  const read = jest.fn(async (path: string) => {
    switch (path.split('?')[0]) {
      case '/appointments':
        if (path.includes('status=CHANGE_PENDING')) return ok(page());
        return ok(
          page({
            ...appointment,
            status: 'UPCOMING',
            starts_at: '2099-01-02T01:00:00Z',
            ends_at: '2099-01-02T01:30:00Z',
          }),
        );
      case '/students/me':
        return ok({
          id: userId,
          role: 'STUDENT',
          name: 'Sinh viên A',
          email: 'a@example.invalid',
          faculty: 'Khoa cũ',
          major: null,
          gender: null,
          student_code: null,
        });
      case '/students/me/routing':
        return ok(routing);
      case '/purposes':
        return ok(page({ ...purpose, code: 'OTHER', name: 'Khác' }, purpose));
      case '/staff':
        return ok(page(staff));
      case '/booking-context':
        return ok(context);
      case '/availability':
        return ok(preview);
      case '/appointments/' + id:
        return ok(appointment);
      case '/appointments/' + id + '/change-proposals':
        return ok(history);
      default:
        throw new Error('unexpected read');
    }
  });
  const verifiedPost = jest.fn(async (_path: string, _data: object, dispatch: () => void) => {
    dispatch();
    return ok(receipt);
  });
  const host = createStudentHost(mockSession({ read, verifiedPost }), vault().store, {
    navigate,
    changed,
    support: (route) => partner(route.name),
    inbox: () => partner('inbox'),
  });
  return { host, navigate, changed, partner, verifiedPost, read };
}
async function press(name: string | RegExp) {
  await fireEvent.press(await screen.findByRole('button', { name }));
}
it('shows the nearest pending appointment from page two ahead of upcoming appointments', async () => {
  const { host, read } = setup();
  const original = read.getMockImplementation()!;
  read.mockImplementation(async (path) => {
    if (!path.includes('status=CHANGE_PENDING')) return original(path);
    const row = {
      ...appointment,
      status: 'CHANGE_PENDING',
      starts_at: '2099-01-01T01:00:00Z',
      ends_at: '2099-01-01T01:30:00Z',
    };
    if (path.includes('page=2&')) return ok({ ...page(row), page: 2, total: 21 });
    const later = {
      ...row,
      location: 'A101',
      starts_at: '2099-01-03T01:00:00Z',
      ends_at: '2099-01-03T01:30:00Z',
    };
    return ok({ ...page(...Array(20).fill(later)), total: 21 });
  });
  await render(<StudentWorkspace host={host} route={{ name: 'home' }} refreshEpoch={0} />);
  expect(await screen.findByText('Chờ phản hồi đổi lịch')).toBeTruthy();
  expect(screen.getByText('B204')).toBeTruthy();
});
it('opens the upcoming appointment and booking actions from the dashboard', async () => {
  const { host, navigate } = setup();
  await render(<StudentWorkspace host={host} route={{ name: 'home' }} refreshEpoch={0} />);
  await press('Xem chi tiết lịch hẹn');
  expect(navigate).toHaveBeenCalledWith({ name: 'detail', id });
  await press('Bắt đầu đặt lịch');
  expect(navigate).toHaveBeenCalledWith({ name: 'booking' });
  await press('Xem lịch đã đặt');
  expect(navigate).toHaveBeenCalledWith({ name: 'appointments' });
});
it('routes home and support via the host', async () => {
  const { host, navigate, partner } = setup();
  await render(<StudentWorkspace host={host} route={{ name: 'home' }} refreshEpoch={0} />);
  await press('Hỗ trợ');
  await press('Thông báo');
  await press('Hồ sơ');
  expect(partner.mock.calls).toEqual([['support'], ['inbox']]);
  expect(navigate).toHaveBeenCalledWith({ name: 'profile' });
});
it('books a verified server slot and invalidates a selection on resume', async () => {
  const { host, navigate, verifiedPost, changed, partner } = setup();
  const view = (epoch: number) => (
    <StudentWorkspace host={host} route={{ name: 'booking' }} refreshEpoch={epoch} />
  );
  const tree = await render(view(0));
  await press(/Chưa tìm thấy/);
  expect(partner).toHaveBeenCalledWith('support-new');
  expect(screen.queryByText(/Khác/)).toBeNull();
  await press(/Học tập/);
  await press(/Tư vấn viên/);
  await press('25/12/2026');
  await press(/06:15:34/);
  await fireEvent.changeText(screen.getByLabelText('Nội dung bắt buộc'), '  ');
  await press('Xem lại');
  expect(screen.queryByText('Xác nhận đặt lịch')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Nội dung bắt buộc'), body.description);
  await press('Xem lại');
  await tree.rerender(view(1));
  expect(screen.queryByText('Xác nhận đặt lịch')).toBeNull();
  await press(/06:15:34/);
  expect(screen.getByLabelText('Nội dung bắt buộc').props.value).toBe(body.description);
  await press('Xem lại');
  await press('Xác nhận đặt lịch');
  await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'detail', id }));
  expect(verifiedPost).toHaveBeenCalledWith('/appointments', body, expect.any(Function), {
    'Idempotency-Key': 'immutable-key',
  });
  expect(changed).toHaveBeenCalledTimes(1);
});
it('avoids redirecting a linked past decision and requires decline confirmation', async () => {
  const { host, verifiedPost } = setup();
  const tree = await render(
    <StudentWorkspace
      host={host}
      route={{ name: 'detail', id, proposalId: id }}
      refreshEpoch={0}
    />,
  );
  expect(await screen.findByText('B204')).toBeTruthy();
  expect(screen.queryByText('Đồng ý đổi lịch')).toBeNull();
  await tree.rerender(
    <StudentWorkspace host={host} route={{ name: 'detail', id }} refreshEpoch={0} />,
  );
  await press('Từ chối và hủy lịch');
  expect(screen.getByText(/Từ chối sẽ hủy cả lịch hẹn/)).toBeTruthy();
  expect(verifiedPost).not.toHaveBeenCalled();
});

it('keeps legacy profile data read-only and refuses incomplete routing', async () => {
  const { host, read, verifiedPost } = setup();
  const missing = ok({ ...routing, is_complete: false, faculty_id: null, faculty_name: null });
  read
    .mockResolvedValueOnce(
      ok({
        id: userId,
        role: 'STUDENT',
        name: 'Sinh viên A',
        email: 'a@example.invalid',
        faculty: 'Khoa cũ',
        major: null,
        gender: null,
        student_code: null,
      }),
    )
    .mockResolvedValueOnce(missing);
  const tree = await render(
    <StudentWorkspace host={host} route={{ name: 'profile' }} refreshEpoch={0} />,
  );
  expect(await screen.findByText(/Khoa cũ/)).toBeTruthy();
  expect(screen.getByText(/Liên hệ quản trị viên/)).toBeTruthy();
  read.mockResolvedValueOnce(missing);
  await tree.rerender(
    <StudentWorkspace host={host} route={{ name: 'booking' }} refreshEpoch={0} />,
  );
  expect(await screen.findByText(/Liên hệ quản trị viên/)).toBeTruthy();
  expect(
    read.mock.calls.some(([path]) => path.startsWith('/staff') || path.startsWith('/purposes')),
  ).toBe(false);
  expect(verifiedPost).not.toHaveBeenCalled();
});

it('resets out-of-range pages and returns to page one on filter changes', async () => {
  const { host, read } = setup();
  let requests = 0;
  read.mockImplementation(async (path) => {
    if (path === '/booking-context') return ok(context);
    requests++;
    if (requests === 1)
      return ok({
        ...page(
          ...Array.from({ length: 20 }, (_, index) => ({
            ...appointment,
            id: id.slice(0, -2) + String(index).padStart(2, '0'),
          })),
        ),
        total: 21,
      });
    if (requests === 2) return ok({ ...page(), page: 2, total: 1 });
    return ok(requests === 3 ? page(appointment) : page());
  });
  await render(<StudentWorkspace host={host} route={{ name: 'appointments' }} refreshEpoch={0} />);
  await press('Trang tiếp');
  expect(await screen.findByText(/1 kết quả • Trang 1\/1/)).toBeTruthy();
  await press('Vắng mặt');
  expect(await screen.findByText('Chưa có lịch hẹn phù hợp.')).toBeTruthy();
  expect(read.mock.calls.map(([path]) => path)).toContain(
    '/appointments?page=1&page_size=20&status=NO_SHOW',
  );
});

it('refreshes an unavailable slot before POST and blocks a stale confirmation', async () => {
  const { host, read, verifiedPost } = setup();
  await render(<StudentWorkspace host={host} route={{ name: 'booking' }} refreshEpoch={0} />);
  await press(/Học tập/);
  await press(/Tư vấn viên/);
  await press('25/12/2026');
  await press(/06:15:34/);
  await fireEvent.changeText(screen.getByLabelText('Nội dung bắt buộc'), body.description);
  await press('Xem lại');
  read.mockResolvedValueOnce(ok(context)).mockResolvedValueOnce(ok({ ...preview, slots: [] }));
  await press('Xác nhận đặt lịch');
  expect(await screen.findByText(/Dữ liệu đã thay đổi/)).toBeTruthy();
  expect(screen.queryByText('Xác nhận đặt lịch')).toBeNull();
  expect(verifiedPost).not.toHaveBeenCalled();
});

it('shows quota conflict with no optimistic success or hardcoded count', async () => {
  const { host, verifiedPost, navigate } = setup();
  verifiedPost.mockImplementationOnce(async (_path, _data, dispatch) => {
    dispatch();
    return {
      status: 409,
      data: { error: { code: 'BOOKING_QUOTA_EXCEEDED', message: 'internal', request_id: 'abc' } },
    };
  });
  await render(<StudentWorkspace host={host} route={{ name: 'booking' }} refreshEpoch={0} />);
  await press(/Học tập/);
  await press(/Tư vấn viên/);
  await press('25/12/2026');
  await press(/06:15:34/);
  await fireEvent.changeText(screen.getByLabelText('Nội dung bắt buộc'), body.description);
  await press('Xem lại');
  await press('Xác nhận đặt lịch');
  expect(await screen.findByText(/Đã đạt giới hạn/)).toBeTruthy();
  expect(screen.queryByText(/internal/)).toBeNull();
  expect(navigate).not.toHaveBeenCalled();
  expect(screen.queryByText('Xác nhận đặt lịch')).toBeNull();
});

it('requires explicit retry of the identical cancellation after a read error', async () => {
  const { host, verifiedPost, changed } = setup();
  verifiedPost.mockImplementationOnce(async (_path, _data, dispatch) => {
    dispatch();
    throw new Error('lost');
  });
  verifiedPost.mockImplementationOnce(async (_path, _data, dispatch) => {
    dispatch();
    return ok({ id, status: 'CANCELLED', cancelled_at: receipt.created_at });
  });
  await render(<StudentWorkspace host={host} route={{ name: 'detail', id }} refreshEpoch={0} />);
  await fireEvent.changeText(await screen.findByLabelText(/Lý do hủy/), '  A  ');
  await press('Hủy lịch');
  expect(verifiedPost).not.toHaveBeenCalled();
  await press('Xác nhận • Hủy lịch');
  expect(await screen.findByText(/Chưa xác định/)).toBeTruthy();
  expect(changed).not.toHaveBeenCalled();
  await press(/Thử lại đúng thao tác/);
  expect(await screen.findByText(/Máy chủ đã xác nhận thao tác/)).toBeTruthy();
  expect(verifiedPost.mock.calls.map(([url, payload]) => [url, payload])).toEqual(
    Array(2).fill(['/appointments/' + id + '/cancel', { reason: '  A  ' }]),
  );
  expect(changed).toHaveBeenCalledTimes(1);
});

it.each([null, 1, 2])(
  'shows the effective current room after a newer room save (created version %s)',
  async (createdVersion) => {
    const { host, read, verifiedPost } = setup();
    const original = read.getMockImplementation()!;
    read.mockImplementation(async (path) => {
      if (path.endsWith('/change-proposals?page=1&page_size=20'))
        return ok({
          ...history,
          items: [{ ...proposal, created_version: createdVersion, proposed_location: 'A101' }],
          total: 1,
          context: { ...history.context, proposal_version: 3 },
        });
      return original(path);
    });
    await render(<StudentWorkspace host={host} route={{ name: 'detail', id }} refreshEpoch={0} />);
    await press('Đồng ý đổi lịch');
    expect(await screen.findByText('Phòng áp dụng khi đồng ý • B204')).toBeTruthy();
    expect(screen.getAllByText('Phòng trong đề nghị • A101').length).toBeGreaterThan(0);
    expect(verifiedPost).not.toHaveBeenCalled();
  },
);

it('reloads the purpose catalog and clears dependent choices after duration changes', async () => {
  const { host, read, verifiedPost } = setup();
  const original = read.getMockImplementation()!;
  await render(<StudentWorkspace host={host} route={{ name: 'booking' }} refreshEpoch={0} />);
  await press(/Học tập/);
  await press(/Tư vấn viên/);
  read.mockImplementation(async (path) => {
    if (path.startsWith('/availability'))
      return ok({
        ...preview,
        slots: preview.slots.map((slot) => ({
          ...slot,
          ends_at: new Date(Date.parse(slot.ends_at) + 15 * 60000).toISOString(),
        })),
      });
    if (path.startsWith('/purposes')) return ok(page({ ...purpose, duration_minutes: 45 }));
    return original(path);
  });
  await press('25/12/2026');
  expect(await screen.findByText(/Nhu cầu tư vấn đã thay đổi/)).toBeTruthy();
  await press('Thử lại');
  expect(await screen.findByRole('button', { name: /Học tập/ })).toBeTruthy();
  expect(screen.queryByText('Xác nhận đặt lịch')).toBeNull();
  await press(/Học tập/);
  await press(/Tư vấn viên/);
  await press('25/12/2026');
  expect(await screen.findByRole('button', { name: /06:15:34/ })).toBeTruthy();
  expect(verifiedPost).not.toHaveBeenCalled();
});

it('shows the proposal room when no newer room was saved', async () => {
  const { host, read } = setup();
  const original = read.getMockImplementation()!;
  read.mockImplementation(async (path) =>
    path.includes('/change-proposals?')
      ? ok({
          ...history,
          items: [{ ...proposal, created_version: 2, proposed_location: 'A101' }],
          total: 1,
        })
      : original(path),
  );
  await render(<StudentWorkspace host={host} route={{ name: 'detail', id }} refreshEpoch={0} />);
  await press('Đồng ý đổi lịch');
  expect(await screen.findByText('Phòng áp dụng khi đồng ý • A101')).toBeTruthy();
});
