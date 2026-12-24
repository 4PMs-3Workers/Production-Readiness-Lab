import type { AuthenticatedUser } from '../../../src/mobile/lib/api/contracts';
import { MobileApiError } from '../../../src/mobile/lib/api/errors';
import {
  MobileIntentStore,
  type IntentBarrier,
  type IntentBarrierStore,
  type IntentOwner,
} from '../../../src/mobile/lib/session/intent-store';

const student: AuthenticatedUser = {
  id: '10000000-0000-4000-8000-000000000001',
  email: 'student@example.invalid',
  name: 'Fictional Student',
  role: 'STUDENT',
  sessionGeneration: 'generation-one',
};

const replacementSession: AuthenticatedUser = {
  ...student,
  sessionGeneration: 'generation-two',
};

const staff: AuthenticatedUser = {
  id: '20000000-0000-4000-8000-000000000001',
  email: 'staff@example.invalid',
  name: 'Fictional Staff',
  role: 'STAFF',
  sessionGeneration: 'staff-generation',
};

const studentOwner = { userId: student.id, role: student.role } as const;
const staffOwner = { userId: staff.id, role: staff.role } as const;

class MemoryIntentBarrierStore implements IntentBarrierStore {
  readonly barriers = new Map<string, IntentBarrier>();
  failWrites = false;
  failRemoves = false;

  private id(operation: string, owner: IntentOwner) {
    return `${owner.role}:${owner.userId}:${operation}`;
  }

  async read(operation: string, owner: IntentOwner): Promise<IntentBarrier | null> {
    return this.barriers.get(this.id(operation, owner)) ?? null;
  }

  async write(barrier: IntentBarrier): Promise<void> {
    if (this.failWrites) throw new Error('secure storage unavailable');
    this.barriers.set(this.id(barrier.operation, barrier), barrier);
  }

  async remove(operation: string, owner: IntentOwner, key: string): Promise<void> {
    if (this.failRemoves) throw new Error('secure storage unavailable');
    const id = this.id(operation, owner);
    if (this.barriers.get(id)?.key === key) this.barriers.delete(id);
  }
}

