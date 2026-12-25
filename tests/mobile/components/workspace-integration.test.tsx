import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Text } from 'react-native';
import AdminWorkspace from '../../../src/mobile/app/admin';
import { RolePortal } from '../../../src/mobile/components/role-portal';
import { Portal } from '../../../src/mobile/features/student/portal';
import type { Host } from '../../../src/mobile/features/student/shared';
import { useMobileSession } from '../../../src/mobile/lib/session/session-provider';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    back: jest.fn(),
    canGoBack: () => true,
  }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
}));
jest.mock('../../../src/mobile/lib/session/session-provider', () => ({
  useMobileSession: jest.fn(),
}));

const adminUser = {
  id: '30000000-0000-4000-8000-000000000001',
  email: 'admin@example.invalid',
  name: 'Admin User',
  role: 'ADMIN' as const,
  sessionGeneration: 'admin-session-1',
};

describe('integrated workspace navigation and unread badges', () => {
  it('switches admin sections immediately without a discard confirmation', async () => {
    jest.mocked(useMobileSession).mockReturnValue({
      session: { status: 'authenticated', user: adminUser },
      api: {},
      logout: jest.fn(),
      notificationBadge: { status: 'ready', owner: 'admin', count: 0 },
    } as unknown as ReturnType<typeof useMobileSession>);
    const alert = jest.spyOn(Alert, 'alert');
    await render(<AdminWorkspace />);
    await fireEvent.press(screen.getByRole('button', { name: 'Danh mục' }));
    expect(screen.getByRole('button', { name: 'Khoa và ngành' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Trang chủ' }));
    expect(screen.getByText('Chào mừng, Admin User.')).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
  });
  it.each(['STUDENT', 'STAFF', 'ADMIN'] as const)(
    'groups password and confirmed logout inside shared settings for %s',
    async (role) => {
      const logout = jest.fn().mockResolvedValue(undefined);
      jest.mocked(useMobileSession).mockReturnValue({
        logout,
        notificationBadge: { status: 'ready', owner: role, count: 0 },
      } as unknown as ReturnType<typeof useMobileSession>);
      const alert = jest.spyOn(Alert, 'alert');
      await render(
        <RolePortal role={role}>
          <Text>Body</Text>
        </RolePortal>,
      );
      expect(screen.queryByRole('button', { name: 'Đổi mật khẩu' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Đăng xuất' })).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Cài đặt' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
      expect(mockPush).toHaveBeenCalledWith('/change-password');
      expect(screen.queryByTestId('account-settings-menu')).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Cài đặt' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Đăng xuất' }));
      expect(logout).not.toHaveBeenCalled();
      const buttons = alert.mock.calls.at(-1)?.[2];
      expect(buttons?.find((b) => b.style === 'cancel')).toBeTruthy();
      buttons?.find((b) => b.text === 'Đăng xuất')?.onPress?.();
      expect(logout).toHaveBeenCalledTimes(1);
    },
  );
  it('dismisses account settings without navigating or logging out', async () => {
    const logout = jest.fn();
    jest.mocked(useMobileSession).mockReturnValue({
      logout,
      notificationBadge: { status: 'ready', owner: 'staff', count: 0 },
    } as unknown as ReturnType<typeof useMobileSession>);
    await render(
      <RolePortal role="STAFF">
        <Text>Body</Text>
      </RolePortal>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Cài đặt' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Đóng cài đặt' }));
    expect(screen.queryByTestId('account-settings-menu')).toBeNull();
    expect(logout).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });
  it('routes admin support entry to /support and renders the unread badge and states', async () => {
    jest.mocked(useMobileSession).mockReturnValue({
      session: { status: 'authenticated', user: adminUser },
      api: {} as ReturnType<typeof useMobileSession>['api'],
      logout: jest.fn(),
      notificationBadge: { status: 'ready', owner: 'admin', count: 105 },
    } as unknown as ReturnType<typeof useMobileSession>);

    await render(<AdminWorkspace />);
    await fireEvent.press(screen.getByRole('button', { name: 'Yêu cầu hỗ trợ' }));
    expect(mockPush).toHaveBeenCalledWith('/support');
    expect(screen.getByText('99+')).toBeTruthy();
    expect(screen.getByLabelText('105 thông báo chưa đọc')).toBeTruthy();

    jest.mocked(useMobileSession).mockReturnValue({
      session: { status: 'authenticated', user: adminUser },
      api: {} as ReturnType<typeof useMobileSession>['api'],
      logout: jest.fn(),
      notificationBadge: { status: 'error', owner: 'admin' },
    } as unknown as ReturnType<typeof useMobileSession>);

    await render(<AdminWorkspace />);
    expect(
      screen.getByText('Không thể tải số thông báo chưa đọc. Hộp thư vẫn mở được.'),
    ).toBeTruthy();
  });

  it('keeps staff navigation and unread state in the shared portal', async () => {
    jest.mocked(useMobileSession).mockReturnValue({
      notificationBadge: { status: 'ready', owner: 'staff', count: 12 },
    } as unknown as ReturnType<typeof useMobileSession>);

    const view = await render(
      <RolePortal role="STAFF" current="home">
        <Text>Staff body</Text>
      </RolePortal>,
    );
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.getByLabelText('12 thông báo chưa đọc')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Tiếp nhận' }));
    expect(mockReplace).toHaveBeenCalledWith('/staff/preferences');
    const previousCalls = mockReplace.mock.calls.length;
    await fireEvent.press(screen.getByRole('button', { name: 'Trang chủ' }));
    expect(mockReplace).toHaveBeenCalledTimes(previousCalls);

    jest.mocked(useMobileSession).mockReturnValue({
      notificationBadge: { status: 'loading', owner: 'staff' },
    } as unknown as ReturnType<typeof useMobileSession>);
    await view.rerender(
      <RolePortal role="STAFF" current="home">
        <Text>Staff body</Text>
      </RolePortal>,
    );
    expect(screen.getByText('Đang tải số thông báo chưa đọc.')).toBeTruthy();
  });

  it('disables portal navigation while an admin write is in progress', async () => {
    const navigate = jest.fn();
    const inbox = jest.fn();
    jest.mocked(useMobileSession).mockReturnValue({
      notificationBadge: { status: 'ready', owner: 'admin', count: 0 },
    } as unknown as ReturnType<typeof useMobileSession>);
    await render(
      <RolePortal role="ADMIN" current="accounts" busy onNavigate={navigate} onInbox={inbox}>
        <Text>Đang lưu tài khoản</Text>
      </RolePortal>,
    );
    expect(screen.getByRole('button', { name: 'Cấu hình' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Thông báo' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cài đặt' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Cấu hình' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Thông báo' }));
    expect(navigate).not.toHaveBeenCalled();
    expect(inbox).not.toHaveBeenCalled();
    expect(screen.getByText('Đang lưu tài khoản')).toBeTruthy();
  });

  it('routes a student portal tab back to the matching student workspace', async () => {
    jest.mocked(useMobileSession).mockReturnValue({
      notificationBadge: { status: 'ready', owner: 'student', count: 0 },
    } as unknown as ReturnType<typeof useMobileSession>);
    await render(
      <RolePortal role="STUDENT" current="notifications">
        <Text>Inbox</Text>
      </RolePortal>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Lịch đã đặt' }));
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/student',
      params: { tab: 'appointments' },
    });
    expect(screen.queryByRole('button', { name: 'Cấu hình' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tiếp nhận' })).toBeNull();
  });

  it('renders unread count and error state on the student portal inbox bell', async () => {
    const inbox = jest.fn();
    const baseHost = {
      navigate: jest.fn(),
      changed: jest.fn(),
      inbox,
      api: {} as Host['api'],
      recovery: {} as Host['recovery'],
    } satisfies Host;

    const view = await render(
      <Portal
        host={{ ...baseHost, notificationBadge: { status: 'ready', owner: 'student', count: 100 } }}
        route={{ name: 'home' }}
      >
        <Text>Body</Text>
      </Portal>,
    );
    expect(screen.getByText('99+')).toBeTruthy();
    expect(screen.getByLabelText('100 thông báo chưa đọc')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Thông báo' }));
    expect(inbox).toHaveBeenCalledTimes(1);

    await view.rerender(
      <Portal
        host={{ ...baseHost, notificationBadge: { status: 'error', owner: 'student' } }}
        route={{ name: 'home' }}
      >
        <Text>Body</Text>
      </Portal>,
    );
    expect(
      screen.getByText('Không thể tải số thông báo chưa đọc. Hộp thư vẫn mở được.'),
    ).toBeTruthy();
  });
});
