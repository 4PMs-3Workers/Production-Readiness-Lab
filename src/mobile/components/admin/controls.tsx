import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { MobileApiError, userMessageFor } from '../../lib/api/errors';
import { PrimaryButton } from '../primary-button';

export const WriteContext = createContext<(busy: boolean) => void>(() => undefined);
export const row = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: 8,
  alignItems: 'center',
} as const;
export function Card({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        padding: 16,
        gap: 10,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: '#dbe4ec',
        backgroundColor: '#fff',
      }}
    >
      {children}
    </View>
  );
}
export function Title({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="header" style={{ fontSize: 19, fontWeight: '700', color: '#152d43' }}>
      {children}
    </Text>
  );
}
export function Action({
  label,
  onPress,
  selected = false,
  disabled = false,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 48,
        maxWidth: '100%',
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? '#185b8c' : danger ? '#f1b6b1' : '#cadce9',
        backgroundColor: selected ? '#185b8c' : danger ? '#fff5f4' : 'white',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text
        style={{
          color: selected ? 'white' : danger ? '#a3342a' : '#185b8c',
          fontWeight: '600',
          fontSize: 15,
          lineHeight: 21,
          textAlign: 'center',
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function Toggle({
  label,
  value,
  change,
}: {
  label: string;
  value: boolean;
  change: (b: boolean) => void;
}) {
  return (
    <Action label={(value ? '✓ ' : '○ ') + label} selected={value} onPress={() => change(!value)} />
  );
}
export function Choices({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  change: (s: string) => void;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text>{label}</Text>
      <View style={row}>
        {Object.entries(options).map(([id, name]) => (
          <Action key={id} label={name} selected={value === id} onPress={() => change(id)} />
        ))}
      </View>
    </View>
  );
}
const errors: Record<string, string> = {
  LAST_ACTIVE_ADMIN: 'Phải giữ ít nhất một quản trị viên hoạt động.',
  LAST_ACTIVE_STAFF: 'Phải giữ ít nhất một giảng viên hoạt động.',
  STAFF_HAS_OCCUPYING_APPOINTMENTS: 'Giảng viên còn lịch hẹn đang chiếm chỗ.',
  ROLE_CHANGE_REFERENCED: 'Lịch sử tài khoản không cho phép đổi vai trò.',
  ACCOUNT_ALREADY_DELETED: 'Tài khoản đã bị xóa.',
  ACCOUNT_NOT_DELETED: 'Tài khoản chưa bị xóa.',
  EMAIL_ALREADY_EXISTS: 'Email đã được sử dụng.',
  PURPOSE_CODE_CONFLICT: 'Mã mục đích đã được sử dụng.',
  ROUTING_CODE_CONFLICT: 'Mã khoa hoặc ngành đã được sử dụng.',
  ROUTING_ASSIGNMENT_INVALID: 'Kiểm tra lại khoa, ngành, mục đích và trạng thái tài khoản.',
  VALIDATION_ERROR: 'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra các trường đã nhập.',
};
function message(error: unknown) {
  return (error instanceof MobileApiError && errors[error.code]) || userMessageFor(error);
}
export function Load<T>({
  load,
  children,
}: {
  load: (signal: AbortSignal) => Promise<T>;
  children: (data: T, reload: () => void) => ReactNode;
}) {
  const [result, set] = useState<{ data: T } | { error: unknown }>();
  const [attempt, retry] = useState(0);
  const source = useRef(load);
  useEffect(() => {
    source.current = load;
  }, [load]);
  // The parent keys each resource by identity and query, including pagination.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void source.current(signal).then(
      (data) => {
        if (!signal.aborted) set({ data });
      },
      (error) => {
        if (!signal.aborted) set({ error });
      },
    );
    return () => controller.abort();
  }, [attempt]);
  function reload() {
    set(undefined);
    retry((n) => n + 1);
  }
  if (!result) return <ActivityIndicator accessibilityLabel="Đang tải" />;
  if ('error' in result)
    return (
      <Card>
        <Text accessibilityRole="alert">{message(result.error)}</Text>
        <Action label="Thử lại" onPress={reload} />
      </Card>
    );
  return <>{children(result.data, reload)}</>;
}

export function Pager({
  page,
  total,
  change,
}: {
  page: number;
  total: number;
  change: (n: number) => void;
}) {
  const last = Math.max(1, Math.ceil(total / 15));
  useEffect(() => {
    if (page > last) change(last);
  }, [last, page, change]);
  return (
    <View style={row}>
      <Action label="Trước" disabled={page <= 1} onPress={() => change(page - 1)} />
      <Text>
        {page}/{last} · {total} kết quả
      </Text>
      <Action label="Sau" disabled={page >= last} onPress={() => change(page + 1)} />
    </View>
  );
}

export function Submit({
  label = 'Lưu thay đổi',
  invalid,
  confirm,
  send,
  review,
  discard,
  onBusy,
  onUncertain,
}: {
  label?: string;
  invalid?: string;
  confirm?: string;
  send: () => Promise<void>;
  review: () => Promise<string>;
  discard: () => void;
  onBusy?: (busy: boolean) => void;
  onUncertain?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState('');
  const [error, setError] = useState('');
  const [locked, lock] = useState('');
  const block = useContext(WriteContext);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function run() {
    if (inFlight.current || invalid || locked) return;
    if (confirm && confirm !== check) {
      setCheck(confirm);
      return;
    }
    setCheck('');
    setError('');
    inFlight.current = true;
    setBusy(true);
    block(true);
    onBusy?.(true);
    try {
      await send();
    } catch (e) {
      if (e instanceof MobileApiError && e.code.endsWith('_VERSION_CONFLICT'))
        lock('Thông tin đã được cập nhật ở nơi khác. Hãy xem lại trước khi lưu.');
      else if (
        !(e instanceof MobileApiError) ||
        e.outcome === 'unknown' ||
        e.outcome === 'applied'
      ) {
        lock('Chưa xác định kết quả. Hãy kiểm tra dữ liệu trước khi thực hiện thao tác mới.');
        if (mounted.current) onUncertain?.();
      } else setError(message(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
      block(false);
      onBusy?.(false);
    }
  }
  if (locked)
    return (
      <Card>
        <Text accessibilityRole="alert">{locked}</Text>
        <Load load={review}>
          {(summary) => (
            <>
              <Title>Thông tin mới nhất</Title>
              <Text selectable>{summary}</Text>
              <Action label="Bỏ bản nháp và tải lại" onPress={discard} />
            </>
          )}
        </Load>
      </Card>
    );
  return (
    <View style={{ gap: 10 }}>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: '#a32019' }}>
          {error}
        </Text>
      ) : null}
      {invalid ? <Text>{invalid}</Text> : null}
      {check && check === confirm ? (
        <Card>
          <Text>{check}</Text>
          <Action label="Hủy xác nhận" onPress={() => setCheck('')} />
        </Card>
      ) : null}
      <PrimaryButton
        label={check && check === confirm ? 'Xác nhận' : label}
        disabled={Boolean(invalid)}
        busy={busy}
        onPress={() => void run()}
      />
    </View>
  );
}
