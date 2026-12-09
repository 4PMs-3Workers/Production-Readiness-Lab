import { describe, expect, it } from 'vitest';
import { parseBookingContext, parseServiceTimezone } from '@/services/api/booking-context';
import { ApiError } from '@/services/api/errors';

const valid = {
  timezone: 'Asia/Ho_Chi_Minh',
  businessDate: '2026-10-18',
  minBookingDate: '2026-10-19',
  maxBookingDate: '2026-10-25',
  serviceWeekdays: [1, 6],
  configurationRevision: '2026-10-18T09:08:07.123456Z',
};
const legacy = {
  timezone: 'Asia/Ho_Chi_Minh',
  business_date: '2026-10-18',
  min_booking_date: '2026-10-19',
  max_booking_date: '2026-10-25',
};

describe('parseBookingContext', () => {
  it('returns a context with a valid IANA timezone and ordered calendar bounds', () => {
    expect(parseBookingContext(valid)).toEqual(valid);
  });

  it('preserves the weekly calendar and revision from the snake-case API contract', () => {
    expect(
      parseBookingContext({
        timezone: 'Asia/Ho_Chi_Minh',
        business_date: '2026-10-18',
        min_booking_date: '2026-10-19',
        max_booking_date: '2026-10-25',
        service_weekdays: [1, 6],
        configuration_revision: '2026-10-18T09:08:07.123456Z',
      }),
    ).toEqual(valid);
  });

  it('accepts the base API payload with unknown calendar metadata and extracts its timezone', () => {
    const parsed = parseBookingContext(legacy);
    expect(parsed).toEqual({
      timezone: 'Asia/Ho_Chi_Minh',
      businessDate: '2026-10-18',
      minBookingDate: '2026-10-19',
      maxBookingDate: '2026-10-25',
      serviceWeekdays: null,
      configurationRevision: null,
    });
    expect(parseBookingContext(parsed)).toEqual(parsed);
    expect(parseServiceTimezone(legacy)).toBe('Asia/Ho_Chi_Minh');
  });

  it.each([
    ['invalid timezone', { ...valid, timezone: 'Mars/Olympus' }],
    ['invalid business date', { ...valid, businessDate: '2026-02-30' }],
    ['invalid lower bound', { ...valid, minBookingDate: 'tomorrow' }],
    ['reversed bounds', { ...valid, minBookingDate: '2026-10-26' }],
    ['missing weekly configuration', { ...valid, serviceWeekdays: undefined }],
    ['unsorted weekdays', { ...valid, serviceWeekdays: [6, 1] }],
    ['duplicate weekdays', { ...valid, serviceWeekdays: [1, 1] }],
    ['out of range weekday', { ...valid, serviceWeekdays: [0] }],
    ['boolean weekday', { ...valid, serviceWeekdays: [true] }],
    ['missing revision', { ...valid, configurationRevision: undefined }],
    ['malformed revision', { ...valid, configurationRevision: 'not-a-revision' }],
    ['impossible revision date', { ...valid, configurationRevision: '2026-02-30T00:00:00Z' }],
    ['invalid revision time', { ...valid, configurationRevision: '2026-10-18T24:00:00Z' }],
    ['missing fields', { timezone: 'UTC' }],
  ])('rejects %s as a service outage', (_reason, value) => {
    try {
      parseBookingContext(value);
      throw new Error('Expected malformed context to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    }
  });
});
