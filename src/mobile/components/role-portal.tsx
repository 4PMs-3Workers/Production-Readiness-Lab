import { useRouter, type Href } from 'expo-router';
import type { PropsWithChildren } from 'react';
import type { SessionRole } from '../lib/api/contracts';
import { useMobileSession } from '../lib/session/session-provider';
import { ADMIN_TABS, PortalShell, STAFF_TABS, STUDENT_TABS } from './portal-shell';

export interface RolePortalProps extends PropsWithChildren {
  role: SessionRole;
  current?: string;
  busy?: boolean;
  onNavigate?: (key: string) => void;
  onInbox?: () => void;
  onPassword?: () => void;
}
export function RolePortal({
  role,
  current = 'home',
  busy = false,
  onNavigate,
  onInbox,
  onPassword,
  children,
}: RolePortalProps) {
  const router = useRouter();
  const { notificationBadge, logout } = useMobileSession();
  const tabs = role === 'STUDENT' ? STUDENT_TABS : role === 'STAFF' ? STAFF_TABS : ADMIN_TABS;
  const navigate = (key: string) => {
    if (busy) return;
    if (onNavigate) return onNavigate(key);
    if (key === current) return;
    if (!tabs.some((tab) => tab.key === key)) return;
    if (role === 'STUDENT') router.replace({ pathname: '/student', params: { tab: key } });
    else if (role === 'STAFF')
      router.replace((key === 'home' ? '/staff' : '/staff/' + key) as Href);
    else if (key === 'support') router.replace('/support');
    else
      router.replace({
        pathname: '/admin',
        params: { section: key === 'settings' ? 'policy' : key },
      });
  };
  return (
    <PortalShell
      tabs={tabs}
      current={current}
      onNavigate={navigate}
      onHome={() => navigate('home')}
      onInbox={
        onInbox ??
        (() => {
          if (current !== 'notifications') router.push('/notifications');
        })
      }
      badge={notificationBadge}
      onLogout={logout}
      onPassword={
        onPassword ??
        (() => {
          if (current !== 'password') router.push('/change-password');
        })
      }
      disabled={busy}
    >
      {children}
    </PortalShell>
  );
}
