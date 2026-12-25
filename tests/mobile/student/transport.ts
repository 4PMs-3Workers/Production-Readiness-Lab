import { uuid } from 'expo';
import type { MobileTransport } from '../../../src/mobile/lib/api/client';

// Offline Expo preview. No requests leave the device.
export function previewTransport(withAppointment = false): MobileTransport {
  const user = {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    name: 'Nguyễn An Nhiên',
    email: 'nhien.nguyen@demo.example.invalid',
    role: 'STUDENT',
    session_generation: 'preview',
  };
  // Offline copy of the API demo catalog and SCI/CS assignments for DEMO-SV-001.
  const faculty = {
    major_id: '11111111-1111-4111-8111-111111111111',
    faculty_id: '22222222-2222-4222-8222-222222222222',
    faculty_name: 'Khoa Toán - Cơ - Tin học',
    major_name: 'Khoa học máy tính',
  };
  const advisor = (id: string, name: string) => ({ ...faculty, id, name });
  const ha = advisor('cccccccc-cccc-cccc-cccc-cccccccccccc', 'Lê Thu Hà');
  const lan = advisor('33333333-3333-4333-8333-333333333333', 'Võ Ngọc Lan');
  const nam = advisor('44444444-4444-4444-8444-444444444444', 'Đặng Hoàng Nam');
  const ngoc = advisor('55555555-5555-4555-8555-555555555555', 'Hồ Bích Ngọc');
  const catalog = [
    {
      id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      code: 'CAREER_INTERNSHIP',
      name: 'Định hướng nghề nghiệp và thực tập',
      duration_minutes: 45,
      advisors: [ha],
    },
    {
      id: '66666666-6666-4666-8666-666666666666',
      code: 'THESIS_RESEARCH',
      name: 'Khóa luận và phương pháp nghiên cứu',
      duration_minutes: 60,
      advisors: [lan],
    },
    {
      id: '77777777-7777-4777-8777-777777777777',
      code: 'ACADEMIC_ADVISOR',
      name: 'Kế hoạch học tập và tiến độ tốt nghiệp',
      duration_minutes: 30,
      advisors: [nam],
    },
    {
      id: '88888888-8888-4888-8888-888888888888',
      code: 'GENERAL_ADVICE',
      name: 'Hỗ trợ đời sống và kỹ năng học đại học',
      duration_minutes: 30,
      advisors: [ha, ngoc],
    },
  ];
  const purposes = catalog.map(({ id, code, name, duration_minutes }) => ({
    id,
    code,
    name,
    duration_minutes,
    requires_free_text: false,
  }));
  const endTime = (start: string, minutes: number) =>
    new Date(Date.parse(start) + minutes * 60000).toISOString();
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
  if (withAppointment) {
    const purpose = catalog[2]!;
    const staff = nam;
    const id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
    rows.set(id, {
      id,
      staff_id: staff.id,
      staff_name: staff.name,
      purpose_id: purpose.id,
      purpose_code: purpose.code,
      purpose_name: purpose.name,
      duration_minutes: purpose.duration_minutes,
      location: 'B204',
      status: 'UPCOMING',
      created_at: revision,
      starts_at: day(1) + 'T01:00:00Z',
      ends_at: day(1) + 'T01:30:00Z',
      description: null,
      cancel_reason: null,
      cancelled_at: null,
    });
  }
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
          student_code: 'DEMO-SV-001',
          faculty: faculty.faculty_name,
          major: faculty.major_name,
          gender: 'FEMALE',
        });
      if (path === '/students/me/routing')
        return reply({ ...faculty, user_id: user.id, is_complete: true, revision: 1 });
      if (path === '/booking-context') return reply(context);
      if (path === '/purposes') return reply(page(purposes));
      const selected = catalog.find((p) => p.id === url.searchParams.get('purpose_id'));
      if (path === '/staff') return reply(page(selected?.advisors ?? []));
      if (path === '/notifications' || (path === '/support-requests' && init.method === 'GET'))
        return reply({ ...page([]), unread_count: 0, next_cursor: null });
      if (path === '/availability') {
        if (!selected?.advisors.some((person) => person.id === url.searchParams.get('staff_id')))
          return reply({ error: { code: 'STAFF_NOT_ELIGIBLE' } }, 409);
        const date = url.searchParams.get('date');
        return reply({
          ...context,
          date,
          slots: ['02', '03', '07'].map((h) => ({
            starts_at: date + 'T' + h + ':00:00Z',
            ends_at: endTime(date + 'T' + h + ':00:00Z', selected.duration_minutes),
          })),
        });
      }
      if (path === '/appointments') {
        if (init.method === 'POST') {
          const key = new Headers(init.headers).get('Idempotency-Key')!;
          if (receipts.has(key)) return reply(receipts.get(key));
          const body = JSON.parse(String(init.body));
          const purpose = catalog.find((item) => item.id === body.purpose_id);
          const staff = purpose?.advisors.find((person) => person.id === body.staff_id);
          if (!purpose || !staff) return reply({ error: { code: 'STAFF_NOT_ELIGIBLE' } }, 409);
          const receipt = {
            id: uuid.v4(),
            created_at: new Date().toISOString(),
            status: 'UPCOMING',
          };
          rows.set(receipt.id, {
            ...body,
            ...receipt,
            ends_at: endTime(body.starts_at, purpose.duration_minutes),
            staff_name: staff.name,
            purpose_name: purpose.name,
            purpose_code: purpose.code,
            duration_minutes: purpose.duration_minutes,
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
