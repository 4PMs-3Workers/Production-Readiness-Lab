import { format } from '../features/student/calendar';
import { context } from '../features/student/wire';
import { Toolbar } from './portal-controls';
import { homeForRole } from '../lib/session/routes';
import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { inboxTarget } from '../features/support/links';
import { ScrollView, Text, View, Switch } from 'react-native';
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
  | { status: 'ready'; owner: string; page: MobileNotificationPage; zone: string }
  | { status: 'error'; owner: string; error: unknown };

function identityFor(user: AuthenticatedUser): SessionIdentity {
  return {
    userId: user.id,
    role: user.role,
    sessionGeneration: user.sessionGeneration,
  };
}

function ownerKey(user: AuthenticatedUser): string {
  return `${user.id}:${user.role}:${user.sessionGeneration}`;
}

export function NotificationInbox() {
  const { api, session } = useMobileSession();
  const user = session.status === 'authenticated' ? session.user : null;
  const owner = user ? ownerKey(user) : '';
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const loadEpoch = useRef(0);
  const readEpoch = useRef(0);
  const loadController = useRef<AbortController | null>(null);
  const readController = useRef<AbortController | null>(null);
  const [state, setState] = useState<InboxState>({ status: 'loading', owner: '' });
  const [pendingRead, setPendingRead] = useState<{ id: string; owner: string } | null>(null);
  const [actionError, setActionError] = useState<{ owner: string; error: unknown } | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const currentEpoch = ++loadEpoch.current;
    setState({ status: 'loading', owner });
    setActionError(null);
    try {
      const page = await api.listNotifications(identityFor(user), {
        signal: controller.signal,
        page: pageNumber,
        unreadOnly,
      });
      if (currentEpoch !== loadEpoch.current) return;
      const last = Math.max(1, Math.ceil(page.total / page.pageSize));
      if (pageNumber > last) {
        setPageNumber(last);
        return;
      }
      let zone = 'UTC';
      if (user.role === 'STUDENT' && page.items.length) {
        const reply = await api.studentRequest(
          identityFor(user),
          '/booking-context',
          controller.signal,
        );
        if (currentEpoch !== loadEpoch.current) return;
        zone = context(reply.data).timezone;
      }
      setState({ status: 'ready', owner, page, zone });
    } catch (error) {
      if (currentEpoch === loadEpoch.current) setState({ status: 'error', owner, error });
    } finally {
      if (loadController.current === controller) loadController.current = null;
    }
  }, [api, owner, user, pageNumber, unreadOnly]);

  useEffect(() => {
    const initialLoad = setTimeout(() => void load(), 0);
    return () => {
      clearTimeout(initialLoad);
      loadEpoch.current += 1;
      readEpoch.current += 1;
      loadController.current?.abort();
      readController.current?.abort();
      loadController.current = null;
      readController.current = null;
    };
  }, [load]);

  const markRead = async (notificationId: string) => {
    if (!user) return;
    const controller = new AbortController();
    readController.current?.abort();
    readController.current = controller;
    const currentEpoch = ++readEpoch.current;
    setPendingRead({ id: notificationId, owner });
    setActionError(null);
    try {
      const receipt = await api.markNotificationRead(notificationId, identityFor(user), {
        signal: controller.signal,
      });
      if (currentEpoch !== readEpoch.current) return;
      if (unreadOnly) {
        await load();
        return;
      }
      setState((current) => {
        if (current.status !== 'ready' || current.owner !== owner) return current;
        return {
          ...current,
          page: {
            ...current.page,
            items: current.page.items.map((item) =>
              item.id === receipt.id ? { ...item, readAt: receipt.readAt } : item,
            ),
          },
        };
      });
    } catch (error) {
      if (currentEpoch === readEpoch.current) setActionError({ owner, error });
    } finally {
      if (currentEpoch === readEpoch.current) setPendingRead(null);
      if (readController.current === controller) readController.current = null;
    }
  };

  const visibleState: InboxState = state.owner === owner ? state : { status: 'loading', owner };
  const visibleActionError = actionError?.owner === owner ? actionError.error : null;
  const visiblePendingRead = pendingRead?.owner === owner ? pendingRead.id : null;

  const toolbar = (
    <Toolbar
      title="Thông báo"
      back={() => {
        if (router.canGoBack()) router.back();
        else if (user) router.replace(homeForRole(user.role));
      }}
      refresh={() => void load()}
      disabled={visiblePendingRead !== null || visibleState.status === 'loading'}
    />
  );
  if (!user || visibleState.status === 'loading') {
    return (
      <ScreenFrame>
        {toolbar}
        <Text style={{ color: '#526578' }}>Đang tải thông báo…</Text>
      </ScreenFrame>
    );
  }

  if (visibleState.status === 'error') {
    return (
      <ScreenFrame>
        {toolbar}
        <StatusCard
          title="Không thể tải thông báo"
          description={userMessageFor(visibleState.error)}
        />
        <PrimaryButton label="Thử tải lại" onPress={() => void load()} />
      </ScreenFrame>
    );
  }

  return (
    <ScreenFrame>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 16 }}>
        {toolbar}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
          <Text style={{ flex: 1, fontSize: 15, color: '#152d43' }}>
            Chỉ xem thông báo chưa đọc
          </Text>
          <Switch
            accessibilityLabel="Chỉ xem thông báo chưa đọc"
            trackColor={{ true: '#185b8c' }}
            value={unreadOnly}
            disabled={visiblePendingRead !== null}
            onValueChange={(v) => {
              setPageNumber(1);
              setUnreadOnly(v);
            }}
          />
        </View>
        {visibleActionError ? (
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="alert">{userMessageFor(visibleActionError)}</Text>
            <Text>Trạng thái thao tác chưa được cập nhật trong ứng dụng.</Text>
          </View>
        ) : null}
        {visibleState.page.items.length === 0 ? (
          <StatusCard
            title={unreadOnly ? 'Không có thông báo chưa đọc.' : 'Bạn chưa có thông báo nào.'}
            description="Thông báo mới sẽ xuất hiện tại đây."
          />
        ) : (
          visibleState.page.items.map((notification) => (
            <View
              key={notification.id}
              style={{
                gap: 10,
                padding: 16,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: '#dbe4ec',
                backgroundColor: 'white',
                borderLeftWidth: 4,
                borderLeftColor: notification.readAt ? '#dbe4ec' : '#185b8c',
              }}
            >
              <Text accessibilityRole="header" style={{ fontWeight: '600' }}>
                {notification.summary}
              </Text>
              <Text style={{ color: '#526578', fontSize: 13 }}>
                {notification.readAt ? 'Đã đọc' : 'Chưa đọc'}
              </Text>
              <Text style={{ color: '#526578', fontSize: 13 }}>
                {format(notification.createdAt, visibleState.zone)} {visibleState.zone}
              </Text>
              {inboxTarget(notification, user.role) && (
                <PrimaryButton
                  label="Mở đề nghị"
                  onPress={() =>
                    router.push({
                      pathname: '/support',
                      params: { id: notification.supportRequestId },
                    })
                  }
                />
              )}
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
          ))
        )}
        {visibleState.page.total > visibleState.page.pageSize && (
          <View style={{ gap: 8 }}>
            <Text>
              Trang {pageNumber} / {Math.ceil(visibleState.page.total / visibleState.page.pageSize)}
            </Text>
            {pageNumber > 1 && (
              <PrimaryButton
                variant="outline"
                label="Trang trước"
                disabled={visiblePendingRead !== null}
                onPress={() => setPageNumber(pageNumber - 1)}
              />
            )}
            {pageNumber * visibleState.page.pageSize < visibleState.page.total && (
              <PrimaryButton
                variant="outline"
                label="Trang sau"
                disabled={visiblePendingRead !== null}
                onPress={() => setPageNumber(pageNumber + 1)}
              />
            )}
          </View>
        )}
      </ScrollView>
    </ScreenFrame>
  );
}
