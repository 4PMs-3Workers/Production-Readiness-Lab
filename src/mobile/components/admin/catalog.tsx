import { uuid } from 'expo';
import { useState } from 'react';
import { Text } from 'react-native';
import type { Catalog, Purpose } from '../../lib/admin/contracts';
import { validNumber } from '../../lib/admin/policy';
import type { AdminService, Kind } from '../../lib/admin/service';
import { FormField } from '../form-field';
import { Action, Card, Choices, Load, Pager, Submit, Title, Toggle } from './controls';

function describe(item: Purpose | Catalog) {
  return [
    item.code,
    item.name,
    item.is_active ? 'Hoạt động' : 'Tạm ngưng',
    ...('duration_minutes' in item
      ? [
          item.duration_minutes + ' phút',
          item.requires_free_text ? 'Bắt buộc nội dung' : 'Nội dung tùy chọn',
        ]
      : []),
  ].join(' · ');
}
export function Purposes({ api }: { api: AdminService }) {
  const [page, go] = useState(1);
  const [active, filter] = useState('');
  const [target, edit] = useState<Purpose | null>();
  const [notice, show] = useState('');
  if (target !== undefined)
    return (
      <Editor
        api={api}
        kind="purposes"
        original={target}
        close={(s) => {
          show(s);
          edit(undefined);
        }}
      />
    );
  return (
    <>
      {notice ? <Text>{notice}</Text> : null}
      <Action label="＋ Tạo mục đích" onPress={() => edit(null)} />
      <Choices
        label="Trạng thái"
        options={{ '': 'Tất cả', true: 'Hoạt động', false: 'Tạm ngưng' }}
        value={active}
        change={(v) => {
          filter(v);
          go(1);
        }}
      />
      <Load
        key={page + active}
        load={(signal) => api.purposes(active ? { is_active: active } : {}, page, signal)}
      >
        {(data, reload) => (
          <>
            <Action label="Tải lại" onPress={reload} />
            {!data.total ? <Text>Chưa có mục đích phù hợp.</Text> : null}
            {data.items.map((p) => (
              <Card key={p.id}>
                <Text>{describe(p)}</Text>
                <Action label="Chỉnh sửa" onPress={() => edit(p)} />
              </Card>
            ))}
            <Pager page={page} total={data.total} change={go} />
          </>
        )}
      </Load>
    </>
  );
}

export function options(items: { id: string; name: string; code: string; is_active: boolean }[]) {
  return Object.fromEntries(
    items.filter((i) => i.is_active).map((i) => [i.id, i.code + ' · ' + i.name]),
  );
}
export function Directory({ api }: { api: AdminService }) {
  const [kind, choose] = useState<Kind>('faculties');
  const [target, edit] = useState<Catalog | null>();
  const [notice, show] = useState('');
  const [search, type] = useState('');
  return (
    <>
      {target === undefined ? (
        <>
          <Choices
            label="Danh mục"
            value={kind}
            options={{ faculties: 'Khoa', majors: 'Ngành' }}
            change={(v) => {
              choose(v as Kind);
              type('');
              show('');
            }}
          />
          {notice ? <Text>{notice}</Text> : null}
        </>
      ) : null}
      <Load
        key={kind}
        load={async (signal) => {
          const faculties = await api.directory('faculties', signal);
          const data = kind === 'faculties' ? faculties : await api.directory('majors', signal);
          if (data.revision !== faculties.revision) throw new Error('Catalog changed');
          return { ...data, faculties: faculties.items };
        }}
      >
        {({ items, revision, faculties }, reload) => {
          if (target !== undefined)
            return (
              <Editor
                api={api}
                kind={kind}
                revision={revision}
                faculties={faculties}
                original={target}
                close={(s) => {
                  edit(undefined);
                  show(s);
                  reload();
                }}
              />
            );
          const results = items.filter((i) =>
            describe(i).toLowerCase().includes(search.trim().toLowerCase()),
          );
          return (
            <>
              <Action
                label={kind === 'faculties' ? '＋ Tạo khoa' : '＋ Tạo ngành'}
                onPress={() => edit(null)}
              />
              <FormField label="Tìm theo tên hoặc mã" value={search} onChangeText={type} />
              <Action label="Tải lại" onPress={reload} />
              {!results.length ? <Text>Chưa có dữ liệu phù hợp.</Text> : null}
              {results.map((i) => (
                <Card key={i.id}>
                  <Text>{describe(i)}</Text>
                  {i.faculty_id ? (
                    <Text>Khoa: {faculties.find((f) => f.id === i.faculty_id)?.name}</Text>
                  ) : null}
                  <Action label="Chỉnh sửa" onPress={() => edit(i)} />
                </Card>
              ))}
            </>
          );
        }}
      </Load>
    </>
  );
}

