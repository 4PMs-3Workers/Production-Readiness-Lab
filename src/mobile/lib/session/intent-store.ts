import type { AuthenticatedUser, SessionRole } from '../api/contracts';
import { MobileApiError } from '../api/errors';

type JsonObject = Record<string, unknown>;

export type DeepReadonly<T> = T extends (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export interface IntentOwner {
  userId: string;
  role: SessionRole;
}

export interface IntentBarrier {
  readonly version: 1;
  readonly operation: string;
  readonly userId: string;
  readonly role: SessionRole;
  readonly key: string;
}

export interface IntentBarrierStore {
  read(operation: string, owner: IntentOwner): Promise<IntentBarrier | null>;
  write(barrier: IntentBarrier): Promise<void>;
  remove(operation: string, owner: IntentOwner, key: string): Promise<void>;
}

export interface MobileMutationIntent<TPayload extends JsonObject = JsonObject> {
  readonly operation: string;
  readonly userId: string;
  readonly role: SessionRole;
  readonly key: string;
  readonly payload: DeepReadonly<TPayload> | null;
  readonly phase: 'ready' | 'submitting' | 'unknown';
  readonly suspended: boolean;
  readonly postDispatched: boolean;
}

function ownerKey(operation: string, owner: IntentOwner): string {
  return `${owner.role}\u0000${owner.userId}\u0000${operation}`;
}

function freezePayload<TPayload extends JsonObject>(payload: TPayload): DeepReadonly<TPayload> {
  let copy: TPayload;
  try {
    copy = JSON.parse(JSON.stringify(payload)) as TPayload;
  } catch {
    throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
  }

  const freeze = (value: unknown): void => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
  };
  freeze(copy);
  return copy as DeepReadonly<TPayload>;
}

function validateOperation(operation: string, key: string, owner: IntentOwner): void {
  if (
    !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(operation) ||
    !owner.userId.trim() ||
    owner.userId.length > 128 ||
    !key.trim() ||
    key.length > 256
  ) {
    throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
  }
}

/**
 * Keeps mutation payloads in memory and writes only an owner-scoped recovery barrier to the
 * platform vault before a request may be dispatched. After process death the barrier prevents a
 * replacement key until a feature performs authoritative reconciliation.
 */
export class MobileIntentStore {
  private intents = new Map<string, MobileMutationIntent>();
  private removing = new Set<string>();
  private preparations = new Map<string, Promise<MobileMutationIntent>>();
  private listeners = new Set<() => void>();
  private revision = 0;
  private sessionLossEpoch = 0;
  private sessionEnded = false;

  constructor(private readonly barriers: IntentBarrierStore) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.revision;

  private emit() {
    this.revision += 1;
    this.listeners.forEach((listener) => listener());
  }

  private set(id: string, intent: MobileMutationIntent | null) {
    if (intent) this.intents.set(id, intent);
    else this.intents.delete(id);
    this.emit();
  }

  get<TPayload extends JsonObject = JsonObject>(
    operation: string,
    owner: IntentOwner,
  ): MobileMutationIntent<TPayload> | null {
    return (
      (this.intents.get(ownerKey(operation, owner)) as
        MobileMutationIntent<TPayload> | undefined) ?? null
    );
  }

  async restore(operation: string, owner: IntentOwner): Promise<MobileMutationIntent | null> {
    const id = ownerKey(operation, owner);
    const current = this.intents.get(id);
    if (current) return current;

    let barrier: IntentBarrier | null;
    try {
      barrier = await this.barriers.read(operation, owner);
    } catch {
      throw new MobileApiError(
        'INTENT_STORAGE_UNAVAILABLE',
        undefined,
        undefined,
        undefined,
        'not-dispatched',
      );
    }
    if (!barrier) return null;

    const intent: MobileMutationIntent = Object.freeze({
      operation: barrier.operation,
      userId: barrier.userId,
      role: barrier.role,
      key: barrier.key,
      payload: null,
      phase: 'unknown',
      suspended: true,
      postDispatched: true,
    });
    this.set(id, intent);
    return intent;
  }

  prepare<TPayload extends JsonObject>(
    operation: string,
    owner: IntentOwner,
    key: string,
    payload: TPayload,
  ): Promise<MobileMutationIntent<TPayload>> {
    validateOperation(operation, key, owner);
    if (this.sessionEnded) {
      return Promise.reject(
        new MobileApiError('ACCOUNT_CHANGED', undefined, undefined, undefined, 'not-dispatched'),
      );
    }
    const id = ownerKey(operation, owner);
    const current = this.get<TPayload>(operation, owner);
    if (current) {
      if (current.payload === null) {
        return Promise.reject(
          new MobileApiError(
            'INTENT_RECOVERY_REQUIRED',
            409,
            undefined,
            undefined,
            'not-dispatched',
          ),
        );
      }
      return Promise.resolve(current);
    }

    const pending = this.preparations.get(id);
    if (pending) return pending as Promise<MobileMutationIntent<TPayload>>;

    const preparationEpoch = this.sessionLossEpoch;
    const preparation = this.prepareOnce(operation, owner, key, payload, preparationEpoch)
      .then((intent) => intent as MobileMutationIntent<TPayload>)
      .finally(() => this.preparations.delete(id));
    this.preparations.set(id, preparation);
    return preparation;
  }

