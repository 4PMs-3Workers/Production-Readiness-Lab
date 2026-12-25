import husLogo from '../assets/hus-logo.png';
import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { FormField } from '../components/form-field';
import { PrimaryButton } from '../components/primary-button';
import { ScreenFrame } from '../components/screen-frame';
import { StatusCard } from '../components/status-card';
import { userMessageFor } from '../lib/api/errors';
import { homeForRole } from '../lib/session/routes';
import { useMobileSession } from '../lib/session/session-provider';

export default function LoginScreen() {
  const { session, login, refreshSession } = useMobileSession();
  const [guide, setGuide] = useState(false);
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
        <Image
          source={husLogo}
          resizeMode="contain"
          style={{ width: '100%', height: 72, marginBottom: 24 }}
        />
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
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 20 }}>
          <Image source={husLogo} resizeMode="contain" style={{ width: '100%', height: 64 }} />
          <View
            style={{
              gap: 16,
              backgroundColor: 'white',
              padding: 18,
              borderRadius: 12,
              borderColor: '#dbe4ec',
              borderWidth: 1,
            }}
          >
            <Text
              accessibilityRole="header"
              style={{ color: '#152d43', fontSize: 24, fontWeight: '700' }}
            >
              Đăng nhập
            </Text>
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
          <PrimaryButton
            label={guide ? 'Ẩn hướng dẫn' : 'Cách đặt lịch tư vấn dành cho sinh viên'}
            variant="outline"
            onPress={() => setGuide((v) => !v)}
          />
          {guide && (
            <View style={{ gap: 12 }}>
              {[
                'Đăng nhập bằng tài khoản sinh viên.',
                'Chọn nhu cầu tư vấn và người tư vấn phù hợp.',
                'Chọn ngày và khung giờ còn trống.',
                'Kiểm tra thông tin, xác nhận và xem lại trong mục Lịch đã đặt.',
              ].map((step, i) => (
                <Text key={step} style={{ color: '#526578', lineHeight: 22 }}>
                  {i + 1}. {step}
                </Text>
              ))}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
