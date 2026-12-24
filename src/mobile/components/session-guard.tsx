import { Redirect, type Href } from 'expo-router';
import type { PropsWithChildren } from 'react';
import type { SessionRole } from '../lib/api/contracts';
import { userMessageFor } from '../lib/api/errors';
import { homeForRole } from '../lib/session/routes';
import { useMobileSession } from '../lib/session/session-provider';
import { PrimaryButton } from './primary-button';
import { ScreenFrame } from './screen-frame';
import { StatusCard } from './status-card';

function BusySession({ label }: { label: string }) {
  return (
    <ScreenFrame>
      <StatusCard title="Đang kiểm tra phiên" description={label} />
    </ScreenFrame>
  );
}

export function SessionGuard({
  requiredRole,
  children,
}: PropsWithChildren<{ requiredRole?: SessionRole }>) {
  const { session, refreshSession } = useMobileSession();

  if (session.status === 'loading' || session.status === 'checking') {
    return <BusySession label="Đang xác minh tài khoản trước khi hiển thị dữ liệu riêng tư." />;
  }
  if (session.status === 'anonymous') return <Redirect href="/login" />;
  if (session.status === 'error') {
    return (
      <ScreenFrame>
        <StatusCard
          title="Không thể xác minh phiên"
          description={`${userMessageFor(session.error)} Dữ liệu riêng tư đang được ẩn.`}
        />
        <PrimaryButton label="Kiểm tra lại" onPress={() => void refreshSession()} />
      </ScreenFrame>
    );
  }
  if (requiredRole && session.user.role !== requiredRole) {
    return <Redirect href={homeForRole(session.user.role) as Href} />;
  }
  return children;
}
