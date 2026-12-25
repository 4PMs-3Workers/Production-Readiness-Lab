import { useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { FormField } from '../components/form-field';
import { PrimaryButton } from '../components/primary-button';
import { ScreenFrame } from '../components/screen-frame';
import { SessionGuard } from '../components/session-guard';
import { MobileApiError, userMessageFor } from '../lib/api/errors';
import { useMobileSession } from '../lib/session/session-provider';
import { homeForRole } from '../lib/session/routes';
import type { SessionRole } from '../lib/api/contracts';

function PasswordForm({ role }: { role: SessionRole }) {
  const { changePassword, refreshSession } = useMobileSession();
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const sending = useRef(false);
  async function submit() {
    if (sending.current || uncertain) return;
    if (!current) return setError('Nhập mật khẩu hiện tại.');
    if ([...password].length < 12 || [...password].length > 1024 || !password.trim())
      return setError('Mật khẩu mới cần từ 12 đến 1024 ký tự.');
    if (password !== confirm) return setError('Hai lần nhập mật khẩu mới chưa khớp.');
    if (current === password) return setError('Hãy chọn mật khẩu mới khác mật khẩu hiện tại.');
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await changePassword({ current_password: current, new_password: password });
      Alert.alert(
        'Đã đổi mật khẩu',
        'Vui lòng đăng nhập lại bằng mật khẩu mới. Các thiết bị khác cũng cần đăng nhập lại.',
      );
    } catch (e) {
      if (e instanceof MobileApiError && (e.outcome === 'unknown' || e.outcome === 'applied')) {
        setUncertain(true);
        setError(
          'Chưa xác định được kết quả đổi mật khẩu. Hãy kiểm tra đăng nhập và thử mật khẩu mới trước khi đổi lại.',
        );
      } else setError(userMessageFor(e));
    } finally {
      setCurrent('');
      setPassword('');
      setConfirm('');
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <ScreenFrame role={role} current="password" busy={busy}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 16, paddingBottom: 28 }}
        >
          <Text
            accessibilityRole="header"
            style={{ fontSize: 25, fontWeight: '700', color: '#152d43' }}
          >
            Đổi mật khẩu
          </Text>
          <Text style={{ color: '#526578', lineHeight: 21 }}>
            Sau khi đổi mật khẩu, bạn cần đăng nhập lại trên các thiết bị.
          </Text>
          <View pointerEvents={busy || uncertain ? 'none' : 'auto'} style={{ gap: 16 }}>
            <FormField
              label="Mật khẩu hiện tại"
              value={current}
              onChangeText={setCurrent}
              secureTextEntry
              editable={!busy && !uncertain}
              autoCapitalize="none"
              textContentType="password"
            />
            <FormField
              label="Mật khẩu mới"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              editable={!busy && !uncertain}
              autoCapitalize="none"
              textContentType="newPassword"
            />
            <Text style={{ color: '#526578' }}>Từ 12 ký tự, khác mật khẩu hiện tại.</Text>
            <FormField
              label="Nhập lại mật khẩu mới"
              value={confirm}
              onChangeText={setConfirm}
              secureTextEntry
              editable={!busy && !uncertain}
              autoCapitalize="none"
              textContentType="newPassword"
            />
          </View>
          {error ? (
            <Text accessibilityRole="alert" style={{ color: '#a3342a' }}>
              {error}
            </Text>
          ) : null}
          {uncertain ? (
            <PrimaryButton label="Kiểm tra đăng nhập" onPress={() => void refreshSession()} />
          ) : (
            <PrimaryButton label="Lưu mật khẩu mới" busy={busy} onPress={() => void submit()} />
          )}
          <PrimaryButton
            label="Quay lại"
            variant="outline"
            disabled={busy}
            onPress={() => (router.canGoBack() ? router.back() : router.replace(homeForRole(role)))}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenFrame>
  );
}

export default function ChangePasswordRoute() {
  const { session } = useMobileSession();
  return (
    <SessionGuard>
      {session.status === 'authenticated' ? (
        <PasswordForm
          key={session.user.id + ':' + session.user.sessionGeneration}
          role={session.user.role}
        />
      ) : null}
    </SessionGuard>
  );
}
