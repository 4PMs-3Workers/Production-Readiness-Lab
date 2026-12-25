import * as SecureStore from 'expo-secure-store';
import { SESSION_ROLES } from '../api/contracts';
import { MobileApiError } from '../api/errors';
import type { IntentBarrier, IntentBarrierStore, IntentOwner } from './intent-store';

const STORAGE_PREFIX = 'prl.mobile.intent.v1';

function hasControlCharacters(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint < 0x20 || codePoint === 0x7f);
  });
}

function storageKey(operation: string, owner: IntentOwner): string {
  if (
    !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(operation) ||
    !/^[a-z0-9._-]{1,128}$/i.test(owner.userId) ||
    !SESSION_ROLES.includes(owner.role)
  ) {
    throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
  }
  return `${STORAGE_PREFIX}.${owner.role}.${owner.userId}.${operation}`;
}

function parseBarrier(value: string, operation: string, owner: IntentOwner): IntentBarrier {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new MobileApiError(
      'INTENT_STORAGE_UNAVAILABLE',
      undefined,
      undefined,
      undefined,
      'not-dispatched',
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MobileApiError(
      'INTENT_STORAGE_UNAVAILABLE',
      undefined,
      undefined,
      undefined,
      'not-dispatched',
    );
  }
  const record = parsed as Record<string, unknown>;
  if (
    record.version !== 1 ||
    record.operation !== operation ||
    record.userId !== owner.userId ||
    record.role !== owner.role ||
    typeof record.key !== 'string' ||
    !record.key.trim() ||
    record.key.length > 256 ||
    hasControlCharacters(record.key)
  ) {
    throw new MobileApiError(
      'INTENT_STORAGE_UNAVAILABLE',
      undefined,
      undefined,
      undefined,
      'not-dispatched',
    );
  }
  return parsed as IntentBarrier;
}

/** Stores only idempotency metadata. Request payloads stay in memory and are never written here. */
export class SecureStoreIntentBarrierStore implements IntentBarrierStore {
  async read(operation: string, owner: IntentOwner): Promise<IntentBarrier | null> {
    const value = await SecureStore.getItemAsync(storageKey(operation, owner));
    return value === null ? null : parseBarrier(value, operation, owner);
  }

  async write(barrier: IntentBarrier): Promise<void> {
    const key = storageKey(barrier.operation, barrier);
    await SecureStore.setItemAsync(key, JSON.stringify(barrier), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }

  async remove(operation: string, owner: IntentOwner, key: string): Promise<void> {
    const secureKey = storageKey(operation, owner);
    const barrier = await this.read(operation, owner);
    if (!barrier) return;
    if (barrier.key !== key) {
      throw new MobileApiError('INTENT_RECOVERY_REQUIRED', 409, undefined, undefined, 'unknown');
    }
    await SecureStore.deleteItemAsync(secureKey);
  }
}
