'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useApi } from '@/features/api/api-provider';
import { NotificationBellLink, type NotificationBellCount } from './notification-bell-link';
import { useNotificationRefresh } from './notification-refresh';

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
  const [count, setCount] = useState<NotificationBellCount>('loading');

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
  return <NotificationBellLink href={href} count={count} isCurrent={pathname === href} />;
}
