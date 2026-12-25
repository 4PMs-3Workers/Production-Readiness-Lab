export function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('INVALID_RESPONSE');
}

type Decoder<T> = (raw: unknown) => T;
export function object<S extends Record<string, Decoder<unknown>>>(shape: S) {
  return (raw: unknown) => {
    check(raw && typeof raw === 'object' && !Array.isArray(raw));
    const entries = Object.entries(shape).map(([key, decode]) => [
      key,
      decode((raw as Record<string, unknown>)[key]),
    ]);
    return Object.fromEntries(entries) as { [K in keyof S]: ReturnType<S[K]> };
  };
}
export const nullable =
  <T>(decode: Decoder<T>) =>
  (v: unknown) =>
    v === null ? null : decode(v);
export const array =
  <T>(decode: Decoder<T>) =>
  (v: unknown) => {
    check(Array.isArray(v));
    return v.map((item) => decode(item));
  };
export const oneOf =
  <T extends string>(...values: T[]) =>
  (v: unknown) => {
    check(typeof v === 'string' && values.some((x) => x === v));
    return v as T;
  };
export function string(v: unknown) {
  check(typeof v === 'string');
  return v;
}
export function uuid(v: unknown) {
  const s = string(v);
  check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s));
  return s;
}
function flag(v: unknown) {
  check(typeof v === 'boolean');
  return v;
}
export function integer(v: unknown) {
  check(typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
  return v;
}
export function positive(v: unknown) {
  const n = integer(v);
  check(n > 0);
  return n;
}
export function date(v: unknown) {
  const s = string(v);
  check(
    /^\d{4}-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s,
  );
  return s;
}
export function instant(v: unknown) {
  const s = string(v);
  check(
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(
      s,
    ) && Number.isFinite(Date.parse(s)),
  );
  date(s.slice(0, 10));
  return s;
}
function revision(v: unknown) {
  const s = instant(v);
  check(s.endsWith('Z'));
  return s;
}
function timezone(v: unknown) {
  const zone = string(v);
  new Intl.DateTimeFormat('en', { timeZone: zone });
  return zone;
}
export const profile = object({
  id: uuid,
  role: oneOf('STUDENT'),
  email: string,
  name: string,
  student_code: nullable(string),
  faculty: nullable(string),
  major: nullable(string),
  gender: nullable(oneOf('MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED')),
});
export const routing = object({
  user_id: uuid,
  revision: integer,
  faculty_id: nullable(uuid),
  faculty_name: nullable(string),
  major_id: nullable(uuid),
  major_name: nullable(string),
  is_complete: flag,
});
export const purpose = object({
  id: uuid,
  code: string,
  name: string,
  duration_minutes: positive,
  requires_free_text: flag,
});
export const staff = object({
  id: uuid,
  name: string,
  faculty_id: uuid,
  faculty_name: string,
  major_id: uuid,
  major_name: string,
});
export const context = object({
  timezone,
  business_date: date,
  min_booking_date: date,
  max_booking_date: date,
  service_weekdays: array(positive),
  configuration_revision: revision,
});
const interval = { starts_at: instant, ends_at: instant };
export const slot = object(interval);
export const availability = object({
  date,
  timezone,
  configuration_revision: revision,
  slots: array(slot),
});
export const body = object({
  purpose_id: uuid,
  staff_id: uuid,
  starts_at: instant,
  description: nullable(string),
});
export const receipt = object({ id: uuid, status: oneOf('UPCOMING'), created_at: instant });
export const cancelled = object({ id: uuid, status: oneOf('CANCELLED'), cancelled_at: instant });
export const status = oneOf('UPCOMING', 'CHANGE_PENDING', 'CANCELLED', 'COMPLETED', 'NO_SHOW');
const appointmentFields = {
  id: uuid,
  purpose_id: uuid,
  purpose_code: string,
  purpose_name: string,
  staff_id: uuid,
  staff_name: string,
  duration_minutes: positive,
  ...interval,
  location: nullable(string),
  status,
  created_at: instant,
};
export const appointment = object(appointmentFields);
export const detail = object({
  ...appointmentFields,
  description: nullable(string),
  cancelled_at: nullable(instant),
  cancel_reason: nullable(string),
});
export const proposal = object({
  id: uuid,
  appointment_id: uuid,
  created_by: uuid,
  created_version: nullable(integer),
  proposed_starts_at: instant,
  proposed_ends_at: instant,
  proposed_location: nullable(string),
  created_at: instant,
  expires_at: instant,
  status: oneOf('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'SUPERSEDED', 'CANCELLED'),
  resolved_at: nullable(instant),
  resolved_by: nullable(uuid),
});
export const resolution = object({
  id: uuid,
  appointment_id: uuid,
  status: oneOf('ACCEPTED', 'DECLINED'),
  resolved_at: instant,
  resolved_by: uuid,
});
export const historyContext = object({
  appointment_id: uuid,
  appointment_status: status,
  proposal_version: integer,
  pending_proposal_id: nullable(uuid),
});
export function page<T>(decode: Decoder<T>, requested: number, raw: unknown) {
  const p = object({ items: array(decode), page: positive, page_size: positive, total: integer })(
    raw,
  );
  check(
    p.page === requested &&
      p.page_size === 20 &&
      p.items.length === Math.max(0, Math.min(p.page_size, p.total - (p.page - 1) * p.page_size)),
  );
  return p;
}
export type Status = ReturnType<typeof status>;
export type Body = ReturnType<typeof body>;
export type Context = ReturnType<typeof context>;
export type Purpose = ReturnType<typeof purpose>;
export type Staff = ReturnType<typeof staff>;
export type Slot = ReturnType<typeof slot>;
export type Appointment = ReturnType<typeof appointment>;
