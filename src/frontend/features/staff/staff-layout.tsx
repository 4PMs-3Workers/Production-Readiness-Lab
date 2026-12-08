'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useApi } from '@/features/api/api-provider';
import { usePathname } from 'next/navigation';
import { PortalShell } from '@/components/portal-shell';
import { isMockMode } from '@/lib/application-mode';
import { StaffSessionGate } from './staff-session-gate';

export type StaffPortalSection =
  'appointments' | 'preferences' | 'unavailability' | 'notifications' | 'profile';

export function StaffPortalLayout({
  children,
  section,
}: {
  children: ReactNode;
  section?: StaffPortalSection;
}) {
  const pathname = usePathname();
  if (isMockMode())
    return (
      <main>
        <h1>Cổng nhân viên chưa được bật</h1>
        <p>Chuyển chế độ ứng dụng sang API để truy cập khu vực dành cho nhân viên.</p>
      </main>
    );
  const activeSection =
    section ??
    (pathname === '/staff/profile'
      ? 'profile'
      : pathname === '/staff/preferences'
        ? 'preferences'
        : pathname === '/staff/unavailability'
          ? 'unavailability'
          : pathname === '/staff/notifications'
            ? 'notifications'
            : 'appointments');
  const content = (
    <StaffSessionGate>
      <PortalShell audience="staff" section={activeSection}>
        {children}
      </PortalShell>
    </StaffSessionGate>
  );
  return pathname === '/staff/profile' ? <ProfileEntry>{content}</ProfileEntry> : content;
}

// Keep refresh outside the gate's identity-keyed subtree to avoid a remount loop.
function ProfileEntry({ children }: { children: ReactNode }) {
  const { session, refreshSession } = useApi();
  const [needsCheck] = useState(() => session.status === 'authenticated');
  const [checked, setChecked] = useState(!needsCheck);
  useEffect(() => {
    if (!needsCheck) return;
    let active = true;
    void refreshSession().then(() => {
      if (active) setChecked(true);
    });
    return () => {
      active = false;
    };
  }, [needsCheck, refreshSession]);
  if (!checked) return <p role="status">Đang kiểm tra phiên đăng nhập…</p>;
  return children;
}
