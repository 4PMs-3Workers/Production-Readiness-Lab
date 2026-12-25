import { SESSION_ROLES } from '../api/contracts';

export type Decode<T> = (raw: unknown) => T;
export function requireData(test: unknown): asserts test {
  if (!test) throw new Error('Invalid admin response');
}
function shape<S extends Record<string, Decode<unknown>>>(fields: S) {
  return (input: unknown) => {
    requireData(input && typeof input === 'object' && !Array.isArray(input));
    const raw = input as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(fields).map(([key, parse]) => [key, parse(raw[key])]),
    ) as { [K in keyof S]: ReturnType<S[K]> };
  };
}
function list<T>(parse: Decode<T>) {
  return (v: unknown) => {
    requireData(Array.isArray(v));
    return v.map(parse);
  };
}
function optional<T>(parse: Decode<T>) {
  return (v: unknown) => (v === null ? null : parse(v));
}
function string(v: unknown) {
  requireData(typeof v === 'string' && v.trim());
  return v;
}
function bool(v: unknown) {
  requireData(typeof v === 'boolean');
  return v;
}
function count(v: unknown) {
  requireData(typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
  return v;
}
function positive(v: unknown) {
  const n = count(v);
  requireData(n > 0);
  return n;
}
function small(v: unknown) {
  const n = positive(v);
  requireData(n <= 32767);
  return n;
}
function weekday(v: unknown) {
  const n = positive(v);
  requireData(n <= 7);
  return n;
}
function choice<T extends string>(set: readonly T[]) {
  return (v: unknown) => {
    requireData(set.includes(v as T));
    return v as T;
  };
}
function stamp(v: unknown) {
  const s = string(v);
  requireData(
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s) &&
      Number.isFinite(Date.parse(s)),
  );
  return s;
}
export const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
function time(v: unknown) {
  const s = string(v);
  requireData(validTime.test(s));
  return s;
}
const named = { id: string, name: string, is_active: bool };
export const account = shape({
  ...named,
  email: string,
  role: choice(SESSION_ROLES),
  student_code: optional(string),
  faculty: optional(string),
  major: optional(string),
  gender: optional(choice(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'] as const)),
  updated_at: stamp,
  deleted_at: optional(stamp),
});
export const purpose = shape({
  ...named,
  code: string,
  duration_minutes: small,
  requires_free_text: bool,
  updated_at: stamp,
});
export const policy = shape({
  updated_at: stamp,
  timezone: string,
  start_step_minutes: small,
  booking_horizon_days: small,
  max_active_appointments: small,
  windows: list(shape({ weekday, opens_at: time, closes_at: time })),
});
export const catalog = shape({ ...named, code: string, faculty_id: optional(string) });
export const receipt = shape({ revision: count });
const profile = { revision: count, user_id: string };
export const student = shape({
  ...profile,
  faculty_id: optional(string),
  major_id: optional(string),
  is_complete: bool,
});
const membership = { faculty_id: string, is_active: bool, faculty_name: string };
export const staff = shape({
  ...profile,
  memberships: list(shape({ ...membership, faculty_active: bool })),
  scopes: list(
    shape({
      ...membership,
      major_id: string,
      major_name: string,
      purpose_id: string,
      purpose_name: string,
      is_accepting: bool,
      catalog_active: bool,
    }),
  ),
});
export function page<T>(parse: Decode<T>, number: number, size: number) {
  return (raw: unknown) => {
    const data = shape({ items: list(parse), page: positive, page_size: positive, total: count })(
      raw,
    );
    requireData(
      data.page === number &&
        data.page_size === size &&
        data.items.length === Math.min(size, Math.max(0, data.total - (number - 1) * size)),
    );
    return data;
  };
}
export type Account = ReturnType<typeof account>;
export type Purpose = ReturnType<typeof purpose>;
export type Policy = ReturnType<typeof policy>;
export type Catalog = ReturnType<typeof catalog>;
export type Staff = ReturnType<typeof staff>;
export type Student = ReturnType<typeof student>;
