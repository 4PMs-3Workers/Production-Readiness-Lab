import { useCallback, useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { PrimaryButton } from '../components/primary-button';
import { ScreenFrame } from '../components/screen-frame';
import { StaffNavigation } from '../components/staff-navigation';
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
    <ScreenFrame>
      <ScrollView contentContainerStyle={{ gap: 20, paddingBottom: 24 }}>
        <StatusCard title="Không gian giảng viên" description={`${user.name} · ${user.email}`} />
        <StaffNavigation current="home" />
        {context.state.status === 'loading' ? (
          <StatusCard title="Đang tải lịch" description="Đang đọc ngày và múi giờ nghiệp vụ." />
        ) : context.state.status === 'error' ? (
          <View style={{ gap: 12 }}>
            <StatusCard
              title="Không tải được ngày nghiệp vụ"
              description={userMessageFor(context.state.error)}
            />
            <PrimaryButton label="Thử lại" onPress={context.reload} />
          </View>
        ) : (
          <StatusCard
            title={`Ngày nghiệp vụ ${context.state.data.businessDate}`}
            description={`Các ngày giờ sẽ hiển thị theo ${context.state.data.timezone}.`}
          />
        )}
        <View style={{ gap: 12 }}>
          <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700' }}>
            Công việc
          </Text>
          <PrimaryButton
            label="Xem lịch tư vấn được phân công"
            onPress={() => router.push('/staff/appointments' as Href)}
          />
          <PrimaryButton
            label="Quản lý nhu cầu tiếp nhận"
            onPress={() => router.push('/staff/preferences' as Href)}
          />
          <PrimaryButton
            label="Quản lý thời gian bận"
            onPress={() => router.push('/staff/unavailability' as Href)}
          />
          <PrimaryButton
            label="Xem hồ sơ và phân công"
            onPress={() => router.push('/staff/profile' as Href)}
          />
          <PrimaryButton label="Đăng xuất" onPress={() => void logout().catch(() => undefined)} />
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
