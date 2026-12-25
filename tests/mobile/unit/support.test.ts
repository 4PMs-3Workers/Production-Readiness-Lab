import {
  clean,
  context,
  slots,
  history,
  summary,
  receipt,
  version,
  formatTime,
  message,
} from '../../../src/mobile/features/support/model';
import {
  inboxTarget,
  staffTarget,
  studentTarget,
} from '../../../src/mobile/features/support/links';
import { MobileApiError } from '../../../src/mobile/lib/api/errors';
const id = '30000000-0000-4000-8000-000000000001';
const date = '2026-12-25';
const c = context({
  business_date: '2026-12-24',
  min_booking_date: date,
  max_booking_date: '2026-12-31',
  service_weekdays: [5],
  timezone: 'Asia/Ho_Chi_Minh',
  configuration_revision: '2026-12-24T00:00:00Z',
});
const slot = { starts_at: '2026-12-25T08:00:21+07:00', ends_at: '2026-12-25T01:30:21Z' };
const preview = {
  date,
  timezone: c.timezone,
  configuration_revision: c.configuration_revision,
  slots: [slot],
  duration_minutes: 30,
  requires_free_text: true,
};
it.each([120, 500, 2000])('counts normalized code points up to %i', (n) => {
  expect(clean(' a\u0301' + '😀'.repeat(n - 1) + ' ', n)).toBe('á' + '😀'.repeat(n - 1));
  expect(clean('😀'.repeat(n + 1), n)).toBe('');
  for (const s of [' ', 'a\tb', 'a\u007fb', 'a\ud800']) expect(clean(s, n)).toBe('');
  expect(clean('a\nb', n)).toBe(n === 120 ? '' : 'a\nb');
});
it.each([
  { duration_minutes: 0 },
  { duration_minutes: 32768 },
  { duration_minutes: 31 },
  { requires_free_text: 1 },
  { requires_free_text: undefined, slots: [] },
  { date: '2026-12-26' },
  { timezone: 'UTC' },
  { configuration_revision: '2026-12-24T01:00:00Z' },
  { slots: [slot, slot] },
  { slots: [{ ...slot, starts_at: '08:00' }] },
  { slots: null },
])('blocks corrupt slots %#', (patch) => {
  expect(() => slots({ ...preview, ...patch }, date, c)).toThrow();
});
it('preserves seconds, offsets, new empty-day requirements and timezone', () => {
  expect(slots(preview, date, c).slots[0]).toEqual(slot);
  expect(formatTime(slot.ends_at, c.timezone)).toContain('08:30:21');
  expect(
    slots({ ...preview, slots: [], duration_minutes: 61, requires_free_text: false }, date, c)
      .duration_minutes,
  ).toBe(61);
});
it('rejects inconsistent context, history and receipts', () => {
  expect(() => context({ ...c, service_weekdays: [5, 5] })).toThrow();
  expect(() => context({ ...c, timezone: 'Fake/City' })).toThrow();
  expect(() =>
    history(
      [
        { version: 3, state: 'BOOKED' },
        { version: 3, state: 'BOOKED' },
      ],
      4,
    ),
  ).toThrow();
  expect(() =>
    receipt({ id, version: 5, state: 'BOOKED' }, id, {
      action: 'book',
      body: { expected_version: 4 },
    }),
  ).toThrow();
  expect(version(2 ** 53)).toBe(false);
});
it('denies expanded staff data and unknown notification targets', () => {
  const r = { id, state: 'CLASSIFIED', purpose_id: id };
  expect(summary(r, id)).toEqual(r);
  expect(() => summary({ ...r, description: 'private' }, id)).toThrow();
  const n = {
    id,
    eventType: 'SUPPORT_SUBMITTED',
    createdAt: '',
    readAt: null,
    summary: '',
    supportRequestId: id,
  };
  expect(inboxTarget(n, 'ADMIN')).toBe(id);
  expect(inboxTarget(n, 'STAFF')).toBeNull();
  expect(inboxTarget(n, 'STUDENT')).toBeNull();
  expect(inboxTarget({ ...n, eventType: 'unknown' }, 'ADMIN')).toBeNull();
  expect(staffTarget({ support_request_id: id, status: 'COMPLETED' })).toBeNull();
  expect(studentTarget({ name: 'support-new' })).toBe('/support?id=new');
});
it('does not echo technical data and honors Retry-After', () => {
  const text = message(new MobileApiError('RATE_LIMITED', 429, 'private', 32, 'rejected'));
  expect(text).toContain('32');
  expect(text).not.toContain('private');
});
it('maps only valid request links from appointment hosts', () => {
  expect(studentTarget({ name: 'support-detail', id })).toBe('/support?id=' + id);
  expect(studentTarget({ name: 'support-detail', id: '../staff' })).toBeNull();
  expect(staffTarget({ support_request_id: id, status: 'CHANGE_PENDING' })).toBe(
    '/support?id=' + id,
  );
});
