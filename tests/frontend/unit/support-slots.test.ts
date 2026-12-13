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
