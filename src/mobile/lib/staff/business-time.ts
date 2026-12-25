export class BusinessTimeInputError extends Error {
  constructor(readonly reason: 'invalid' | 'missing' | 'ambiguous') {
    super(reason);
    this.name = 'BusinessTimeInputError';
  }
}

function dateParts(instant: Date, timeZone: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

export function businessDateForInstant(instant: string | Date, timeZone: string): string {
  const value = instant instanceof Date ? instant : new Date(instant);
  if (!Number.isFinite(value.getTime())) throw new BusinessTimeInputError('invalid');
  const parts = dateParts(value, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function businessTimeForInstant(instant: string, timeZone: string): string {
  const value = new Date(instant);
  if (!Number.isFinite(value.getTime())) throw new BusinessTimeInputError('invalid');
  const parts = dateParts(value, timeZone);
  const minute = `${parts.hour}:${parts.minute}`;
  return parts.second === '00' ? minute : `${minute}:${parts.second}`;
}

export function formatBusinessInstant(instant: string, timeZone: string): string {
  const value = new Date(instant);
  if (!Number.isFinite(value.getTime())) throw new BusinessTimeInputError('invalid');
  const date = new Intl.DateTimeFormat('vi-VN', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(value);
  const time = new Intl.DateTimeFormat('vi-VN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(value);
  return `${date} · ${time}`;
}

export function businessLocalDateTimeToUtc(
  localDate: string,
  localTime: string,
  timeZone: string,
): string {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(localTime);
  if (!dateMatch || !timeMatch) throw new BusinessTimeInputError('invalid');
  const [year, month, day] = dateMatch.slice(1).map(Number);
  const [hour, minute, second = 0] = timeMatch.slice(1).map((value) => Number(value ?? 0));
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new BusinessTimeInputError('invalid');
  }

  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const normalized = new Date(targetAsUtc);
  if (
    normalized.getUTCFullYear() !== year ||
    normalized.getUTCMonth() !== month - 1 ||
    normalized.getUTCDate() !== day ||
    normalized.getUTCHours() !== hour ||
    normalized.getUTCMinutes() !== minute ||
    normalized.getUTCSeconds() !== second
  ) {
    throw new BusinessTimeInputError('invalid');
  }

  const offsets = new Set<number>();
  for (let hours = -48; hours <= 48; hours += 3) {
    const sample = targetAsUtc + hours * 60 * 60 * 1000;
    const parts = dateParts(new Date(sample), timeZone);
    const representedAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    offsets.add(representedAsUtc - sample);
  }

  const matches: number[] = [];
  for (const offset of offsets) {
    const candidate = targetAsUtc - offset;
    const parts = dateParts(new Date(candidate), timeZone);
    if (
      Number(parts.year) === year &&
      Number(parts.month) === month &&
      Number(parts.day) === day &&
      Number(parts.hour) === hour &&
      Number(parts.minute) === minute &&
      Number(parts.second) === second
    ) {
      matches.push(candidate);
    }
  }
  if (matches.length === 0) throw new BusinessTimeInputError('missing');
  if (matches.length > 1) throw new BusinessTimeInputError('ambiguous');
  return new Date(matches[0]!).toISOString();
}

export function isAppointmentEnded(endsAt: string, now = Date.now()): boolean {
  const end = Date.parse(endsAt);
  return Number.isFinite(end) && now > end;
}

export function isBeforeBusinessCancellationDeadline(
  startsAt: string,
  timeZone: string,
  now = new Date(),
): boolean {
  return businessDateForInstant(now, timeZone) < businessDateForInstant(startsAt, timeZone);
}
