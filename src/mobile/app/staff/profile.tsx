import { useCallback, useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { PrimaryButton } from '../../components/primary-button';
import { ScreenFrame } from '../../components/screen-frame';
import { StaffNavigation } from '../../components/staff-navigation';
import { StatusCard } from '../../components/status-card';
import { SessionGuard } from '../../components/session-guard';
import { useMobileSession } from '../../lib/session/session-provider';
import { staffRoutingProfile } from '../../lib/api/staff';
import { staffIdentity, staffOwnerKey } from '../../lib/staff/session';
import { useStaffResource } from '../../lib/staff/use-staff-resource';
import { userMessageFor } from '../../lib/api/errors';

function StaffProfile() {
  const { api, session, logout } = useMobileSession();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
  const load = useCallback(
    (signal: AbortSignal) =>
      identity
        ? staffRoutingProfile(api, identity, { signal })
        : Promise.reject(new Error('no session')),
    [api, identity],
  );
  const resource = useStaffResource(owner, load);

  if (!user) return null;
  return (
    <ScreenFrame>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 24 }}>
        <StatusCard
          title="Hồ sơ giảng viên"
          description="Thông tin phân công do quản trị viên quản lý và chỉ hiển thị ở chế độ xem."
        />
        <StaffNavigation current="profile" />
        <View
          style={{ borderColor: '#d0d5dd', borderWidth: 1, borderRadius: 12, gap: 8, padding: 14 }}
        >
          <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700' }}>
            Tài khoản
          </Text>
          <Text>Họ tên: {user.name}</Text>
          <Text>Email: {user.email}</Text>
          <Text>Vai trò: Giảng viên</Text>
          <Text>Mã tài khoản: {user.id}</Text>
        </View>
        {resource.state.status === 'loading' ? (
          <StatusCard
            title="Đang tải phân công"
            description="Đang đọc thông tin định tuyến hiện tại."
          />
        ) : resource.state.status === 'error' ? (
          <View style={{ gap: 8 }}>
            <StatusCard
              title="Không tải được phân công"
              description={userMessageFor(resource.state.error)}
            />
            <PrimaryButton label="Thử lại" onPress={resource.reload} />
          </View>
        ) : (
          <>
            <Text>Revision phân công: {resource.state.data.revision}</Text>
            <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700' }}>
              Khoa
            </Text>
            {resource.state.data.memberships.length === 0 ? (
              <Text>Chưa có khoa được gán.</Text>
            ) : (
              resource.state.data.memberships.map((membership) => (
                <View
                  key={membership.facultyId}
                  style={{
                    borderColor: '#d0d5dd',
                    borderWidth: 1,
                    borderRadius: 10,
                    gap: 4,
                    padding: 12,
                  }}
                >
                  <Text style={{ fontWeight: '600' }}>{membership.facultyName}</Text>
                  <Text>
                    {membership.isActive && membership.facultyActive
                      ? 'Đang áp dụng'
                      : 'Không hoạt động'}
                  </Text>
                </View>
              ))
            )}
            <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700' }}>
              Phạm vi tư vấn
            </Text>
            {resource.state.data.scopes.length === 0 ? (
              <Text>Chưa có phạm vi tư vấn được gán.</Text>
            ) : (
              resource.state.data.scopes.map((scope) => (
                <View
                  key={scope.id}
                  style={{
                    borderColor: '#d0d5dd',
                    borderWidth: 1,
                    borderRadius: 10,
                    gap: 4,
                    padding: 12,
                  }}
                >
                  <Text style={{ fontWeight: '600' }}>{scope.purposeName}</Text>
                  <Text>
                    {scope.facultyName} · {scope.majorName}
                  </Text>
                  <Text>
                    {scope.isActive && scope.catalogActive
                      ? 'Phạm vi đang hoạt động'
                      : 'Phạm vi không hoạt động'}
                  </Text>
                  <Text>
                    {scope.isAccepting ? 'Đang tiếp nhận sinh viên' : 'Tạm ngừng tiếp nhận'}
                  </Text>
                </View>
              ))
            )}
          </>
        )}
        <PrimaryButton label="Tải lại hồ sơ" onPress={resource.reload} />
        <PrimaryButton label="Đăng xuất" onPress={() => void logout().catch(() => undefined)} />
      </ScrollView>
    </ScreenFrame>
  );
}

export default function StaffProfileRoute() {
  return (
    <SessionGuard requiredRole="STAFF">
      <StaffProfile />
    </SessionGuard>
  );
}
