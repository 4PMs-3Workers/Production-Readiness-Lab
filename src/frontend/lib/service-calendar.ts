import { addCalendarDays, isBusinessDate } from './business-time';
import type { BookingContext } from '@/types/api';

function isoWeekday(date: string): number {
  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

/** Whether a date inside the server horizon has a configured weekly service window. */
export function isServiceDate(date: string, context: BookingContext): boolean {
  return (
    isBusinessDate(date) &&
    context.minBookingDate <= date &&
    date <= context.maxBookingDate &&
    (context.serviceWeekdays === null || context.serviceWeekdays.includes(isoWeekday(date)))
  );
}

/** Find the first calendar date with a configured service window inside the server bounds. */
export function firstServiceDate(context: BookingContext): string | null {
  if (context.serviceWeekdays?.length === 0) return null;
  if (context.serviceWeekdays === null)
    return context.minBookingDate <= context.maxBookingDate ? context.minBookingDate : null;
  let date = context.minBookingDate;
  // Weekly windows repeat, so any service date in the horizon appears within seven days.
  for (let offset = 0; offset < 7 && date <= context.maxBookingDate; offset += 1) {
    if (isServiceDate(date, context)) return date;
    date = addCalendarDays(date, 1);
  }
  return null;
}

export function sameCalendarContext(left: BookingContext, right: BookingContext): boolean {
  const leftWeekdays = left.serviceWeekdays;
  const rightWeekdays = right.serviceWeekdays;
  const sameWeekdays =
    leftWeekdays === null || rightWeekdays === null
      ? leftWeekdays === rightWeekdays
      : leftWeekdays.length === rightWeekdays.length &&
        leftWeekdays.every((weekday, index) => weekday === rightWeekdays[index]);
  return (
    left.timezone === right.timezone &&
    left.businessDate === right.businessDate &&
    left.minBookingDate === right.minBookingDate &&
    left.maxBookingDate === right.maxBookingDate &&
    left.configurationRevision === right.configurationRevision &&
    sameWeekdays
  );
}
