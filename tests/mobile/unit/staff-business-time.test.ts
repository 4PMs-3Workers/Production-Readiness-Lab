import {
  BusinessTimeInputError,
  businessDateForInstant,
  businessLocalDateTimeToUtc,
  businessTimeForInstant,
  formatBusinessInstant,
  isBeforeBusinessCancellationDeadline,
} from '../../../src/mobile/lib/staff/business-time';

describe('staff business timezone helpers', () => {
  it('converts local business time to an offset-bearing UTC instant', () => {
    expect(businessLocalDateTimeToUtc('2027-01-15', '09:07', 'Asia/Ho_Chi_Minh')).toBe(
      '2027-01-15T02:07:00.000Z',
    );
  });

  it('rejects nonexistent and ambiguous daylight-saving wall times', () => {
    expect(() => businessLocalDateTimeToUtc('2026-03-29', '01:30', 'Europe/London')).toThrow(
      new BusinessTimeInputError('missing'),
    );
    expect(() => businessLocalDateTimeToUtc('2026-10-25', '01:30', 'Europe/London')).toThrow(
      new BusinessTimeInputError('ambiguous'),
    );
  });

  it('shows seconds and derives the business date from the configured timezone', () => {
    const instant = '2027-01-14T18:07:59Z';
    expect(businessDateForInstant(instant, 'Asia/Ho_Chi_Minh')).toBe('2027-01-15');
    expect(businessTimeForInstant(instant, 'Asia/Ho_Chi_Minh')).toBe('01:07:59');
    expect(formatBusinessInstant(instant, 'Asia/Ho_Chi_Minh')).toContain('01:07:59');
  });

  it('uses the appointment business date for the cancellation deadline', () => {
    const now = new Date('2027-01-14T16:59:59Z');
    expect(
      isBeforeBusinessCancellationDeadline('2027-01-14T17:00:00Z', 'Asia/Ho_Chi_Minh', now),
    ).toBe(true);
    expect(
      isBeforeBusinessCancellationDeadline(
        '2027-01-14T17:00:00Z',
        'Asia/Ho_Chi_Minh',
        new Date('2027-01-14T17:00:00Z'),
      ),
    ).toBe(false);
  });

  it('rejects malformed dates before building a request', () => {
    expect(() => businessLocalDateTimeToUtc('2027-02-29', '10:00', 'Asia/Ho_Chi_Minh')).toThrow();
  });
});
