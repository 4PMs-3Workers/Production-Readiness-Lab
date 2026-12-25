import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
import ChangePasswordRoute from '../../../src/mobile/app/change-password';
import { MobileApiError } from '../../../src/mobile/lib/api/errors';
import { useMobileSession } from '../../../src/mobile/lib/session/session-provider';

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => true,
  }),
}));
jest.mock('../../../src/mobile/lib/session/session-provider', () => ({
  useMobileSession: jest.fn(),
}));
const save = jest.fn();
const refresh = jest.fn();
const user = {
  id: 'student',
  role: 'STUDENT',
  name: 'Student',
  email: 'student@example.invalid',
  sessionGeneration: 'first',
};
function session(generation = 'first') {
  jest.mocked(useMobileSession).mockReturnValue({
    session: { status: 'authenticated', user: { ...user, sessionGeneration: generation } },
    changePassword: save,
    refreshSession: refresh,
    logout: jest.fn(),
    notificationBadge: { status: 'ready', owner: 'student', count: 0 },
  } as unknown as ReturnType<typeof useMobileSession>);
}
async function fill(confirm = 'Different-password-217!') {
  await fireEvent.changeText(screen.getByLabelText('Mật khẩu hiện tại'), 'Current-password-217!');
  await fireEvent.changeText(screen.getByLabelText('Mật khẩu mới'), 'Different-password-217!');
  await fireEvent.changeText(screen.getByLabelText('Nhập lại mật khẩu mới'), confirm);
}

beforeEach(() => {
  save.mockReset();
  refresh.mockReset();
  session();
});

test('validates confirmation before dispatching, then clears password fields after success', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  save.mockResolvedValue(undefined);
  await render(<ChangePasswordRoute />);
  await fill('Does-not-match!');
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu mật khẩu mới' }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText('Hai lần nhập mật khẩu mới chưa khớp.')).toBeTruthy();
  await fireEvent.changeText(
    screen.getByLabelText('Nhập lại mật khẩu mới'),
    'Different-password-217!',
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu mật khẩu mới' }));
  expect(save).toHaveBeenCalledWith({
    current_password: 'Current-password-217!',
    new_password: 'Different-password-217!',
  });
  expect(screen.getByLabelText('Mật khẩu hiện tại').props.value).toBe('');
  expect(screen.getByLabelText('Mật khẩu mới').props.value).toBe('');
  expect(alert).toHaveBeenCalledWith('Đã đổi mật khẩu', expect.any(String));
});

test('does not resend an uncertain password change and offers a session check', async () => {
  save.mockRejectedValue(new MobileApiError('TIMEOUT', undefined, undefined, undefined, 'unknown'));
  await render(<ChangePasswordRoute />);
  await fill();
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu mật khẩu mới' }));
  expect(screen.queryByRole('button', { name: 'Lưu mật khẩu mới' })).toBeNull();
  expect(screen.getByLabelText('Mật khẩu mới').props.value).toBe('');
  await fireEvent.press(screen.getByRole('button', { name: 'Kiểm tra đăng nhập' }));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledTimes(1);
});

test('clears secrets when the session identity changes', async () => {
  const view = await render(<ChangePasswordRoute />);
  await fill();
  session('second');
  await view.rerender(<ChangePasswordRoute />);
  expect(screen.getByLabelText('Mật khẩu hiện tại').props.value).toBe('');
  expect(screen.getByLabelText('Nhập lại mật khẩu mới').props.value).toBe('');
});

test('shows a rejected current-password error without claiming success', async () => {
  save.mockRejectedValue(
    new MobileApiError('CURRENT_PASSWORD_INVALID', 400, undefined, undefined, 'rejected'),
  );
  await render(<ChangePasswordRoute />);
  await fill();
  await fireEvent.press(screen.getByRole('button', { name: 'Lưu mật khẩu mới' }));
  expect(screen.getByText('Mật khẩu hiện tại chưa đúng.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Lưu mật khẩu mới' })).toBeEnabled();
});
