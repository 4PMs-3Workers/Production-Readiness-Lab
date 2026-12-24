import { Redirect } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { FormField } from '../components/form-field';
import { PrimaryButton } from '../components/primary-button';
import { ScreenFrame } from '../components/screen-frame';
import { StatusCard } from '../components/status-card';
import { userMessageFor } from '../lib/api/errors';
import { homeForRole } from '../lib/session/routes';
import { useMobileSession } from '../lib/session/session-provider';

export default function LoginScreen() {
  const { session, login, refreshSession } = useMobileSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const preview = __DEV__ && process.env.EXPO_PUBLIC_STUDENT_PREVIEW === '1';

  if (session.status === 'authenticated') return <Redirect href={homeForRole(session.user.role)} />;
  if (session.status === 'loading' || session.status === 'checking') {
    return (
      <ScreenFrame>
        <StatusCard title="Đang kiểm tra phiên" description="Vui lòng chờ xác minh tài khoản." />
      </ScreenFrame>
    );
  }

  if (preview)
    return (
      <ScreenFrame>
        <PrimaryButton
          label="Mở lại bản xem thử"
          onPress={() =>
            void login({ email: 'demo@example.invalid', password: 'preview' }).catch(setError)
          }
        />
      </ScreenFrame>
    );
  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await login({ email, password });
      setPassword('');
    } catch (loginError) {
      setError(loginError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 20 }}>
          <StatusCard
            title="Đăng nhập"
            description="Sử dụng tài khoản được cấp để mở đúng không gian sinh viên, nhân viên hoặc quản trị."
          />
          <View style={{ gap: 16 }}>
            <FormField
              label="Email"
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              textContentType="emailAddress"
            />
            <FormField
              label="Mật khẩu"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              textContentType="password"
            />
            {error ? <Text accessibilityRole="alert">{userMessageFor(error)}</Text> : null}
            {session.status === 'error' ? (
              <Text accessibilityRole="alert">{userMessageFor(session.error)}</Text>
            ) : null}
            <PrimaryButton
              label="Đăng nhập"
              busy={busy}
              disabled={!email.trim() || !password}
              onPress={() => void submit()}
            />
            {session.status === 'error' ? (
              <PrimaryButton
                label="Kiểm tra phiên lại"
                disabled={busy}
                onPress={() => void refreshSession()}
              />
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
