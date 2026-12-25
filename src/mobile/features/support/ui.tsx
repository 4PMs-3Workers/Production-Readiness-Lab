import { useEffect, useState, type ReactNode } from 'react';
import { View, Text, TextInput, Pressable } from 'react-native';
import { PrimaryButton as Button } from '../../components/primary-button';
import { MobileApiError } from '../../lib/api/errors';
import type { SessionIdentity } from '../../lib/api/contracts';
import type { MobileApiClient } from '../../lib/api/client';
import type { MobileIntentStore } from '../../lib/session/intent-store';
import { check, clean, message, validId, type Catalog, type Choice } from './model';
export { Button };
export type Host = {
  api: MobileApiClient;
  owner: SessionIdentity;
  intents: MobileIntentStore;
  root: string;
  open: (id: string, replace?: boolean) => void;
  appointment?: (id: string) => void;
};
export type Load<T> = (signal: AbortSignal) => Promise<T>;
export function get(h: Host, path: string, signal: AbortSignal) {
  return h.api.supportRequest(h.owner, path, signal);
}
export function Block({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <View
      style={{
        gap: 12,
        padding: 15,
        backgroundColor: 'white',
        borderWidth: 1,
        borderRadius: 12,
        borderColor: '#dbe4ec',
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ fontWeight: '700', fontSize: 19, color: '#185b8c' }}
      >
        {title}
      </Text>
      {children}
    </View>
  );
}
export function Field({
  label,
  value,
  set,
  max = 500,
}: {
  label: string;
  value: string;
  set: (s: string) => void;
  max?: number;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text>
        {label} · tối đa {max} ký tự
      </Text>
      <TextInput
        accessibilityLabel={label}
        style={{
          borderRadius: 8,
          borderColor: '#b5cad9',
          fontSize: 16,
          color: '#152d43',
          backgroundColor: 'white',
          borderWidth: 1,
          padding: 12,
          minHeight: max === 120 ? 48 : 94,
          textAlignVertical: 'top',
        }}
        multiline={max !== 120}
        value={value}
        onChangeText={set}
      />
      {!!value && !clean(value, max) && (
        <Text accessibilityRole="alert">Kiểm tra độ dài, dòng trống và ký tự điều khiển.</Text>
      )}
    </View>
  );
}
export function Picker({
  items,
  selected,
  onSelect,
}: {
  items: Choice[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  return (
    <View style={{ gap: 6 }}>
      {items.map((i) => (
        <Pressable
          key={i.id}
          accessibilityRole="radio"
          accessibilityState={{ checked: selected === i.id }}
          accessibilityLabel={i.name}
          onPress={() => onSelect(i.id)}
          style={{
            padding: 13,
            minHeight: 48,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: selected === i.id ? '#185b8c' : '#dbe4ec',
            backgroundColor: selected === i.id ? '#eaf3fb' : 'white',
          }}
        >
          <Text style={{ color: '#185b8c' }}>
            {selected === i.id ? '✓ ' : ''}
            {i.name}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
export function Retry({
  error,
  retry,
  label = 'Thử lại',
}: {
  error: unknown;
  retry: () => void;
  label?: string;
}) {
  const delay = error instanceof MobileApiError ? error.retryAfterSeconds : undefined;
  const [ready, setReady] = useState(!delay);
  useEffect(() => {
    if (!delay) return;
    const timer = setTimeout(() => setReady(true), Math.min(delay * 1000, 2147483647));
    return () => clearTimeout(timer);
  }, [delay]);
  return (
    <>
      <Text accessibilityRole="alert">{message(error)}</Text>
      <Button label={label} disabled={!ready} onPress={retry} />
    </>
  );
}
type Props<T> = { load: Load<T>; children: (data: T) => ReactNode; onError?: (e: unknown) => void };
export function Read<T>(props: Props<T>) {
  const [epoch, set] = useState(0);
  return <Attempt {...props} key={epoch} retry={() => set((v) => v + 1)} />;
}
// The parent keys each read by its complete query. Capture that query once per attempt.
function Attempt<T>({ children, load, onError, retry }: Props<T> & { retry: () => void }) {
  const [query] = useState(() => ({ load, onError }));
  const [result, set] = useState<{ data: T } | { error: unknown }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void query.load(signal).then(
      (data) => {
        if (!signal.aborted) set({ data });
      },
      (error) => {
        if (!signal.aborted) {
          set({ error });
          query.onError?.(error);
        }
      },
    );
    return () => controller.abort();
  }, [query]);
  if (!result) return <Text accessibilityLiveRegion="polite">Đang tải…</Text>;
  if ('error' in result) return <Retry error={result.error} retry={retry} />;
  return <>{children(result.data)}</>;
}
export async function catalog(
  h: Host,
  kind: 'faculties' | 'majors' | 'purposes',
  signal: AbortSignal,
) {
  const url =
    kind === 'purposes' ? '/admin/purposes?is_active=true' : '/admin/routing?kind=' + kind;
  const all: Catalog[] = [];
  for (let n = 1; ; n++) {
    const p = (await get(h, url + '&page_size=100&page=' + n, signal)) as {
      items: Catalog[];
      total: number;
      page: number;
    };
    check(
      p && Array.isArray(p.items) && p.page === n && Number.isSafeInteger(p.total) && p.total >= 0,
    );
    check(
      p.items.every(
        (i) =>
          validId(i.id) &&
          typeof i.name === 'string' &&
          typeof i.code === 'string' &&
          typeof i.is_active === 'boolean',
      ),
    );
    all.push(...p.items);
    if (n * 100 >= p.total)
      return all.filter((i) => kind !== 'purposes' || (i.is_active && i.code !== 'OTHER'));
    check(p.items.length > 0);
  }
}
