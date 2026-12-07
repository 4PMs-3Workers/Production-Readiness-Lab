import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { isMockMode } from '@/lib/application-mode';
import { adminSections, type AdminSection } from '@/features/admin/admin-routes';

import { PortalAccount, PortalProfile } from './portal-account';
import { PortalNavigation } from './portal-navigation';
import styles from './portal-shell.module.css';

export function PortalShell({
  children,
  section = 'booking',
  audience = 'student',
}: {
  children: ReactNode;
  section?:
    | 'home'
    | 'booking'
    | 'history'
    | 'profile'
    | 'appointments'
    | 'preferences'
    | 'unavailability'
    | 'notifications'
    | AdminSection;
  audience?: 'student' | 'staff' | 'admin';
}) {
  const portalHome =
    audience === 'admin'
      ? '/admin/accounts'
      : audience === 'staff'
        ? '/staff/appointments'
        : '/home';
  const portalTitle =
    audience === 'admin'
      ? 'CỔNG QUẢN TRỊ'
      : audience === 'staff'
        ? 'CỔNG NHÂN VIÊN'
        : 'CỔNG THÔNG TIN SINH VIÊN';
  const staffSections = {
    profile: 'Hồ sơ cá nhân',
    appointments: 'Lịch được giao',
    preferences: 'Nhu cầu tiếp nhận',
    unavailability: 'Thời gian không nhận',
    notifications: 'Thông báo',
  } as const;
  const staffActive =
    section === 'profile' ||
    section === 'appointments' ||
    section === 'preferences' ||
    section === 'unavailability' ||
    section === 'notifications';
  const sectionTitle =
    audience === 'admin'
      ? adminSections[section in adminSections ? (section as AdminSection) : 'accounts'].title
      : audience === 'staff' && staffActive
        ? staffSections[section]
        : section === 'home'
          ? 'Không gian sinh viên'
          : section === 'history'
            ? 'Lịch đã đặt'
            : section === 'profile'
              ? 'Thông tin sinh viên'
              : section === 'notifications'
                ? 'Thông báo'
                : 'Đặt lịch tư vấn';
  return (
    <div className={styles.portal}>
      <a className="skip-link" href="#main-content">
        Đến nội dung chính
      </a>
      <header className={styles.header}>
        <Link
          href={portalHome}
          aria-label={
            audience === 'admin'
              ? 'HUS — Cổng quản trị — Trang chủ'
              : audience === 'staff'
                ? 'HUS — Cổng tư vấn — Trang nhân viên'
                : 'HUS — Cổng tư vấn sinh viên — Trang chủ'
          }
        >
          <Image
            src="/branding/hus-logo.png"
            alt="HUS — Trường Đại học Khoa học Tự nhiên, Đại học Quốc gia Hà Nội"
            width={661}
            height={99}
            sizes="(max-width: 600px) 275px, 330px"
            preload
            className={styles.logo}
          />
        </Link>
        <div className={styles.headerTitle}>
          <strong>{portalTitle}</strong>
          <span>Dịch vụ tư vấn và hỗ trợ sinh viên</span>
        </div>
        <PortalAccount />
      </header>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarHeading}>
          {audience === 'admin'
            ? 'KHÔNG GIAN QUẢN TRỊ'
            : audience === 'staff'
              ? 'KHÔNG GIAN NHÂN VIÊN'
              : 'KHÔNG GIAN SINH VIÊN'}
        </div>
        <PortalNavigation
          title={sectionTitle}
          label={
            audience === 'admin'
              ? 'Điều hướng quản trị'
              : audience === 'staff'
                ? 'Điều hướng nhân viên'
                : 'Điều hướng chính'
          }
        >
          {audience === 'admin' ? (
            <>
              {Object.entries(adminSections).map(([key, item]) => (
                <Link
                  key={key}
                  href={item.path}
                  className={`${styles.navLink} ${section === key ? styles.activeLink : ''}`}
                  aria-current={section === key ? 'page' : undefined}
                >
                  {item.title}
                </Link>
              ))}
            </>
          ) : audience === 'staff' ? (
            <>
              <Link
                className={`${styles.navLink} ${section === 'profile' ? styles.activeLink : ''}`}
                href="/staff/profile"
                aria-current={section === 'profile' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  ♙
                </span>
                Hồ sơ cá nhân
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
              <Link
                className={`${styles.navLink} ${section === 'appointments' ? styles.activeLink : ''}`}
                href="/staff/appointments"
                aria-current={section === 'appointments' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  ☷
                </span>
                Lịch được giao
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
              <Link
                className={`${styles.navLink} ${section === 'notifications' ? styles.activeLink : ''}`}
                href="/staff/notifications"
                aria-current={section === 'notifications' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  ♧
                </span>
                Thông báo
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
              <Link
                className={`${styles.navLink} ${section === 'preferences' ? styles.activeLink : ''}`}
                href="/staff/preferences"
                aria-current={section === 'preferences' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  ◎
                </span>
                Nhu cầu tiếp nhận
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
              <Link
                className={`${styles.navLink} ${section === 'unavailability' ? styles.activeLink : ''}`}
                href="/staff/unavailability"
                aria-current={section === 'unavailability' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  ◷
                </span>
                Thời gian không nhận
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
            </>
          ) : (
            <>
              <Link
                className={`${styles.navLink} ${section === 'profile' ? styles.activeLink : ''}`}
                href="/profile"
                aria-current={section === 'profile' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                  >
                    <circle cx="12" cy="8" r="3.5" />
                    <path d="M5 21v-2a7 7 0 0 1 14 0v2" />
                  </svg>
                </span>
                Thông tin sinh viên
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
              <Link
                className={`${styles.navLink} ${section === 'booking' ? styles.activeLink : ''}`}
                href="/booking"
                aria-current={section === 'booking' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  ▦
                </span>
                Đặt lịch tư vấn
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
              <Link
                className={`${styles.navLink} ${section === 'history' ? styles.activeLink : ''}`}
                href="/appointments"
                aria-current={section === 'history' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  ☷
                </span>
                Lịch đã đặt
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
              <Link
                className={`${styles.navLink} ${section === 'notifications' ? styles.activeLink : ''}`}
                href="/notifications"
                aria-current={section === 'notifications' ? 'page' : undefined}
              >
                <span className={styles.calendarIcon} aria-hidden="true">
                  ♧
                </span>
                Thông báo
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </Link>
            </>
          )}
        </PortalNavigation>
        <div className={styles.sidebarNote}>
          <span className={styles.noteIcon} aria-hidden="true">
            i
          </span>
          <strong>
            {audience === 'admin'
              ? section === 'accounts'
                ? 'Quản lý tài khoản nội bộ'
                : 'Khả dụng cho lịch mới'
              : audience === 'staff'
                ? 'Hỗ trợ sinh viên hiệu quả'
                : 'Luôn có người đồng hành'}
          </strong>
          <p>
            {audience === 'admin'
              ? section === 'accounts'
                ? 'Thay đổi quyền, trạng thái và mật khẩu kết thúc các phiên đăng nhập của tài khoản được cập nhật.'
                : 'Lịch đã xác nhận giữ nguyên thời điểm và thời lượng đã lưu.'
              : audience === 'staff'
                ? 'Thông tin lịch và trạng thái tiếp nhận được cập nhật từ hệ thống.'
                : 'Chọn một cuộc hẹn để trao đổi về học tập, nghiên cứu và định hướng của bạn.'}
          </p>
        </div>
        {audience === 'student' && <PortalProfile />}
      </aside>
      <div className={styles.workspace}>
        <div className={styles.breadcrumb}>
          <Link href={portalHome}>
            {audience === 'admin'
              ? 'Không gian quản trị'
              : audience === 'staff'
                ? 'Không gian nhân viên'
                : 'Trang chủ'}
          </Link>{' '}
          <span aria-hidden="true">/</span> <strong>{sectionTitle}</strong>
        </div>
        <main id="main-content" tabIndex={-1} className={styles.main}>
          {children}
        </main>
        <footer className={styles.footer}>
          <span>
            HUS ·{' '}
            {audience === 'admin'
              ? 'Cổng quản trị'
              : audience === 'staff'
                ? 'Cổng nhân viên'
                : 'Cổng tư vấn sinh viên'}
          </span>
          <span>Production Readiness Lab{isMockMode() ? ' · Bản demo' : ''}</span>
        </footer>
      </div>
    </div>
  );
}
