'use client';

import { useCallback, useState } from 'react';
import { useApi } from '@/features/api/api-provider';
import { useApiResource } from '@/features/api/use-api-resource';
import type { StudentRoutingProfile, StaffRoutingProfile } from '@/services/routing-contracts';
import { useRoutingWorkspace } from './routing-workspace';
import { StaffRoutingForm } from './routing-staff-form';
import styles from '../admin-configuration.module.css';

export function RoutingAssignments() {
  const { services } = useApi();
  const w = useRoutingWorkspace();
  const [role, setRole] = useState<'STUDENT' | 'STAFF'>('STUDENT');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null);
  const { expectedUserId, expectedSessionGeneration } = w.options;
  const load = useCallback(
    (signal: AbortSignal) =>
      services.listAdminAccounts(
        { role, search: search || undefined, page },
        { expectedUserId, expectedSessionGeneration, signal },
      ),
    [services, role, search, page, expectedUserId, expectedSessionGeneration],
  );
  const { state, retry } = useApiResource(`routing-accounts:${w.refresh}`, load);
  return (
    <section aria-label="Phân công tài khoản">
      <div className={styles.fields}>
        <label>
          Vai trò phân công
          <select
            value={role}
            disabled={w.locked}
            onChange={(e) => {
              setRole(e.target.value as typeof role);
              setSelected(null);
              setPage(1);
            }}
          >
            <option value="STUDENT">Sinh viên</option>
            <option value="STAFF">Nhân viên</option>
          </select>
        </label>
        <label>
          Tìm tài khoản
          <input
            value={search}
            disabled={w.locked}
            maxLength={100}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </label>
      </div>
      {state.status === 'loading' ? (
        <p role="status">Đang tìm tài khoản…</p>
      ) : state.status === 'error' ? (
        <div role="alert">
          <p>{state.message}</p>
          <button type="button" onClick={retry}>
            Thử lại
          </button>
        </div>
      ) : (
        <>
          {!state.data.items.length && <p>Không có tài khoản phù hợp. Hãy kiểm tra bộ lọc.</p>}
          <ul className={styles.list}>
            {state.data.items.map((account) => (
              <li className={styles.panel} key={account.id}>
                <div className={styles.row}>
                  <span>
                    {account.name} · {account.email}
                    {!account.is_active && ' (ngừng hoạt động)'}
                  </span>
                  <button
                    type="button"
                    disabled={w.locked}
                    onClick={() => setSelected({ id: account.id, name: account.name })}
                  >
                    Phân công {account.name}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <nav className={styles.actions} aria-label="Phân trang tài khoản phân công">
            <button
              type="button"
              disabled={w.locked || page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Trang trước
            </button>
            <span>Trang {page}</span>
            <button
              type="button"
              disabled={w.locked || page * state.data.pageSize >= state.data.total}
              onClick={() => setPage((p) => p + 1)}
            >
              Trang sau
            </button>
          </nav>
        </>
      )}
      {selected && (
        <AccountRouting
          key={`${role}:${selected.id}`}
          account={selected}
          staff={role === 'STAFF'}
        />
      )}
    </section>
  );
}

function AccountRouting({
  account,
  staff,
}: {
  account: { id: string; name: string };
  staff: boolean;
}) {
  const { services } = useApi();
  const w = useRoutingWorkspace();
  const { expectedUserId, expectedSessionGeneration } = w.options;
  const load = useCallback(
    (signal: AbortSignal) =>
      staff
        ? services.adminStaffRouting(account.id, {
            expectedUserId,
            expectedSessionGeneration,
            signal,
          })
        : services.adminStudentRouting(account.id, {
            expectedUserId,
            expectedSessionGeneration,
            signal,
          }),
    [services, account.id, staff, expectedUserId, expectedSessionGeneration],
  );
  const { state, retry } = useApiResource<StudentRoutingProfile | StaffRoutingProfile>(
    `routing-profile:${w.refresh}`,
    load,
  );
  return (
    <section className={styles.panel} aria-label={`Phân công của ${account.name}`}>
      <h2>Phân công của {account.name}</h2>
      {state.status === 'loading' ? (
        <p role="status">Đang tải phân công…</p>
      ) : state.status === 'error' ? (
        <div role="alert">
          <p>{state.message}</p>
          <button type="button" onClick={retry}>
            Thử lại
          </button>
        </div>
      ) : 'scopes' in state.data ? (
        <StaffRoutingForm key={state.data.revision} profile={state.data} />
      ) : (
        <StudentRoutingForm key={state.data.revision} profile={state.data} />
      )}
    </section>
  );
}

function StudentRoutingForm({ profile }: { profile: StudentRoutingProfile }) {
  const w = useRoutingWorkspace();
  const [faculty, setFaculty] = useState(profile.faculty_id ?? '');
  const [major, setMajor] = useState(profile.major_id ?? '');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void w.save('students', profile.user_id, {
          expected_revision: profile.revision,
          faculty_id: faculty || null,
          major_id: major || null,
        });
      }}
    >
      {!profile.is_complete && (
        <p role="status">
          Hồ sơ routing chưa đầy đủ hoặc danh mục đã ngừng hoạt động. Sinh viên chưa thể chọn người
          tư vấn mới.
        </p>
      )}
      <fieldset className={styles.fields} disabled={w.locked}>
        <label>
          Khoa của sinh viên
          <select
            value={faculty}
            onChange={(e) => {
              setFaculty(e.target.value);
              setMajor('');
            }}
          >
            <option value="">Chưa có hồ sơ khoa/ngành</option>
            {w.faculties.map((f) => (
              <option key={f.id} value={f.id} disabled={!f.is_active}>
                {f.name}
                {!f.is_active && ' (ngừng hoạt động)'}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ngành của sinh viên
          <select
            value={major}
            required={Boolean(faculty)}
            disabled={!faculty}
            onChange={(e) => setMajor(e.target.value)}
          >
            <option value="">Chọn ngành</option>
            {w.majors
              .filter((m) => m.faculty_id === faculty)
              .map((m) => (
                <option key={m.id} value={m.id} disabled={!m.is_active}>
                  {m.name}
                  {!m.is_active && ' (ngừng hoạt động)'}
                </option>
              ))}
          </select>
        </label>
      </fieldset>
      <p>Chỉ phân công ngành đã được xác minh. Không suy đoán từ dữ liệu văn bản cũ.</p>
      <button
        className={styles.primary}
        type="submit"
        disabled={w.locked || Boolean(faculty && !major)}
      >
        Lưu hồ sơ học vụ
      </button>
    </form>
  );
}
