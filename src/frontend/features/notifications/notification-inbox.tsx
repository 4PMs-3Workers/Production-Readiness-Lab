'use client';

import { formatAppointmentLocation } from '@/lib/appointment-location';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useApi } from '@/features/api/api-provider';
import {
  UTC_TIMEZONE_FALLBACK_MESSAGE,
  useAppointmentTimezone,
} from '@/features/api/use-appointment-timezone';
import { errorMessage } from '@/services/api/errors';
import type { NotificationPage } from '@/services/notification-contracts';
import { formatBusinessDateTime } from '@/lib/business-time';
import styles from './notification-inbox.module.css';
import { useNotificationRefresh } from './notification-refresh';

type InboxState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'success'; data: NotificationPage };
type StoredInboxState = { key: string; value: Exclude<InboxState, { status: 'loading' }> };

export function NotificationInbox() {
  const { session, revision } = useApi();
  if (session.status !== 'authenticated') return null;
  const { id, role } = session.user;
  return (
    <OwnedNotificationInbox
      key={JSON.stringify([id, role, session.user.sessionGeneration, revision])}
      expectedUserId={id}
      role={role}
      generation={role === 'ADMIN' ? session.user.sessionGeneration : undefined}
    />
  );
}

function OwnedNotificationInbox({
  expectedUserId,
  role,
  generation,
}: {
  expectedUserId: string;
  generation?: string;
  role: 'STAFF' | 'STUDENT' | 'ADMIN';
}) {
  const { services } = useApi();
  const { refresh: refreshBell } = useNotificationRefresh();
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [storedState, setStoredState] = useState<StoredInboxState | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [readError, setReadError] = useState<string | null>(null);
  const { state: timezone, retry: retryTimezone } = useAppointmentTimezone(expectedUserId);
  const mounted = useRef(false);
  const requestKey = `${page}:${unreadOnly}:${refreshCount}`;
  const state: InboxState =
    storedState?.key === requestKey ? storedState.value : { status: 'loading' };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    services
      .notificationPage(
        { page, pageSize: 20, unreadOnly },
        {
          signal: controller.signal,
          expectedUserId,
          expectedRole: role,
          ...(generation ? { expectedSessionGeneration: generation } : {}),
        },
      )
      .then(
        (data) => {
          if (!active) return;
          const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
          if (page > lastPage) {
            setPage(lastPage);
            return;
          }
          setStoredState({ key: requestKey, value: { status: 'success', data } });
        },
        (error: unknown) => {
          if (active && !(error instanceof Error && error.name === 'AbortError'))
            setStoredState({
              key: requestKey,
              value: { status: 'error', message: errorMessage(error) },
            });
        },
      );
    return () => {
      active = false;
      controller.abort();
    };
  }, [services, expectedUserId, role, generation, page, unreadOnly, refreshCount, requestKey]);

  function refresh() {
    setReadError(null);
    refreshBell();
    setRefreshCount((value) => value + 1);
  }

  async function markRead(id: string) {
    const signal = services.sessionSignal;
    setReadError(null);
    setPendingIds((current) => new Set(current).add(id));
    try {
      const result = await services.markNotificationRead(id, {
        expectedUserId,
        expectedRole: role,
        ...(generation ? { expectedSessionGeneration: generation } : {}),
        signal,
      });
      if (signal.aborted) return;
      refreshBell();
      if (!mounted.current) return;
      if (!unreadOnly)
        setStoredState((current) => {
          if (current?.key !== requestKey || current.value.status !== 'success') return current;
          return {
            key: requestKey,
            value: {
              status: 'success',
              data: {
                ...current.value.data,
                items: current.value.data.items.map((item) =>
                  item.id === id ? { ...item, readAt: result.readAt } : item,
                ),
              },
            },
          };
        });
      setRefreshCount((value) => value + 1);
    } catch (error) {
      if (mounted.current) setReadError(errorMessage(error));
    } finally {
      if (mounted.current)
        setPendingIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
    }
  }

  const data = state.status === 'success' ? state.data : null;
  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <section className={styles.inbox} aria-labelledby="notification-title">
      <header className={styles.header}>
        <div>
          <h1 id="notification-title">Thông báo</h1>
        </div>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={refresh}
          disabled={state.status === 'loading'}
        >
          Làm mới
        </button>
      </header>

      {timezone.status === 'loading' && (
        <p className={styles.feedback} role="status">
          Đang tải múi giờ dịch vụ; tạm thời hiển thị UTC.
        </p>
      )}
      {timezone.status === 'ready' && (
        <p className={styles.intro} role="status">
          Múi giờ dịch vụ đã xác nhận: {timezone.timezone}.
        </p>
      )}
      {(timezone.status === 'fallback' || timezone.status === 'error') && (
        <div className={styles.feedback} role="alert">
          <p>
            Không tải được múi giờ dịch vụ. {timezone.status === 'error' && `${timezone.message} `}
            {UTC_TIMEZONE_FALLBACK_MESSAGE}
          </p>
          <button type="button" className={styles.secondaryButton} onClick={retryTimezone}>
            Thử lại múi giờ
          </button>
        </div>
      )}
      <div className={styles.controls}>
        <label>
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(event) => {
              setUnreadOnly(event.currentTarget.checked);
              setPage(1);
            }}
          />
          Chỉ xem thông báo chưa đọc
        </label>
        {data && <span aria-live="polite">{data.total} thông báo</span>}
      </div>

      {state.status === 'loading' && (
        <p className={styles.feedback} role="status">
          Đang tải thông báo…
        </p>
      )}
      {state.status === 'error' && (
        <div className={styles.feedback} role="alert">
          <p>{state.message}</p>
          <button type="button" className={styles.secondaryButton} onClick={refresh}>
            Thử tải lại
          </button>
        </div>
      )}
      {state.status === 'success' && state.data.items.length === 0 && (
        <p className={styles.empty} role="status">
          {state.data.total === 0
            ? 'Bạn chưa có thông báo nào.'
            : 'Không có thông báo trên trang này.'}
        </p>
      )}
      {state.status === 'success' && state.data.items.length > 0 && (
        <ul className={styles.list} aria-label="Danh sách thông báo">
          {state.data.items.map((item) => {
            const isUnread = item.readAt === null;
            const appointmentPath =
              role === 'STAFF'
                ? `/staff/appointments/${encodeURIComponent(item.appointmentId ?? '')}`
                : `/appointments/${encodeURIComponent(item.appointmentId ?? '')}`;
            return (
              <li key={item.id} className={`${styles.item} ${isUnread ? styles.unread : ''}`}>
                <div className={styles.itemTop}>
                  <span className={isUnread ? styles.unreadLabel : styles.readLabel}>
                    <span aria-hidden="true" className={styles.statusDot} />
                    {isUnread ? 'Chưa đọc' : 'Đã đọc'}
                  </span>
                  <time dateTime={item.createdAt}>
                    {formatBusinessDateTime(item.createdAt, timezone.timezone)}
                  </time>
                </div>
                <p className={styles.summary}>{item.summary}</p>
                {item.appointmentStartsAt && (
                  <p className={styles.appointmentTime}>
                    {item.eventType === 'APPOINTMENT_REMINDER_15M'
                      ? 'Giờ hẹn hiện tại'
                      : 'Lịch hẹn'}
                    : {formatBusinessDateTime(item.appointmentStartsAt, timezone.timezone)}
                  </p>
                )}
                {item.appointmentId && item.appointmentLocation && (
                  <p className={styles.appointmentTime}>
                    Địa điểm: {formatAppointmentLocation(item.appointmentLocation)}
                  </p>
                )}
                <div className={styles.actions}>
                  {item.supportRequestId && (
                    <Link
                      className={styles.appointmentLink}
                      href={`${role === 'ADMIN' ? '/admin' : ''}/support-requests/${encodeURIComponent(item.supportRequestId)}`}
                    >
                      Xem đề nghị
                    </Link>
                  )}
                  {item.appointmentId && (
                    <Link href={appointmentPath} className={styles.appointmentLink}>
                      Xem lịch hẹn
                    </Link>
                  )}
                  {isUnread && (
                    <button
                      type="button"
                      className={styles.readButton}
                      disabled={pendingIds.has(item.id)}
                      onClick={() => void markRead(item.id)}
                    >
                      {pendingIds.has(item.id) ? 'Đang lưu…' : 'Đánh dấu đã đọc'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {readError && (
        <div className={styles.readError} role="alert">
          <p>{readError} Chưa thể xác nhận trạng thái đã đọc.</p>
          <button type="button" className={styles.secondaryButton} onClick={refresh}>
            Tải lại trạng thái
          </button>
        </div>
      )}

      {data && data.total > 0 && (
        <nav className={styles.pagination} aria-label="Phân trang thông báo">
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={page <= 1 || state.status === 'loading'}
            onClick={() => setPage((value) => Math.max(1, value - 1))}
          >
            Trang trước
          </button>
          <span>
            Trang {data.page} / {pageCount}
          </span>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={page >= pageCount || state.status === 'loading'}
            onClick={() => setPage((value) => value + 1)}
          >
            Trang sau
          </button>
        </nav>
      )}
    </section>
  );
}
