import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { PrimaryButton } from '../../../components/primary-button';
import { ScreenFrame } from '../../../components/screen-frame';
import { StaffNavigation } from '../../../components/staff-navigation';
import { StatusCard } from '../../../components/status-card';
import { SessionGuard } from '../../../components/session-guard';
import { useMobileSession } from '../../../lib/session/session-provider';
import { staffAppointments, staffContext } from '../../../lib/api/staff';
import type { StaffAppointmentStatus } from '../../../lib/api/contracts';
import { formatBusinessInstant } from '../../../lib/staff/business-time';
import { staffIdentity, staffOwnerKey } from '../../../lib/staff/session';
import { useStaffResource } from '../../../lib/staff/use-staff-resource';
import { userMessageFor } from '../../../lib/api/errors';

const STATUSES: Array<{ value: StaffAppointmentStatus | ''; label: string }> = [
  { value: '', label: 'Tất cả' },
  { value: 'UPCOMING', label: 'Sắp diễn ra' },
  { value: 'CHANGE_PENDING', label: 'Chờ đổi lịch' },
  { value: 'COMPLETED', label: 'Đã hoàn thành' },
  { value: 'NO_SHOW', label: 'Vắng mặt' },
  { value: 'CANCELLED', label: 'Đã hủy' },
];

function AppointmentList() {
  const { api, session } = useMobileSession();
  const router = useRouter();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
  const loadContext = useCallback(
    (signal: AbortSignal) =>
      identity ? staffContext(api, identity, { signal }) : Promise.reject(new Error('no session')),
    [api, identity],
  );
  const context = useStaffResource(owner, loadContext);
  const [status, setStatus] = useState<StaffAppointmentStatus | ''>('');
  const [date, setDate] = useState('');
  const [dateDraft, setDateDraft] = useState('');
  const [page, setPage] = useState(1);
  const initializedDateOwner = useRef<string | null>(null);

  useEffect(() => {
    if (context.state.status === 'ready' && initializedDateOwner.current !== owner) {
      initializedDateOwner.current = owner;
      setDate(context.state.data.businessDate);
      setDateDraft(context.state.data.businessDate);
    }
  }, [context.state, owner]);

  const loadAppointments = useCallback(
    (signal: AbortSignal) =>
      identity
        ? staffAppointments(
            api,
            identity,
            { page, pageSize: 20, ...(status ? { status } : {}), ...(date ? { date } : {}) },
            { signal },
          )
        : Promise.reject(new Error('no session')),
    [api, date, identity, page, status],
  );
  const appointments = useStaffResource(owner, loadAppointments);

  if (!user) return null;
  return (
    <ScreenFrame>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 24 }}>
        <StatusCard
          title="Lịch tư vấn được phân công"
          description="Chọn lịch để xem thông tin và thao tác."
        />
        <StaffNavigation current="appointments" />
        {context.state.status === 'error' ? (
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="alert">{userMessageFor(context.state.error)}</Text>
            <PrimaryButton label="Tải lại múi giờ nghiệp vụ" onPress={context.reload} />
          </View>
        ) : context.state.status === 'ready' ? (
          <Text>Múi giờ: {context.state.data.timezone}</Text>
        ) : null}
        <View style={{ gap: 8 }}>
          <Text style={{ fontWeight: '600' }}>Ngày nghiệp vụ (YYYY-MM-DD)</Text>
          <TextInput
            accessibilityLabel="Ngày nghiệp vụ"
            value={dateDraft}
            onChangeText={setDateDraft}
            placeholder="2027-01-15"
            autoCapitalize="none"
            style={{
              borderColor: '#98a2b3',
              borderWidth: 1,
              borderRadius: 8,
              minHeight: 48,
              padding: 12,
            }}
          />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <PrimaryButton
              label="Áp dụng ngày"
              onPress={() => {
                setDate(dateDraft.trim());
                setPage(1);
              }}
            />
            <PrimaryButton
              label="Mọi ngày"
              onPress={() => {
                setDate('');
                setDateDraft('');
                setPage(1);
              }}
            />
          </View>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {STATUSES.map((option) => {
            const selected = status === option.value;
            return (
              <Pressable
                key={option.label}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  setStatus(option.value);
                  setPage(1);
                }}
                style={{
                  backgroundColor: selected ? '#175cd3' : '#eef2f6',
                  borderRadius: 20,
                  paddingHorizontal: 14,
                  paddingVertical: 10,
                }}
              >
                <Text style={{ color: selected ? '#ffffff' : '#101828' }}>{option.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <PrimaryButton label="Làm mới" onPress={appointments.reload} />
        {appointments.state.status === 'loading' ? (
          <StatusCard
            title="Đang tải lịch"
            description="Đang lấy dữ liệu được phân công cho tài khoản này."
          />
        ) : appointments.state.status === 'error' ? (
          <View style={{ gap: 8 }}>
            <StatusCard
              title="Không tải được lịch"
              description={userMessageFor(appointments.state.error)}
            />
            <PrimaryButton label="Thử lại" onPress={appointments.reload} />
          </View>
        ) : appointments.state.data.items.length === 0 ? (
          <StatusCard
            title="Không có lịch phù hợp"
            description="Thử thay đổi ngày hoặc trạng thái rồi tải lại."
          />
        ) : (
          <>
            <Text>
              {appointments.state.data.total} lịch · trang {appointments.state.data.page}
            </Text>
            {appointments.state.data.items.map((appointment) => (
              <Pressable
                key={appointment.id}
                accessibilityRole="button"
                onPress={() =>
                  router.push(`/staff/appointments/${encodeURIComponent(appointment.id)}` as Href)
                }
                style={{
                  borderColor: '#d0d5dd',
                  borderWidth: 1,
                  borderRadius: 12,
                  gap: 8,
                  padding: 16,
                }}
              >
                <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700' }}>
                  {appointment.purposeName}
                </Text>
                <Text>Sinh viên: {appointment.studentName}</Text>
                {context.state.status === 'ready' ? (
                  <Text>
                    {formatBusinessInstant(appointment.startsAt, context.state.data.timezone)}
                    {' – '}
                    {formatBusinessInstant(appointment.endsAt, context.state.data.timezone)}
                  </Text>
                ) : null}
                <Text>Thời lượng: {appointment.durationMinutes} phút</Text>
                <Text>Phòng: {appointment.location ?? 'Chưa cập nhật'}</Text>
                <Text>
                  Trạng thái: {STATUSES.find((item) => item.value === appointment.status)?.label}
                </Text>
              </Pressable>
            ))}
          </>
        )}
        {appointments.state.status === 'ready' ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <PrimaryButton
              label="Trang trước"
              disabled={page <= 1}
              onPress={() => setPage((value) => value - 1)}
            />
            <PrimaryButton
              label="Trang sau"
              disabled={page * appointments.state.data.pageSize >= appointments.state.data.total}
              onPress={() => setPage((value) => value + 1)}
            />
          </View>
        ) : null}
      </ScrollView>
    </ScreenFrame>
  );
}

export default function StaffAppointmentsRoute() {
  return (
    <SessionGuard requiredRole="STAFF">
      <AppointmentList />
    </SessionGuard>
  );
}
