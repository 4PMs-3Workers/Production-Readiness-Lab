import { LogoutButton } from '../../components/portal-controls';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { Dashboard, Portal } from './portal';
import { StudentApi, type Session } from './api';
import { BookingRecovery, type ProtectedBookings } from './recovery';
import { Booking } from './booking';
import { Appointments, Detail } from './appointments';
import { Frame, Panel, ErrorBox, Loading, useRead, type Host, type Route } from './shared';

export function createStudentHost(
  session: Session,
  store: ProtectedBookings,
  links: Pick<Host, 'navigate' | 'support' | 'inbox' | 'changed'>,
): Host {
  const api = new StudentApi(session);
  return { api, recovery: new BookingRecovery(api, store), ...links };
}
export function StudentWorkspace({
  host,
  route,
  refreshEpoch,
}: {
  host: Host;
  route: Route;
  refreshEpoch: number;
}) {
  const { session } = host.api;
  if (!session.current() || session.scope.role !== 'STUDENT') return null;
  return (
    <Portal host={host} route={route}>
      <Screen
        key={JSON.stringify([session.scope, route])}
        host={host}
        route={route}
        refreshEpoch={refreshEpoch}
      />
    </Portal>
  );
}
function Screen({ host, route, refreshEpoch }: { host: Host; route: Route; refreshEpoch: number }) {
  switch (route.name) {
    case 'booking':
      return <Booking host={host} epoch={refreshEpoch} />;
    case 'appointments':
      return <Appointments host={host} epoch={refreshEpoch} />;
    case 'detail':
      return <Detail host={host} route={route} epoch={refreshEpoch} />;
    case 'profile':
      return <Profile host={host} epoch={refreshEpoch} />;
    default:
      return <Dashboard host={host} epoch={refreshEpoch} />;
  }
}
const genders = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác', UNDISCLOSED: 'Không cung cấp' };
function Profile({ host: { api, account }, epoch }: { host: Host; epoch: number }) {
  const [count, set] = useState(0);
  const retry = () => set((n) => n + 1);
  const state = useRead(
    epoch + '-' + count,
    useCallback((signal) => Promise.all([api.profile(signal), api.routing(signal)]), [api]),
  );
  const [profile, r] = state?.data ?? [];
  return (
    <Frame title="Thông tin sinh viên" refresh={retry} busy={!state}>
      {!state ? (
        <Loading />
      ) : !profile || !r ? (
        <ErrorBox error={state.error} retry={retry} />
      ) : (
        <>
          <Panel>
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 6 }}
            >
              <View
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 26,
                  backgroundColor: '#eaf3fb',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: '#185b8c', fontWeight: '700', fontSize: 18 }}>SV</Text>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: '#152d43', fontWeight: '700', fontSize: 19 }}>
                  {profile.name}
                </Text>
                <Text style={{ color: '#526578' }}>
                  {profile.student_code?.trim() || 'Chưa cập nhật mã sinh viên'}
                </Text>
              </View>
            </View>
            {[
              ['Họ và tên', profile.name],
              ['Mã sinh viên', profile.student_code],
              ['Email', profile.email],
              ['Giới tính', profile.gender ? genders[profile.gender] : null],
              ['Khoa', r.faculty_name ?? profile.faculty],
              ['Ngành', r.major_name ?? profile.major],
              ['Vai trò', 'Sinh viên'],
            ].map(([label, value]) => (
              <View
                key={label}
                style={{ borderTopWidth: 1, borderColor: '#e0e7ef', paddingTop: 10, gap: 4 }}
              >
                <Text style={{ fontSize: 13, color: '#526578' }}>{label}</Text>
                <Text selectable style={{ color: '#152d43', fontWeight: '600', fontSize: 16 }}>
                  {value?.trim() || 'Chưa cập nhật'}
                </Text>
              </View>
            ))}
          </Panel>
          <Text>
            Thông tin do quản trị viên quản lý.
            {!r.is_complete
              ? ' Hồ sơ phân tuyến chưa đầy đủ. Liên hệ quản trị viên để cập nhật khoa và ngành.'
              : ''}
          </Text>
        </>
      )}
      {account && <LogoutButton leave={() => void account.logout().catch(() => undefined)} />}
    </Frame>
  );
}