  private async prepareOnce<TPayload extends JsonObject>(
    operation: string,
    owner: IntentOwner,
    key: string,
    payload: TPayload,
    preparationEpoch: number,
  ): Promise<MobileMutationIntent<TPayload>> {
    const existing = await this.restore(operation, owner);
    if (existing) {
      throw new MobileApiError(
        'INTENT_RECOVERY_REQUIRED',
        409,
        undefined,
        undefined,
        'not-dispatched',
      );
    }
    if (preparationEpoch !== this.sessionLossEpoch || this.sessionEnded) {
      throw new MobileApiError(
        'ACCOUNT_CHANGED',
        undefined,
        undefined,
        undefined,
        'not-dispatched',
      );
    }

    const immutablePayload = freezePayload(payload);

    const barrier: IntentBarrier = Object.freeze({
      version: 1,
      operation,
      userId: owner.userId,
      role: owner.role,
      key,
    });
    try {
      await this.barriers.write(barrier);
    } catch {
      throw new MobileApiError(
        'INTENT_STORAGE_UNAVAILABLE',
        undefined,
        undefined,
        undefined,
        'not-dispatched',
      );
    }

    if (preparationEpoch !== this.sessionLossEpoch || this.sessionEnded) {
      const intent: MobileMutationIntent<TPayload> = Object.freeze({
        operation,
        userId: owner.userId,
        role: owner.role,
        key,
        payload: immutablePayload,
        phase: 'ready',
        suspended: true,
        postDispatched: false,
      });
      try {
        await this.barriers.remove(operation, owner, key);
      } catch {
        // Retain the durable barrier and payload, but never leave a stale preparation dispatchable.
        this.set(ownerKey(operation, owner), intent);
      }
      throw new MobileApiError(
        'ACCOUNT_CHANGED',
        undefined,
        undefined,
        undefined,
        'not-dispatched',
      );
    }

    const intent: MobileMutationIntent<TPayload> = Object.freeze({
      operation,
      userId: owner.userId,
      role: owner.role,
      key,
      payload: immutablePayload,
      phase: 'ready',
      suspended: false,
      postDispatched: false,
    });
    this.set(ownerKey(operation, owner), intent);
    return intent;
  }

  markDispatched(operation: string, owner: IntentOwner, key: string): boolean {
    const current = this.get(operation, owner);
    if (
      !current ||
      current.key !== key ||
      current.suspended ||
      current.payload === null ||
      current.phase !== 'ready'
    )
      return false;
    this.set(
      ownerKey(operation, owner),
      Object.freeze({ ...current, phase: 'submitting', postDispatched: true }),
    );
    return true;
  }

  markUnknown(operation: string, owner: IntentOwner, key: string): boolean {
    const current = this.get(operation, owner);
    if (!current || current.key !== key || current.payload === null || !current.postDispatched)
      return false;
    this.set(
      ownerKey(operation, owner),
      Object.freeze({ ...current, phase: 'unknown', postDispatched: true }),
    );
    return true;
  }

  /** Authorize a same-key retry after the feature revalidates ownership and current server state. */
  authorizeRetry(operation: string, owner: IntentOwner, key: string): boolean {
    const current = this.get(operation, owner);
    if (
      !current ||
      current.key !== key ||
      current.suspended ||
      current.payload === null ||
      current.phase !== 'unknown' ||
      !current.postDispatched
    )
      return false;
    this.set(ownerKey(operation, owner), Object.freeze({ ...current, phase: 'ready' }));
    return true;
  }

  /** Call only after the server confirms the mutation or proves that it did not commit. */
  async resolve(operation: string, owner: IntentOwner, key: string): Promise<boolean> {
    const current = this.get(operation, owner);
    if (current && current.key !== key) return false;
    try {
      await this.barriers.remove(operation, owner, key);
    } catch {
      throw new MobileApiError(
        'INTENT_STORAGE_UNAVAILABLE',
        undefined,
        undefined,
        undefined,
        'unknown',
      );
    }
    if (current) this.set(ownerKey(operation, owner), null);
    return true;
  }

  /** Preserve any request that may have reached the server; discard only unsent local material. */
  async suspendForSessionLoss(): Promise<void> {
    this.sessionLossEpoch += 1;
    this.sessionEnded = true;

    const unsent = new Map<string, MobileMutationIntent>();
    const suspendCurrent = () => {
      let changed = false;
      for (const [id, intent] of this.intents) {
        if (this.removing.has(id)) continue;
        const preserve = intent.postDispatched || intent.phase === 'unknown';
        const suspended = Object.freeze({
          ...intent,
          phase: preserve ? ('unknown' as const) : intent.phase,
          suspended: true,
        });
        this.intents.set(id, suspended);
        changed = true;
        if (!preserve) {
          this.removing.add(id);
          unsent.set(id, suspended);
        }
      }
      if (changed) this.emit();
    };

    // Close dispatch synchronously for the current snapshot before waiting on storage.
    suspendCurrent();

    // A preparation may still be writing its durable barrier. Let it observe the epoch change,
    // clean up (or retain a suspended barrier), and settle, then suspend any retained intent.
    await Promise.allSettled([...this.preparations.values()]);
    suspendCurrent();

    for (const [id, intent] of unsent) {
      try {
        if (this.intents.get(id) !== intent) continue;
        await this.barriers.remove(intent.operation, intent, intent.key);
        if (this.intents.get(id) === intent) this.set(id, null);
      } catch {
        // Keep the suspended intent and its durable barrier for owner recovery.
      } finally {
        this.removing.delete(id);
      }
    }
  }

  /** Revalidate recovery ownership without binding to the old session generation. */
  bindSession(user: Pick<AuthenticatedUser, 'id' | 'role'>): void {
    this.sessionEnded = false;
    let changed = false;
    for (const [id, intent] of this.intents) {
      if (
        intent.userId === user.id &&
        intent.role === user.role &&
        !this.removing.has(id) &&
        intent.suspended &&
        intent.payload !== null
      ) {
        this.intents.set(id, Object.freeze({ ...intent, suspended: false }));
        changed = true;
      }
    }
    if (changed) this.emit();
  }
}
