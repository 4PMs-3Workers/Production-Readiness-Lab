import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { PrimaryButton } from '../../../components/primary-button';
import { ScreenFrame } from '../../../components/screen-frame';
import { StaffNavigation } from '../../../components/staff-navigation';
import { StatusCard } from '../../../components/status-card';
import { SessionGuard } from '../../../components/session-guard';
import { useMobileSession } from '../../../lib/session/session-provider';
import {
  createStaffProposal,
  staffAppointment,
  staffContext,
  staffProposalHistory,
} from '../../../lib/api/staff';
import type {
  StaffAppointmentDetail,
  StaffContext,
  StaffProposalPage,
  StaffProposalBody,
} from '../../../lib/api/contracts';
import { MobileApiError, userMessageFor } from '../../../lib/api/errors';
import {
  businessDateForInstant,
  businessLocalDateTimeToUtc,
  businessTimeForInstant,
  formatBusinessInstant,
} from '../../../lib/staff/business-time';
import { createIdempotencyKey } from '../../../lib/staff/idempotency-key';
import { staffIdentity, staffOwnerKey } from '../../../lib/staff/session';
import { useStaffResource } from '../../../lib/staff/use-staff-resource';
import { shouldPreserveUnresolvedIntent } from '../../../lib/session/intent-outcome';

const PROPOSAL_LABELS = {
  PENDING: 'Chờ sinh viên phản hồi',
  ACCEPTED: 'Đã chấp nhận',
  DECLINED: 'Đã từ chối',
  EXPIRED: 'Đã hết hạn',
  SUPERSEDED: 'Đã được thay thế',
  CANCELLED: 'Đã hủy',
} as const;

const OPERATION_PREFIX = 'staff-proposal-';

interface ProposalData {
  appointment: StaffAppointmentDetail;
  context: StaffContext;
  history: StaffProposalPage;
}

