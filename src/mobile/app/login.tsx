import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import husLogo from '../assets/hus-logo.png';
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

  if (session.status === 'authenticated') return <Redirect href={homeForRole(session.user.role)} />;
  if (session.status === 'loading' || session.status === 'checking') {
    return (
      <ScreenFrame>
        <StatusCard title="Đang kiểm tra đăng nhập" />
      </ScreenFrame>
    );
  }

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
        <View style={{ paddingTop: 4, paddingBottom: 24 }}>
          <Image
            source={husLogo}
            resizeMode="contain"
            accessibilityRole="image"
            accessibilityLabel="HUS – Trường Đại học Khoa học Tự nhiên"
            style={{ width: '100%', maxWidth: 340, aspectRatio: 661 / 99, alignSelf: 'center' }}
          />
        </View>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingBottom: 24 }}
        >
          <View style={{ width: '100%', maxWidth: 440, alignSelf: 'center' }}>
            <View
              style={{
                gap: 20,
                padding: 24,
                borderWidth: 1,
                borderColor: '#dbe4ec',
                borderRadius: 16,
                backgroundColor: 'white',
              }}
            >
              <Text
                accessibilityRole="header"
                style={{ fontSize: 28, fontWeight: '700', color: '#152d43' }}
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
                  variant="outline"
                  label="Thử kết nối lại"
                  disabled={busy}
                  onPress={() => void refreshSession()}
                />
              ) : null}
              <View style={{ borderTopWidth: 1, borderTopColor: '#e8eef4', paddingTop: 18 }}>
                <Text
                  style={{ color: '#526578', fontSize: 13, lineHeight: 20, textAlign: 'center' }}
                >
                  <Text style={{ fontWeight: '600', color: '#185b8c' }}>Quên mật khẩu?</Text>
                  {'\n'}Vui lòng liên hệ Phòng Đào tạo để được hỗ trợ cấp lại.
                </Text>
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}
