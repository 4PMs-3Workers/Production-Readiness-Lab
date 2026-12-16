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
    let timer: number | undefined;
    async function refresh(initial = false) {
      try {
        if (!initial && document.hidden) return;
        const { total } = await services.notificationPage(
          { page: 1, pageSize: 1, unreadOnly: true },
          {
            expectedUserId: id,
            expectedRole: role,
            ...(generation ? { expectedSessionGeneration: generation } : {}),
            signal: controller.signal,
          },
        );
        if (!controller.signal.aborted) setCount(total);
      } catch {
        if (!controller.signal.aborted) setCount('error');
      } finally {
        // Only refresh the badge. The server schedules delivery even with all tabs closed.
        if (role !== 'ADMIN' && !controller.signal.aborted) {
          timer = window.setTimeout(() => void refresh(), 30_000);
        }
      }
    }
    void refresh(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [services, id, role, generation, pathname, revision]);

  return <NotificationBellLink href={href} count={count} isCurrent={pathname === href} />;
}
