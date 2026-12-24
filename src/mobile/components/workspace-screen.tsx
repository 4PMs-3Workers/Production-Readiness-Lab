import { LogoutButton } from './portal-controls';
import logo from '../assets/hus-logo.png';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View, Image, ScrollView } from 'react-native';
import type { SessionRole } from '../lib/api/contracts';
import { userMessageFor } from '../lib/api/errors';
import { useMobileSession } from '../lib/session/session-provider';
import { PrimaryButton } from './primary-button';
import { ScreenFrame } from './screen-frame';

const WORKSPACES = {
  STUDENT: 'Cổng thông tin sinh viên',
  STAFF: 'Cổng nhân viên',
  ADMIN: 'Cổng quản trị',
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
      <ScrollView contentContainerStyle={{ gap: 18, paddingBottom: 28 }}>
        <Image
          source={logo}
          resizeMode="contain"
          style={{ width: '100%', maxWidth: 320, aspectRatio: 661 / 99, marginVertical: 12 }}
        />
        <Text
          accessibilityRole="header"
          style={{ fontWeight: '700', fontSize: 25, color: '#152d43' }}
        >
          {workspace}
        </Text>
        <View
          style={{
            gap: 6,
            backgroundColor: 'white',
            borderRadius: 12,
            padding: 18,
            borderColor: '#dbe4ec',
            borderWidth: 1,
          }}
        >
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
        <PrimaryButton
          variant="option"
          label="Thông báo"
          onPress={() => router.push('/notifications')}
        />
        {error ? <Text accessibilityRole="alert">{userMessageFor(error)}</Text> : null}
        <LogoutButton busy={busy} leave={() => void leave()} />
      </ScrollView>
    </ScreenFrame>
  );
}
