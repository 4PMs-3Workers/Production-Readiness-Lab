import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { PrimaryButton } from '../../components/primary-button';
import { ScreenFrame } from '../../components/screen-frame';
import { StaffNavigation } from '../../components/staff-navigation';
import { StatusCard } from '../../components/status-card';
import { SessionGuard } from '../../components/session-guard';
import { useMobileSession } from '../../lib/session/session-provider';
import {
  createStaffUnavailability,
  deleteStaffUnavailability,
  staffContext,
  staffUnavailability,
} from '../../lib/api/staff';
import type {
  StaffContext,
  StaffUnavailability as StaffUnavailabilityItem,
} from '../../lib/api/contracts';
import {
  businessDateForInstant,
  businessLocalDateTimeToUtc,
  businessTimeForInstant,
  formatBusinessInstant,
} from '../../lib/staff/business-time';
import { staffIdentity, staffOwnerKey } from '../../lib/staff/session';
import { useStaffResource } from '../../lib/staff/use-staff-resource';
import { userMessageFor } from '../../lib/api/errors';
import { createIdempotencyKey } from '../../lib/staff/idempotency-key';
import { shouldPreserveUnresolvedIntent } from '../../lib/session/intent-outcome';

interface UnavailabilityCreateIntent extends Record<string, unknown> {
  starts_at: string;
  ends_at: string;
}

interface UnavailabilityData {
  context: StaffContext;
  items: StaffUnavailabilityItem[];
  page: number;
  pageSize: number;
  total: number;
}

