'use client';

import { useApi } from './api-provider';

export function ApiLogoutButton({ className }: { className?: string }) {
  const { requestLogout, session } = useApi();
  return (
    <button
      type="button"
      data-logout-trigger
      className={className}
      disabled={session.status !== 'authenticated' || session.verifying}
      onClick={(event) => requestLogout(event.currentTarget)}
    >
      Đăng xuất
    </button>
  );
}
