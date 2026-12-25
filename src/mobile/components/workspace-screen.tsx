import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import type { SessionRole } from '../lib/api/contracts';
import { userMessageFor } from '../lib/api/errors';
import { useMobileSession } from '../lib/session/session-provider';
import { PrimaryButton } from './primary-button';
import { ScreenFrame } from './screen-frame';
import { StatusCard } from './status-card';

const WORKSPACES: Record<SessionRole, { title: string; description: string }> = {
  STUDENT: {
    title: 'Không gian sinh viên',
    description: 'Xem lịch hẹn và thông báo của bạn.',
  },
  STAFF: {
    title: 'Không gian nhân viên',
    description: 'Quản lý lịch tư vấn và thời gian tiếp nhận.',
  },
  ADMIN: {
    title: 'Không gian quản trị',
    description: 'Quản lý tài khoản, danh mục và cấu hình dịch vụ.',
  },
};

export function WorkspaceScreen({ role }: { role: SessionRole }) {
  const router = useRouter();
  const { session, logout, notificationBadge } = useMobileSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  if (session.status !== 'authenticated') return null;
  const workspace = WORKSPACES[role];
  const leave = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await logout();
    } catch (logoutError) {
      setError(logoutError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <View style={{ gap: 20 }}>
        <StatusCard title={workspace.title} description={workspace.description} />
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600' }}>
            {session.user.name}
          </Text>
          <Text>{session.user.email}</Text>
        </View>
        {role !== 'STAFF' && (
          <PrimaryButton
            label={role === 'ADMIN' ? 'Tiếp nhận đề nghị' : 'Đề nghị hỗ trợ của tôi'}
            onPress={() => router.push('/support')}
          />
        )}
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <PrimaryButton
                label="Thông báo của tôi"
                onPress={() => router.push('/notifications')}
              />
            </View>
            {notificationBadge.status === 'ready' && notificationBadge.count > 0 ? (
              <View
                accessible
                accessibilityRole="text"
                accessibilityLabel={`${notificationBadge.count} thông báo chưa đọc`}
                style={{
                  minWidth: 28,
                  minHeight: 28,
                  paddingHorizontal: 7,
                  borderRadius: 14,
                  backgroundColor: '#b42318',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: 'white', fontWeight: '700' }}>
                  {notificationBadge.count > 99 ? '99+' : notificationBadge.count}
                </Text>
              </View>
            ) : null}
          </View>
          {notificationBadge.status === 'loading' ? (
            <Text accessibilityRole="text">Đang tải số thông báo chưa đọc.</Text>
          ) : null}
          {notificationBadge.status === 'error' ? (
            <Text accessibilityRole="alert">
              Không thể tải số thông báo chưa đọc. Hộp thư vẫn mở được.
            </Text>
          ) : null}
        </View>
        {error ? <Text accessibilityRole="alert">{userMessageFor(error)}</Text> : null}
        <PrimaryButton
          variant="outline"
          label="Đăng xuất"
          busy={busy}
          onPress={() => void leave()}
        />
      </View>
    </ScreenFrame>
  );
}
