import type { Slots } from './support-contracts';
import { ApiError } from './api/errors';
import { getBusinessDate } from '@/lib/business-time';

export function parseSupportSlots(value: unknown, date: string): Slots {
  const data = value as Slots;
  const fail = () => {
    throw new ApiError('SERVICE_UNAVAILABLE');
  };
  if (
    !data ||
    data.date !== date ||
    typeof data.timezone !== 'string' ||
    !Number.isInteger(data.duration_minutes) ||
    data.duration_minutes < 1 ||
    data.duration_minutes > 32767 ||
    typeof data.requires_free_text !== 'boolean' ||
    !Array.isArray(data.slots) ||
    !Number.isFinite(Date.parse(data.configuration_revision))
  )
    fail();
  try {
    new Intl.DateTimeFormat('vi-VN', { timeZone: data.timezone });
  } catch {
    fail();
  }
  const instant = (v: unknown) =>
    typeof v === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
  for (const slot of data.slots) {
    if (
      !slot ||
      !instant(slot.starts_at) ||
      !instant(slot.ends_at) ||
      Date.parse(slot.ends_at) - Date.parse(slot.starts_at) !== data.duration_minutes * 60000
    )
      fail();
    try {
      if (getBusinessDate(slot.starts_at, data.timezone) !== date) fail();
    } catch {
      fail();
    }
  }
  return data;
}
