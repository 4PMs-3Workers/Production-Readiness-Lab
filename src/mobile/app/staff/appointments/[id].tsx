import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { PrimaryButton } from '../../../components/primary-button';
import { ScreenFrame } from '../../../components/screen-frame';
import { StaffNavigation } from '../../../components/staff-navigation';
import { StatusCard } from '../../../components/status-card';
import { SessionGuard } from '../../../components/session-guard';
import { useMobileSession } from '../../../lib/session/session-provider';
import {
  cancelStaffAppointment,
  recordStaffOutcome,
  staffAppointment,
  staffContext,
  staffProposalHistory,
  updateStaffLocation,
} from '../../../lib/api/staff';
import type {
  StaffAppointmentDetail,
  StaffContext,
  StaffProposalPage,
} from '../../../lib/api/contracts';
import {
  businessDateForInstant,
  formatBusinessInstant,
  isAppointmentEnded,
} from '../../../lib/staff/business-time';
import { staffIdentity, staffOwnerKey } from '../../../lib/staff/session';
import { useStaffResource } from '../../../lib/staff/use-staff-resource';
import { userMessageFor } from '../../../lib/api/errors';

const STATUS_LABELS = {
  UPCOMING: 'Sắp diễn ra',
  CHANGE_PENDING: 'Chờ xác nhận đổi lịch',
  CANCELLED: 'Đã hủy',
  COMPLETED: 'Đã hoàn thành',
  NO_SHOW: 'Sinh viên vắng mặt',
} as const;

const PROPOSAL_STATUS_LABELS = {
  PENDING: 'Đề xuất đang chờ',
  ACCEPTED: 'Đã chấp nhận',
  DECLINED: 'Đã từ chối',
  EXPIRED: 'Đã hết hạn',
  SUPERSEDED: 'Đã được thay thế',
  CANCELLED: 'Đã hủy',
} as const;

interface DetailData {
  appointment: StaffAppointmentDetail;
  context: StaffContext;
  proposals: StaffProposalPage;
}

