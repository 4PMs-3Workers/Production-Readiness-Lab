import { useCallback, useState } from 'react';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import { SessionGuard } from '../components/session-guard';
import { ScreenFrame } from '../components/screen-frame';
import { useMobileSession } from '../lib/session/session-provider';
import { homeForRole } from '../lib/session/routes';
import { Button, type Host } from '../features/support/ui';
import { validId } from '../features/support/model';
import { Queue, Submit } from '../features/support/queue';
import { Staff } from '../features/support/staff';
import { RequestDetail } from '../features/support/detail';
export default function SupportRoute() {
  const [focus, set] = useState(false);
  useFocusEffect(
    useCallback(() => {
      set(true);
      return () => set(false);
    }, []),
  );
  return <SessionGuard>{focus && <Support />}</SessionGuard>;
}
function Support() {
  const { api, intents, session } = useMobileSession();
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const [epoch, reload] = useState(0);
  if (session.status !== 'authenticated') return null;
  const { id: userId, role, sessionGeneration } = session.user;
  const h: Host = {
    owner: { userId, role, sessionGeneration },
    api,
    intents,
    root: role === 'ADMIN' ? '/admin/support-requests' : '/support-requests',
    open: (target, replace) => {
      const route = { pathname: '/support' as const, params: { id: target } };
      if (replace) router.replace(route);
      else router.push(route);
    },
  };
  const title =
    id === 'new'
      ? 'Gửi đề nghị hỗ trợ'
      : id
        ? 'Chi tiết đề nghị'
        : role === 'ADMIN'
          ? 'Tiếp nhận đề nghị'
          : 'Đề nghị hỗ trợ của tôi';
  return (
    <ScreenFrame role={role} current="support">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          key={JSON.stringify([userId, role, sessionGeneration, epoch, id])}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 14, paddingBottom: 36 }}
        >
          <Button
            label="Quay lại"
            onPress={() => (router.canGoBack() ? router.back() : router.replace(homeForRole(role)))}
          />
          <Text accessibilityRole="header" style={{ fontWeight: '700', fontSize: 24 }}>
            {title}
          </Text>
          <Button label="Tải lại" onPress={() => reload((n) => n + 1)} />
          {validId(id) ? (
            role === 'STAFF' ? (
              <Staff h={h} id={id} />
            ) : (
              <RequestDetail h={h} id={id} />
            )
          ) : id === 'new' && role === 'STUDENT' ? (
            <Submit h={h} />
          ) : !id && role !== 'STAFF' ? (
            <Queue h={h} />
          ) : (
            <Text>Không thể mở liên kết này.</Text>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
