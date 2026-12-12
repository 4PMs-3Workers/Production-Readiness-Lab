'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useApi } from '@/features/api/api-provider';
import { NotificationBellLink, type NotificationBellCount } from './notification-bell-link';
import { useNotificationRefresh } from './notification-refresh';

export function NotificationBell() {
  const { session, revision } = useApi();
  if (session.status !== 'authenticated' || session.verifying) return null;
  const { id, role } = session.user;
  const generation = session.user.sessionGeneration;
  const identity = JSON.stringify([id, role, generation, revision]);
  if (role === 'ADMIN')
    return <AdminNotificationBell key={identity} id={id} generation={generation} />;
  return (
    <OwnedNotificationBell
      key={identity}
      id={id}
      role={role}
      href={role === 'STAFF' ? '/staff/notifications' : '/notifications'}
    />
  );
}

function AdminNotificationBell({ id, generation }: { id: string; generation: string }) {
  return (
    <OwnedNotificationBell
      id={id}
      role="ADMIN"
      generation={generation}
      href="/admin/notifications"
    />
  );
}

function OwnedNotificationBell({
  id,
  role,
  generation,
  href,
}: {
  id: string;
  role: 'STUDENT' | 'STAFF' | 'ADMIN';
  generation?: string;
  href: string;
}) {
  const { services } = useApi();
  const pathname = usePathname();
  const { revision } = useNotificationRefresh();
  const [count, setCount] = useState<NotificationBellCount>('loading');

  useEffect(() => {
    const controller = new AbortController();
    services
      .notificationPage(
        { page: 1, pageSize: 1, unreadOnly: true },
        {
          expectedUserId: id,
          expectedRole: role,
          ...(generation ? { expectedSessionGeneration: generation } : {}),
          signal: controller.signal,
        },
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
  }, [services, id, role, generation, pathname, revision]);

  return <NotificationBellLink href={href} count={count} isCurrent={pathname === href} />;
}
