import { isBusinessDate } from '@/lib/business-time';
import type { BookingContext } from '@/types/api';
import { ApiError } from './errors';

function unavailable(): never {
  throw new ApiError('SERVICE_UNAVAILABLE', 503);
}

export function isUtcConfigurationRevision(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?Z$/.exec(value);
  return (
    match !== null &&
    isBusinessDate(match[1]) &&
    Number(match[2]) <= 23 &&
    Number(match[3]) <= 59 &&
    Number(match[4]) <= 59 &&
    Number.isFinite(Date.parse(value))
  );
}

function isServiceWeekdays(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every(
      (weekday) =>
        typeof weekday === 'number' && Number.isInteger(weekday) && weekday >= 1 && weekday <= 7,
    ) &&
    value.every((weekday, index) => index === 0 || value[index - 1] < weekday)
  );
}

/** Validate and normalize the booking-context payload shared by booking and history views. */
export function parseBookingContext(value: unknown): BookingContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return unavailable();
  const data = value as Record<string, unknown>;
  const timezone = data.timezone;
  const businessDate = data.businessDate ?? data.business_date;
  const minBookingDate = data.minBookingDate ?? data.min_booking_date;
  const maxBookingDate = data.maxBookingDate ?? data.max_booking_date;
  const serviceWeekdays = data.serviceWeekdays ?? data.service_weekdays;
  const configurationRevision = data.configurationRevision ?? data.configuration_revision;
  if (
    typeof timezone !== 'string' ||
    !timezone.trim() ||
    typeof businessDate !== 'string' ||
    !isBusinessDate(businessDate) ||
    typeof minBookingDate !== 'string' ||
    !isBusinessDate(minBookingDate) ||
    typeof maxBookingDate !== 'string' ||
    !isBusinessDate(maxBookingDate) ||
    minBookingDate > maxBookingDate ||
    !isServiceWeekdays(serviceWeekdays) ||
    !isUtcConfigurationRevision(configurationRevision)
  )
    return unavailable();
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    return unavailable();
  }
  return {
    timezone,
    businessDate,
    minBookingDate,
    maxBookingDate,
    serviceWeekdays,
    configurationRevision,
  };
}
