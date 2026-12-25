import { MobileApiError } from '../../../src/mobile/lib/api/errors';
import { shouldPreserveUnresolvedIntent } from '../../../src/mobile/lib/session/intent-outcome';

describe('staff mutation recovery', () => {
  it('preserves the intent when the first write has an unknown result', () => {
    expect(
      shouldPreserveUnresolvedIntent(
        false,
        new MobileApiError('NETWORK_ERROR', undefined, undefined, undefined, 'unknown'),
      ),
    ).toBe(true);
  });

  it('keeps an earlier write after a retry preflight or auth/security failure', () => {
    expect(
      shouldPreserveUnresolvedIntent(
        true,
        new MobileApiError('ACCOUNT_CHANGED', 409, undefined, undefined, 'not-dispatched'),
      ),
    ).toBe(true);
    expect(
      shouldPreserveUnresolvedIntent(
        true,
        new MobileApiError('INVALID_SESSION', 401, undefined, undefined, 'rejected'),
      ),
    ).toBe(true);
    expect(
      shouldPreserveUnresolvedIntent(
        true,
        new MobileApiError('FORBIDDEN', 403, undefined, undefined, 'rejected'),
      ),
    ).toBe(true);
    expect(
      shouldPreserveUnresolvedIntent(
        true,
        new MobileApiError('RATE_LIMITED', 429, undefined, 15, 'rejected'),
      ),
    ).toBe(true);
  });

  it('allows cleanup after a dispatched request is conclusively rejected', () => {
    expect(
      shouldPreserveUnresolvedIntent(
        true,
        new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'rejected'),
      ),
    ).toBe(false);
    expect(
      shouldPreserveUnresolvedIntent(
        false,
        new MobileApiError('INVALID_SESSION', 401, undefined, undefined, 'rejected'),
      ),
    ).toBe(false);
    expect(
      shouldPreserveUnresolvedIntent(
        false,
        new MobileApiError('ACCOUNT_CHANGED', 409, undefined, undefined, 'not-dispatched'),
      ),
    ).toBe(false);
  });
});
