import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { Account } from '../../lib/admin/contracts';
import type { AdminService } from '../../lib/admin/service';
import { useMobileSession } from '../../lib/session/session-provider';
import { FormField } from '../form-field';
import { Action, Card, Choices, Load, Pager, Submit, Title, Toggle, row } from './controls';
import { Assignments } from './assignments';

const roles = { STUDENT: 'Sinh viên', STAFF: 'Giảng viên', ADMIN: 'Quản trị viên' };
const genders = {
  '': 'Chưa đặt',
  MALE: 'Nam',
  FEMALE: 'Nữ',
  OTHER: 'Khác',
  UNDISCLOSED: 'Không tiết lộ',
};
export const states = { '': 'Tất cả', true: 'Hoạt động', false: 'Tạm ngưng' };
function describe(a: Account) {
  return [
    a.name,
    a.email,
    roles[a.role],
    a.deleted_at ? 'Đã xóa' : states[String(a.is_active) as 'true' | 'false'],
    a.student_code,
    a.faculty,
    a.major,
    a.gender && genders[a.gender],
  ]
    .filter(Boolean)
    .join(' · ');
}
type Mode = 'edit' | 'password' | 'delete' | 'restore' | 'routing';
type Target = { account?: Account; mode: Mode };
export function Accounts({ api }: { api: AdminService }) {
  const [search, type] = useState('');
  const [query, set] = useState<Record<string, string>>({});
  const [page, go] = useState(1);
  const [target, open] = useState<Target>();
  const [notice, show] = useState('');
  function filter(key: string, value: string) {
    const next = { ...query };
    if (value) next[key] = value;
    else delete next[key];
    set(next);
    go(1);
    show('');
  }
  function close(message = '') {
    open(undefined);
    show(message);
  }
  const a = target?.account;
  if (target)
    return (
      <>
        {a ? (
          <Title>
            {a.name} · {roles[a.role]}
          </Title>
        ) : null}
        {a && target.mode === 'routing' ? (
          <Assignments api={api} account={a} close={close} />
        ) : (
          <AccountForm
            api={api}
            original={a}
            mode={target.mode === 'routing' ? 'edit' : target.mode}
            close={close}
          />
        )}
      </>
    );
  return (
    <>
      {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
      <Action label="＋ Tạo tài khoản" onPress={() => open({ mode: 'edit' })} />
      <Card>
        <FormField
          label="Tên hoặc email"
          value={search}
          onChangeText={type}
          autoCapitalize="none"
        />
        <Action
          label="Tìm kiếm"
          disabled={Array.from(search.trim()).length > 100}
          onPress={() => filter('search', search.trim())}
        />
        {query.search ? (
          <Action
            label={'Bỏ tìm kiếm: ' + query.search}
            onPress={() => {
              type('');
              filter('search', '');
            }}
          />
        ) : null}
        <Choices
          label="Vai trò"
          options={{ '': 'Tất cả', ...roles }}
          value={query.role ?? ''}
          change={(v) => filter('role', v)}
        />
        <Choices
          label="Trạng thái"
          options={states}
          value={query.is_active ?? ''}
          change={(v) => filter('is_active', v)}
        />
        <Toggle
          label="Bao gồm tài khoản đã xóa"
          value={!!query.include_deleted}
          change={(v) => filter('include_deleted', v ? 'true' : '')}
        />
      </Card>
      <Load
        key={JSON.stringify([query, page])}
        load={(signal) => api.accounts(query, page, signal)}
      >
        {(data, reload) => (
          <>
            <Action label="Tải lại danh sách" onPress={reload} />
            {!data.total ? <Text>Không tìm thấy tài khoản.</Text> : null}
            {data.items.map((item) => {
              const action = (mode: Mode) => () => open({ account: item, mode });
              return (
                <Card key={item.id}>
                  <Title>{item.name}</Title>
                  <Text>{item.email}</Text>
                  <Text>
                    {roles[item.role]} ·{' '}
                    {item.deleted_at ? 'Đã xóa' : item.is_active ? 'Hoạt động' : 'Tạm ngưng'}
                  </Text>
                  {item.deleted_at ? (
                    <Action label="Khôi phục" onPress={action('restore')} />
                  ) : (
                    <View style={row}>
                      <Action label="Chỉnh sửa" onPress={action('edit')} />
                      {item.role !== 'ADMIN' ? (
                        <Action
                          label={item.role === 'STAFF' ? 'Phân công tư vấn' : 'Gán khoa và ngành'}
                          onPress={action('routing')}
                        />
                      ) : null}
                      <Action label="Đặt lại mật khẩu" onPress={action('password')} />
                      <Action label="Xóa" danger onPress={action('delete')} />
                    </View>
                  )}
                </Card>
              );
            })}
            <Pager page={page} total={data.total} change={go} />
          </>
        )}
      </Load>
    </>
  );
}
const labels = {
  edit: 'Lưu tài khoản',
  password: 'Đặt lại mật khẩu',
  delete: 'Xóa tài khoản',
  restore: 'Khôi phục tài khoản',
};
export function AccountForm({
  api,
  original: a,
  mode,
  close,
}: {
  api: AdminService;
  original?: Account;
  mode: Exclude<Mode, 'routing'>;
  close: (notice?: string) => void;
}) {
  const { refreshSession } = useMobileSession();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [name, setName] = useState(a?.name ?? '');
  const [email, setEmail] = useState(a?.email ?? '');
  const [role, setRole] = useState<Account['role']>(a?.role ?? 'STUDENT');
  const [active, setActive] = useState(a?.is_active ?? true);
  const [gender, setGender] = useState(a?.gender ?? '');
  const [code, setCode] = useState(a?.student_code ?? '');
  const [faculty, setFaculty] = useState(a?.faculty ?? '');
  const [major, setMajor] = useState(a?.major ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const secret = !a || mode === 'password';
  const fields = {
    name: name.trim(),
    email: email.trim().toLowerCase(),
    role,
    is_active: active,
    ...(role === 'STUDENT'
      ? {
          student_code: code.trim() || null,
          faculty: faculty.trim() || null,
          major: major.trim() || null,
          gender: gender || null,
        }
      : {}),
  };
  const changes = Object.fromEntries(
    Object.entries(fields).filter(([k, v]) => !a || a[k as keyof Account] !== v),
  );
  const revoke =
    !!a &&
    (mode === 'delete' ||
      mode === 'password' ||
      (mode === 'edit' && (role !== a.role || active !== a.is_active)));
  const self = revoke && a?.id === api.owner.userId;
  const warning = revoke
    ? labels[mode] +
      ' · ' +
      a?.email +
      ' · ' +
      roles[role] +
      (active ? ' · Hoạt động' : ' · Tạm ngưng') +
      '. ' +
      (self
        ? 'Bạn sẽ phải đăng nhập lại.'
        : 'Các phiên đăng nhập hiện tại của tài khoản sẽ kết thúc.')
    : mode === 'restore'
      ? 'Khôi phục trạng thái trước khi xóa. Các phiên cũ vẫn bị thu hồi.'
      : undefined;
  const invalid =
    mode === 'edit' &&
    (!fields.name ||
      Array.from(fields.name).length > 150 ||
      Array.from(fields.email).length > 254 ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]*$/.test(fields.email))
      ? 'Nhập họ tên và email hợp lệ.'
      : secret && (!password || Array.from(password).length > 1024)
        ? 'Mật khẩu cần từ 1 đến 1024 ký tự.'
        : mode === 'edit' && a && !Object.keys(changes).length
          ? 'Chưa có thay đổi.'
          : undefined;
  async function send() {
    const body = {
      ...(a ? { expected_updated_at: a.updated_at } : {}),
      ...(mode === 'edit' ? changes : {}),
      ...(secret ? { password } : {}),
    };
    setPassword('');
    const saved = await api.saveAccount(a?.id, mode, body);
    if (self) {
      if (mounted.current) await refreshSession();
      return;
    }
    close('Đã cập nhật: ' + describe(saved));
  }
  return (
    <>
      <Action label="Quay lại danh sách" disabled={busy} onPress={() => close()} />
      <Card>
        <Title>{a ? labels[mode] : 'Tạo tài khoản'}</Title>
        {a ? <Text>{a.email}</Text> : null}
        {mode === 'edit' ? (
          <>
            <FormField label="Họ và tên" value={name} onChangeText={setName} />
            <FormField
              label="Email"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <Choices
              label="Vai trò"
              options={roles}
              value={role}
              change={(v) => setRole(v as Account['role'])}
            />
            <Toggle label="Hoạt động" value={active} change={setActive} />
            {role === 'STUDENT' ? (
              <>
                <FormField label="Mã sinh viên" value={code} onChangeText={setCode} />
                <FormField label="Khoa trên hồ sơ" value={faculty} onChangeText={setFaculty} />
                <FormField label="Ngành trên hồ sơ" value={major} onChangeText={setMajor} />
                <Text>
                  Dùng “Gán khoa và ngành” trong danh sách tài khoản để xác định quyền đặt lịch.
                </Text>
                <Choices label="Giới tính" options={genders} value={gender} change={setGender} />
              </>
            ) : a?.role === 'STUDENT' ? (
              <Text>Đổi vai trò sẽ xóa thông tin hồ sơ sinh viên.</Text>
            ) : null}
          </>
        ) : null}
        {secret ? (
          <FormField
            label="Mật khẩu mới"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            textContentType="newPassword"
            autoCapitalize="none"
          />
        ) : null}
        {mode === 'delete' ? (
          <Text>Tài khoản sẽ bị chặn đăng nhập; lịch sử vẫn được giữ.</Text>
        ) : null}
        <Submit
          label={a ? labels[mode] : 'Tạo tài khoản'}
          invalid={invalid}
          confirm={warning}
          send={send}
          onBusy={setBusy}
          onUncertain={() => {
            if (self) void refreshSession();
          }}
          review={async () => {
            const current = await api.findAccount(a?.id, fields.email);
            return (
              (current
                ? describe(current) + ' · ' + current.updated_at
                : 'Không tìm thấy tài khoản.') +
              (secret
                ? ' Không thể kiểm tra kết quả đổi mật khẩu tại đây. Hãy thử đăng nhập bằng mật khẩu mới trước khi đổi lại.'
                : '')
            );
          }}
          discard={() => close()}
        />
      </Card>
    </>
  );
}
