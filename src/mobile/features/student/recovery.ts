import { active, appointments, type Scope, type StudentApi } from './api';
import { Failure } from './errors';
import * as w from './wire';

type Owner = Pick<Scope, 'environment' | 'userId' | 'role'>;
type RecordV1 = Readonly<
  Owner & {
    schema: 1;
    path: typeof appointments;
    key: string;
    body: Readonly<w.Body>;
    conflict: boolean;
  }
>;
// #190 must serialize operations per owner across mounts and generations.
// null is a verified empty partition. A corrupt/unavailable partition must throw.
export interface ProtectedBookings {
  newKey(): string;
  exclusive<T>(
    owner: Owner,
    work: (slot: {
      read(): Promise<unknown>;
      replace(value: RecordV1 | null): Promise<void>;
    }) => Promise<T>,
  ): Promise<T>;
}
export type Result =
  | { phase: 'empty' | 'conflict' | 'blocked' }
  | { phase: 'unknown'; error?: Failure }
  | { phase: 'rejected' | 'unsent'; error: Failure }
  | { phase: 'confirmed'; receipt: ReturnType<typeof w.receipt> };
function readIntent(raw: unknown, owner: Owner): RecordV1 {
  const item = w.object({
    schema: w.integer,
    path: w.oneOf(appointments),
    userId: w.uuid,
    environment: w.string,
    role: w.oneOf('STUDENT'),
    key: w.string,
    body: w.body,
    conflict: (v) => {
      w.check(typeof v === 'boolean');
      return v;
    },
  })(raw);
  w.check(
    item.schema === 1 &&
      item.environment === owner.environment &&
      item.userId === owner.userId &&
      item.role === owner.role &&
      item.key.trim() &&
      [...item.key].length <= 128 &&
      [...(item.body.description ?? '')].length <= 2000,
  );
  w.check(
    raw &&
      typeof raw === 'object' &&
      'body' in raw &&
      raw.body &&
      typeof raw.body === 'object' &&
      Object.keys(raw.body).length === 4,
  );
  return Object.freeze({ ...item, schema: 1 as const, body: Object.freeze(item.body) });
}
export function validText(value: string | null, required: boolean) {
  return (!required || Boolean(value?.trim())) && [...(value ?? '')].length <= 2000;
}
function rejected(e: Failure, replay: boolean) {
  if (
    e.status === 409 &&
    [
      'BOOKING_CONFLICT',
      'BOOKING_QUOTA_EXCEEDED',
      'STAFF_NOT_ELIGIBLE',
      'STUDENT_ROUTING_PROFILE_REQUIRED',
      'OTHER_INTAKE_REQUIRED',
    ].includes(e.code)
  )
    return true;
  return (
    !replay &&
    ((e.status === 422 && e.code === 'VALIDATION_ERROR') ||
      (e.status === 404 && e.code === 'NOT_FOUND'))
  );
}
type Command = { kind: 'inspect' | 'recover' } | { kind: 'submit'; body: w.Body };
export class BookingRecovery {
  private flight?: Promise<Result>;
  private confirmedId?: string;
  // An explicit recovery must still target the operation the student inspected.
  private observedKey?: string;
  created(id: string) {
    return this.api.session.current() && this.confirmedId === id;
  }
  constructor(
    private api: StudentApi,
    private store: ProtectedBookings,
  ) {}
  run(command: Command): Promise<Result> {
    if (this.flight) return this.flight;
    const snapshot: Command =
      command.kind === 'submit'
        ? { kind: 'submit', body: Object.freeze({ ...command.body }) }
        : command;
    this.flight = this.execute(snapshot).finally(() => {
      this.flight = undefined;
    });
    return this.flight;
  }
  private async execute(command: Command): Promise<Result> {
    const session = this.api.session;
    active(session);
    const { userId, role, environment } = session.scope;
    const owner = Object.freeze({ userId, role, environment });
    try {
      const result = await this.store.exclusive<Result>(owner, async (slot) => {
        const saved = await slot.read();
        active(session);
        let intent: RecordV1;
        if (saved !== null) {
          intent = readIntent(saved, owner);
          if (intent.conflict) return { phase: 'conflict' };
          if (command.kind !== 'recover') {
            this.observedKey = intent.key;
            return { phase: 'unknown' };
          }
          if (this.observedKey !== intent.key) return { phase: 'blocked' };
        } else {
          if (command.kind !== 'submit')
            return { phase: command.kind === 'inspect' ? 'empty' : 'blocked' };
          intent = readIntent(
            {
              ...owner,
              schema: 1,
              path: appointments,
              key: this.store.newKey(),
              body: command.body,
              conflict: false,
            },
            owner,
          );
          await slot.replace(intent);
          const persisted = readIntent(await slot.read(), owner);
          w.check(JSON.stringify(persisted) === JSON.stringify(intent));
          this.observedKey = intent.key;
        }
        active(session);
        let sent = false;
        let receipt: ReturnType<typeof w.receipt>;
        try {
          receipt = await this.api.create(intent.body, intent.key, () => {
            active(session);
            sent = true;
          });
        } catch (error) {
          active(session);
          if (
            sent &&
            error instanceof Failure &&
            error.status === 409 &&
            error.code === 'IDEMPOTENCY_CONFLICT'
          ) {
            await slot.replace({ ...intent, conflict: true });
            return { phase: 'conflict' };
          }
          if (sent && error instanceof Failure && rejected(error, saved !== null)) {
            await slot.replace(null);
            return { phase: 'rejected', error };
          }
          if (!sent && saved === null) {
            await slot.replace(null);
            return {
              phase: 'unsent',
              error: error instanceof Failure ? error : new Failure('SERVICE_UNAVAILABLE'),
            };
          }
          return { phase: 'unknown', error: error instanceof Failure ? error : undefined };
        }
        try {
          await slot.replace(null);
        } catch {
          // The receipt already proves creation. Retained records still gate a new intent.
          // Storage cleanup failure must not erase the server-confirmed outcome.
        }
        return { phase: 'confirmed', receipt };
      });
      active(session);
      if (result.phase === 'confirmed') this.confirmedId = result.receipt.id;
      if (result.phase !== 'unknown') this.observedKey = undefined;
      return result;
    } catch {
      active(session);
      return { phase: 'blocked' };
    }
  }
}
