import * as w from './wire';
import { businessDay, calendar, open } from './calendar';
import { Failure } from './errors';

export type Scope = Readonly<{
  environment: string;
  userId: string;
  role: 'STUDENT';
  generation: string;
  epoch: number;
}>;
type Reply = { status: number; data: unknown };
// Adapter boundary for #190. Verified writes must bind the same current cookie,
// generation, origin and CSRF at dispatch. No transport retry.
export interface Session {
  readonly scope: Scope;
  current(): boolean;
  read(path: string, signal: AbortSignal): Promise<Reply>;
  verifiedPost(
    path: string,
    body: Readonly<object>,
    onDispatch: () => void,
    headers?: Readonly<Record<string, string>>,
  ): Promise<Reply>;
}
export type Decision = {
  action: 'accept' | 'decline';
  proposalId: string;
  version: number;
  page: number;
};
export type Operation = Decision | { action: 'cancel'; reason: string | null };
export const appointments = '/appointments';
function query(page: number) {
  return 'page=' + w.positive(page) + '&page_size=20';
}
function path(id: string) {
  return appointments + '/' + w.uuid(id);
}
export function active(session: Session) {
  if (session.scope.role !== 'STUDENT' || !session.current())
    throw new Failure('INVALID_SESSION', 401);
}
function decode(reply: Reply, create = false) {
  if (reply.status === 200 || (create && reply.status === 201)) return reply.data;
  const { error } = w.object({
    error: w.object({ code: w.string, message: w.string, request_id: w.string }),
  })(reply.data);
  throw new Failure(error.code, reply.status, error.request_id);
}
export class StudentApi {
  constructor(readonly session: Session) {}
  private async get(url: string, signal: AbortSignal) {
    active(this.session);
    checkSignal(signal);
    const result = await this.session.read(url, signal);
    active(this.session);
    checkSignal(signal);
    return decode(result);
  }
  async profile(signal: AbortSignal) {
    const p = w.profile(await this.get('/students/me', signal));
    w.check(p.id === this.session.scope.userId);
    return p;
  }
  async routing(signal: AbortSignal) {
    const r = w.routing(await this.get('/students/me/routing', signal));
    w.check(r.user_id === this.session.scope.userId);
    return {
      ...r,
      is_complete: Boolean(
        r.is_complete && r.faculty_id && r.major_id && r.faculty_name && r.major_name,
      ),
    };
  }
  async purposes(page: number, signal: AbortSignal) {
    return w.page(w.purpose, page, await this.get('/purposes?' + query(page), signal));
  }
  async staff(id: string, page: number, signal: AbortSignal) {
    return w.page(
      w.staff,
      page,
      await this.get('/staff?purpose_id=' + w.uuid(id) + '&' + query(page), signal),
    );
  }
  async context(signal: AbortSignal) {
    return calendar(w.context(await this.get('/booking-context', signal)));
  }
  async preview(c: w.Context, p: w.Purpose, s: w.Staff, day: string, signal: AbortSignal) {
    w.check(p.code !== 'OTHER' && open(c, w.date(day)));
    const url =
      '/availability?purpose_id=' + w.uuid(p.id) + '&staff_id=' + w.uuid(s.id) + '&date=' + day;
    const a = w.availability(await this.get(url, signal));
    if (
      a.date !== day ||
      a.timezone !== c.timezone ||
      a.configuration_revision !== c.configuration_revision
    )
      throw new Failure('STALE');
    w.check(a.slots.every((slot) => businessDay(slot.starts_at, c.timezone) === day));
    if (
      a.slots.some(
        (slot) =>
          Date.parse(slot.ends_at) - Date.parse(slot.starts_at) !== p.duration_minutes * 60000,
      )
    )
      throw new Failure('CATALOG_STALE');
    return a.slots;
  }
  async list(page: number, status: w.Status | null, signal: AbortSignal) {
    const raw = await this.get(
      appointments + '?' + query(page) + (status ? '&status=' + w.status(status) : ''),
      signal,
    );
    const rows = w.page(w.appointment, page, raw);
    w.check(!status || rows.items.every((item) => item.status === status));
    return rows;
  }
  async detail(id: string, signal: AbortSignal) {
    const row = w.detail(await this.get(path(id), signal));
    w.check(row.id === id);
    return row;
  }
  async history(id: string, page: number, signal: AbortSignal) {
    const raw = await this.get(path(id) + '/change-proposals?' + query(page), signal);
    const rows = w.page(w.proposal, page, raw);
    const { context } = w.object({ context: w.historyContext })(raw);
    w.check(
      context.appointment_id === id && rows.items.every((item) => item.appointment_id === id),
    );
    return { ...rows, context };
  }
  async create(body: Readonly<w.Body>, key: string, onDispatch: () => void) {
    active(this.session);
    const reply = await this.session.verifiedPost(appointments, body, onDispatch, {
      'Idempotency-Key': key,
    });
    active(this.session);
    return w.receipt(decode(reply, true));
  }
  async resolve(
    id: string,
    op: Operation,
    signal: AbortSignal,
    retry: boolean,
    onDispatch: () => void,
  ) {
    active(this.session);
    checkSignal(signal);
    if (op.action === 'cancel') {
      w.check(op.reason === null || [...op.reason].length <= 2000);
      const reply = await this.session.verifiedPost(
        path(id) + '/cancel',
        op.reason === null ? {} : { reason: op.reason },
        onDispatch,
      );
      active(this.session);
      const result = w.cancelled(decode(reply));
      w.check(result.id === id);
      return result;
    }
    if (!retry) {
      const history = await this.history(id, op.page, signal);
      if (history.context.proposal_version !== op.version || !pending(history, op.proposalId))
        throw new Failure('PROPOSAL_STATE_CONFLICT', 409);
    }
    active(this.session);
    checkSignal(signal);
    const target =
      path(id) +
      '/change-proposals/' +
      w.uuid(op.proposalId) +
      '/' +
      w.oneOf('accept', 'decline')(op.action);
    const reply = await this.session.verifiedPost(target, {}, onDispatch);
    active(this.session);
    const result = w.resolution(decode(reply));
    w.check(
      result.id === op.proposalId &&
        result.appointment_id === id &&
        result.resolved_by === this.session.scope.userId &&
        result.status === (op.action === 'accept' ? 'ACCEPTED' : 'DECLINED'),
    );
    return result;
  }
}
function checkSignal(signal: AbortSignal) {
  if (signal.aborted) throw new Failure('STALE');
}
export function pending(history: Awaited<ReturnType<StudentApi['history']>>, id: string) {
  return (
    history.context.appointment_status === 'CHANGE_PENDING' &&
    history.context.pending_proposal_id === id &&
    history.items.some((p) => p.id === id && p.status === 'PENDING')
  );
}
