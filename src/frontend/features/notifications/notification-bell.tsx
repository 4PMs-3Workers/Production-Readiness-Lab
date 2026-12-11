'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useApi } from '@/features/api/api-provider';
import { useNotificationRefresh } from './notification-refresh';
import styles from './notification-bell.module.css';

export function NotificationBell() {
  const { session, revision } = useApi();
  if (session.status !== 'authenticated' || session.verifying || session.user.role === 'ADMIN')
    return null;
  const { id, role } = session.user;
  return <OwnedNotificationBell key={JSON.stringify([id, role, revision])} id={id} role={role} />;
}

function OwnedNotificationBell({ id, role }: { id: string; role: 'STUDENT' | 'STAFF' }) {
  const { services } = useApi();
  const pathname = usePathname();
  const { revision } = useNotificationRefresh();
  const [count, setCount] = useState<number | 'loading' | 'error'>('loading');

  useEffect(() => {
    const controller = new AbortController();
    services
      .notificationPage(
        { page: 1, pageSize: 1, unreadOnly: true },
        { expectedUserId: id, expectedRole: role, signal: controller.signal },
      )
      .then(
        ({ total }) => {
          if (!controller.signal.aborted) setCount(total);
        },
        () => {
          if (!controller.signal.aborted) setCount('error');
        },
      );
    return () => controller.abort();
  }, [services, id, role, pathname, revision]);

  const href = role === 'STAFF' ? '/staff/notifications' : '/notifications';
  const status =
    count === 'loading'
      ? 'đang tải số chưa đọc'
      : count === 'error'
        ? 'không tải được số chưa đọc'
        : count + ' chưa đọc';
  const label = 'Thông báo, ' + status;

  return (
    <Link
      className={styles.bell}
      href={href}
      aria-label={label}
      title={label}
      aria-current={pathname === href ? 'page' : undefined}
    >
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
      </svg>
      {typeof count === 'number' && count > 0 && (
        <span className={styles.badge} aria-hidden="true">
          {count > 99 ? '99+' : count}
        </span>
      )}
      {count === 'error' && (
        <span className={styles.unknown} aria-hidden="true">
          ?
        </span>
      )}
    </Link>
  );
}
