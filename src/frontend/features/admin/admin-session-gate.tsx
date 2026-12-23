'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useApi } from '@/features/api/api-provider';
import { ApiLogoutButton } from '@/features/api/api-logout-button';
import { errorMessage } from '@/services/api/errors';
import { adminSections } from './admin-routes';

export function safeAdminReturnPath(value: string | null): string {
  if (!value || value.includes('\\') || Array.from(value).some((c) => c.charCodeAt(0) <= 32))
    return '/admin/accounts';
  return /^\/admin\/support-requests\/[a-f0-9-]{36}$/.test(value) ||
    value === '/admin' ||
    Object.values(adminSections).some((section) => section.path === value)
    ? value
    : '/admin/accounts';
}

export function AdminSessionGate({ children }: { children: ReactNode }) {
  const { session, refreshSession, revision } = useApi();
  const router = useRouter();
  const path = usePathname();
  const signedOut = session.status === 'anonymous' && session.reason === 'logout';
  useEffect(() => {
    if (session.status === 'anonymous')
      router.replace(
        signedOut ? '/login' : `/login?returnTo=${encodeURIComponent(safeAdminReturnPath(path))}`,
      );
  }, [session.status, signedOut, path, router]);
  if (session.status === 'error')
    return (
      <section role="alert">
        <p>{errorMessage(session.error)}</p>
        <button type="button" data-session-recovery onClick={() => void refreshSession()}>
          Kiểm tra lại phiên
        </button>
      </section>
    );
  if (session.status !== 'authenticated')
    return <p role="status">Đang kiểm tra phiên đăng nhập…</p>;
  if (session.user.role !== 'ADMIN')
    return (
      <section>
        <h1>Không có quyền quản trị</h1>
        <p>Khu vực này chỉ dành cho ADMIN.</p>
        <ApiLogoutButton />
      </section>
    );
  return (
    <>
      {session.verifying && <p role="status">Đang kiểm tra phiên đăng nhập…</p>}
      <div
        key={`${session.user.id}:${session.user.sessionGeneration}:${revision}`}
        hidden={session.verifying}
        inert={session.verifying}
      >
        {children}
      </div>
    </>
  );
}
