import { uuid } from 'expo';
import * as SecureStore from 'expo-secure-store';
import type { MobileApiClient } from '../../lib/api/client';
import { MobileApiError } from '../../lib/api/errors';
import type { AuthenticatedUser } from '../../lib/api/contracts';
import type { Session } from './api';
import type { ProtectedBookings } from './recovery';
import { Failure } from './errors';

const queues = new Map<string, Promise<void>>();
export const protectedBookings: ProtectedBookings = {
  newKey: () => uuid.v4(),
  async exclusive(owner, work) {
    const partition = Array.from(encodeURIComponent(owner.environment), (c) =>
      c.charCodeAt(0).toString(16).padStart(2, '0'),
    ).join('');
    const key = 'prl.booking.v1.' + partition + '.' + owner.role + '.' + owner.userId;
    const prior = queues.get(key) ?? Promise.resolve();
    const task = prior.then(() =>
      work({
        async read() {
          const raw = await SecureStore.getItemAsync(key);
          if (raw === null) return null;
          const value: unknown = JSON.parse(raw);
          if (!value || typeof value !== 'object') throw new Error('Invalid booking record');
          return value;
        },
        async replace(value) {
          if (value === null) return SecureStore.deleteItemAsync(key);
          await SecureStore.setItemAsync(key, JSON.stringify(value), {
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
          });
        },
      }),
    );
    const tail = task.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, tail);
    try {
      return await task;
    } finally {
      if (queues.get(key) === tail) queues.delete(key);
    }
  },
};

export function studentSession(api: MobileApiClient, user: AuthenticatedUser): Session {
  if (user.role !== 'STUDENT') throw new Failure('FORBIDDEN_ROLE', 403);
  const epoch = api.sessionEpoch;
  const current = () => epoch === api.sessionEpoch;
  const identity = { userId: user.id, role: user.role, sessionGeneration: user.sessionGeneration };
  async function send(
    path: string,
    signal?: AbortSignal,
    write?: { body: Readonly<object>; onDispatch: () => void; key?: string },
  ) {
    if (!current()) throw new Failure('INVALID_SESSION', 401);
    try {
      return await api.studentRequest(identity, path, signal, write);
    } catch (error) {
      if (error instanceof MobileApiError)
        throw new Failure(error.code, error.status, error.requestId);
      throw error;
    }
  }
  return {
    current,
    scope: {
      environment: api.supportEnvironment,
      userId: user.id,
      generation: user.sessionGeneration,
      role: 'STUDENT',
      epoch,
    },
    read: (path, signal) => send(path, signal),
    verifiedPost: (path, body, onDispatch, headers) =>
      send(path, undefined, { body, onDispatch, key: headers?.['Idempotency-Key'] }),
  };
}
