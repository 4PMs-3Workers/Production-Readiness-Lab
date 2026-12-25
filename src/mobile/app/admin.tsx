import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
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
import { Action, WriteContext } from '../components/admin/controls';
import { PortalMenuItem } from '../components/portal-shell';
import { ScreenFrame } from '../components/screen-frame';
import { SessionGuard } from '../components/session-guard';
import { adminService } from '../lib/admin/service';
import type { AuthenticatedUser } from '../lib/api/contracts';
import { userMessageFor } from '../lib/api/errors';
import { useMobileSession } from '../lib/session/session-provider';

const sections = {
  catalog: ['Danh mục', 'Khoa, ngành và mục đích tư vấn'],
  accounts: ['Tài khoản', 'Hồ sơ, quyền truy cập và phân công'],
  purposes: ['Mục đích tư vấn', 'Thời lượng và yêu cầu nội dung'],
  directory: ['Khoa và ngành', 'Danh mục đào tạo'],
  policy: ['Cấu hình dịch vụ', 'Chính sách đặt lịch và giờ phục vụ'],
} as const;
type Section = keyof typeof sections;

function AdminPanel({
  user,
  initialSection,
}: {
  user: AuthenticatedUser;
  initialSection?: Section;
}) {
  const { api, logout } = useMobileSession();
  const router = useRouter();
  const [section, select] = useState<Section | undefined>(initialSection);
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
        {
          text: 'Quay lại',
          onPress: () =>
            select(section === 'directory' || section === 'purposes' ? 'catalog' : undefined),
        },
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
  function navigate(next?: Section, href?: '/support' | '/notifications') {
    if (busy || (!href && next === section)) return;
    const proceed = () => {
      if (href) router.push(href);
      else select(next);
    };
    if (section)
      Alert.alert('Rời trang đang mở?', 'Các thay đổi chưa lưu sẽ bị bỏ.', [
        { text: 'Ở lại', style: 'cancel' },
        { text: 'Tiếp tục', onPress: proceed },
      ]);
    else proceed();
  }
  const current =
    section === 'accounts'
      ? 'accounts'
      : section === 'policy'
        ? 'settings'
        : section
          ? 'catalog'
          : 'home';
  return (
    <ScreenFrame
      role="ADMIN"
      current={current}
      busy={busy}
      onInbox={() => navigate(undefined, '/notifications')}
      onNavigate={(key) => {
        if (key === 'support') navigate(undefined, '/support');
        else
          navigate(
            key === 'home'
              ? undefined
              : key === 'settings'
                ? 'policy'
                : key === 'accounts'
                  ? 'accounts'
                  : 'catalog',
          );
      }}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {section ? (
          <View style={{ gap: 10, paddingBottom: 12 }}>
            <Action
              label={
                section === 'directory' || section === 'purposes'
                  ? '‹ Danh mục'
                  : '‹ Trang quản trị'
              }
              disabled={busy}
              onPress={back}
            />
            <Text
              accessibilityRole="header"
              style={{ fontSize: 25, fontWeight: '700', color: '#152d43' }}
            >
              {sections[section][0]}
            </Text>
          </View>
        ) : null}
        <ScrollView
          pointerEvents={busy ? 'none' : 'auto'}
          key={section ?? 'home'}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 14, paddingBottom: 32 }}
        >
          <WriteContext.Provider value={block}>
            {section === 'catalog' ? (
              <>
                <PortalMenuItem
                  title="Khoa và ngành"
                  description="Quản lý danh mục đào tạo"
                  icon="book-open"
                  onPress={() => select('directory')}
                  disabled={busy}
                />
                <PortalMenuItem
                  title="Mục đích tư vấn"
                  description="Thời lượng và nội dung tư vấn"
                  icon="message-circle"
                  onPress={() => select('purposes')}
                  disabled={busy}
                />
              </>
            ) : section === 'accounts' ? (
              <Accounts api={service} />
            ) : section === 'policy' ? (
              <Configuration api={service} />
            ) : section === 'directory' ? (
              <Directory api={service} />
            ) : section === 'purposes' ? (
              <Purposes api={service} />
            ) : (
              <>
                <Text style={{ fontSize: 25, fontWeight: '700', color: '#152d43' }}>
                  Chào mừng, {user.name}.
                </Text>
                <Text>Quản trị viên · {user.email}</Text>
                <PortalMenuItem
                  title="Quản lý tài khoản"
                  description="Hồ sơ và phân công người dùng"
                  icon="users"
                  onPress={() => select('accounts')}
                  disabled={busy}
                />
                <PortalMenuItem
                  title="Quản lý danh mục"
                  description="Khoa, ngành và mục đích tư vấn"
                  icon="grid"
                  onPress={() => select('catalog')}
                  disabled={busy}
                />
                <PortalMenuItem
                  title="Cấu hình dịch vụ"
                  description="Giờ phục vụ và giới hạn đặt lịch"
                  icon="settings"
                  onPress={() => select('policy')}
                  disabled={busy}
                />
                <PortalMenuItem
                  title="Yêu cầu hỗ trợ"
                  description="Xem và xử lý đề nghị của sinh viên"
                  icon="inbox"
                  onPress={() => router.push('/support')}
                  disabled={busy}
                />
                {error ? <Text accessibilityRole="alert">{error}</Text> : null}
                <Action label="Đăng xuất" disabled={busy} onPress={() => void leave()} />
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
  const params = useLocalSearchParams<{ section?: string }>();
  const initialSection =
    params.section && Object.hasOwn(sections, params.section)
      ? (params.section as Section)
      : undefined;
  return (
    <SessionGuard requiredRole="ADMIN">
      {session.status === 'authenticated' ? (
        <AdminPanel
          key={
            session.user.id + ':' + session.user.sessionGeneration + ':' + (initialSection ?? '')
          }
          user={session.user}
          initialSection={initialSection}
        />
      ) : null}
    </SessionGuard>
  );
}
