'use client';

import { useState } from 'react';
import type { ScopeInput, StaffRoutingProfile } from '@/services/routing-contracts';
import { useRoutingWorkspace } from './routing-workspace';
import styles from '../admin-configuration.module.css';

const MAX_MEMBERSHIPS = 50;
const MAX_SCOPES = 200;

export function StaffRoutingForm({ profile }: { profile: StaffRoutingProfile }) {
  const w = useRoutingWorkspace();
  const [members, setMembers] = useState(
    () => new Set(profile.memberships.filter((m) => m.is_active).map((m) => m.faculty_id)),
  );
  const [scopes, setScopes] = useState<ScopeInput[]>(() =>
    profile.scopes.map((s) => ({
      faculty_id: s.faculty_id,
      major_id: s.major_id,
      purpose_id: s.purpose_id,
      is_active: s.is_active,
    })),
  );
  const [faculty, setFaculty] = useState('');
  const [major, setMajor] = useState('');
  const [purpose, setPurpose] = useState('');
  const [error, setError] = useState('');
  const activeScopes = scopes.filter((scope) => scope.is_active);
  const exceedsLimits = members.size > MAX_MEMBERSHIPS || activeScopes.length > MAX_SCOPES;
  function membership(id: string, checked: boolean) {
    setMembers((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
    if (!checked)
      setScopes((rows) => rows.map((s) => (s.faculty_id === id ? { ...s, is_active: false } : s)));
    if (!checked && faculty === id) {
      setFaculty('');
      setMajor('');
    }
  }
  function add() {
    if (!faculty || !major || !purpose) {
      setError('Chọn đủ khoa, ngành/chuyên môn và nhu cầu.');
      return;
    }
    const match = scopes.findIndex(
      (s) => s.faculty_id === faculty && s.major_id === major && s.purpose_id === purpose,
    );
    setScopes((rows) =>
      match >= 0
        ? rows.map((s, i) => (i === match ? { ...s, is_active: true } : s))
        : [...rows, { faculty_id: faculty, major_id: major, purpose_id: purpose, is_active: true }],
    );
    setError('');
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (w.locked || exceedsLimits) return;
        void w.save('staff', profile.user_id, {
          expected_revision: profile.revision,
          memberships: [...members].map((faculty_id) => ({
            faculty_id,
            is_active: true,
          })),
          scopes: activeScopes,
        });
      }}
    >
      <fieldset className={styles.fields} disabled={w.locked}>
        <legend>Các khoa được phân công</legend>
        {w.faculties.map((f) => (
          <label className={styles.check} key={f.id}>
            <input
              type="checkbox"
              checked={members.has(f.id)}
              disabled={!f.is_active && !members.has(f.id)}
              onChange={(e) => membership(f.id, e.target.checked)}
            />
            {f.name}
            {!f.is_active && ' (ngừng hoạt động)'}
          </label>
        ))}
      </fieldset>
      <fieldset className={styles.fields} disabled={w.locked}>
        <legend>Thêm phạm vi chuyên môn</legend>
        <label>
          Khoa chuyên môn
          <select
            value={faculty}
            onChange={(e) => {
              setFaculty(e.target.value);
              setMajor('');
            }}
          >
            <option value="">Chọn khoa đã phân công</option>
            {w.faculties
              .filter((f) => members.has(f.id) && f.is_active)
              .map((f) => (
                <option value={f.id} key={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Ngành/chuyên môn
          <select value={major} onChange={(e) => setMajor(e.target.value)}>
            <option value="">Chọn chuyên môn</option>
            {w.majors
              .filter((m) => m.faculty_id === faculty && m.is_active)
              .map((m) => (
                <option value={m.id} key={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Nhu cầu được phân công
          <select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            <option value="">Chọn nhu cầu</option>
            {w.purposes
              .filter((p) => p.is_active)
              .map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!members.has(faculty) || activeScopes.length >= MAX_SCOPES}
          onClick={add}
        >
          Thêm phạm vi
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {!scopes.length && <p>Chưa có phạm vi chuyên môn. Thuộc khoa chưa đủ để nhận tư vấn.</p>}
      <ul className={styles.list}>
        {scopes.map((scope, index) => (
          <li
            className={styles.panel}
            key={`${scope.faculty_id}:${scope.major_id}:${scope.purpose_id}`}
          >
            <p>
              {w.faculties.find((f) => f.id === scope.faculty_id)?.name} ·{' '}
              {w.majors.find((m) => m.id === scope.major_id)?.name} ·{' '}
              {w.purposes.find((p) => p.id === scope.purpose_id)?.name}
            </p>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={scope.is_active}
                disabled={
                  w.locked ||
                  !members.has(scope.faculty_id) ||
                  (!scope.is_active && activeScopes.length >= MAX_SCOPES)
                }
                onChange={(e) =>
                  setScopes((rows) =>
                    rows.map((s, i) => (i === index ? { ...s, is_active: e.target.checked } : s)),
                  )
                }
              />
              Phạm vi hoạt động
            </label>
            {(!w.faculties.find((f) => f.id === scope.faculty_id)?.is_active ||
              !w.majors.find((m) => m.id === scope.major_id)?.is_active ||
              !w.purposes.find((p) => p.id === scope.purpose_id)?.is_active) && (
              <p>Danh mục đã ngừng hoạt động; phạm vi này không khả dụng cho tư vấn mới.</p>
            )}
          </li>
        ))}
      </ul>
      <p>
        Phân công không tự bật tiếp nhận nhu cầu. Nhân viên vẫn quản lý trạng thái tiếp nhận trong
        cổng của mình.
      </p>
      <div className={styles.actions}>
        <button type="submit" className={styles.primary} disabled={w.locked || exceedsLimits}>
          Lưu phân công nhân viên
        </button>
      </div>
    </form>
  );
}
