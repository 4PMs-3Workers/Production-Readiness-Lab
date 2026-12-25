import { check, type Context, type Slot, type Appointment } from './wire';

export function dayAfter(day: string, delta = 1) {
  return new Date(Date.parse(day) + delta * 86400000).toISOString().slice(0, 10);
}
export function calendar(c: Context) {
  check(
    c.min_booking_date === dayAfter(c.business_date) && c.max_booking_date >= c.min_booking_date,
  );
  check(c.service_weekdays.every((d, i, a) => d <= 7 && (!i || a[i - 1] < d)));
  return c;
}
export function open(c: Context, day: string) {
  return (
    c.min_booking_date <= day &&
    day <= c.max_booking_date &&
    c.service_weekdays.includes(new Date(day).getUTCDay() || 7)
  );
}
export function businessDay(at: string, zone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(at));
  return ['year', 'month', 'day'].map((k) => parts.find((p) => p.type === k)?.value).join('-');
}
export function format(at: string, zone: string) {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(at));
}
export function interval(s: Slot, zone: string) {
  return format(s.starts_at, zone) + ' – ' + format(s.ends_at, zone);
}
export function canCancel(a: Appointment, c: Context) {
  return (
    (a.status === 'CHANGE_PENDING' || a.status === 'UPCOMING') &&
    c.business_date < businessDay(a.starts_at, c.timezone)
  );
}
export function room(value: string | null) {
  return !value?.trim() || /^(?:Phòng tư vấn mô phỏng|Phòng mô phỏng [1-9]\d*)$/.test(value.trim())
    ? 'Chưa cập nhật phòng'
    : value;
}
