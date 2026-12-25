import { render, fireEvent, screen } from '@testing-library/react-native';
import { AccountForm } from '../../../src/mobile/components/admin/accounts';
import { PolicyEditor } from '../../../src/mobile/components/admin/configuration';
import { staffBody, Assignments } from '../../../src/mobile/components/admin/assignments';
import type { AdminService } from '../../../src/mobile/lib/admin/service';
import { MobileApiError } from '../../../src/mobile/lib/api/errors';
import { account } from '../../../src/mobile/lib/admin/contracts';
const mockRefresh = jest.fn();
jest.mock('../../../src/mobile/lib/session/session-provider', () => ({
  useMobileSession: () => ({ refreshSession: mockRefresh }),
}));
const stamp = '2026-12-24T13:14:15.123456Z';
const target = account({
  id: 'target',
  name: 'Test',
  email: 'user@example.invalid',
  role: 'STAFF',
  is_active: true,
  faculty: null,
  major: null,
  student_code: null,
  gender: null,
  updated_at: stamp,
  deleted_at: null,
});
const data = {
  updated_at: stamp,
  timezone: 'UTC',
  start_step_minutes: 15,
  booking_horizon_days: 8,
  max_active_appointments: 5,
  windows: [{ weekday: 1, opens_at: '08:00:11', closes_at: '09:00:01' }],
};
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
test('keeps quota and precise hours in one draft, compares conflict without resending', async () => {
  const savePolicy = jest
    .fn()
    .mockRejectedValue(
      new MobileApiError(
        'BOOKING_CONFIGURATION_VERSION_CONFLICT',
        409,
        undefined,
        undefined,
        'rejected',
      ),
    );
  const api = {
    savePolicy,
    policy: async () => ({ ...data, max_active_appointments: 8 }),
  } as unknown as AdminService;
  await render(<PolicyEditor api={api} original={data} done={jest.fn()} />);
  await fireEvent.changeText(screen.getByLabelText(/Giới hạn lịch/), '6');
  await press('Giờ phục vụ');
  await fireEvent.changeText(screen.getByLabelText(/Đóng cửa/), '10:11:12');
  await press('Chính sách');
  expect(screen.getByDisplayValue('6')).toBeTruthy();
  await press('Lưu thay đổi');
  expect(await screen.findByText(/Giới hạn 8 lịch/)).toBeTruthy();
  expect(screen.getByText(/Giới hạn 6 lịch/)).toBeTruthy();
  expect(savePolicy).toHaveBeenCalledTimes(1);
  expect(savePolicy).toHaveBeenCalledWith(
    expect.objectContaining({
      expected_updated_at: stamp,
      max_active_appointments: 6,
      windows: [{ weekday: 1, opens_at: '08:00:11', closes_at: '10:11:12' }],
    }),
  );
  expect(screen.queryByRole('button', { name: 'Lưu thay đổi' })).toBeNull();
});
test('requires confirmation and clears the secret on uncertain password reset', async () => {
  const saveAccount = jest
    .fn()
    .mockRejectedValue(new MobileApiError('TIMEOUT', undefined, undefined, undefined, 'unknown'));
  const api = {
    owner: { userId: 'admin' },
    saveAccount,
    findAccount: async () => target,
  } as unknown as AdminService;
  await render(<AccountForm api={api} original={target} mode="password" close={jest.fn()} />);
  await fireEvent.changeText(screen.getByLabelText('Mật khẩu mới'), 'example');
  await press('Đặt lại mật khẩu');
  expect(saveAccount).not.toHaveBeenCalled();
  await press('Xác nhận');
  expect(await screen.findByText(/Không thể kiểm tra kết quả đổi mật khẩu tại đây/)).toBeTruthy();
  expect(screen.getByLabelText('Mật khẩu mới').props.value).toBe('');
  expect(saveAccount).toHaveBeenCalledTimes(1);
});
test('revalidates the current session after self reset', async () => {
  const api = {
    owner: { userId: target.id },
    saveAccount: async () => target,
  } as unknown as AdminService;
  await render(
    <AccountForm
      api={api}
      original={{ ...target, role: 'ADMIN' }}
      mode="password"
      close={jest.fn()}
    />,
  );
  await fireEvent.changeText(screen.getByLabelText('Mật khẩu mới'), 'example');
  await press('Đặt lại mật khẩu');
  await press('Xác nhận');
  expect(mockRefresh).toHaveBeenCalledTimes(1);
});
test('removing one faculty preserves grants of other faculties and excludes read-only fields', async () => {
  const directory = async () => ({
    revision: 7,
    items: ['A', 'B'].map((id) => ({ id, name: id, code: id, is_active: true })),
  });
  const staff = async () => ({
    revision: 7,
    user_id: target.id,
    memberships: ['A', 'B'].map((faculty_id) => ({ faculty_id, is_active: true })),
    scopes: ['A', 'B'].map((faculty_id) => ({
      faculty_id,
      major_id: 'm',
      purpose_id: 'p',
      is_active: true,
      is_accepting: true,
    })),
  });
  const route = jest.fn().mockResolvedValue({ revision: 8 });
  const api = { directory, staff, route, allPurposes: async () => [] } as unknown as AdminService;
  await render(<Assignments api={api} account={target} close={jest.fn()} />);
  await screen.findByText('✓ A');
  await press('✓ A');
  await press('Lưu phân công');
  await press('Xác nhận');
  expect(route).toHaveBeenCalledWith('staff', 'target', {
    expected_revision: 7,
    memberships: [{ faculty_id: 'B', is_active: true }],
    scopes: [{ faculty_id: 'B', major_id: 'm', purpose_id: 'p', is_active: true }],
  });
  expect(staffBody(8, [], [])).toEqual({ expected_revision: 8, memberships: [], scopes: [] });
});
test('shows the recovered policy after an uncertain save with no automatic retry', async () => {
  const savePolicy = jest
    .fn()
    .mockRejectedValue(
      new MobileApiError('NETWORK_ERROR', undefined, undefined, undefined, 'unknown'),
    );
  const policy = jest.fn().mockResolvedValue({ ...data, max_active_appointments: 7 });
  const api = { savePolicy, policy } as unknown as AdminService;
  const done = jest.fn();
  await render(<PolicyEditor api={api} original={data} done={done} />);
  await fireEvent.changeText(screen.getByLabelText(/Giới hạn lịch/), '7');
  await press('Lưu thay đổi');
  await screen.findByText('Thông tin mới nhất');
  expect(screen.getAllByText(/Giới hạn 7 lịch/)).toHaveLength(2);
  expect(policy).toHaveBeenCalledTimes(1);
  expect(savePolicy).toHaveBeenCalledTimes(1);
  expect(done).not.toHaveBeenCalled();
});
test('removes the previous major before assigning another faculty', async () => {
  const faculty = (id: string) => ({ id, code: id, name: id, is_active: true });
  const directory = async (kind: string) => ({
    revision: 5,
    items:
      kind === 'faculties'
        ? [faculty('A'), faculty('B')]
        : [
            { ...faculty('CS'), faculty_id: 'A' },
            { ...faculty('EC'), faculty_id: 'B' },
          ],
  });
  const student = async () => ({
    revision: 5,
    user_id: target.id,
    faculty_id: 'A',
    major_id: 'CS',
    is_complete: true,
  });
  const route = jest.fn().mockResolvedValue({ revision: 6 });
  const api = { directory, student, route } as unknown as AdminService;
  await render(
    <Assignments api={api} account={{ ...target, role: 'STUDENT' }} close={jest.fn()} />,
  );
  await screen.findByText('B · B');
  await press('B · B');
  expect(screen.getByRole('button', { name: 'Lưu phân công' })).toBeDisabled();
  await press('EC · EC');
  await press('Lưu phân công');
  expect(route).toHaveBeenCalledWith('students', 'target', {
    expected_revision: 5,
    faculty_id: 'B',
    major_id: 'EC',
  });
});
test('keeps the original version and only submits changed profile fields', async () => {
  const saveAccount = jest.fn().mockResolvedValue({ ...target, name: 'Edited' });
  const api = { owner: { userId: 'admin' }, saveAccount } as unknown as AdminService;
  await render(<AccountForm api={api} original={target} mode="edit" close={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Lưu tài khoản' })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Họ và tên'), 'Edited');
  await press('Lưu tài khoản');
  expect(saveAccount).toHaveBeenCalledWith(target.id, 'edit', {
    name: 'Edited',
    expected_updated_at: stamp,
  });
});
it.each(['edit', 'password'] as const)('counts password code points during %s', async (mode) => {
  const saveAccount = jest.fn().mockResolvedValue(target);
  const api = { owner: { userId: 'admin' }, saveAccount } as unknown as AdminService;
  const create = mode === 'edit';
  await render(
    <AccountForm api={api} original={create ? undefined : target} mode={mode} close={jest.fn()} />,
  );
  if (create) {
    await fireEvent.changeText(screen.getByLabelText('Họ và tên'), 'Test');
    await fireEvent.changeText(screen.getByLabelText('Email'), target.email);
  }
  const label = create ? 'Tạo tài khoản' : 'Đặt lại mật khẩu';
  const button = () => screen.getByRole('button', { name: label });
  const enter = (size: number) =>
    fireEvent.changeText(screen.getByLabelText('Mật khẩu mới'), '😀'.repeat(size));
  await enter(1025);
  expect(button()).toBeDisabled();
  await enter(1024);
  expect(button()).toBeEnabled();
  await enter(513);
  await press(label);
  if (!create) await press('Xác nhận');
  expect(saveAccount).toHaveBeenCalledTimes(1);
  expect(saveAccount.mock.calls[0]?.[2].password).toBe('😀'.repeat(513));
  expect(screen.getByLabelText('Mật khẩu mới').props.value).toBe('');
});
