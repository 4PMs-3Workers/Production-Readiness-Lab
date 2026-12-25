import { useCallback, useEffect, useRef, useState } from 'react';
import { destinationKey, notificationTarget, genericSummary } from '../lib/api/notification-target';
import { inboxTarget } from '../features/support/links';
import { useFocusEffect, useRouter } from 'expo-router';
import { AppState, RefreshControl, ScrollView, Switch, Text, View } from 'react-native';
import type {
  AuthenticatedUser,
  MobileNotificationPage,
  SessionIdentity,
} from '../lib/api/contracts';
import { userMessageFor } from '../lib/api/errors';
import { useMobileSession } from '../lib/session/session-provider';
import { PrimaryButton } from './primary-button';
import { ScreenFrame } from './screen-frame';
import { StatusCard } from './status-card';

type InboxState =
  | { status: 'loading'; owner: string }
  | { status: 'ready'; owner: string; page: MobileNotificationPage }
  | { status: 'error'; owner: string; error: unknown };

type TimezoneState =
  | { status: 'loading'; owner: string }
  | { status: 'ready'; owner: string; value: string }
  | { status: 'error'; owner: string; error: unknown };

function identityFor(user: AuthenticatedUser): SessionIdentity {
  return { userId: user.id, role: user.role, sessionGeneration: user.sessionGeneration };
}

function ownerKey(user: AuthenticatedUser): string {
  return `${user.id}:${user.role}:${user.sessionGeneration}`;
}

export function formatTimestamp(timestamp: string, timezone: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(timestamp));
}