function Editor({
  api,
  kind,
  original: item,
  revision,
  faculties = [],
  close,
}: {
  api: AdminService;
  kind: Kind | 'purposes';
  original: Purpose | Catalog | null;
  revision?: number;
  faculties?: Catalog[];
  close: (s: string) => void;
}) {
  const purpose = kind === 'purposes';
  const [id] = useState(() => item?.id ?? (purpose ? '' : uuid.v4()));
  const [name, setName] = useState(item?.name ?? '');
  const [code, setCode] = useState(item?.code ?? '');
  const [active, toggle] = useState(item?.is_active ?? true);
  const [faculty, select] = useState(item && 'faculty_id' in item ? (item.faculty_id ?? '') : '');
  const [duration, setDuration] = useState(
    item && 'duration_minutes' in item ? String(item.duration_minutes) : '',
  );
  const [required, setRequired] = useState(
    item && 'requires_free_text' in item ? item.requires_free_text : false,
  );
  const validCode = purpose ? /^[A-Z][A-Z0-9_]{0,49}$/ : /^[A-Z][A-Z0-9_-]{0,49}$/;
  const valid =
    validCode.test(code) &&
    name.trim() &&
    Array.from(name.trim()).length <= 150 &&
    (kind !== 'majors' || faculty) &&
    (!purpose || validNumber(duration));
  async function send() {
    const base = { name: name.trim(), is_active: active };
    if (kind === 'purposes') {
      await api.savePurpose(item?.id, {
        ...base,
        requires_free_text: required,
        duration_minutes: Number(duration),
        ...(item && 'updated_at' in item ? { expected_updated_at: item.updated_at } : { code }),
      });
    } else {
      if (revision === undefined) throw new Error('Missing revision');
      const body = {
        ...base,
        code,
        expected_revision: revision,
        ...(kind === 'majors' ? { faculty_id: faculty } : {}),
      };
      await api.route(kind, id, body);
    }
    close('Đã lưu ' + code + ' · ' + name.trim());
  }
  return (
    <Card>
      <Title>
        {item ? 'Chỉnh sửa' : 'Tạo mới'} ·{' '}
        {kind === 'purposes' ? 'Mục đích' : kind === 'majors' ? 'Ngành' : 'Khoa'}
      </Title>
      {item ? (
        <Text>Mã: {item.code}</Text>
      ) : (
        <FormField
          label="Mã (chữ in hoa, số, dấu gạch dưới)"
          value={code}
          onChangeText={setCode}
          autoCapitalize="characters"
        />
      )}
      <FormField label="Tên" value={name} onChangeText={setName} />
      {kind === 'majors' ? (
        item ? (
          <Text>Khoa: {faculties.find((f) => f.id === faculty)?.name}</Text>
        ) : (
          <Choices label="Khoa" value={faculty} change={select} options={options(faculties)} />
        )
      ) : null}
      {purpose ? (
        <>
          <FormField label="Thời lượng (phút)" value={duration} onChangeText={setDuration} />
          <Toggle label="Bắt buộc nhập nội dung" value={required} change={setRequired} />
        </>
      ) : null}
      <Toggle label="Hoạt động" value={active} change={toggle} />
      <Submit
        invalid={valid ? undefined : 'Kiểm tra mã, tên và các trường bắt buộc.'}
        send={send}
        discard={() => close('')}
        review={async () => {
          const items =
            kind === 'purposes' ? await api.allPurposes() : (await api.directory(kind)).items;
          const match = items.find((i) => i.id === id || i.code === code);
          return match
            ? describe(match)
            : 'Chưa tìm thấy mã này. Kiểm tra danh mục trước khi tạo mới.';
        }}
      />
      <Action label="Hủy" onPress={() => close('')} />
    </Card>
  );
}
