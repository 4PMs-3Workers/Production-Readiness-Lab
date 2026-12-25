'use client';

import type { StudentRoutingProfile, StaffRoutingProfile } from '@/services/routing-contracts';
import { useCallback } from 'react';
import { useApi } from '@/features/api/api-provider';
import { useApiResource } from '@/features/api/use-api-resource';
import { ApiFeedback } from '@/features/api/api-feedback';
import type { SessionUser } from '@/types/api';
import styles from './profile.module.css';

export function ManagedRouting({
  user,
  asField = false,
}: {
  user: SessionUser;
  asField?: boolean;
}) {
  return (
    <ManagedRoutingContent
      key={`${user.id}:${user.sessionGeneration}`}
      user={user}
      asField={asField}
    />
  );
}
function ManagedRoutingContent({ user, asField }: { user: SessionUser; asField: boolean }) {
  const { services } = useApi();
  const isStaff = user.role === 'STAFF';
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
    state.status === 'success' && 'scopes' in state.data
      ? state.data.memberships.filter(
          (membership) => membership.is_active && membership.faculty_active,
        )
      : [];
  const feedback =
    state.status !== 'success' ? (
      <ApiFeedback
        loading={state.status === 'loading'}
        message={state.status === 'error' ? state.message : undefined}
        retry={state.status === 'error' ? retry : undefined}
      />
    ) : null;
  if (!isStaff && asField) {
    const profile = state.status === 'success' && !('scopes' in state.data) ? state.data : null;
    return (
      <>
        <div>
          <dt>Khoa</dt>
          <dd>{feedback ?? profile?.faculty_name ?? 'Chưa cập nhật'}</dd>
        </div>
        <div>
          <dt>Ngành</dt>
          <dd>
            {profile?.major_name ?? 'Chưa cập nhật'}
            {profile && !profile.is_complete && (
              <p role="status">
                Hồ sơ khoa/ngành chưa đầy đủ hoặc đã ngừng hoạt động. Liên hệ quản trị viên trước
                khi đặt lịch mới.
              </p>
            )}
          </dd>
        </div>
      </>
    );
  }
  if (isStaff && asField) {
    return (
      <div>
        <dt>Khoa</dt>
        <dd>
          {feedback ??
            (memberships.map((membership) => membership.faculty_name).join(', ') ||
              'Chưa có khoa được phân công.')}
        </dd>
      </div>
    );
  }
  return (
    <section
      className={styles.card}
      aria-label={isStaff ? 'Khoa được phân công' : 'Phân công khoa và chuyên môn'}
    >
      <h2>{isStaff ? 'Khoa' : 'Khoa và chuyên môn'}</h2>
      {!isStaff && <p>Liên hệ quản trị viên để chỉnh sửa.</p>}
      {state.status !== 'success' ? (
        feedback
      ) : 'scopes' in state.data ? (
        <>
          {memberships.length ? (
            <ul>
              {memberships.map((membership) => (
                <li key={membership.faculty_id}>{membership.faculty_name}</li>
              ))}
            </ul>
          ) : (
            <p>Chưa có khoa được phân công.</p>
          )}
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