export function NotificationInbox({
  onOpenAppointment,
  onOpenSupport,
}: {
  onOpenAppointment?: (id: string) => void;
  onOpenSupport?: (id: string) => void;
} = {}) {
  const router = useRouter();
  const { api, session, notificationRevision, markNotificationRead, selectNotice, deniedNotices } =
    useMobileSession();
  const user = session.status === 'authenticated' ? session.user : null;
  const owner = user ? ownerKey(user) : '';
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const [state, setState] = useState<InboxState>({ status: 'loading', owner: '' });
  const [pendingRead, setPendingRead] = useState<{ id: string; owner: string } | null>(null);
  const [actionError, setActionError] = useState<{ owner: string; error: unknown } | null>(null);
  const [timezone, setTimezone] = useState<TimezoneState>({
    status: 'loading',
    owner: '',
  });
  const [timezoneBusy, setTimezoneBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const loadEpoch = useRef(0);
  const loadController = useRef<AbortController | null>(null);
  const timezoneEpoch = useRef(0);
  const timezoneController = useRef<AbortController | null>(null);
  const pendingIds = useRef(new Set<string>());
  const focused = useRef(false);
  const stateRef = useRef(state);

  const load = useCallback(async () => {
    if (!user) return;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const epoch = ++loadEpoch.current;
    setLoading(true);
    setActionError(null);
    if (stateRef.current.owner !== owner || stateRef.current.status === 'error') {
      setState({ status: 'loading', owner });
    }
    try {
      const page = await api.listNotifications(identityFor(user), {
        page: pageNumber,
        pageSize: 20,
        unreadOnly,
        signal: controller.signal,
      });
      if (epoch !== loadEpoch.current || !focused.current) return;
      const lastPage = Math.max(1, Math.ceil(page.total / page.pageSize));
      if (pageNumber > lastPage) {
        setPageNumber(lastPage);
        return;
      }
      setState({ status: 'ready', owner, page });
    } catch (error) {
      if (epoch === loadEpoch.current && !controller.signal.aborted && focused.current) {
        setState({ status: 'error', owner, error });
      }
    } finally {
      if (epoch === loadEpoch.current && focused.current) setLoading(false);
      if (loadController.current === controller) loadController.current = null;
    }
  }, [api, owner, pageNumber, unreadOnly, user]);

  const loadTimezone = useCallback(async () => {
    if (!user) return;
    timezoneController.current?.abort();
    const controller = new AbortController();
    timezoneController.current = controller;
    const epoch = ++timezoneEpoch.current;
    setTimezoneBusy(true);
    setTimezone((current) =>
      current.owner === owner && current.status === 'ready'
        ? current
        : { status: 'loading', owner },
    );
    try {
      const context = await api.notificationTimezone(identityFor(user), {
        signal: controller.signal,
      });
      if (epoch === timezoneEpoch.current && focused.current) {
        setTimezone({ status: 'ready', owner, value: context.timezone });
      }
    } catch (error) {
      if (epoch === timezoneEpoch.current && !controller.signal.aborted && focused.current) {
        setTimezone({ status: 'error', owner, error });
        setActionError((current) => (current?.owner === owner ? current : null));
        if (
          error instanceof Error &&
          'code' in error &&
          (error as { code: string }).code === 'ACCOUNT_CHANGED'
        ) {
          setState({ status: 'error', owner, error });
        }
      }
    } finally {
      if (epoch === timezoneEpoch.current && focused.current) setTimezoneBusy(false);
      if (timezoneController.current === controller) timezoneController.current = null;
    }
  }, [api, owner, user]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useFocusEffect(
    useCallback(() => {
      selectNotice(null);
      focused.current = true;
      if (user) {
        void load();
        void loadTimezone();
      }
      return () => {
        focused.current = false;
        loadEpoch.current += 1;
        timezoneEpoch.current += 1;
        loadController.current?.abort();
        timezoneController.current?.abort();
        loadController.current = null;
        timezoneController.current = null;
      };
    }, [load, loadTimezone, user, selectNotice]),
  );

  useEffect(() => {
    if (notificationRevision > 0 && focused.current) void load();
  }, [load, notificationRevision]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState === 'active' && focused.current) {
        void load();
        void loadTimezone();
      }
    });
    return () => subscription.remove();
  }, [load, loadTimezone]);

  const markRead = async (notificationId: string) => {
    if (!user || pendingIds.current.has(notificationId)) return;
    loadEpoch.current += 1;
    loadController.current?.abort();
    loadController.current = null;
    setLoading(false);
    pendingIds.current.add(notificationId);
    setPendingRead({ id: notificationId, owner });
    setActionError(null);
    try {
      await markNotificationRead(notificationId, identityFor(user));
    } catch (error) {
      setActionError({ owner, error });
    } finally {
      pendingIds.current.delete(notificationId);
      setPendingRead((current) => (current?.id === notificationId ? null : current));
    }
  };

  const visibleState: InboxState = state.owner === owner ? state : { status: 'loading', owner };
  const visibleTimezone: TimezoneState =
    timezone.owner === owner ? timezone : { status: 'loading', owner };
  const visibleActionError = actionError?.owner === owner ? actionError.error : null;
  const visiblePendingRead = pendingRead?.owner === owner ? pendingRead.id : null;

  if (!user || visibleState.status === 'loading') {
    return (
      <ScreenFrame role={user?.role} current="notifications">
        <StatusCard title="Thông báo" description="Đang tải hộp thư của phiên hiện tại." />
      </ScreenFrame>
    );
  }

  if (visibleState.status === 'error') {
    return (
      <ScreenFrame role={user?.role} current="notifications">
        <StatusCard
          title="Không thể tải thông báo"
          description={userMessageFor(visibleState.error)}
        />
        <PrimaryButton variant="outline" label="Thử tải lại" onPress={() => void load()} />
      </ScreenFrame>
    );
  }

  const zone = visibleTimezone.status === 'ready' ? visibleTimezone.value : null;

  return (
    <ScreenFrame role={user?.role} current="notifications">
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 16, paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}
      >
        <StatusCard title="Thông báo của tôi" />
        {!zone ? (
          <View style={{ gap: 8 }}>
            <Text accessibilityRole={visibleTimezone.status === 'error' ? 'alert' : 'text'}>
              {visibleTimezone.status === 'error'
                ? 'Chưa tải được thời gian. Vui lòng thử lại.'
                : 'Đang tải thời gian…'}
            </Text>
            <PrimaryButton
              variant="outline"
              label="Tải lại thời gian"
              busy={timezoneBusy}
              disabled={timezoneBusy}
              onPress={() => void loadTimezone()}
            />
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ flex: 1 }}>Chỉ xem thông báo chưa đọc</Text>
          <Switch
            accessibilityLabel="Chỉ xem thông báo chưa đọc"
            value={unreadOnly}
            disabled={visiblePendingRead !== null}
            onValueChange={(value) => {
              setPageNumber(1);
              setUnreadOnly(value);
            }}
          />
        </View>
        <PrimaryButton
          variant="outline"
          label="Tải lại"
          disabled={loading}
          onPress={() => void load()}
        />
        {visibleActionError ? (
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="alert">{userMessageFor(visibleActionError)}</Text>
            <Text>Trạng thái thao tác chưa được cập nhật trong ứng dụng.</Text>
            <Text>
              Chưa xác định được thông báo đã được đánh dấu đọc hay chưa. Hãy tải lại để kiểm tra.
            </Text>
            <PrimaryButton
              variant="outline"
              label="Tải lại trạng thái"
              onPress={() => void load()}
            />
          </View>
        ) : null}
        {visibleState.page.items.length === 0 ? (
          <StatusCard
            title={unreadOnly ? 'Không có thông báo chưa đọc' : 'Chưa có thông báo'}
            description="Thông báo mới sẽ xuất hiện tại đây."
          />
        ) : (
          visibleState.page.items.map((notification) => {
            const { id, eventType, appointmentId, supportRequestId } = notification;
            const notice = { id, eventType, appointmentId, supportRequestId };
            const target = deniedNotices.has(destinationKey(owner, notice))
              ? null
              : notificationTarget(user.role, notice);
            const supportId = target && onOpenSupport ? inboxTarget(notification, user.role) : null;
            return (
              <View
                key={notification.id}
                style={{
                  gap: 10,
                  padding: 16,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: '#dbe4ec',
                }}
              >
                <Text accessibilityRole="header" style={{ fontWeight: '600' }}>
                  {target ? notification.summary : genericSummary}
                </Text>
                <Text>{notification.readAt ? 'Đã đọc' : 'Chưa đọc'}</Text>
                {zone ? <Text>Tạo lúc {formatTimestamp(notification.createdAt, zone)}</Text> : null}
                {target &&
                notification.eventType === 'APPOINTMENT_REMINDER_15M' &&
                notification.appointmentStartsAt ? (
                  <View style={{ gap: 4 }}>
                    {zone ? (
                      <Text>
                        Lịch hiện tại: {formatTimestamp(notification.appointmentStartsAt, zone)}
                      </Text>
                    ) : null}
                    {notification.appointmentLocation ? (
                      <Text>Địa điểm: {notification.appointmentLocation}</Text>
                    ) : null}
                  </View>
                ) : null}
                {target ? (
                  <PrimaryButton
                    label={target.label}
                    onPress={() => {
                      selectNotice({
                        owner,
                        notice,
                        zone: visibleTimezone.status === 'ready' ? zone : null,
                      });
                      router.push('/notification-detail');
                    }}
                  />
                ) : null}
                {target && user.role === 'STUDENT' && appointmentId && onOpenAppointment ? (
                  <PrimaryButton
                    variant="outline"
                    label="Mở lịch hẹn"
                    onPress={() => onOpenAppointment(appointmentId)}
                  />
                ) : null}
                {supportId && onOpenSupport ? (
                  <PrimaryButton
                    variant="outline"
                    label="Mở đề nghị"
                    onPress={() => onOpenSupport(supportId)}
                  />
                ) : null}
                {notification.readAt === null ? (
                  <PrimaryButton
                    variant="outline"
                    label="Đánh dấu đã đọc"
                    busy={visiblePendingRead === notification.id}
                    disabled={visiblePendingRead !== null && visiblePendingRead !== notification.id}
                    onPress={() => void markRead(notification.id)}
                  />
                ) : null}
              </View>
            );
          })
        )}
        <Text accessibilityRole="text">{`Tổng số thông báo: ${visibleState.page.total}`}</Text>
        {visibleState.page.total > visibleState.page.pageSize ? (
          <View style={{ gap: 8 }}>
            <Text>{`Trang ${pageNumber} / ${Math.max(1, Math.ceil(visibleState.page.total / visibleState.page.pageSize))}`}</Text>
            {pageNumber > 1 ? (
              <PrimaryButton label="Trang trước" onPress={() => setPageNumber(pageNumber - 1)} />
            ) : null}
            {pageNumber * visibleState.page.pageSize < visibleState.page.total ? (
              <PrimaryButton label="Trang sau" onPress={() => setPageNumber(pageNumber + 1)} />
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </ScreenFrame>
  );
}
