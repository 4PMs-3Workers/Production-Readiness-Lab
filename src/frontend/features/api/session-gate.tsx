'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useApi } from './api-provider';
import { ApiLogoutButton } from './api-logout-button';
import { errorMessage } from '@/services/api/errors';
import styles from '../booking/booking.module.css';

export function safeReturnPath(value: string | null): string {
  if (
    !value ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    Array.from(value).some((character) => character.charCodeAt(0) <= 32)
  )
    return '/home';
  const path = value.split(/[?#]/)[0];
  return [
    '/home',
    '/profile',
    '/booking',
    '/booking/result',
    '/appointments',
    '/notifications',
    '/support-requests',
  ].includes(path) ||
    /^\/(staff\/)?support-requests\/[a-f0-9-]{36}$/.test(path) ||
    /^\/appointments\/[a-zA-Z0-9-]+$/.test(path) ||
    [
      '/staff/profile',
      '/staff/appointments',
      '/staff/preferences',
      '/staff/unavailability',
    ].includes(path) ||
    /^\/(staff\/)?support-requests\/[a-f0-9-]{36}$/.test(path) ||
    /^\/staff\/appointments\/[a-zA-Z0-9-]+$/.test(path)
    ? value
    : '/home';
}

export function SessionGate({ children }: { children: ReactNode }) {
  const { session, refreshSession, revision } = useApi();
  const router = useRouter();
  const path = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    if (session.status === 'anonymous')
      router.replace(
        `/login?returnTo=${encodeURIComponent(safeReturnPath(`${path}${search.size ? `?${search}` : ''}`))}`,
      );
  }, [session.status, router, path, search]);
  if (session.status === 'error')
    return (
      <div className={styles.feedback} role="alert">
        <p>{errorMessage(session.error)}</p>
        <button
          type="button"
          className={styles.secondaryButton}
          data-session-recovery
          onClick={() => void refreshSession()}
        >
          Kiểm tra lại phiên
        </button>
      </div>
    );
  if (session.status !== 'authenticated')
    return (
      <p className={styles.feedback} role="status">
        Đang kiểm tra phiên đăng nhập…
      </p>
    );
  if (session.user.role !== 'STUDENT')
    return (
      <section className={styles.feedback}>
        <h1>Tài khoản chưa được hỗ trợ</h1>
        <p>
          Cổng này dành cho sinh viên. Tài khoản {session.user.role} không thể đặt lịch tại đây.
        </p>
        <ApiLogoutButton className={styles.secondaryButton} />
      </section>
    );
  return (
    <>
      {session.verifying && (
        <p className={styles.feedback} role="status">
          Đang kiểm tra phiên đăng nhập…
        </p>
      )}
      <div
        key={`${session.user.id}:${revision}`}
        hidden={session.verifying}
        inert={session.verifying}
      >
        {children}
      </div>
    </>
  );
}
