import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Accounts } from '../components/admin/accounts';
import { Directory, Purposes } from '../components/admin/catalog';
import { Configuration } from '../components/admin/configuration';
import { Action, Card, Title, WriteContext } from '../components/admin/controls';
import { NotificationBadgePill, NotificationBadgeStatus } from '../components/notification-badge';
import { PrimaryButton } from '../components/primary-button';
import { ScreenFrame } from '../components/screen-frame';
import { SessionGuard } from '../components/session-guard';
import { adminService } from '../lib/admin/service';
import type { AuthenticatedUser } from '../lib/api/contracts';
import { userMessageFor } from '../lib/api/errors';
import { useMobileSession } from '../lib/session/session-provider';

const sections = {
  accounts: ['Tài khoản', 'Hồ sơ, quyền truy cập và phân công'],
  purposes: ['Mục đích tư vấn', 'Thời lượng và yêu cầu nội dung'],
  directory: ['Khoa và ngành', 'Danh mục đào tạo'],
  policy: ['Cấu hình dịch vụ', 'Chính sách đặt lịch và giờ phục vụ'],
} as const;
type Section = keyof typeof sections;

function AdminPanel({ user }: { user: AuthenticatedUser }) {
  const { api, logout, notificationBadge } = useMobileSession();
  const router = useRouter();
  const [section, select] = useState<Section>();
  const [busy, block] = useState(false);
  const [error, show] = useState('');
  const [service] = useState(() =>
    adminService(api, {
      userId: user.id,
      role: user.role,
      sessionGeneration: user.sessionGeneration,
    }),
  );
  const back = useCallback(() => {
    if (!section) return false;
    if (!busy)
      Alert.alert('Về trang quản trị?', 'Các thay đổi chưa lưu sẽ bị bỏ.', [
        { text: 'Ở lại', style: 'cancel' },
        { text: 'Quay lại', onPress: () => select(undefined) },
      ]);
    return true;
  }, [busy, section]);
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', back);
      return () => sub.remove();
    }, [back]),
  );
  async function leave() {
    block(true);
    try {
      await logout();
    } catch (e) {
      show(userMessageFor(e));
      block(false);
    }
  }
  return (
    <ScreenFrame>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {section ? (
          <View style={{ gap: 10, paddingBottom: 12 }}>
            <Action label="‹ Trang quản trị" disabled={busy} onPress={back} />
            <Title>{sections[section][0]}</Title>
          </View>
        ) : null}
        <ScrollView
          pointerEvents={busy ? 'none' : 'auto'}
          key={section ?? 'home'}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 14, paddingBottom: 32 }}
        >
          <WriteContext.Provider value={block}>
            {section === 'accounts' ? (
              <Accounts api={service} />
            ) : section === 'policy' ? (
              <Configuration api={service} />
            ) : section === 'directory' ? (
              <Directory api={service} />
            ) : section === 'purposes' ? (
              <Purposes api={service} />
            ) : (
              <>
                <Text style={{ fontSize: 26, fontWeight: '700', color: '#17365e' }}>
                  Trang quản trị
                </Text>
                <Text>
                  {user.name} · {user.email}
                </Text>
                {(Object.keys(sections) as Section[]).map((k) => (
                  <Card key={k}>
                    <PrimaryButton
                      label={sections[k][0]}
                      onPress={() => select(k)}
                      disabled={busy}
                    />
                    <Text>{sections[k][1]}</Text>
                  </Card>
                ))}
                <Action
                  label="Yêu cầu hỗ trợ"
                  disabled={busy}
                  onPress={() => router.push('/support')}
                />
                <View style={{ gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Action
                        label="Thông báo của tôi"
                        disabled={busy}
                        onPress={() => router.push('/notifications')}
                      />
                    </View>
                    <NotificationBadgePill badge={notificationBadge} />
                  </View>
                  <NotificationBadgeStatus badge={notificationBadge} />
                </View>
                {error ? <Text accessibilityRole="alert">{error}</Text> : null}
                <Action label="Đăng xuất" disabled={busy} danger onPress={() => void leave()} />
              </>
            )}
          </WriteContext.Provider>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

export default function AdminWorkspace() {
  const { session } = useMobileSession();
  return (
    <SessionGuard requiredRole="ADMIN">
      {session.status === 'authenticated' ? (
        <AdminPanel
          key={session.user.id + ':' + session.user.sessionGeneration}
          user={session.user}
        />
      ) : null}
    </SessionGuard>
  );
}
