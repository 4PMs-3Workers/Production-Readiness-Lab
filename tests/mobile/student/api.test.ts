import { StudentApi, pending } from '../../../src/mobile/features/student/api';
import {
  businessDay,
  calendar,
  canCancel,
  format,
  open,
  room,
} from '../../../src/mobile/features/student/calendar';
import { message, Failure } from '../../../src/mobile/features/student/errors';
import * as w from '../../../src/mobile/features/student/wire';
import {
  appointment,
  context,
  history,
  id,
  mockSession,
  ok,
  page,
  pid,
  preview,
  purpose,
  routing,
  scope,
  slot,
  staff,
  userId,
} from './fixtures';
const signal = new AbortController().signal;
const op = { action: 'accept', proposalId: pid, version: 2, page: 1 } as const;
it('rejects a late read and other roles', async () => {
  let active = true;
  const api = new StudentApi(
    mockSession({
      current: () => active,
      read: async () => {
        active = false;
        return ok(routing);
      },
    }),
  );
  await expect(api.routing(signal)).rejects.toThrow('INVALID_SESSION');
  for (const role of ['ADMIN', 'STAFF']) {
    const read = jest.fn();
    const other = new StudentApi(
      mockSession({ scope: { ...scope, role: role as 'STUDENT' }, read }),
    );
    await expect(other.routing(signal)).rejects.toThrow('INVALID_SESSION');
    expect(read).not.toHaveBeenCalled();
  }
});
it('checks owner and complete routing, never exposes malformed data as empty', async () => {
  const api = new StudentApi(mockSession({ read: async () => ok({ ...routing, user_id: id }) }));
  await expect(api.routing(signal)).rejects.toThrow();
  await expect(api.purposes(1, signal)).rejects.toThrow();
  const incomplete = new StudentApi(
    mockSession({ read: async () => ok({ ...routing, major_id: null }) }),
  );
  expect((await incomplete.routing(signal)).is_complete).toBe(false);
  expect(() => w.page(w.staff, 1, { ...page(), total: 1 })).toThrow();
  expect(() => w.historyContext({ ...history.context, proposal_version: 2 ** 53 })).toThrow();
});
it('uses actual filter, page and server total including empty last page', async () => {
  const read = jest.fn(async () => ok({ ...page(), page: 3, total: 39 }));
  const api = new StudentApi(mockSession({ read }));
  for (const status of [
    'CHANGE_PENDING',
    'COMPLETED',
    'CANCELLED',
    'NO_SHOW',
    'UPCOMING',
  ] as const) {
    expect((await api.list(3, status, signal)).total).toBe(39);
    expect(read).toHaveBeenCalledWith('/appointments?page=3&page_size=20&status=' + status, signal);
  }
});
it('preserves seconds, UTC rollover and both business boundaries', () => {
  expect(businessDay(slot.starts_at, context.timezone)).toBe('2026-12-25');
  expect(format(slot.starts_at, context.timezone)).toContain('06:15:34');
  expect(calendar(w.context(context))).toEqual(context);
  expect(open(context, context.min_booking_date)).toBe(true);
  expect(open(context, context.max_booking_date)).toBe(true);
  expect(open(context, '2026-12-26')).toBe(false);
  expect(open(context, '2027-01-01')).toBe(false);
  expect(canCancel(w.appointment(appointment), context)).toBe(true);
  expect(
    canCancel(w.appointment(appointment), { ...context, business_date: context.min_booking_date }),
  ).toBe(false);
  expect(() => w.instant('2026-12-01T00:00:00')).toThrow();
  expect(() => calendar({ ...context, service_weekdays: [1, 1] })).toThrow();
  expect(() => w.context({ ...context, timezone: 'Bad/Zone' })).toThrow();
  expect(room('Phòng mô phỏng 1')).toBe('Chưa cập nhật phòng');
  expect(room('B204')).toBe('B204');
});
it.each([
  { date: context.max_booking_date },
  { timezone: 'UTC' },
  { configuration_revision: '2026-12-01T10:00:00.000002Z' },
])('rejects stale availability %#', async (diff) => {
  const api = new StudentApi(mockSession({ read: async () => ok({ ...preview, ...diff }) }));
  await expect(api.preview(context, purpose, staff, preview.date, signal)).rejects.toThrow('STALE');
});
it('never fetches availability for OTHER', async () => {
  const read = jest.fn();
  await expect(
    new StudentApi(mockSession({ read })).preview(
      context,
      { ...purpose, code: 'OTHER' },
      staff,
      preview.date,
      signal,
    ),
  ).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
});
it('pins the actual pending target and rejects version changes', async () => {
  const verifiedPost = jest.fn();
  const api = new StudentApi(mockSession({ read: async () => ok(history), verifiedPost }));
  const result = await api.history(id, 1, signal);
  expect(pending(result, id)).toBe(false);
  expect(pending(result, pid)).toBe(true);
  for (const invalid of [{ version: 1 }, { proposalId: id }]) {
    await expect(api.resolve(id, { ...op, ...invalid }, signal, false, jest.fn())).rejects.toThrow(
      'PROPOSAL_STATE_CONFLICT',
    );
  }
  expect(verifiedPost).not.toHaveBeenCalled();
});
it.each(['accept', 'decline'] as const)(
  'sends empty %s body and replays exact target',
  async (action) => {
    const read = jest.fn(async () => ok(history));
    const verifiedPost = jest.fn(async () =>
      ok({
        id: pid,
        appointment_id: id,
        status: action === 'accept' ? 'ACCEPTED' : 'DECLINED',
        resolved_at: slot.starts_at,
        resolved_by: userId,
      }),
    );
    const api = new StudentApi(mockSession({ read, verifiedPost }));
    for (const retry of [false, true])
      await api.resolve(id, { ...op, action }, signal, retry, jest.fn());
    expect(read).toHaveBeenCalledTimes(1);
    expect(verifiedPost).toHaveBeenCalledTimes(2);
    expect(verifiedPost).toHaveBeenCalledWith(
      '/appointments/' + id + '/change-proposals/' + pid + '/' + action,
      {},
      expect.any(Function),
    );
  },
);
it('only sends allowed cancellation data and validates receipt', async () => {
  const verifiedPost = jest.fn(async () =>
    ok({ id: pid, status: 'CANCELLED', cancelled_at: slot.starts_at }),
  );
  const api = new StudentApi(mockSession({ verifiedPost }));
  await expect(
    api.resolve(id, { action: 'cancel', reason: null }, signal, false, jest.fn()),
  ).rejects.toThrow();
  expect(verifiedPost).toHaveBeenCalledWith(
    '/appointments/' + id + '/cancel',
    {},
    expect.any(Function),
  );
  expect(message(new Failure('BOOKING_QUOTA_EXCEEDED'))).not.toContain('3');
  expect(message(new Error('private'))).not.toContain('private');
});

it('reports a changed purpose duration as stale catalog data', async () => {
  const api = new StudentApi(mockSession({ read: async () => ok(preview) }));
  await expect(
    api.preview(
      context,
      { ...purpose, duration_minutes: purpose.duration_minutes + 15 },
      staff,
      preview.date,
      signal,
    ),
  ).rejects.toMatchObject({ code: 'CATALOG_STALE' });
});
