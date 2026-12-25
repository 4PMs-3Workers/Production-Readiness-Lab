import { type Scope, type Session, StudentApi } from '../../../src/mobile/features/student/api';
import {
  BookingRecovery,
  type ProtectedBookings,
} from '../../../src/mobile/features/student/recovery';
export const userId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
export const id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
export const pid = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
export const scope: Scope = {
  userId,
  role: 'STUDENT',
  environment: 'https://example.invalid',
  generation: 'g',
  epoch: 1,
};
export const slot = {
  starts_at: '2026-12-24T23:15:34.123456Z',
  ends_at: '2026-12-24T23:45:34.123456Z',
};
export const body = {
  purpose_id: id,
  staff_id: pid,
  starts_at: slot.starts_at,
  description: '  A  ',
};
export const context = {
  business_date: '2026-12-24',
  min_booking_date: '2026-12-25',
  max_booking_date: '2026-12-28',
  service_weekdays: [1, 5],
  timezone: 'Asia/Ho_Chi_Minh',
  configuration_revision: '2026-12-01T10:00:00.000001Z',
};
export const receipt = { id, status: 'UPCOMING', created_at: context.configuration_revision };
export const purpose = {
  id,
  name: 'Học tập',
  code: 'STUDY',
  duration_minutes: 30,
  requires_free_text: true,
};
export const staff = {
  id: pid,
  name: 'Tư vấn viên',
  major_id: id,
  faculty_id: pid,
  faculty_name: 'Khoa A',
  major_name: 'Ngành B',
};
export const routing = { ...staff, user_id: userId, is_complete: true, revision: 1 };
export const preview = {
  date: context.min_booking_date,
  timezone: context.timezone,
  configuration_revision: context.configuration_revision,
  slots: [slot],
};
export const appointment = {
  ...receipt,
  ...slot,
  ...body,
  purpose_code: 'OTHER',
  purpose_name: 'Khác',
  staff_name: staff.name,
  duration_minutes: 30,
  location: 'B204',
  cancelled_at: null,
  cancel_reason: null,
  status: 'CHANGE_PENDING',
};
export const page = (...items: unknown[]) => ({
  items,
  page: 1,
  page_size: 20,
  total: items.length,
});
export const proposal = {
  id: pid,
  appointment_id: id,
  created_by: pid,
  created_version: null,
  proposed_starts_at: slot.starts_at,
  proposed_ends_at: slot.ends_at,
  proposed_location: null,
  status: 'PENDING',
  created_at: receipt.created_at,
  expires_at: slot.starts_at,
  resolved_at: null,
  resolved_by: null,
};
export const history = {
  ...page({ ...proposal, id, status: 'SUPERSEDED' }, proposal),
  context: {
    appointment_id: id,
    appointment_status: 'CHANGE_PENDING',
    proposal_version: 2,
    pending_proposal_id: pid,
  },
};
export const ok = (data: unknown) => ({ status: 200, data });
export function mockSession(values: Partial<Session> = {}): Session {
  return {
    scope,
    current: () => true,
    read: async () => ok(null),
    verifiedPost: async (_url, _body, dispatch) => {
      dispatch();
      return ok(receipt);
    },
    ...values,
  };
}
export function vault() {
  const records = new Map<string, unknown>();
  const newKey = jest.fn(() => 'immutable-key');
  const store: ProtectedBookings = {
    newKey,
    async exclusive(owner, work) {
      const key = JSON.stringify(owner);
      return work({
        read: async () => records.get(key) ?? null,
        replace: async (value) => {
          records.set(key, value === null ? null : JSON.parse(JSON.stringify(value)));
        },
      });
    },
  };
  return {
    records,
    newKey,
    store,
    connect: (session: Session) => new BookingRecovery(new StudentApi(session), store),
  };
}
