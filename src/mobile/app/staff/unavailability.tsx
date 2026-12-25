import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { businessLocalDateTimeToUtc, formatBusinessInstant } from '../../lib/staff/business-time';
import { staffIdentity, staffOwnerKey } from '../../lib/staff/session';
import { useStaffResource } from '../../lib/staff/use-staff-resource';
import { userMessageFor } from '../../lib/api/errors';

interface UnavailabilityData {
  context: StaffContext;
  items: StaffUnavailabilityItem[];
  page: number;
  pageSize: number;
  total: number;
}

function UnavailabilityManager() {
  const { api, session } = useMobileSession();
  const user = session.status === 'authenticated' ? session.user : null;
  const identity = useMemo(() => (user ? staffIdentity(user) : null), [user]);
  const owner = user ? staffOwnerKey(user) : '';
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
    setStartDate('');
    setStartTime('');
    setEndDate('');
    setEndTime('');
    setActionError(undefined);
    setDraftOwner(owner);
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
              style={{
                borderColor: '#98a2b3',
                borderWidth: 1,
                borderRadius: 8,
                minHeight: 48,
                padding: 12,
              }}
            />
            <PrimaryButton
              label="Thêm khoảng thời gian"
              busy={busy}
              disabled={resource.state.status !== 'ready' || draftOwner !== owner}
              onPress={() => {
                if (!identity || resource.state.status !== 'ready' || busy) return;
                setBusy(true);
                setActionError(undefined);
                void (async () => {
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
                  await createStaffUnavailability(api, identity, startsAt, endsAt);
                  setStartDate('');
                  setStartTime('');
                  setEndDate('');
                  setEndTime('');
                  setPage(1);
                  resource.reload();
                })()
                  .catch((error: unknown) => setActionError(error))
                  .finally(() => setBusy(false));
              }}
            />
          </View>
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
