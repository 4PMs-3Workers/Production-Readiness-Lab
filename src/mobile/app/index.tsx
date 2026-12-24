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
          <StatusCard
            title="Chưa thể kết nối API"
            description={`${userMessageFor(session.error)} Hãy kiểm tra môi trường HTTPS rồi thử lại.`}
          />
          <PrimaryButton label="Thử kết nối lại" onPress={() => void refreshSession()} />
        </>
      ) : (
        <StatusCard
          title="Ứng dụng tư vấn sinh viên"
          description="Đang xác minh phiên trước khi mở khu vực riêng tư."
        />
      )}
    </ScreenFrame>
  );
}