function UnavailabilityManager() {
  const { api, intents, session } = useMobileSession();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
  const intentOwner = useMemo(() => (user ? { userId: user.id, role: user.role } : null), [user]);
  const operation = 'staff-unavailability-create';
  const intentRevision = useSyncExternalStore(
    intents.subscribe,
    intents.snapshot,
    intents.snapshot,
  );
  void intentRevision;
  const intent = intentOwner
    ? intents.get<UnavailabilityCreateIntent>(operation, intentOwner)
    : null;
  const [page, setPage] = useState(1);
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endDate, setEndDate] = useState('');
  const [endTime, setEndTime] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<unknown>();
  const [draftOwner, setDraftOwner] = useState(owner);
  const load = useCallback(
    async (signal: AbortSignal): Promise<UnavailabilityData> => {
      if (!identity) throw new Error('no session');
      const [context, result] = await Promise.all([
        staffContext(api, identity, { signal }),
        staffUnavailability(api, identity, page, { signal }),
      ]);
      return {
        context,
        items: result.items,
        page: result.page,
        pageSize: result.pageSize,
        total: result.total,
      };
    },
    [api, identity, page],
  );
  const resource = useStaffResource(owner, load);

  useEffect(() => {
    if (!intentOwner) return;
    void intents.restore(operation, intentOwner).catch((error: unknown) => setActionError(error));
  }, [intentOwner, intents, operation]);

  useEffect(() => {
    setStartDate('');
    setStartTime('');
    setEndDate('');
    setEndTime('');
    setActionError(undefined);
    setDraftOwner(owner);
  }, [owner]);

  if (!user) return null;
  const pendingIntent = Boolean(intent && intent.payload !== null);
  const unresolvedAfterRestart = intent?.payload === null;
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
            title="Thời gian không nhận tư vấn"
            description="Các khoảng thời gian được lưu theo UTC và hiển thị theo múi giờ nghiệp vụ."
          />
          <StaffNavigation current="unavailability" />
          {resource.state.status === 'ready' ? (
            <Text>Múi giờ nghiệp vụ: {resource.state.data.context.timezone}</Text>
          ) : null}
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700' }}>
              Thêm thời gian bận
            </Text>
            <Text>Nhập ngày và giờ địa phương theo múi giờ nghiệp vụ ở trên.</Text>
            <Text>Ngày bắt đầu (YYYY-MM-DD)</Text>
            <TextInput
              accessibilityLabel="Ngày bắt đầu bận"
              value={startDate}
              onChangeText={setStartDate}
              placeholder="YYYY-MM-DD"
              autoCapitalize="none"
              editable={!pendingIntent && !unresolvedAfterRestart && draftOwner === owner}
              style={{
                borderColor: '#98a2b3',
                borderWidth: 1,
                borderRadius: 8,
                minHeight: 48,
                padding: 12,
              }}
            />
            <Text>Giờ bắt đầu (HH:mm hoặc HH:mm:ss)</Text>
            <TextInput
              accessibilityLabel="Giờ bắt đầu bận"
              value={startTime}
              onChangeText={setStartTime}
              placeholder="08:00"
              autoCapitalize="none"
              editable={!pendingIntent && !unresolvedAfterRestart && draftOwner === owner}
              style={{
                borderColor: '#98a2b3',
                borderWidth: 1,
                borderRadius: 8,
                minHeight: 48,
                padding: 12,
              }}
            />
            <Text>Ngày kết thúc (YYYY-MM-DD)</Text>
            <TextInput
              accessibilityLabel="Ngày kết thúc bận"
              value={endDate}
              onChangeText={setEndDate}
              placeholder="YYYY-MM-DD"
              autoCapitalize="none"
              editable={!pendingIntent && !unresolvedAfterRestart && draftOwner === owner}
              style={{
                borderColor: '#98a2b3',
                borderWidth: 1,
                borderRadius: 8,
                minHeight: 48,
                padding: 12,
              }}
            />
            <Text>Giờ kết thúc (HH:mm hoặc HH:mm:ss)</Text>
            <TextInput
              accessibilityLabel="Giờ kết thúc bận"
              value={endTime}
              onChangeText={setEndTime}
              placeholder="11:00"
              autoCapitalize="none"
              editable={!pendingIntent && !unresolvedAfterRestart && draftOwner === owner}
              style={{
                borderColor: '#98a2b3',
                borderWidth: 1,
                borderRadius: 8,
                minHeight: 48,
                padding: 12,
              }}
            />
            <PrimaryButton
              label={
                pendingIntent ? 'Gửi lại đúng khoảng thời gian trước' : 'Thêm khoảng thời gian'
              }
              busy={busy}
              disabled={
                resource.state.status !== 'ready' || draftOwner !== owner || unresolvedAfterRestart
              }
              onPress={() => {
                if (!identity || !intentOwner || resource.state.status !== 'ready' || busy) return;
                setBusy(true);
                setActionError(undefined);
                void (async () => {
                  let active = intent;
                  if (active?.payload === null)
                    throw new Error(
                      'Hãy rà soát danh sách trước khi bắt đầu khoảng thời gian mới.',
                    );
                  if (active?.phase === 'unknown') {
                    await staffUnavailability(api, identity, 1);
                    if (!intents.authorizeRetry(operation, intentOwner, active.key))
                      throw new Error('Hãy rà soát danh sách trước khi thử lại.');
                    active = intents.get<UnavailabilityCreateIntent>(operation, intentOwner);
                  }
                  if (!active) {
                    const startsAt = businessLocalDateTimeToUtc(
                      startDate,
                      startTime,
                      resource.state.data.context.timezone,
                    );
                    const endsAt = businessLocalDateTimeToUtc(
                      endDate,
                      endTime,
                      resource.state.data.context.timezone,
                    );
                    if (Date.parse(endsAt) <= Date.parse(startsAt))
                      throw new Error('Khoảng thời gian phải có giờ kết thúc sau giờ bắt đầu.');
                    active = await intents.prepare(operation, intentOwner, createIdempotencyKey(), {
                      starts_at: startsAt,
                      ends_at: endsAt,
                    });
                  }
                  if (
                    !active ||
                    active.payload === null ||
                    !intents.markDispatched(operation, intentOwner, active.key)
                  )
                    throw new Error('Hãy rà soát danh sách trước khi thử lại.');
                  const previouslyDispatched = active.postDispatched;
                  try {
                    await createStaffUnavailability(
                      api,
                      identity,
                      active.payload.starts_at,
                      active.payload.ends_at,
                    );
                    await intents.resolve(operation, intentOwner, active.key);
                    setStartDate('');
                    setStartTime('');
                    setEndDate('');
                    setEndTime('');
                    setPage(1);
                    resource.reload();
                  } catch (error) {
                    if (shouldPreserveUnresolvedIntent(previouslyDispatched, error)) {
                      intents.markUnknown(operation, intentOwner, active.key);
                    } else {
                      await intents.resolve(operation, intentOwner, active.key);
                      setStartDate(
                        businessDateForInstant(
                          active.payload.starts_at,
                          resource.state.data.context.timezone,
                        ),
                      );
                      setStartTime(
                        businessTimeForInstant(
                          active.payload.starts_at,
                          resource.state.data.context.timezone,
                        ),
                      );
                      setEndDate(
                        businessDateForInstant(
                          active.payload.ends_at,
                          resource.state.data.context.timezone,
                        ),
                      );
                      setEndTime(
                        businessTimeForInstant(
                          active.payload.ends_at,
                          resource.state.data.context.timezone,
                        ),
                      );
                    }
                    resource.reload();
                    throw error;
                  }
                })()
                  .catch((error: unknown) => setActionError(error))
                  .finally(() => setBusy(false));
              }}
            />
          </View>
          {pendingIntent && intent?.payload ? (
            <StatusCard
              title="Lần gửi khoảng thời gian chưa được xác nhận"
              description="Có thể gửi lại đúng hai mốc đã gửi. Hãy giữ nguyên payload cho đến khi máy chủ xác nhận."
            />
          ) : null}
          {pendingIntent && intent?.payload && resource.state.status === 'ready' ? (
            <View style={{ gap: 4 }}>
              <Text>
                Bắt đầu:{' '}
                {formatBusinessInstant(
                  intent.payload.starts_at,
                  resource.state.data.context.timezone,
                )}
              </Text>
              <Text>
                Kết thúc:{' '}
                {formatBusinessInstant(
                  intent.payload.ends_at,
                  resource.state.data.context.timezone,
                )}
              </Text>
            </View>
          ) : null}
          {unresolvedAfterRestart ? (
            <View style={{ gap: 8 }}>
              <StatusCard
                title="Cần rà soát thao tác trước"
                description="Payload không được lưu sau khi ứng dụng đóng. Hãy kiểm tra toàn bộ các trang thời gian bận trên máy chủ trước khi cho phép tạo khoảng mới."
              />
              <PrimaryButton
                label="Đã rà soát danh sách; cho phép tạo khoảng mới"
                busy={busy}
                disabled={resource.state.status !== 'ready'}
                onPress={() => {
                  if (!intentOwner || !intent || busy) return;
                  setBusy(true);
                  void intents
                    .resolve(operation, intentOwner, intent.key)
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
          <PrimaryButton label="Làm mới danh sách" disabled={busy} onPress={resource.reload} />
          {resource.state.status === 'loading' ? (
            <StatusCard
              title="Đang tải thời gian bận"
              description="Đang đọc các khoảng đã khai báo."
            />
          ) : resource.state.status === 'error' ? (
            <View style={{ gap: 8 }}>
              <StatusCard
                title="Không tải được danh sách"
                description={userMessageFor(resource.state.error)}
              />
              <PrimaryButton label="Thử tải lại" onPress={resource.reload} />
            </View>
          ) : resource.state.data.items.length === 0 ? (
            <StatusCard
              title="Chưa có thời gian bận"
              description="Bạn có thể thêm một khoảng ở phía trên."
            />
          ) : (
            <>
              <Text>{resource.state.data.total} khoảng thời gian</Text>
              {resource.state.data.items.map((item) => (
                <View
                  key={item.id}
                  style={{
                    borderColor: '#d0d5dd',
                    borderWidth: 1,
                    borderRadius: 12,
                    gap: 8,
                    padding: 14,
                  }}
                >
                  <Text>
                    {formatBusinessInstant(item.startsAt, resource.state.data.context.timezone)}
                  </Text>
                  <Text>
                    đến {formatBusinessInstant(item.endsAt, resource.state.data.context.timezone)}
                  </Text>
                  <PrimaryButton
                    label="Xóa khoảng thời gian"
                    busy={busy}
                    onPress={() =>
                      Alert.alert(
                        'Xóa khoảng thời gian?',
                        'Lịch đã đặt và các khoảng bận khác sẽ không bị thay đổi.',
                        [
                          { text: 'Quay lại', style: 'cancel' },
                          {
                            text: 'Xóa',
                            style: 'destructive',
                            onPress: () => {
                              if (!identity || busy) return;
                              setBusy(true);
                              setActionError(undefined);
                              void deleteStaffUnavailability(api, identity, item.id)
                                .then(
                                  () => {
                                    const remaining =
                                      resource.state.status === 'ready'
                                        ? resource.state.data.total - 1
                                        : 0;
                                    const lastPage = Math.max(
                                      1,
                                      Math.ceil(
                                        remaining /
                                          (resource.state.status === 'ready'
                                            ? resource.state.data.pageSize
                                            : 20),
                                      ),
                                    );
                                    setPage((current) => Math.min(current, lastPage));
                                    resource.reload();
                                  },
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
                </View>
              ))}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <PrimaryButton
                  label="Trang trước"
                  disabled={page <= 1}
                  onPress={() => setPage((value) => value - 1)}
                />
                <PrimaryButton
                  label="Trang sau"
                  disabled={page * resource.state.data.pageSize >= resource.state.data.total}
                  onPress={() => setPage((value) => value + 1)}
                />
              </View>
            </>
          )}
          {actionError ? (
            <Text accessibilityRole="alert">{userMessageFor(actionError)}</Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

export default function StaffUnavailabilityRoute() {
  return (
    <SessionGuard requiredRole="STAFF">
      <UnavailabilityManager />
    </SessionGuard>
  );
}
