import { Stack, usePathname } from 'expo-router';
import { Text } from 'react-native';
import { previewTransport } from '../lib/student-preview';
const preview = __DEV__ && process.env.EXPO_PUBLIC_STUDENT_PREVIEW === '1';
import { useState, type PropsWithChildren } from 'react';
import { MobileApiClient } from '../lib/api/client';
import { readMobileEnvironment } from '../lib/environment';
import { MobileIntentStore } from '../lib/session/intent-store';
import { SecureStoreIntentBarrierStore } from '../lib/session/secure-intent-barrier-store';
import { MobileSessionProvider } from '../lib/session/session-provider';
import { ScreenFrame } from '../components/screen-frame';
import { StatusCard } from '../components/status-card';

function SessionApplication({ children }: PropsWithChildren) {
  const path = usePathname();
  const [setup] = useState<{ status: 'ready'; api: MobileApiClient } | { status: 'error' }>(() => {
    try {
      if (preview)
        return {
          status: 'ready',
          api: new MobileApiClient(
            { apiBaseUrl: 'https://preview.invalid', applicationOrigin: 'https://preview.invalid' },
            previewTransport(true),
          ),
        };
      return {
        status: 'ready',
        api: new MobileApiClient(
          readMobileEnvironment({
            EXPO_PUBLIC_API_BASE_URL: process.env.EXPO_PUBLIC_API_BASE_URL,
            EXPO_PUBLIC_APPLICATION_ORIGIN: process.env.EXPO_PUBLIC_APPLICATION_ORIGIN,
          }),
        ),
      };
    } catch {
      return { status: 'error' };
    }
  });
  const [intents] = useState(() => new MobileIntentStore(new SecureStoreIntentBarrierStore()));

  if (setup.status === 'error') {
    return (
      <ScreenFrame>
        <StatusCard
          title="Cần cấu hình môi trường API"
          description="Hãy đặt API URL và Application Origin thành hai HTTPS origin hợp lệ trước khi chạy ứng dụng."
        />
      </ScreenFrame>
    );
  }

  return (
    <MobileSessionProvider api={setup.api} intents={intents}>
      {children}
      {preview && path !== '/student' && (
        <Text
          style={{
            backgroundColor: '#eaf3fb',
            color: '#185b8c',
            textAlign: 'center',
            padding: 4,
            fontSize: 11,
            fontWeight: '600',
          }}
        >
          Bản xem thử · Dữ liệu mẫu
        </Text>
      )}
    </MobileSessionProvider>
  );
}

export default function RootLayout() {
  return (
    <SessionApplication>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#f3f6fa' } }} />
    </SessionApplication>
  );
}
