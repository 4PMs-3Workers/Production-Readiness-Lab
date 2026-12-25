import { useState } from 'react';
import { Text } from 'react-native';
import type { Account, Catalog, Purpose, Staff, Student } from '../../lib/admin/contracts';
import type { AdminService } from '../../lib/admin/service';
import { options } from './catalog';
import { Action, Card, Choices, Load, Submit, Title, Toggle } from './controls';

interface Props {
  api: AdminService;
  account: Account;
  close: (message?: string) => void;
}
interface Data {
  faculties: Catalog[];
  majors: Catalog[];
  purposes: Purpose[];
  profile: Student | Staff;
}
async function loadData(api: AdminService, a: Account, signal?: AbortSignal): Promise<Data> {
  const faculties = await api.directory('faculties', signal);
  const majors = await api.directory('majors', signal);
  const purposes = a.role === 'STAFF' ? await api.allPurposes(signal) : [];
  const profile =
    a.role === 'STAFF' ? await api.staff(a.id, signal) : await api.student(a.id, signal);
  if (profile.revision !== faculties.revision || profile.revision !== majors.revision)
    throw new Error('Catalog changed');
  return { faculties: faculties.items, majors: majors.items, purposes, profile };
}
export function Assignments(props: Props) {
  return (
    <>
      <Action label="Quay lại danh sách" onPress={() => props.close()} />
      <Load load={(signal) => loadData(props.api, props.account, signal)}>
        {(data, reload) => <Editor {...props} {...data} reload={reload} />}
      </Load>
    </>
  );
}
type Scope = Pick<Staff['scopes'][number], 'faculty_id' | 'major_id' | 'purpose_id'>;
function key(s: Scope) {
  return [s.faculty_id, s.major_id, s.purpose_id].join('/');
}
export function staffBody(revision: number, members: string[], active: Scope[]) {
  return {
    expected_revision: revision,
    memberships: members.map((faculty_id) => ({ faculty_id, is_active: true })),
    scopes: active.map(({ faculty_id, major_id, purpose_id }) => ({
      faculty_id,
      major_id,
      purpose_id,
      is_active: true,
    })),
  };
}
function summary({ profile, faculties, majors }: Data) {
  if ('memberships' in profile)
    return [
      'Khoa: ' +
        (profile.memberships
          .filter((m) => m.is_active)
          .map((m) => m.faculty_name)
          .join(', ') || 'Chưa gán'),
      ...profile.scopes
        .filter((s) => s.is_active)
        .map((s) => [s.faculty_name, s.major_name, s.purpose_name].join(' · ')),
    ].join('\n');
  return [
    faculties.find((f) => f.id === profile.faculty_id)?.name,
    majors.find((m) => m.id === profile.major_id)?.name,
    profile.is_complete ? 'Đầy đủ' : 'Chưa hoàn thiện',
  ]
    .filter(Boolean)
    .join(' · ');
}
function Editor({
  api,
  account: a,
  close,
  reload,
  ...data
}: Props & Data & { reload: () => void }) {
  const { profile: p, faculties, majors, purposes } = data;
  const isStaff = 'memberships' in p;
  const [members, setMembers] = useState(
    isStaff ? p.memberships.filter((m) => m.is_active).map((m) => m.faculty_id) : [],
  );
  const [active, setActive] = useState<Scope[]>(isStaff ? p.scopes.filter((s) => s.is_active) : []);
  const [faculty, choose] = useState(isStaff ? '' : (p.faculty_id ?? ''));
  const [major, setMajor] = useState(isStaff ? '' : (p.major_id ?? ''));
  const [purpose, setPurpose] = useState('');
  function select(value: string) {
    choose(value);
    setMajor('');
    setPurpose('');
  }
  function toggle(id: string, on: boolean) {
    setMembers(on ? [...members, id] : members.filter((i) => i !== id));
    if (!on) {
      setActive(active.filter((s) => s.faculty_id !== id));
      if (faculty === id) select('');
    }
  }
  const candidate = { faculty_id: faculty, major_id: major, purpose_id: purpose };
  const duplicate = active.some((s) => key(s) === key(candidate));
  const catalog = faculties.filter((f) => !isStaff || members.includes(f.id));
  const allowed = majors.filter((m) => m.faculty_id === faculty);
  const validPair = !!options(catalog)[faculty] && !!options(allowed)[major];
  const invalid = isStaff
    ? members.length > 50 || active.length > 200
      ? 'Tối đa 50 khoa và 200 phạm vi.'
      : undefined
    : !validPair && (faculty || major)
      ? 'Chọn khoa và ngành đang hoạt động.'
      : undefined;
  async function send() {
    if (isStaff) await api.route('staff', a.id, staffBody(p.revision, members, active));
    else {
      const body = {
        expected_revision: p.revision,
        faculty_id: faculty || null,
        major_id: major || null,
      };
      await api.route('students', a.id, body);
    }
    const saved = await loadData(api, a).catch(() => {
      throw new Error('Missing read-back');
    });
    close('Đã lưu. Phân công hiện tại: ' + summary(saved));
  }
  return (
    <>
      <Card>
        <Title>Thông tin hiện tại</Title>
        <Text>{summary(data)}</Text>
      </Card>
      {isStaff ? (
        <Card>
          <Title>Khoa trực thuộc</Title>
          <Text>Bỏ chọn một khoa sẽ tắt các phạm vi của khoa đó khi lưu.</Text>
          {faculties.map((f) => (
            <Action
              key={f.id}
              label={
                (members.includes(f.id) ? '✓ ' : '') + f.name + (f.is_active ? '' : ' · Tạm ngưng')
              }
              selected={members.includes(f.id)}
              disabled={!f.is_active && !members.includes(f.id)}
              onPress={() => toggle(f.id, !members.includes(f.id))}
            />
          ))}
        </Card>
      ) : null}
      <Card>
        <Title>{isStaff ? 'Thêm phạm vi' : 'Hồ sơ học tập'}</Title>
        <Choices label="Khoa" value={faculty} options={options(catalog)} change={select} />
        {faculty ? (
          <Choices label="Ngành" value={major} options={options(allowed)} change={setMajor} />
        ) : null}
        {isStaff ? (
          <>
            <Choices
              label="Mục đích"
              value={purpose}
              options={options(purposes)}
              change={setPurpose}
            />
            <Action
              label={duplicate ? 'Đã có phạm vi này' : '＋ Thêm phạm vi'}
              disabled={duplicate || !validPair || !purpose || active.length >= 200}
              onPress={() => {
                setActive([...active, candidate]);
                setPurpose('');
              }}
            />
          </>
        ) : (
          <Action label="Bỏ gán khoa và ngành" danger onPress={() => select('')} />
        )}
      </Card>
      {isStaff ? (
        <Card>
          <Title>Phạm vi sẽ lưu · {active.length}</Title>
          <Text>
            Giảng viên tự bật tiếp nhận. Các phân công có danh mục tạm ngưng vẫn được giữ.
          </Text>
          {active.map((s) => {
            const original = p.scopes.find((o) => key(o) === key(s));
            const label = [
              faculties.find((f) => f.id === s.faculty_id)?.name,
              majors.find((m) => m.id === s.major_id)?.name,
              purposes.find((i) => i.id === s.purpose_id)?.name,
            ].join(' · ');
            return (
              <Card key={key(s)}>
                <Toggle
                  label={label}
                  value
                  change={() => setActive(active.filter((row) => key(row) !== key(s)))}
                />
                <Text>
                  {original
                    ? (original.catalog_active ? '' : 'Danh mục tạm ngưng · ') +
                      (original.is_accepting ? 'Đang tiếp nhận' : 'Chưa tiếp nhận')
                    : 'Chờ lưu'}
                </Text>
              </Card>
            );
          })}
        </Card>
      ) : null}
      <Submit
        label="Lưu phân công"
        confirm={
          isStaff
            ? 'Thay thế phân công với ' + members.length + ' khoa và ' + active.length + ' phạm vi?'
            : !faculty
              ? 'Bỏ gán khoa và ngành của sinh viên?'
              : undefined
        }
        invalid={invalid}
        send={send}
        review={async () => summary(await loadData(api, a))}
        discard={reload}
      />
    </>
  );
}
