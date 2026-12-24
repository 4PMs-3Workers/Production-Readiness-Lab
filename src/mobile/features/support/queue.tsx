import { useState } from 'react';
import { Text } from 'react-native';
import { Block, Button, Field, Picker, Read, catalog, get, type Host } from './ui';
import { check, clean, message, page, states, validId, type Summary } from './model';
import { Mutation } from './mutation';
export function Queue({ h }: { h: Host }) {
  const [filter, set] = useState({ state: '', faculty_id: '', major_id: '', cursor: '' });
  const [filters, show] = useState(false);
  const params = new URLSearchParams({ limit: '20' });
  for (const [k, v] of Object.entries(filter)) if (v) params.set(k, v);
  const query = h.root + '?' + params.toString();
  const admin = h.owner.role === 'ADMIN';
  const change = (patch: Partial<typeof filter>) => set({ ...filter, cursor: '', ...patch });
  return (
    <>
      {!admin && <Button label="Gửi đề nghị hỗ trợ" onPress={() => h.open('new')} />}
      <Button
        variant="outline"
        label={filters ? 'Ẩn bộ lọc' : 'Lọc đề nghị'}
        onPress={() => show(!filters)}
      />
      {filters && (
        <Block title="Trạng thái">
          <Picker
            selected={filter.state}
            onSelect={(state) => change({ state })}
            items={[
              { id: '', name: 'Tất cả' },
              ...Object.entries(states).map(([id, name]) => ({ id, name })),
            ]}
          />
          {admin && (
            <Read
              load={async (s) => [await catalog(h, 'faculties', s), await catalog(h, 'majors', s)]}
            >
              {([faculties, majors]) => (
                <>
                  <Text>Khoa lúc gửi</Text>
                  <Picker
                    items={[{ id: '', name: 'Tất cả khoa' }, ...faculties]}
                    selected={filter.faculty_id}
                    onSelect={(faculty_id) => change({ faculty_id, major_id: '' })}
                  />
                  <Text>Ngành lúc gửi</Text>
                  <Picker
                    items={[
                      { id: '', name: 'Tất cả ngành' },
                      ...majors.filter(
                        (m) => !filter.faculty_id || m.faculty_id === filter.faculty_id,
                      ),
                    ]}
                    selected={filter.major_id}
                    onSelect={(major_id) => change({ major_id })}
                  />
                </>
              )}
            </Read>
          )}
        </Block>
      )}
      {!!filter.cursor && <Button label="Về đầu danh sách" onPress={() => change({})} />}
      <Read key={query} load={async (s) => page<Summary>(await get(h, query, s))}>
        {(p) => (
          <>
            {!p.items.length && <Text>Không có đề nghị trên trang này.</Text>}
            {p.items.map((r) => (
              <Block key={r.id} title={r.title}>
                <Text>
                  {states[r.state]} · v{r.version}
                </Text>
                <Text>
                  {r.faculty_name} / {r.major_name}
                </Text>
                {r.needs_review && <Text>Cần quản trị viên xem lại phân công</Text>}
                <Button variant="outline" label="Xem đề nghị" onPress={() => h.open(r.id)} />
              </Block>
            ))}
            {p.next_cursor && (
              <Button
                variant="outline"
                label="Trang sau"
                onPress={() => change({ cursor: p.next_cursor ?? '' })}
              />
            )}
          </>
        )}
      </Read>
    </>
  );
}
export function Submit({ h }: { h: Host }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const a = clean(title, 120),
    b = clean(description, 2000);
  return (
    <>
      <Text>Đề nghị chưa phải lịch hẹn. Giờ chỉ được giữ khi đặt thành công.</Text>
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      <Mutation
        h={h}
        id=""
        done={(r) => h.open(r.id, true)}
        review={(e) => {
          setError(e ? message(e) : '');
          setTitle('');
          setDescription('');
        }}
      >
        {(send) => (
          <Read
            load={async (s) => {
              const p = (await get(h, '/students/me', s)) as {
                id: string;
                name: string;
                role: string;
              };
              const r = (await get(h, '/students/me/routing', s)) as {
                user_id: string;
                is_complete: boolean;
                faculty_name: string;
                major_name: string;
                faculty_id: string;
                major_id: string;
              };
              check(p.id === h.owner.userId && p.role === 'STUDENT' && r.user_id === p.id);
              return { p, r };
            }}
          >
            {({ p, r }) => (
              <>
                <Text>{p.name}</Text>
                {r.is_complete === true &&
                validId(r.faculty_id) &&
                validId(r.major_id) &&
                r.faculty_name &&
                r.major_name ? (
                  <>
                    <Text>
                      {r.faculty_name} / {r.major_name}
                    </Text>
                    <Field label="Tiêu đề" value={title} set={setTitle} max={120} />
                    <Field
                      label="Lý do cần hỗ trợ"
                      value={description}
                      set={setDescription}
                      max={2000}
                    />
                    <Button
                      label="Gửi đề nghị"
                      disabled={!a || !b}
                      onPress={() => send({ action: 'submit', body: { title: a, description: b } })}
                    />
                  </>
                ) : (
                  <Text>Liên hệ quản trị viên để cập nhật khoa và ngành trước khi gửi.</Text>
                )}
              </>
            )}
          </Read>
        )}
      </Mutation>
    </>
  );
}
