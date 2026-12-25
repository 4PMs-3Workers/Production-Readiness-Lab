import { useCallback, useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { PrimaryButton } from '../components/primary-button';
import { PortalMenuItem } from '../components/portal-shell';
import { ScreenFrame } from '../components/screen-frame';
import { StatusCard } from '../components/status-card';
import { SessionGuard } from '../components/session-guard';
import { useMobileSession } from '../lib/session/session-provider';
import { staffContext } from '../lib/api/staff';
import { staffIdentity, staffOwnerKey } from '../lib/staff/session';
import { useStaffResource } from '../lib/staff/use-staff-resource';
import { userMessageFor } from '../lib/api/errors';

function StaffHome() {
  const router = useRouter();
  const { api, session, logout } = useMobileSession();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
  const loadContext = useCallback(
    (signal: AbortSignal) =>
      identity ? staffContext(api, identity, { signal }) : Promise.reject(new Error('no session')),
    [api, identity],
  );
  const context = useStaffResource(owner, loadContext);

  if (!user) return null;
  return (
    <ScreenFrame role="STAFF" current="home">
      <ScrollView contentContainerStyle={{ gap: 20, paddingBottom: 24 }}>
        <View style={{ gap: 6 }}>
          <Text
            accessibilityRole="header"
            style={{ fontSize: 25, lineHeight: 32, fontWeight: '700', color: '#152d43' }}
          >
            Chào mừng, {user.name}.
          </Text>
          <Text style={{ fontSize: 14, color: '#526578' }}>Giảng viên · {user.email}</Text>
        </View>

        {context.state.status === 'loading' ? (
          <Text style={{ color: '#526578' }}>Đang tải lịch…</Text>
        ) : context.state.status === 'error' ? (
          <View style={{ gap: 12 }}>
            <StatusCard
              title="Chưa tải được lịch"
              description={userMessageFor(context.state.error)}
            />
            <PrimaryButton variant="outline" label="Thử lại" onPress={context.reload} />
          </View>
        ) : (
          <Text style={{ color: '#526578' }}>Hôm nay {context.state.data.businessDate}</Text>
        )}
        <View style={{ gap: 12 }}>
          <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700' }}>
            Công việc
          </Text>
          <PortalMenuItem
            title="Lịch tư vấn"
            description="Xem lịch hẹn và phản hồi đề xuất đổi lịch"
            icon="calendar"
            onPress={() => router.push('/staff/appointments' as Href)}
          />
          <PortalMenuItem
            title="Tiếp nhận tư vấn"
            description="Chọn các mục đích đang tiếp nhận"
            icon="inbox"
            onPress={() => router.push('/staff/preferences' as Href)}
          />
          <PortalMenuItem
            title="Thời gian bận"
            description="Quản lý các khoảng không nhận tư vấn"
            icon="clock"
            onPress={() => router.push('/staff/unavailability' as Href)}
          />
          <PortalMenuItem
            title="Hồ sơ và phân công"
            description="Thông tin cá nhân và phạm vi tư vấn"
            icon="user"
            onPress={() => router.push('/staff/profile' as Href)}
          />
          <PrimaryButton
            variant="outline"
            label="Đăng xuất"
            onPress={() => void logout().catch(() => undefined)}
          />
        </View>
      </ScrollView>
    </ScreenFrame>
  );
}

export default function StaffWorkspace() {
  return (
    <SessionGuard requiredRole="STAFF">
      <StaffHome />
    </SessionGuard>
  );
}