function AppointmentDetail({ appointmentId }: { appointmentId: string }) {
  const { api, session } = useMobileSession();
  const router = useRouter();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
  const load = useCallback(
    async (signal: AbortSignal): Promise<DetailData> => {
      if (!identity) throw new Error('no session');
      const [appointment, context, proposals] = await Promise.all([
        staffAppointment(api, identity, appointmentId, { signal }),
        staffContext(api, identity, { signal }),
        staffProposalHistory(api, identity, appointmentId, 1, { signal }),
      ]);
      return { appointment, context, proposals };
    },
    [api, appointmentId, identity],
  );
  const resource = useStaffResource(owner, load);
  const [location, setLocation] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>();

  const [loadedData, setLoadedData] = useState<DetailData | null>(null);
  if (resource.state.status === 'ready' && loadedData !== resource.state.data) {
    setLoadedData(resource.state.data);
    setLocation(resource.state.data.appointment.location ?? '');
  }

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!user) return null;
  return (
    <ScreenFrame>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 24 }}>
        <StatusCard
          title="Chi tiết lịch tư vấn"
          description="Thông tin được kiểm tra theo phân công của tài khoản."
        />
        <StaffNavigation current="appointments" />
        {resource.state.status === 'loading' ? (
          <StatusCard
            title="Đang tải lịch"
            description="Đang xác minh lịch và ngữ cảnh nghiệp vụ."
          />
        ) : resource.state.status === 'error' ? (
          <View style={{ gap: 8 }}>
            <StatusCard
              title="Không tải được lịch"
              description={userMessageFor(resource.state.error)}
            />
            <PrimaryButton label="Thử tải lại" onPress={resource.reload} />
          </View>
        ) : (
          <>
            {(() => {
              const { appointment, context, proposals } = resource.state.data;
              const canChange =
                appointment.status === 'UPCOMING' || appointment.status === 'CHANGE_PENDING';
              const appointmentBusinessDate = businessDateForInstant(
                appointment.startsAt,
                context.timezone,
              );
              const canCancel = canChange && context.businessDate < appointmentBusinessDate;
              const canPropose = canChange && context.businessDate < appointmentBusinessDate;
              const canUpdateRoom = canChange && now < Date.parse(appointment.startsAt);
              const ended = isAppointmentEnded(appointment.endsAt, now);
              const pending = proposals.items.find(
                (proposal) => proposal.id === proposals.context.pendingProposalId,
              );
              return (
                <>
                  <View
                    style={{
                      borderColor: '#d0d5dd',
                      borderWidth: 1,
                      borderRadius: 12,
                      gap: 8,
                      padding: 16,
                    }}
                  >
                    <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700' }}>
                      {appointment.purposeName}
                    </Text>
                    <Text>Sinh viên: {appointment.studentName}</Text>
                    <Text>Mã lịch: {appointment.id}</Text>
                    <Text>Trạng thái: {STATUS_LABELS[appointment.status]}</Text>
                    <Text>Múi giờ nghiệp vụ: {context.timezone}</Text>
                    <Text>
                      Bắt đầu: {formatBusinessInstant(appointment.startsAt, context.timezone)}
                    </Text>
                    <Text>
                      Kết thúc: {formatBusinessInstant(appointment.endsAt, context.timezone)}
                    </Text>
                    <Text>Thời lượng: {appointment.durationMinutes} phút</Text>
                    <Text>Phòng: {appointment.location ?? 'Chưa cập nhật'}</Text>
                    <Text>
                      Nội dung sinh viên cung cấp:{' '}
                      {appointment.description ?? 'Sinh viên chưa cung cấp nội dung.'}
                    </Text>
                    {appointment.cancelReason ? (
                      <Text>Lý do hủy: {appointment.cancelReason}</Text>
                    ) : null}
                    {appointment.outcomeAt ? (
                      <Text>
                        Kết quả được ghi lúc{' '}
                        {formatBusinessInstant(appointment.outcomeAt, context.timezone)}
                      </Text>
                    ) : null}
                  </View>

                  {pending ? (
                    <View style={{ gap: 8 }}>
                      <StatusCard
                        title="Đề xuất đang chờ"
                        description={`${formatBusinessInstant(pending.proposedStartsAt, context.timezone)} · hết hạn ${formatBusinessInstant(pending.expiresAt, context.timezone)}`}
                      />
                    </View>
                  ) : null}

                  {appointment.supportRequestId ? (
                    <PrimaryButton
                      label="Mở tóm tắt yêu cầu hỗ trợ"
                      onPress={() =>
                        router.push(
                          `/staff/support-requests/${appointment.supportRequestId}` as Href,
                        )
                      }
                    />
                  ) : null}

                  {canPropose ? (
                    <PrimaryButton
                      label="Tạo hoặc thay đề xuất đổi giờ"
                      onPress={() =>
                        router.push(
                          `/staff/proposals/${encodeURIComponent(appointment.id)}` as Href,
                        )
                      }
                    />
                  ) : null}

                  {canUpdateRoom ? (
                    <View style={{ gap: 8 }}>
                      <Text style={{ fontWeight: '600' }}>Cập nhật phòng</Text>
                      <TextInput
                        accessibilityLabel="Phòng tư vấn mới"
                        value={location}
                        onChangeText={setLocation}
                        maxLength={500}
                        placeholder="Ví dụ: Phòng B204"
                        style={{
                          borderColor: '#98a2b3',
                          borderWidth: 1,
                          borderRadius: 8,
                          minHeight: 48,
                          padding: 12,
                        }}
                      />
                      <Text>
                        Việc đổi phòng sẽ thông báo cho sinh viên. Sinh viên không cần xác nhận lại.
                      </Text>
                      <PrimaryButton
                        label="Lưu phòng"
                        busy={busy}
                        disabled={!location.trim() || location === (appointment.location ?? '')}
                        onPress={() => {
                          if (!identity) return;
                          setBusy(true);
                          setActionError(undefined);
                          void updateStaffLocation(api, identity, appointment.id, {
                            location,
                            expected_location: appointment.location,
                            expected_proposal_version: proposals.context.proposalVersion,
                          })
                            .then(
                              () => resource.reload(),
                              (error: unknown) => {
                                setActionError(error);
                                resource.reload();
                              },
                            )
                            .finally(() => setBusy(false));
                        }}
                      />
                    </View>
                  ) : null}

                  {canCancel ? (
                    <View style={{ gap: 8 }}>
                      <Text style={{ fontWeight: '600' }}>Lý do hủy (không bắt buộc)</Text>
                      <TextInput
                        accessibilityLabel="Lý do hủy lịch"
                        value={cancelReason}
                        onChangeText={setCancelReason}
                        maxLength={2000}
                        multiline
                        style={{
                          borderColor: '#98a2b3',
                          borderWidth: 1,
                          borderRadius: 8,
                          minHeight: 72,
                          padding: 12,
                        }}
                      />
                      <PrimaryButton
                        label="Hủy lịch"
                        busy={busy}
                        onPress={() =>
                          Alert.alert(
                            'Hủy lịch tư vấn?',
                            'Sinh viên sẽ được thông báo về việc hủy lịch.',
                            [
                              { text: 'Quay lại', style: 'cancel' },
                              {
                                text: 'Hủy lịch',
                                style: 'destructive',
                                onPress: () => {
                                  if (!identity) return;
                                  setBusy(true);
                                  setActionError(undefined);
                                  void cancelStaffAppointment(
                                    api,
                                    identity,
                                    appointment.id,
                                    cancelReason,
                                  )
                                    .then(
                                      () => resource.reload(),
                                      (error: unknown) => {
                                        setActionError(error);
                                        resource.reload();
                                      },
                                    )
                                    .finally(() => setBusy(false));
                                },
                              },
                            ],
                          )
                        }
                      />
                      <Text>
                        Hủy lịch chỉ được phép trước 00:00 ngày hẹn theo múi giờ nghiệp vụ.
                      </Text>
                    </View>
                  ) : null}

                  {appointment.status === 'UPCOMING' && ended ? (
                    <View style={{ gap: 8 }}>
                      <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700' }}>
                        Ghi kết quả tư vấn
                      </Text>
                      {(['COMPLETED', 'NO_SHOW'] as const).map((status) => (
                        <PrimaryButton
                          key={status}
                          label={
                            status === 'COMPLETED'
                              ? 'Đánh dấu đã hoàn thành'
                              : 'Đánh dấu sinh viên vắng mặt'
                          }
                          busy={busy}
                          onPress={() =>
                            Alert.alert('Xác nhận kết quả', 'Kết quả đã ghi sẽ không thể sửa.', [
                              { text: 'Quay lại', style: 'cancel' },
                              {
                                text: 'Xác nhận',
                                onPress: () => {
                                  if (!identity) return;
                                  setBusy(true);
                                  setActionError(undefined);
                                  void recordStaffOutcome(api, identity, appointment.id, status)
                                    .then(
                                      () => resource.reload(),
                                      (error: unknown) => {
                                        setActionError(error);
                                        resource.reload();
                                      },
                                    )
                                    .finally(() => setBusy(false));
                                },
                              },
                            ])
                          }
                        />
                      ))}
                    </View>
                  ) : null}

                  <View style={{ gap: 10 }}>
                    <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700' }}>
                      Lịch sử đề xuất đổi giờ
                    </Text>
                    {proposals.items.length === 0 ? (
                      <Text>Chưa có đề xuất nào.</Text>
                    ) : (
                      proposals.items.map((proposal) => (
                        <View
                          key={proposal.id}
                          style={{
                            borderBottomColor: '#d0d5dd',
                            borderBottomWidth: 1,
                            gap: 4,
                            paddingVertical: 8,
                          }}
                        >
                          <Text>{PROPOSAL_STATUS_LABELS[proposal.status]}</Text>
                          <Text>
                            {formatBusinessInstant(proposal.proposedStartsAt, context.timezone)} –{' '}
                            {formatBusinessInstant(proposal.proposedEndsAt, context.timezone)}
                          </Text>
                          <Text>
                            Tạo lúc {formatBusinessInstant(proposal.createdAt, context.timezone)}
                          </Text>
                          <Text>
                            Hết hạn {formatBusinessInstant(proposal.expiresAt, context.timezone)}
                          </Text>
                        </View>
                      ))
                    )}
                  </View>
                  {actionError ? (
                    <Text accessibilityRole="alert">{userMessageFor(actionError)}</Text>
                  ) : null}
                  <PrimaryButton
                    label="Tải lại lịch và trạng thái"
                    disabled={busy}
                    onPress={resource.reload}
                  />
                </>
              );
            })()}
          </>
        )}
      </ScrollView>
    </ScreenFrame>
  );
}

export default function StaffAppointmentDetailRoute() {
  const { session } = useMobileSession();
  const owner = session.status === 'authenticated' ? staffOwnerKey(session.user) : '';
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const appointmentId = Array.isArray(params.id) ? params.id[0] : params.id;
  return (
    <SessionGuard requiredRole="STAFF">
      {appointmentId ? (
        <AppointmentDetail key={`${owner}:${appointmentId}`} appointmentId={appointmentId} />
      ) : (
        <ScreenFrame>
          <StatusCard title="Lịch không xác định" description="Quay lại danh sách để chọn lịch." />
        </ScreenFrame>
      )}
    </SessionGuard>
  );
}
