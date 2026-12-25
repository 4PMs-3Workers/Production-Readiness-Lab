import { randomUUID } from 'expo-crypto';
import { createIdempotencyKey } from '../../../src/mobile/lib/staff/idempotency-key';

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

describe('staff idempotency keys on native runtimes', () => {
  it('creates distinct UUID v4 keys without browser Web Crypto', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
    const first = 'cba98d49-391e-4a85-a4d1-55f21a012123';
    const second = 'aac71b29-d1b0-45c9-90cb-5b18c5641420';
    jest.mocked(randomUUID).mockReturnValueOnce(first).mockReturnValueOnce(second);

    try {
      expect(createIdempotencyKey()).toBe(first);
      expect(createIdempotencyKey()).toBe(second);
      expect(randomUUID).toHaveBeenCalledTimes(2);
      expect(first).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(second).not.toBe(first);
    } finally {
      if (original) Object.defineProperty(globalThis, 'crypto', original);
      else Reflect.deleteProperty(globalThis, 'crypto');
    }
  });

  it('propagates a native random-source failure instead of inventing a replacement key', () => {
    const failure = new Error('Native random source unavailable');
    jest.mocked(randomUUID).mockImplementationOnce(() => {
      throw failure;
    });
    expect(() => createIdempotencyKey()).toThrow(failure);
  });
});
