import { Redirect, type Href } from 'expo-router';
import { ScreenFrame } from '../components/screen-frame';
import { PrimaryButton } from '../components/primary-button';
import { StatusCard } from '../components/status-card';
import { userMessageFor } from '../lib/api/errors';
import { homeForRole } from '../lib/session/routes';
import { useMobileSession } from '../lib/session/session-provider';

export default function IndexScreen() {
  const { session, refreshSession } = useMobileSession();

  if (session.status === 'anonymous') return <Redirect href="/login" />;
  if (session.status === 'authenticated')
    return <Redirect href={homeForRole(session.user.role) as Href} />;

  return (
    <ScreenFrame>
      {session.status === 'error' ? (
        <>
          <StatusCard title="Chưa thể kết nối" description={userMessageFor(session.error)} />
          <PrimaryButton
            variant="outline"
            label="Thử kết nối lại"
            onPress={() => void refreshSession()}
          />
        </>
      ) : (
        <StatusCard title="Ứng dụng tư vấn sinh viên" description="Đang kiểm tra đăng nhập…" />
      )}
    </ScreenFrame>
  );
}
