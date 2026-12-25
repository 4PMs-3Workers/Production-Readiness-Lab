import type { StudentProfile } from '@/types/api';
import type { ReactNode } from 'react';
import styles from './profile.module.css';

const genderLabels = {
  MALE: 'Nam',
  FEMALE: 'Nữ',
  OTHER: 'Khác',
  UNDISCLOSED: 'Không cung cấp',
};

export function StudentProfileCard({
  student,
  academicFields,
}: {
  student: StudentProfile;
  academicFields?: ReactNode;
}) {
  const fields = [
    ['Họ và tên', student.displayName],
    ['Mã sinh viên', student.studentCode],
    ['Email', student.email],
    ['Giới tính', student.gender ? genderLabels[student.gender] : null],
  ];
  return (
    <div className={styles.profilePage}>
      <header className={styles.heading}>
        <h1>Thông tin sinh viên</h1>
      </header>
      <section className={styles.card} aria-label="Thông tin cá nhân và học tập">
        <div className={styles.identity}>
          <span className={styles.avatar} aria-hidden="true">
            SV
          </span>
          <div>
            <h2>{student.displayName}</h2>
            <p>{student.studentCode?.trim() || 'Chưa cập nhật mã sinh viên'}</p>
          </div>
        </div>
        <dl className={styles.fields}>
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value?.trim() || 'Chưa cập nhật'}</dd>
            </div>
          ))}
          {academicFields ?? (
            <>
              <div>
                <dt>Khoa</dt>
                <dd>{student.faculty?.trim() || 'Chưa cập nhật'}</dd>
              </div>
              <div>
                <dt>Ngành</dt>
                <dd>{student.major?.trim() || 'Chưa cập nhật'}</dd>
              </div>
            </>
          )}
          <div>
            <dt>Vai trò</dt>
            <dd>Sinh viên</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
