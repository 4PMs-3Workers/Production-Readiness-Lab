// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { firstServiceDate, isServiceDate } from '@/lib/service-calendar';
import type { BookingContext } from '@/types/api';

const context: BookingContext = {
  timezone: 'Pacific/Auckland',
  businessDate: '2026-12-30',
  minBookingDate: '2026-12-31',
  maxBookingDate: '2027-01-06',
  serviceWeekdays: [1, 6],
  configurationRevision: '2026-12-30T05:06:07.123456Z',
};

describe('weekly service calendar', () => {
  it('uses the backend weekday set across year boundaries without browser-local dates', () => {
    expect(isServiceDate('2026-12-31', context)).toBe(false);
    expect(isServiceDate('2027-01-02', context)).toBe(true);
    expect(isServiceDate('2027-01-04', context)).toBe(true);
    expect(firstServiceDate(context)).toBe('2027-01-02');
  });

  it('returns no service date for an all-closed or too-short horizon', () => {
    expect(firstServiceDate({ ...context, serviceWeekdays: [] })).toBeNull();
    expect(firstServiceDate({ ...context, maxBookingDate: '2026-12-31' })).toBeNull();
  });

  it('keeps dates selectable when the legacy API does not expose a service calendar', () => {
    const legacy = { ...context, serviceWeekdays: null, configurationRevision: null };
    expect(isServiceDate('2026-12-31', legacy)).toBe(true);
    expect(isServiceDate('2027-01-01', legacy)).toBe(true);
    expect(firstServiceDate(legacy)).toBe('2026-12-31');
  });

  it('ignores dates outside the inclusive backend bounds', () => {
    expect(isServiceDate('2026-12-30', context)).toBe(false);
    expect(isServiceDate('2027-01-07', context)).toBe(false);
  });
});
