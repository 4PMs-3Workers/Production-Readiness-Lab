export const adminSections = {
  support: { path: '/admin/support-requests', title: 'Tiếp nhận đề nghị' },
  inbox: { path: '/admin/notifications', title: 'Thông báo' },
  accounts: { path: '/admin/accounts', title: 'Quản lý tài khoản' },
  rooms: { path: '/admin/rooms', title: 'Phòng tư vấn' },
  purposes: { path: '/admin/purposes', title: 'Danh mục tư vấn' },
  'service-hours': { path: '/admin/service-hours', title: 'Giờ phục vụ' },
  'booking-settings': { path: '/admin/booking-settings', title: 'Quy định đặt lịch' },
  routing: { path: '/admin/routing', title: 'Khoa và phân công tư vấn' },
} as const;
export type AdminSection = keyof typeof adminSections;
export function adminSectionFor(path: string): AdminSection {
  if (path.startsWith('/admin/support-requests/')) return 'support';
  return (
    (Object.keys(adminSections) as AdminSection[]).find(
      (section) => adminSections[section].path === path,
    ) ?? 'accounts'
  );
}
