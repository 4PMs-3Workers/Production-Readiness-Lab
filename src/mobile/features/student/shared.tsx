import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { PrimaryButton } from '../../components/primary-button';

import { message } from './errors';
import type { StudentApi } from './api';
import type { BookingRecovery } from './recovery';
import type { NotificationBadge } from '../../lib/session/session-provider';

export type Route =
  | { name: 'home' | 'profile' | 'booking' | 'appointments' }
  | { name: 'detail'; id: string; proposalId?: string };
export interface Host {
  account?: { user: { name: string; email: string }; logout(): Promise<void> };
  api: StudentApi;
  recovery: BookingRecovery;
  navigate(route: Route): void;
  support?(
    route: { name: 'support' | 'support-new' } | { name: 'support-detail'; id: string },
  ): void;
  inbox?(): void;
  password?(): void;
  notificationBadge?: NotificationBadge;
  changed(): void;
}
export { PrimaryButton as Button };
export function Frame({
  title,
  children,
  refresh,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  refresh?: () => void;
  busy?: boolean;
}) {
  return (
    <View style={{ flex: 1 }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: 14, padding: 18, paddingBottom: 36 }}
          refreshControl={
            refresh ? <RefreshControl refreshing={busy} onRefresh={refresh} /> : undefined
          }
        >
          <Text
            accessibilityRole="header"
            style={{ fontSize: 25, fontWeight: '700', color: '#152d43' }}
          >
            {title}
          </Text>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
export function Panel({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        backgroundColor: 'white',
        borderColor: '#dbe4ec',
        borderRadius: 12,
        borderWidth: 1,
        padding: 16,
        gap: 10,
      }}
    >
      {children}
    </View>
  );
}
export function Note({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (text: string) => void;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text>
        {label} • {[...(value ?? '')].length}/2000
      </Text>
      <TextInput
        accessibilityLabel={label}
        multiline
        value={value ?? ''}
        onChangeText={onChange}
        style={{
          minHeight: 100,
          backgroundColor: 'white',
          color: '#152d43',
          fontSize: 16,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: '#a7bdce',
          padding: 12,
          textAlignVertical: 'top',
        }}
      />
    </View>
  );
}
export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <Panel>
      <Text style={{ color: '#a3342a', lineHeight: 21 }} accessibilityRole="alert">
        {message(error)}
      </Text>
      {retry && <PrimaryButton variant="outline" label="Thử lại" onPress={retry} />}
    </Panel>
  );
}
export function Loading() {
  return <ActivityIndicator accessibilityLabel="Đang tải" size="large" />;
}
export function Pager({
  data,
  change,
}: {
  data: { page: number; page_size: number; total: number };
  change: (page: number) => void;
}) {
  const { page, page_size, total } = data;
  const last = Math.max(1, Math.ceil(total / page_size));
  useEffect(() => {
    if (page > last) change(last);
  }, [page, last, change]);
  return (
    <View style={{ gap: 8 }}>
      <Text>
        {total} kết quả • Trang {page}/{last}
      </Text>
      {page > 1 && (
        <PrimaryButton variant="outline" label="Trang trước" onPress={() => change(page - 1)} />
      )}
      {page < last && (
        <PrimaryButton variant="outline" label="Trang tiếp" onPress={() => change(page + 1)} />
      )}
    </View>
  );
}
type State<T> =
  { key: object; data: T; error?: never } | { key: object; error: unknown; data?: never };
// Key changes hide prior data synchronously, even before effect cleanup.
export function useRead<T>(key: string, read: (signal: AbortSignal) => Promise<T>) {
  const [state, set] = useState<State<T>>();
  const request = useMemo(() => ({ key, read }), [key, read]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    void request.read(signal).then(
      (data) => {
        if (!signal.aborted) set({ key: request, data });
      },
      (error) => {
        if (!signal.aborted) set({ key: request, error: error ?? new Error() });
      },
    );
    return () => controller.abort();
  }, [request]);
  return state?.key === request ? state : undefined;
}
