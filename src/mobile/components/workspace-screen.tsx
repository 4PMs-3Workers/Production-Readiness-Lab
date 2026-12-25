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
    description: 'Thông tin lịch hẹn và thông báo chỉ được tải từ phiên của bạn.',
  },
  STAFF: {
    title: 'Không gian nhân viên',
    description: 'Lịch và tùy chọn tiếp nhận sẽ tuân theo phân công của tài khoản.',
  },
  ADMIN: {
    title: 'Không gian quản trị',
    description: 'Quản lý tài khoản và cấu hình; nội dung tư vấn vẫn được bảo vệ.',
  },
};

export function WorkspaceScreen({ role }: { role: SessionRole }) {
  const router = useRouter();
  const { session, logout } = useMobileSession();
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
        <PrimaryButton label="Thông báo của tôi" onPress={() => router.push('/notifications')} />
        {error ? <Text accessibilityRole="alert">{userMessageFor(error)}</Text> : null}
        <PrimaryButton label="Đăng xuất" busy={busy} onPress={() => void leave()} />
      </View>
    </ScreenFrame>
  );
}
