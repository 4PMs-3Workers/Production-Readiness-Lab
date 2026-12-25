'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useDemo } from '@/features/demo/demo-provider';

import styles from './portal-shell.module.css';
import { isMockMode } from '@/lib/application-mode';
import { ApiAccount, ApiProfile } from '@/features/api/api-account';
import { NotificationBell } from '@/features/notifications/notification-bell';
import { LogoutConfirmation } from './logout-confirmation';

export function PortalAccount() {
  return isMockMode() ? (
    <MockPortalAccount />
  ) : (
    <ApiAccount>
      <NotificationBell />
    </ApiAccount>
  );
}
function MockPortalAccount() {
  const { student, logout } = useDemo();
  const router = useRouter();
  const [logoutTrigger, setLogoutTrigger] = useState<HTMLButtonElement | null>(null);
  if (!student)
    return (
      <Link className={styles.loginLink} href="/login">
        Đăng nhập <span aria-hidden="true">↗</span>
      </Link>
    );
  return (
    <div className={styles.account}>
      <Link href="/home">Trang chủ</Link>
      <button type="button" onClick={(event) => setLogoutTrigger(event.currentTarget)}>
        Đăng xuất
      </button>
      {logoutTrigger && (
        <LogoutConfirmation
          mode="mock"
          trigger={logoutTrigger}
          onConfirm={() => {
            logout();
            router.replace('/login');
          }}
          onClose={() => setLogoutTrigger(null)}
        />
      )}
    </div>
  );
}

export function PortalProfile() {
  return isMockMode() ? <MockPortalProfile /> : <ApiProfile />;
}
function MockPortalProfile() {
  const { student } = useDemo();
  return (
    <div className={styles.profile}>
      <span className={styles.avatar} aria-hidden="true">
        SV
      </span>
      <div>
        <strong>{student?.displayName ?? 'Sinh viên demo'}</strong>
        <span>{student ? 'Đã đăng nhập demo' : 'Phiên trải nghiệm'}</span>
      </div>
      <span className={styles.onlineDot} aria-hidden="true" />
    </div>
  );
}
