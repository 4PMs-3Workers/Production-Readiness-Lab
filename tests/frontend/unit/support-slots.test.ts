import { describe, expect, it } from 'vitest';
import { parseSupportSlots } from '@/services/support-slots';
const date = '2026-12-15';
const valid = {
  date,
  timezone: 'Asia/Ho_Chi_Minh',
  configuration_revision: '2026-12-13T01:00:00Z',
  duration_minutes: 45,
  requires_free_text: false,
  slots: [{ starts_at: '2026-12-15T02:00:00Z', ends_at: '2026-12-15T02:45:00Z' }],
};
describe('support slots wire contract', () => {
  it.each([
    ['2026-12-14T17:15:00Z', '2026-12-14T18:00:00Z', 'Asia/Ho_Chi_Minh'],
    ['2026-12-16T07:00:00Z', '2026-12-16T07:45:00Z', 'America/Los_Angeles'],
  ])(
    'accepts a start on the requested business date despite a different UTC date (%s)',
    (starts_at, ends_at, timezone) => {
      const response = { ...valid, timezone, slots: [{ starts_at, ends_at }] };
      expect(parseSupportSlots(response, date)).toEqual(response);
    },
  );
  it.each([
    ['2026-12-14T16:59:00Z', '2026-12-14T17:44:00Z'],
    ['2026-12-15T17:00:00Z', '2026-12-15T17:45:00Z'],
    ['2026-12-16T02:00:00+07:00', '2026-12-16T02:45:00+07:00'],
  ])(
    'rejects a valid interval starting outside the requested business date (%s)',
    (starts_at, ends_at) => {
      expect(() =>
        parseSupportSlots({ ...valid, slots: [{ starts_at, ends_at }] }, date),
      ).toThrow();
    },
  );
  it('accepts explicit false and metadata for an empty day', () => {
    expect(parseSupportSlots(valid, date).requires_free_text).toBe(false);
    expect(parseSupportSlots({ ...valid, slots: [] }, date).duration_minutes).toBe(45);
  });
  it.each([
    { duration_minutes: undefined },
    { duration_minutes: 0 },
    { duration_minutes: 1.5 },
    { requires_free_text: undefined },
    { requires_free_text: 'false' },
    { timezone: 'invalid' },
    { date: '2026-12-16' },
    { configuration_revision: 'broken' },
    { slots: [{ ...valid.slots[0], ends_at: '2026-12-15T02:30:00Z' }] },
    { slots: [{ ...valid.slots[0], starts_at: '2026-12-15T02:00:00' }] },
  ])('rejects malformed metadata or inconsistent intervals %j', (patch) => {
    expect(() => parseSupportSlots({ ...valid, ...patch }, date)).toThrow();
  });
});
