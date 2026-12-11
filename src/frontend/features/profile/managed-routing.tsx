'use client';

import type { StudentRoutingProfile, StaffRoutingProfile } from '@/services/routing-contracts';
import { useCallback } from 'react';
import { useApi } from '@/features/api/api-provider';
import { useApiResource } from '@/features/api/use-api-resource';
import { ApiFeedback } from '@/features/api/api-feedback';
import type { SessionUser } from '@/types/api';
import styles from './profile.module.css';

export function ManagedRouting({ user }: { user: SessionUser }) {
  return <ManagedRoutingContent key={`${user.id}:${user.sessionGeneration}`} user={user} />;
}
function ManagedRoutingContent({ user }: { user: SessionUser }) {
  const { services } = useApi();
  const load = useCallback(
    (signal: AbortSignal) =>
      user.role === 'STAFF'
        ? services.myStaffRouting(user, { signal })
        : services.myStudentRouting(user, { signal }),
    [services, user],
  );
  const { state, retry } = useApiResource<StudentRoutingProfile | StaffRoutingProfile>(
    'managed-routing',
    load,
  );
  const memberships =
    state.status === 'success' && 'scopes' in state.data ? state.data.memberships : [];
  return (
    <section className={styles.card} aria-label="Phân công khoa và chuyên môn">
      <h2>Khoa và chuyên môn</h2>
      <p>Thông tin do quản trị viên quản lý. Liên hệ quản trị viên khi cần điều chỉnh.</p>
      {state.status !== 'success' ? (
        <ApiFeedback
          loading={state.status === 'loading'}
          message={state.status === 'error' ? state.message : undefined}
          retry={state.status === 'error' ? retry : undefined}
        />
      ) : 'scopes' in state.data ? (
        <>
          {!state.data.memberships.length && <p>Chưa có khoa được phân công.</p>}
          <ul>
            {state.data.memberships.map((m) => (
              <li key={m.faculty_id}>
                {m.faculty_name} ·{' '}
                {m.is_active && m.faculty_active ? 'Đang phân công' : 'Ngừng phân công'}
              </li>
            ))}
          </ul>
          {!state.data.scopes.length && (
            <p>Chưa có phạm vi chuyên môn. Thuộc khoa chưa đủ để nhận tư vấn.</p>
          )}
          <ul>
            {state.data.scopes.map((s) => (
              <li key={s.id}>
                {s.faculty_name} · {s.major_name} · {s.purpose_name} ·{' '}
                {s.is_active &&
                s.catalog_active &&
                memberships.some((m) => m.faculty_id === s.faculty_id && m.is_active)
                  ? 'Được phân công'
                  : 'Ngừng phân công'}{' '}
                · {s.is_accepting ? 'Đang tiếp nhận' : 'Chưa tiếp nhận'}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <dl className={styles.fields}>
            <div>
              <dt>Khoa được xác minh</dt>
              <dd>{state.data.faculty_name ?? 'Chưa cập nhật'}</dd>
            </div>
            <div>
              <dt>Ngành được xác minh</dt>
              <dd>{state.data.major_name ?? 'Chưa cập nhật'}</dd>
            </div>
          </dl>
          {!state.data.is_complete && (
            <p role="status">
              Hồ sơ khoa/ngành chưa đầy đủ hoặc đã ngừng hoạt động. Liên hệ quản trị viên trước khi
              đặt lịch mới.
            </p>
          )}
        </>
      )}
    </section>
  );
}
