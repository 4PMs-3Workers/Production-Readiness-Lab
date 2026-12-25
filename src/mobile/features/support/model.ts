import { MobileApiError, userMessageFor } from '../../lib/api/errors';
export const states = {
  AWAITING_CLASSIFICATION: 'Chờ phân loại',
  AWAITING_INFORMATION: 'Chờ bổ sung',
  CLASSIFIED: 'Đã phân loại',
  BOOKED: 'Đã đặt lịch',
  CLOSED: 'Đã đóng',
};
export type State = keyof typeof states;
export type Choice = { id: string; name: string };
export type Catalog = Choice & { code: string; is_active: boolean; faculty_id?: string };
export type Page<T> = { items: T[]; next_cursor: string | null };
export type Summary = {
  id: string;
  title: string;
  version: number;
  state: State;
  faculty_name: string;
  major_name: string;
  needs_review: boolean;
};
export type Decision = {
  version: number;
  action: string;
  state: State;
  message: string | null;
  created_at: string;
  actor_id?: string;
};
export type Detail = Summary & {
  description: string;
  history: Decision[];
  owner_name?: string;
  current_profile?: { faculty_name: string; major_name: string } | null;
  question?: string;
  guidance?: string;
  close_reason?: string;
  staff_name?: string;
  staff_id?: string;
  purpose_id?: string;
  purpose_name?: string;
  appointment_id?: string;
};
export type StaffSummary = { id: string; state: 'CLASSIFIED' | 'BOOKED'; purpose_id: string };
export type Context = {
  business_date: string;
  timezone: string;
  min_booking_date: string;
  max_booking_date: string;
  service_weekdays: number[];
  configuration_revision: string;
};
type Slots = {
  date: string;
  timezone: string;
  configuration_revision: string;
  duration_minutes: number;
  requires_free_text: boolean;
  slots: { starts_at: string; ends_at: string }[];
};
export const transitions = {
  submit: 'AWAITING_CLASSIFICATION',
  'request-information': 'AWAITING_INFORMATION',
  resubmit: 'AWAITING_CLASSIFICATION',
  withdraw: 'CLOSED',
  classify: 'CLASSIFIED',
  close: 'CLOSED',
  book: 'BOOKED',
} as const;
export type Action = keyof typeof transitions;
export type Command = { action: Action; body: Record<string, string | number> };
export type Receipt = {
  id: string;
  version: number;
  state: State;
  appointment?: { id: string; status: 'UPCOMING'; created_at: string };
};
export function check(ok: unknown): asserts ok {
  if (!ok) throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
}
export const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);
export const version = (v: number) => Number.isSafeInteger(v) && v > 0;
export function clean(raw: string, max: number) {
  const value = raw.trim().normalize('NFC');
  return value &&
    Array.from(value).length <= max &&
    !/[\p{Cc}\p{Cs}]/u.test(max === 120 ? value : value.replace(/\n/g, ''))
    ? value
    : '';
}
function day(d: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d
  );
}
export function instant(v: string) {
  return (
    typeof v === 'string' &&
    day(v.slice(0, 10)) &&
    /^T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v.slice(10)) &&
    Number.isFinite(Date.parse(v))
  );
}
export function formatTime(at: string, timezone: string) {
  check(instant(at) && !!timezone);
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(at));
}
export function context(raw: unknown) {
  const c = raw as Context;
  check(
    c &&
      typeof c.timezone === 'string' &&
      c.timezone &&
      day(c.business_date) &&
      day(c.min_booking_date) &&
      day(c.max_booking_date) &&
      Date.parse(c.min_booking_date) - Date.parse(c.business_date) === 86400000 &&
      c.min_booking_date <= c.max_booking_date &&
      instant(c.configuration_revision) &&
      Array.isArray(c.service_weekdays) &&
      c.service_weekdays.every(
        (d, i, days) => version(d) && d <= 7 && (i === 0 || days[i - 1] < d),
      ),
  );
  formatTime(c.configuration_revision, c.timezone);
  return c;
}
export function slots(raw: unknown, date: string, c: Context) {
  const s = raw as Slots;
  check(
    s &&
      day(date) &&
      s.date === date &&
      date >= c.min_booking_date &&
      date <= c.max_booking_date &&
      c.service_weekdays.includes(new Date(date).getUTCDay() || 7) &&
      s.timezone === c.timezone &&
      s.configuration_revision === c.configuration_revision &&
      instant(s.configuration_revision) &&
      version(s.duration_minutes) &&
      s.duration_minutes <= 32767 &&
      typeof s.requires_free_text === 'boolean' &&
      Array.isArray(s.slots),
  );
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: c.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const seen = new Set<number>();
  for (const item of s.slots) {
    check(item && instant(item.starts_at) && instant(item.ends_at));
    const start = Date.parse(item.starts_at);
    const parts = fmt.formatToParts(new Date(start));
    check(
      !seen.has(start) &&
        Date.parse(item.ends_at) - start === 60000 * s.duration_minutes &&
        ['year', 'month', 'day'].map((k) => parts.find((p) => p.type === k)?.value).join('-') ===
          date,
    );
    seen.add(start);
  }
  return s;
}
export function receipt(raw: unknown, id: string, cmd: Command) {
  const r = raw as Receipt;
  check(
    r &&
      validId(r.id) &&
      (!id || id === r.id) &&
      version(r.version) &&
      r.version === (id ? Number(cmd.body.expected_version) + 1 : 1) &&
      r.state === transitions[cmd.action],
  );
  check(
    cmd.action === 'book'
      ? r.appointment &&
          validId(r.appointment.id) &&
          r.appointment.status === 'UPCOMING' &&
          instant(r.appointment.created_at)
      : !r.appointment,
  );
  return r;
}
export function summary(raw: unknown, id: string): StaffSummary {
  const s = raw as StaffSummary;
  check(
    s &&
      s.id === id &&
      validId(s.purpose_id) &&
      (s.state === 'CLASSIFIED' || s.state === 'BOOKED') &&
      Object.keys(s).length === 3,
  );
  return s;
}
export function page<T extends { id: string }>(raw: unknown) {
  const p = raw as Page<T>;
  check(
    p &&
      Array.isArray(p.items) &&
      p.items.every((i) => i && validId(i.id)) &&
      (p.next_cursor === null || (typeof p.next_cursor === 'string' && p.next_cursor.length > 0)),
  );
  return p;
}
export function history(raw: unknown, before: number) {
  const rows = raw as Decision[];
  check(
    Array.isArray(rows) &&
      rows.every(
        (r, i) =>
          version(r.version) && r.version === before - i - 1 && Object.hasOwn(states, r.state),
      ),
  );
  return rows;
}
const errors: Record<string, string> = {
  STALE_VERSION: 'Đề nghị đã thay đổi. Hãy xem lại quyết định mới.',
  INVALID_STATE: 'Trạng thái đã thay đổi.',
  STAFF_NOT_ELIGIBLE: 'Phân công không còn hợp lệ. Cần quản trị viên xem lại.',
  STUDENT_ROUTING_PROFILE_REQUIRED: 'Cần quản trị viên kiểm tra khoa và ngành.',
  BOOKING_QUOTA_EXCEEDED: 'Bạn đã đạt giới hạn lịch hẹn đang hoạt động.',
  BOOKING_CONFLICT: 'Giờ đã chọn không còn khả dụng.',
  IDEMPOTENCY_CONFLICT:
    'Yêu cầu này không khớp với lần gửi trước. Hãy kiểm tra kết quả trước khi tiếp tục.',
  INVALID_RESPONSE: 'Dữ liệu không hợp lệ hoặc cấu hình đã đổi. Hãy tải lại.',
  COMMIT_UNKNOWN: 'Chưa xác định được kết quả lưu.',
};
export function message(e: unknown) {
  if (!(e instanceof MobileApiError)) return 'Không thể tải dữ liệu. Vui lòng thử lại.';
  const status: Record<number, string> = {
    401: 'Phiên đã hết hạn.',
    403: 'Không có quyền thực hiện.',
    404: 'Không thể mở liên kết này.',
    409: 'Dữ liệu đã thay đổi. Hãy kiểm tra lại.',
    422: 'Kiểm tra nội dung, độ dài và giờ đã chọn.',
    429: 'Quá nhiều yêu cầu. Vui lòng chờ.',
    503: 'Dịch vụ tạm gián đoạn.',
  };
  return (
    (errors[e.code] ??
      status[e.status ?? 0] ??
      userMessageFor(new MobileApiError(e.code, e.status, undefined, undefined, e.outcome))) +
    (e.retryAfterSeconds ? ' Thử lại sau ' + e.retryAfterSeconds + ' giây.' : '')
  );
}
