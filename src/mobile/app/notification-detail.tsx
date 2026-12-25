import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SessionGuard } from '../components/session-guard';
import { ScreenFrame } from '../components/screen-frame';
import { PrimaryButton } from '../components/primary-button';
import { formatTimestamp } from '../components/notification-inbox';
import { useMobileSession } from '../lib/session/session-provider';
import type { MobileApiClient } from '../lib/api/client';
import { MobileApiError } from '../lib/api/errors';
import { destinationKey, genericSummary } from '../lib/api/notification-target';

const labels: Record<string, string> = {
  UPCOMING: 'Sắp diễn ra',
  CHANGE_PENDING: 'Đang chờ thay đổi',
  CANCELLED: 'Đã hủy',
  COMPLETED: 'Đã hoàn thành',
  NO_SHOW: 'Vắng mặt',
  PENDING: 'Đang chờ phản hồi',
  ACCEPTED: 'Đã chấp nhận',
  DECLINED: 'Đã từ chối',
  EXPIRED: 'Đã hết hạn',
  SUPERSEDED: 'Đã thay thế',
  AWAITING_CLASSIFICATION: 'Chờ phân loại',
  AWAITING_INFORMATION: 'Chờ bổ sung thông tin',
  CLASSIFIED: 'Đã phân loại',
  BOOKED: 'Đã đặt lịch',
  CLOSED: 'Đã đóng',
};
function statusLabel(status: string) {
  return Object.hasOwn(labels, status) ? labels[status] : 'Chưa rõ trạng thái';
}
type Detail = Awaited<ReturnType<MobileApiClient['notificationDetail']>>;

function DetailScreen() {
  const { api, session, selectedNotice, denyNotice, selectNotice, deniedNotices } =
    useMobileSession();
  const router = useRouter();
  const [query, setQuery] = useState({ page: 1 });
  const { page } = query;
  const [result, setResult] = useState<Detail | 'loading' | 'error' | 'denied'>('loading');
  const key = selectedNotice ? destinationKey(selectedNotice.owner, selectedNotice.notice) : '';
  const denied = !selectedNotice || deniedNotices.has(key);
  useFocusEffect(
    useCallback(() => {
      if (denied || !selectedNotice || session.status !== 'authenticated') return;
      const controller = new AbortController();
      const { user } = session;
      setResult('loading');
      void api
        .notificationDetail(
          { userId: user.id, role: user.role, sessionGeneration: user.sessionGeneration },
          selectedNotice.notice,
          { signal: controller.signal },
          query.page,
        )
        .then((data) => {
          if (!controller.signal.aborted) setResult(data);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          if (
            error instanceof MobileApiError &&
            (error.status === 403 ||
              error.status === 404 ||
              error.code === 'ACCOUNT_CHANGED' ||
              error.code === 'INVALID_RESPONSE' ||
              error.code === 'VALIDATION_ERROR')
          ) {
            denyNotice(key);
            setResult('denied');
          } else setResult('error');
        });
      return () => {
        controller.abort();
        setResult('loading');
      };
    }, [api, denied, selectedNotice, session, query, denyNotice, key]),
  );
  const [resolvedZone, setResolvedZone] = useState<string | null>(null);
  const [zoneFailed, setZoneFailed] = useState(false);
  const [zoneBusy, setZoneBusy] = useState(false);
  const needsZone =
    !denied && typeof result === 'object' && result.kind !== 'support' && !selectedNotice?.zone;
  useFocusEffect(
    useCallback(() => {
      if (!needsZone || zoneFailed || session.status !== 'authenticated') return;
      const controller = new AbortController();
      const { user } = session;
      setZoneBusy(true);
      void api
        .notificationTimezone(
          { userId: user.id, role: user.role, sessionGeneration: user.sessionGeneration },
          { signal: controller.signal },
        )
        .then(({ timezone }) => {
          if (!controller.signal.aborted) setResolvedZone(timezone);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setZoneBusy(false);
            setZoneFailed(true);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setZoneBusy(false);
        });
      return () => controller.abort();
    }, [api, needsZone, session, zoneFailed]),
  );
  const zone = selectedNotice?.zone ?? resolvedZone;
  return (
    <ScreenFrame
      role={session.status === 'authenticated' ? session.user.role : undefined}
      current="notifications"
    >
      <PrimaryButton
        variant="outline"
        label="Quay lại hộp thư"
        onPress={() => {
          selectNotice(null);
          if (router.canGoBack()) router.back();
          else router.replace('/notifications');
        }}
      />
      <ScrollView contentContainerStyle={{ gap: 14, paddingVertical: 20 }}>
        {denied || result === 'denied' ? (
          <>
            <Text>{genericSummary}</Text>
            <Text accessibilityRole="alert">Không thể xem chi tiết này.</Text>
          </>
        ) : result === 'loading' ? (
          <Text>Đang tải chi tiết…</Text>
        ) : result === 'error' ? (
          <>
            <Text accessibilityRole="alert">Không thể tải chi tiết.</Text>
            <PrimaryButton variant="outline" label="Thử lại" onPress={() => setQuery({ page })} />
          </>
        ) : (
          <>
            <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '600' }}>
              {result.title}
            </Text>
            <Text>Trạng thái hiện tại: {statusLabel(result.status)}</Text>
            {result.kind === 'support' ? (
              <>
                <Text>{result.description}</Text>
                {result.question ? <Text>Yêu cầu bổ sung: {result.question}</Text> : null}
                {result.guidance ? <Text>Hướng dẫn: {result.guidance}</Text> : null}
                {result.reason ? <Text>Lý do đóng: {result.reason}</Text> : null}
              </>
            ) : (
              <>
                {needsZone && !resolvedZone ? (
                  <>
                    <Text>
                      {zoneFailed
                        ? 'Chưa tải được thời gian. Vui lòng thử lại.'
                        : 'Đang tải thời gian…'}
                    </Text>
                    <PrimaryButton
                      variant="outline"
                      label="Tải lại thời gian"
                      busy={zoneBusy}
                      disabled={zoneBusy}
                      onPress={() => setZoneFailed(false)}
                    />
                  </>
                ) : null}
                {zone ? <Text>{formatTimestamp(result.startsAt, zone)}</Text> : null}
                {result.location ? <Text>Địa điểm: {result.location}</Text> : null}
                {result.kind === 'history' ? (
                  <>
                    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '600' }}>
                      Lịch sử đề xuất
                    </Text>
                    {result.items.length === 0 ? <Text>Chưa có đề xuất.</Text> : null}
                    {result.items.map((item) => (
                      <View key={item.id}>
                        <Text>{statusLabel(item.status)}</Text>
                        {zone ? <Text>{formatTimestamp(item.startsAt, zone)}</Text> : null}
                      </View>
                    ))}
                    {page > 1 ? (
                      <PrimaryButton
                        label="Trang trước"
                        onPress={() => setQuery({ page: page - 1 })}
                      />
                    ) : null}
                    {page * 20 < result.total ? (
                      <PrimaryButton
                        label="Trang sau"
                        onPress={() => setQuery({ page: page + 1 })}
                      />
                    ) : null}
                  </>
                ) : null}
              </>
            )}
          </>
        )}
      </ScrollView>
    </ScreenFrame>
  );
}
export default function NotificationDetail() {
  return (
    <SessionGuard>
      <DetailScreen />
    </SessionGuard>
  );
}
