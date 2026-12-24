import { uuid } from 'expo';
import type { MobileTransport } from './api/client';

// Offline Expo preview. No requests leave the device.
export function previewTransport(): MobileTransport {
  const user = {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    name: 'Sinh viên mẫu',
    email: 'demo@example.invalid',
    role: 'STUDENT',
    session_generation: 'preview',
  };
  const purpose = {
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    name: 'Học tập',
    code: 'STUDY',
    duration_minutes: 30,
    requires_free_text: false,
  };
  const staff = {
    id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    name: 'Nguyễn Minh Anh',
    major_id: purpose.id,
    faculty_id: user.id,
    faculty_name: 'Công nghệ thông tin',
    major_name: 'Kỹ thuật phần mềm',
  };
  const day = (n: number) =>
    new Date(Date.now() + 7 * 3600000 + n * 86400000).toISOString().slice(0, 10);
  const revision = '2026-01-01T00:00:00.000001Z';
  const context = {
    business_date: day(0),
    min_booking_date: day(1),
    max_booking_date: day(7),
    service_weekdays: [1, 2, 3, 4, 5, 6, 7],
    timezone: 'Asia/Ho_Chi_Minh',
    configuration_revision: revision,
  };
  const page = (items: unknown[]) => ({ items, page: 1, page_size: 20, total: items.length });
  const rows = new Map<string, Record<string, unknown>>();
  const receipts = new Map<string, object>();
  const reply = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  let signedIn = true;
  return {
    async request(input, init) {
      const url = new URL(String(input));
      const path = url.pathname.slice('/api/v1'.length);
      if (path === '/auth/login') signedIn = true;
      if (!signedIn) return reply({ error: { code: 'INVALID_SESSION' } }, 401);
      if (path === '/auth/logout') {
        signedIn = false;
        return new Response(null, { status: 204 });
      }
      if (path === '/auth/me' || path === '/auth/login') return reply(user);
      if (path === '/auth/csrf')
        return reply({
          csrf_token: 'preview',
          user_id: user.id,
          session_generation: user.session_generation,
        });
      if (path === '/students/me')
        return reply({
          ...user,
          student_code: 'SV0001',
          faculty: staff.faculty_name,
          major: staff.major_name,
          gender: null,
        });
      if (path === '/students/me/routing')
        return reply({ ...staff, user_id: user.id, is_complete: true, revision: 1 });
      if (path === '/booking-context') return reply(context);
      if (path === '/purposes') return reply(page([purpose]));
      if (path === '/staff') return reply(page([staff]));
      if (path === '/notifications' || (path === '/support-requests' && init.method === 'GET'))
        return reply({ ...page([]), unread_count: 0, next_cursor: null });
      if (path === '/availability') {
        const date = url.searchParams.get('date');
        return reply({
          ...context,
          date,
          slots: ['02', '03', '07'].map((h) => ({
            starts_at: date + 'T' + h + ':00:00Z',
            ends_at: date + 'T' + h + ':30:00Z',
          })),
        });
      }
      if (path === '/appointments') {
        if (init.method === 'POST') {
          const key = new Headers(init.headers).get('Idempotency-Key')!;
          if (receipts.has(key)) return reply(receipts.get(key));
          const body = JSON.parse(String(init.body));
          const receipt = {
            id: uuid.v4(),
            created_at: new Date().toISOString(),
            status: 'UPCOMING',
          };
          rows.set(receipt.id, {
            ...body,
            ...receipt,
            ends_at: new Date(Date.parse(body.starts_at) + 1800000).toISOString(),
            staff_name: staff.name,
            purpose_name: purpose.name,
            purpose_code: purpose.code,
            duration_minutes: 30,
            location: 'B204',
            cancel_reason: null,
            cancelled_at: null,
          });
          receipts.set(key, receipt);
          return reply(receipt, 201);
        }
        const status = url.searchParams.get('status');
        return reply(page([...rows.values()].filter((r) => !status || r.status === status)));
      }
      const id = path.split('/')[2] ?? '';
      const row = rows.get(id);
      if (row) {
        if (path.endsWith('/change-proposals'))
          return reply({
            ...page([]),
            context: {
              appointment_id: id,
              appointment_status: row.status,
              proposal_version: 0,
              pending_proposal_id: null,
            },
          });
        if (path.endsWith('/cancel'))
          Object.assign(row, { status: 'CANCELLED', cancelled_at: new Date().toISOString() });
        return reply(row);
      }
      return reply({ error: { code: 'NOT_FOUND' } }, 404);
    },
  };
}
