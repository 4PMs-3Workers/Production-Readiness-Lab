import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { inboxTarget } from '../features/support/links';
import { ScrollView, Text, View } from 'react-native';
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

export function NotificationInbox({
  onOpenAppointment,
}: { onOpenAppointment?: (id: string) => void } = {}) {
  const { api, session } = useMobileSession();
  const user = session.status === 'authenticated' ? session.user : null;
  const owner = user ? ownerKey(user) : '';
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
      const page = await api.listNotifications(identityFor(user), { signal: controller.signal });
      if (currentEpoch === loadEpoch.current) setState({ status: 'ready', owner, page });
    } catch (error) {
      if (currentEpoch === loadEpoch.current) setState({ status: 'error', owner, error });
    } finally {
      if (loadController.current === controller) loadController.current = null;
    }
  }, [api, owner, user]);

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

  if (!user || visibleState.status === 'loading') {
    return (
      <ScreenFrame>
        <StatusCard title="Thông báo" description="Đang tải thông báo của phiên hiện tại." />
      </ScreenFrame>
    );
  }

  if (visibleState.status === 'error') {
    return (
      <ScreenFrame>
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
        <StatusCard
          title="Thông báo của tôi"
          description="Nội dung chỉ gồm tóm tắt an toàn từ máy chủ."
        />
        <PrimaryButton
          label="Tải lại"
          disabled={visiblePendingRead !== null}
          onPress={() => void load()}
        />
        {visibleActionError ? (
          <View style={{ gap: 8 }}>
            <Text accessibilityRole="alert">{userMessageFor(visibleActionError)}</Text>
            <Text>Trạng thái thao tác chưa được cập nhật trong ứng dụng.</Text>
          </View>
        ) : null}
        {visibleState.page.items.length === 0 ? (
          <StatusCard title="Chưa có thông báo" description="Thông báo mới sẽ xuất hiện tại đây." />
        ) : (
          visibleState.page.items.map((notification) => (
            <View key={notification.id} style={{ gap: 8, paddingVertical: 12 }}>
              <Text accessibilityRole="header" style={{ fontWeight: '600' }}>
                {notification.summary}
              </Text>
              <Text>{notification.readAt ? 'Đã đọc' : 'Chưa đọc'}</Text>
              {user?.role === 'STUDENT' && notification.appointmentId && onOpenAppointment && (
                <PrimaryButton
                  label="Mở lịch hẹn"
                  onPress={() => onOpenAppointment(notification.appointmentId!)}
                />
              )}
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
                  label="Đánh dấu đã đọc"
                  busy={visiblePendingRead === notification.id}
                  disabled={visiblePendingRead !== null && visiblePendingRead !== notification.id}
                  onPress={() => void markRead(notification.id)}
                />
              ) : null}
            </View>
          ))
        )}
      </ScrollView>
    </ScreenFrame>
  );
}
