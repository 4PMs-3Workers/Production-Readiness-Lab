'use client';

import Link from 'next/link';
import styles from './notification-bell.module.css';

export type NotificationBellCount = number | 'loading' | 'error';

interface NotificationBellLinkProps {
  href: string;
  count: NotificationBellCount;
  isCurrent?: boolean;
}

export function NotificationBellLink({
  href,
  count,
  isCurrent = false,
}: NotificationBellLinkProps) {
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
      aria-current={isCurrent ? 'page' : undefined}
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
