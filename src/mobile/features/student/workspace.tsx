import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StudentApi, type Session } from './api';
import { BookingRecovery, type ProtectedBookings } from './recovery';
import { Booking } from './booking';
import { Appointments, Detail } from './appointments';
import { Frame, Panel, Button, ErrorBox, Loading, useRead, type Host, type Route } from './shared';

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
    <View style={{ flex: 1 }}>
      {route.name !== 'home' && (
        <SafeAreaView edges={['top']} style={{ paddingHorizontal: 24 }}>
          <Button label="Về trang sinh viên" onPress={() => host.navigate({ name: 'home' })} />
        </SafeAreaView>
      )}
      <Screen
        key={JSON.stringify([session.scope, route])}
        host={host}
        route={route}
        refreshEpoch={refreshEpoch}
      />
    </View>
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
      return (
        <Frame title="Tư vấn sinh viên">
          {host.account && (
            <Text>
              {host.account.user.name} · {host.account.user.email}
            </Text>
          )}
          <Button label="Đặt lịch" onPress={() => host.navigate({ name: 'booking' })} />
          <Button label="Lịch hẹn" onPress={() => host.navigate({ name: 'appointments' })} />
          <Button label="Hồ sơ" onPress={() => host.navigate({ name: 'profile' })} />
          <Button
            label="Hỗ trợ"
            disabled={!host.support}
            onPress={() => host.support?.({ name: 'support' })}
          />
          <Button label="Hộp thư" disabled={!host.inbox} onPress={() => host.inbox?.()} />
          {!host.support && <Text>Hỗ trợ chưa được kết nối.</Text>}
          {!host.inbox && <Text>Hộp thư chưa được kết nối.</Text>}
          {host.account && (
            <Button
              label="Đăng xuất"
              onPress={() => void host.account?.logout().catch(() => undefined)}
            />
          )}
        </Frame>
      );
  }
}
const genders = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác', UNDISCLOSED: 'Không tiết lộ' };
function Profile({ host: { api }, epoch }: { host: Host; epoch: number }) {
  const [count, set] = useState(0);
  const retry = () => set((n) => n + 1);
  const state = useRead(
    epoch + '-' + count,
    useCallback((signal) => Promise.all([api.profile(signal), api.routing(signal)]), [api]),
  );
  const [profile, r] = state?.data ?? [];
  return (
    <Frame title="Hồ sơ" refresh={retry} busy={!state}>
      {!state ? (
        <Loading />
      ) : !profile || !r ? (
        <ErrorBox error={state.error} retry={retry} />
      ) : (
        <>
          <Panel>
            <Text>{profile.name}</Text>
            <Text>{profile.email}</Text>
            <Text>Mã sinh viên • {profile.student_code ?? 'Chưa cập nhật'}</Text>
            <Text>Giới tính • {profile.gender ? genders[profile.gender] : 'Chưa cập nhật'}</Text>
            <Text>Khoa • {r.faculty_name ?? profile.faculty ?? 'Chưa cập nhật'}</Text>
            <Text>Ngành • {r.major_name ?? profile.major ?? 'Chưa cập nhật'}</Text>
          </Panel>
          <Text>
            Thông tin do quản trị viên quản lý.
            {!r.is_complete
              ? ' Hồ sơ phân tuyến chưa đầy đủ. Liên hệ quản trị viên để cập nhật khoa và ngành.'
              : ''}
          </Text>
        </>
      )}
    </Frame>
  );
}