function ProposalEditor({ appointmentId }: { appointmentId: string }) {
  const { api, intents, session } = useMobileSession();
  const router = useRouter();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
  const intentOwner = useMemo(() => (user ? { userId: user.id, role: user.role } : null), [user]);
  const operation = `${OPERATION_PREFIX}${appointmentId}`;
  const [historyPage, setHistoryPage] = useState(1);
  const [localDate, setLocalDate] = useState('');
  const [localTime, setLocalTime] = useState('');
  const [formOwner, setFormOwner] = useState(owner);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>();
  const storeRevision = useSyncExternalStore(intents.subscribe, intents.snapshot, intents.snapshot);
  void storeRevision;
  const intent = intentOwner ? intents.get<StaffProposalBody>(operation, intentOwner) : null;

  const load = useCallback(
    async (signal: AbortSignal): Promise<ProposalData> => {
      if (!identity) throw new Error('no session');
      const [appointment, context, history] = await Promise.all([
        staffAppointment(api, identity, appointmentId, { signal }),
        staffContext(api, identity, { signal }),
        staffProposalHistory(api, identity, appointmentId, historyPage, { signal }),
      ]);
      return { appointment, context, history };
    },
    [api, appointmentId, historyPage, identity],
  );
  const resource = useStaffResource(owner, load);

  useEffect(() => {
    if (!intentOwner) return;
    void intents.restore(operation, intentOwner).catch((error: unknown) => setActionError(error));
  }, [intentOwner, intents, operation]);

  useEffect(() => {
    if (resource.state.status !== 'ready' || intent?.payload) return;
    setLocalDate(
      businessDateForInstant(
        resource.state.data.appointment.startsAt,
        resource.state.data.context.timezone,
      ),
    );
    setLocalTime(
      businessTimeForInstant(
        resource.state.data.appointment.startsAt,
        resource.state.data.context.timezone,
      ),
    );
    setFormOwner(owner);
  }, [intent?.payload, owner, resource.state]);

  useEffect(() => {
    setLocalDate('');
    setLocalTime('');
    setFormOwner('');
    setActionError(undefined);
  }, [owner]);

  if (!user) return null;
  return (
    <ScreenFrame>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 16, paddingBottom: 24 }}
        >
          <StatusCard
            title="Đề xuất đổi thời gian"
            description="Ngày giờ nhập theo múi giờ nghiệp vụ của hệ thống."
          />
          <StaffNavigation current="appointments" />
          {resource.state.status === 'loading' ? (
            <StatusCard
              title="Đang tải lịch"
              description="Đang đọc version đề xuất và trạng thái đang chờ."
            />
          ) : resource.state.status === 'error' ? (
            <View style={{ gap: 8 }}>
              <StatusCard
                title="Không tải được đề xuất"
                description={userMessageFor(resource.state.error)}
              />
              <PrimaryButton label="Tải lại" onPress={resource.reload} />
            </View>
          ) : (
            <>
              {(() => {
                const { appointment, context, history } = resource.state.data;
                const canPropose =
                  (appointment.status === 'UPCOMING' || appointment.status === 'CHANGE_PENDING') &&
                  context.businessDate <
                    businessDateForInstant(appointment.startsAt, context.timezone);
                const existingIntent = intent;
                const unresolvedAfterRestart = existingIntent?.payload === null;
                const intentPending = Boolean(existingIntent && existingIntent.payload !== null);
                return (
                  <>
                    <View
                      style={{
                        borderColor: '#d0d5dd',
                        borderWidth: 1,
                        borderRadius: 12,
                        gap: 6,
                        padding: 14,
                      }}
                    >
                      <Text style={{ fontWeight: '700' }}>{appointment.purposeName}</Text>
                      <Text>Sinh viên: {appointment.studentName}</Text>
                      <Text>
                        Thời điểm hiện tại:{' '}
                        {formatBusinessInstant(appointment.startsAt, context.timezone)}
                      </Text>
                      <Text>Thời lượng được giữ nguyên: {appointment.durationMinutes} phút</Text>
                      <Text>Phòng hiện tại: {appointment.location ?? 'Chưa cập nhật'}</Text>
                      <Text>Version proposal: {history.context.proposalVersion}</Text>
                      <Text>
                        Proposal đang chờ: {history.context.pendingProposalId ?? 'Không có'}
                      </Text>
                    </View>

                    <View style={{ gap: 8 }}>
                      <Text style={{ fontWeight: '600' }}>Ngày mới theo {context.timezone}</Text>
                      <TextInput
                        accessibilityLabel="Ngày bắt đầu đề xuất mới"
                        value={localDate}
                        onChangeText={setLocalDate}
                        placeholder="YYYY-MM-DD"
                        autoCapitalize="none"
                        editable={formOwner === owner && !intentPending && !unresolvedAfterRestart}
                        style={{
                          borderColor: '#98a2b3',
                          borderWidth: 1,
                          borderRadius: 8,
                          minHeight: 48,
                          padding: 12,
                        }}
                      />
                      <Text style={{ fontWeight: '600' }}>Giờ bắt đầu</Text>
                      <TextInput
                        accessibilityLabel="Giờ bắt đầu đề xuất mới"
                        value={localTime}
                        onChangeText={setLocalTime}
                        placeholder="HH:mm"
                        autoCapitalize="none"
                        editable={formOwner === owner && !intentPending && !unresolvedAfterRestart}
                        style={{
                          borderColor: '#98a2b3',
                          borderWidth: 1,
                          borderRadius: 8,
                          minHeight: 48,
                          padding: 12,
                        }}
                      />
                      <Text>
                        Thời lượng lịch gốc sẽ được giữ nguyên. Phòng hiện tại được giữ lại trong
                        proposal.
                      </Text>
                    </View>

                    {!canPropose ? (
                      <StatusCard
                        title="Không thể tạo đề xuất mới"
                        description="Lịch đã chuyển trạng thái hoặc đã qua hạn 00:00 theo múi giờ nghiệp vụ. Tải lại dữ liệu để xác nhận."
                      />
                    ) : null}

                    {unresolvedAfterRestart ? (
                      <View style={{ gap: 8 }}>
                        <StatusCard
                          title="Cần đối chiếu một lần gửi trước"
                          description="Sau khi ứng dụng được đóng, nội dung private của proposal không được lưu. Đã tải lại lịch sử hiện tại. Hãy kiểm tra các mục bên dưới trước khi cho phép thao tác mới."
                        />
                        <PrimaryButton
                          label="Đã kiểm tra lịch sử, tiếp tục từ dữ liệu hiện tại"
                          busy={busy}
                          onPress={() => {
                            if (!intentOwner || !existingIntent) return;
                            setBusy(true);
                            void intents
                              .resolve(operation, intentOwner, existingIntent.key)
                              .then(
                                () => {
                                  setActionError(undefined);
                                  resource.reload();
                                },
                                (error: unknown) => setActionError(error),
                              )
                              .finally(() => setBusy(false));
                          }}
                        />
                      </View>
                    ) : null}

                    {intentPending ? (
                      <View style={{ gap: 8 }}>
                        <StatusCard
                          title="Lần gửi trước chưa có xác nhận"
                          description="Có thể gửi lại cùng key và nội dung ban đầu. Ứng dụng sẽ tải lại ngữ cảnh trước khi retry."
                        />
                        {existingIntent?.payload ? (
                          <Text>
                            Thời điểm đã gửi:{' '}
                            {formatBusinessInstant(
                              existingIntent.payload.proposed_starts_at,
                              context.timezone,
                            )}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}

                    <PrimaryButton
                      label={
                        intentPending ? 'Gửi lại đúng đề xuất trước' : 'Gửi đề xuất cho sinh viên'
                      }
                      busy={busy}
                      disabled={
                        (!canPropose && !intentPending) ||
                        (formOwner !== owner && !intentPending) ||
                        unresolvedAfterRestart ||
                        (existingIntent !== null && !intentPending)
                      }
                      onPress={() => {
                        if (!identity || !intentOwner || busy) return;
                        setBusy(true);
                        setActionError(undefined);
                        void (async () => {
                          let active = existingIntent;
                          if (active) {
                            if (active.payload === null)
                              throw new MobileApiError(
                                'INTENT_RECOVERY_REQUIRED',
                                409,
                                undefined,
                                undefined,
                                'not-dispatched',
                              );
                            if (active.phase === 'unknown') {
                              await staffProposalHistory(api, identity, appointmentId, 1);
                              if (!intents.authorizeRetry(operation, intentOwner, active.key))
                                throw new MobileApiError(
                                  'INTENT_RECOVERY_REQUIRED',
                                  409,
                                  undefined,
                                  undefined,
                                  'not-dispatched',
                                );
                              active = intents.get<StaffProposalBody>(operation, intentOwner);
                            }
                          } else {
                            const proposedStartsAt = businessLocalDateTimeToUtc(
                              localDate,
                              localTime,
                              context.timezone,
                            );
                            const cutoffDate = [
                              businessDateForInstant(appointment.startsAt, context.timezone),
                              businessDateForInstant(proposedStartsAt, context.timezone),
                            ].sort()[0];
                            if (context.businessDate >= cutoffDate)
                              throw new MobileApiError(
                                'PROPOSAL_EXPIRED',
                                409,
                                undefined,
                                undefined,
                                'not-dispatched',
                              );
                            const payload: StaffProposalBody = {
                              expected_proposal_version: history.context.proposalVersion,
                              expected_pending_proposal_id: history.context.pendingProposalId,
                              proposed_starts_at: proposedStartsAt,
                              proposed_location: appointment.location,
                            };
                            active = await intents.prepare(
                              operation,
                              intentOwner,
                              createIdempotencyKey(),
                              payload,
                            );
                          }
                          if (
                            !active ||
                            active.payload === null ||
                            !intents.markDispatched(operation, intentOwner, active.key)
                          )
                            throw new MobileApiError(
                              'INTENT_RECOVERY_REQUIRED',
                              409,
                              undefined,
                              undefined,
                              'not-dispatched',
                            );
                          try {
                            await createStaffProposal(
                              api,
                              identity,
                              appointmentId,
                              active.payload,
                              active.key,
                            );
                            await intents.resolve(operation, intentOwner, active.key);
                            setHistoryPage(1);
                            resource.reload();
                          } catch (error) {
                            if (shouldPreserveUnresolvedIntent(active.postDispatched, error)) {
                              intents.markUnknown(operation, intentOwner, active.key);
                            } else {
                              await intents.resolve(operation, intentOwner, active.key);
                              resource.reload();
                            }
                            throw error;
                          }
                        })()
                          .catch((error: unknown) => setActionError(error))
                          .finally(() => setBusy(false));
                      }}
                    />

                    <View style={{ gap: 10 }}>
                      <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '700' }}>
                        Lịch sử đề xuất
                      </Text>
                      {history.items.length === 0 ? (
                        <Text>Chưa có đề xuất đổi giờ.</Text>
                      ) : (
                        history.items.map((proposal) => (
                          <View
                            key={proposal.id}
                            style={{
                              borderBottomColor: '#d0d5dd',
                              borderBottomWidth: 1,
                              gap: 4,
                              paddingVertical: 8,
                            }}
                          >
                            <Text style={{ fontWeight: '600' }}>
                              {PROPOSAL_LABELS[proposal.status]}
                            </Text>
                            <Text>
                              {formatBusinessInstant(proposal.proposedStartsAt, context.timezone)} –{' '}
                              {formatBusinessInstant(proposal.proposedEndsAt, context.timezone)}
                            </Text>
                            <Text>Phòng: {proposal.proposedLocation ?? 'Không có'}</Text>
                            <Text>
                              Tạo lúc {formatBusinessInstant(proposal.createdAt, context.timezone)}
                            </Text>
                            <Text>
                              Hết hạn {formatBusinessInstant(proposal.expiresAt, context.timezone)}
                            </Text>
                          </View>
                        ))
                      )}
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <PrimaryButton
                          label="Lịch sử trước"
                          disabled={historyPage <= 1}
                          onPress={() => setHistoryPage((value) => value - 1)}
                        />
                        <PrimaryButton
                          label="Lịch sử sau"
                          disabled={historyPage * history.pageSize >= history.total}
                          onPress={() => setHistoryPage((value) => value + 1)}
                        />
                      </View>
                    </View>
                  </>
                );
              })()}
            </>
          )}
          {actionError ? (
            <Text accessibilityRole="alert">{userMessageFor(actionError)}</Text>
          ) : null}
          <PrimaryButton
            label="Quay lại lịch"
            onPress={() =>
              router.replace(`/staff/appointments/${encodeURIComponent(appointmentId)}` as Href)
            }
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

export default function StaffProposalRoute() {
  const params = useLocalSearchParams<{ appointmentId?: string | string[] }>();
  const appointmentId = Array.isArray(params.appointmentId)
    ? params.appointmentId[0]
    : params.appointmentId;
  return (
    <SessionGuard requiredRole="STAFF">
      {appointmentId ? (
        <ProposalEditor appointmentId={appointmentId} />
      ) : (
        <ScreenFrame>
          <StatusCard title="Lịch không xác định" description="Quay lại danh sách để chọn lịch." />
        </ScreenFrame>
      )}
    </SessionGuard>
  );
}