describe('MobileIntentStore', () => {
  it('keeps the original key and immutable payload for same-student reauthentication', async () => {
    const barriers = new MemoryIntentBarrierStore();
    const store = new MobileIntentStore(barriers);
    const body = { starts_at: '2026-12-24T10:00:00Z', note: ' keep spacing ' };
    const original = await store.prepare('booking', studentOwner, 'booking-key-original', body);
    body.note = 'changed after preparation';

    expect(barriers.barriers.get(`STUDENT:${student.id}:booking`)).toMatchObject({
      key: 'booking-key-original',
      userId: student.id,
      role: 'STUDENT',
    });
    expect(store.markDispatched('booking', studentOwner, original.key)).toBe(true);
    await store.suspendForSessionLoss();
    expect(store.get('booking', studentOwner)).toMatchObject({
      key: 'booking-key-original',
      payload: { starts_at: '2026-12-24T10:00:00Z', note: ' keep spacing ' },
      phase: 'unknown',
      suspended: true,
      postDispatched: true,
    });

    store.bindSession(replacementSession);
    expect(store.get('booking', studentOwner)).toMatchObject({
      userId: student.id,
      role: 'STUDENT',
      key: 'booking-key-original',
      payload: { starts_at: '2026-12-24T10:00:00Z', note: ' keep spacing ' },
      phase: 'unknown',
      suspended: false,
    });
    expect(store.markDispatched('booking', studentOwner, original.key)).toBe(false);
    expect(store.authorizeRetry('booking', studentOwner, original.key)).toBe(true);
    expect(store.markDispatched('booking', studentOwner, original.key)).toBe(true);
  });

  it('removes an unsent barrier when the session ends', async () => {
    const barriers = new MemoryIntentBarrierStore();
    const store = new MobileIntentStore(barriers);
    await store.prepare('booking', studentOwner, 'booking-key-ready', {
      starts_at: '2026-12-24T10:00:00Z',
    });

    await store.suspendForSessionLoss();

    expect(store.get('booking', studentOwner)).toBeNull();
    expect(await barriers.read('booking', studentOwner)).toBeNull();
  });

  it('keeps owner scopes separate across account and role changes', async () => {
    const store = new MobileIntentStore(new MemoryIntentBarrierStore());
    await store.prepare('booking', studentOwner, 'student-key', { starts_at: 'student-slot' });
    const staffIntent = await store.prepare('booking', staffOwner, 'staff-key', {
      starts_at: 'staff-shift',
    });

    store.bindSession(staff);

    expect(store.get('booking', studentOwner)?.key).toBe('student-key');
    expect(store.get('booking', staffOwner)?.key).toBe('staff-key');
    expect(store.markDispatched('booking', staffOwner, 'student-key')).toBe(false);
    expect(store.markDispatched('booking', staffOwner, staffIntent.key)).toBe(true);
  });

  it('does not replace an existing same-owner operation with a new key or payload', async () => {
    const store = new MobileIntentStore(new MemoryIntentBarrierStore());
    const first = await store.prepare('booking', studentOwner, 'booking-key-original', {
      starts_at: 'first',
    });
    const second = await store.prepare('booking', studentOwner, 'booking-key-new', {
      starts_at: 'second',
    });

    expect(second).toBe(first);
    expect(second).toMatchObject({
      key: 'booking-key-original',
      payload: { starts_at: 'first' },
    });
  });

  it('restores a durable barrier after process restart and blocks a replacement key', async () => {
    const barriers = new MemoryIntentBarrierStore();
    const firstProcess = new MobileIntentStore(barriers);
    await firstProcess.prepare('booking', studentOwner, 'booking-key-original', {
      starts_at: 'first',
    });
    expect(firstProcess.markDispatched('booking', studentOwner, 'booking-key-original')).toBe(true);

    const restartedProcess = new MobileIntentStore(barriers);
    await expect(
      restartedProcess.prepare('booking', studentOwner, 'booking-key-new', {
        starts_at: 'replacement',
      }),
    ).rejects.toMatchObject({ code: 'INTENT_RECOVERY_REQUIRED' });
    expect(await restartedProcess.restore('booking', studentOwner)).toMatchObject({
      key: 'booking-key-original',
      payload: null,
      phase: 'unknown',
      suspended: true,
    });
    expect(restartedProcess.markDispatched('booking', studentOwner, 'booking-key-original')).toBe(
      false,
    );

    expect(await restartedProcess.resolve('booking', studentOwner, 'booking-key-original')).toBe(
      true,
    );
    await expect(
      restartedProcess.prepare('booking', studentOwner, 'booking-key-reconciled', {
        starts_at: 'after-authoritative-reconcile',
      }),
    ).resolves.toMatchObject({ key: 'booking-key-reconciled' });
  });

  it('blocks dispatch when the secure barrier cannot be stored', async () => {
    const barriers = new MemoryIntentBarrierStore();
    barriers.failWrites = true;
    const store = new MobileIntentStore(barriers);

    await expect(
      store.prepare('booking', studentOwner, 'booking-key-original', { starts_at: 'first' }),
    ).rejects.toBeInstanceOf(MobileApiError);
    expect(store.markDispatched('booking', studentOwner, 'booking-key-original')).toBe(false);
    expect(store.get('booking', studentOwner)).toBeNull();
  });

  it('blocks dispatch for all unsent intents before storage cleanup, even on rebind', async () => {
    const barriers = new MemoryIntentBarrierStore();
    const store = new MobileIntentStore(barriers);
    await store.prepare('booking', studentOwner, 'first', {});
    await store.prepare('proposal', studentOwner, 'second', {});

    const cleanup = store.suspendForSessionLoss();
    store.bindSession(replacementSession);
    expect(store.markDispatched('booking', studentOwner, 'first')).toBe(false);
    expect(store.markDispatched('proposal', studentOwner, 'second')).toBe(false);
    await cleanup;
    expect(store.get('booking', studentOwner)).toBeNull();
    expect(store.get('proposal', studentOwner)).toBeNull();
    expect(barriers.barriers.size).toBe(0);
  });

  it('does not forget an unresolved barrier if local deletion fails during logout', async () => {
    const barriers = new MemoryIntentBarrierStore();
    const store = new MobileIntentStore(barriers);
    const intent = await store.prepare('booking', studentOwner, 'booking-key-original', {
      starts_at: 'first',
    });
    barriers.failRemoves = true;

    await store.suspendForSessionLoss();

    expect(store.get('booking', studentOwner)).toMatchObject({
      key: intent.key,
      suspended: true,
      postDispatched: false,
    });
    expect(await barriers.read('booking', studentOwner)).toMatchObject({
      key: intent.key,
    });
  });
});
