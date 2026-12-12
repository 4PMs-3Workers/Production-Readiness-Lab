'use client';

import { ManagedRouting } from '@/features/profile/managed-routing';
import { useApi } from '@/features/api/api-provider';
import styles from '../profile/profile.module.css';

export function StaffProfile() {
  const { session } = useApi();
  if (session.status !== 'authenticated' || session.verifying || session.user.role !== 'STAFF')
    return null;

  const fields = [
    ['Họ và tên', session.user.displayName],
    ['Email', session.user.email],
    ['Vai trò', 'Nhân viên'],
  ];
  return (
    <div className={styles.profilePage}>
      <header className={styles.heading}>
        <p>HỒ SƠ CỦA BẠN</p>
        <h1>Hồ sơ cá nhân</h1>
        <span>Thông tin tài khoản hiện tại. Việc cập nhật do quản trị viên thực hiện.</span>
      </header>
      <section className={styles.card} aria-label="Thông tin tài khoản nhân viên">
        <dl className={styles.fields}>
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <ManagedRouting user={session.user} />
    </div>
  );
}
