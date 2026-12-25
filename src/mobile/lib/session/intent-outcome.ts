import { MobileApiError } from '../api/errors';

const NON_CONCLUSIVE_AUTH_CODES = new Set([
  'INVALID_SESSION',
  'ACCOUNT_CHANGED',
  'CSRF_INVALID',
  'CSRF_TOKEN_INVALID',
  'FORBIDDEN',
  'FORBIDDEN_ROLE',
  'UNAUTHORIZED',
  'RATE_LIMITED',
]);

export function shouldPreserveUnresolvedIntent(
  previouslyDispatched: boolean,
  error: unknown,
): boolean {
  if (!(error instanceof MobileApiError)) return previouslyDispatched;
  if (error.outcome === 'unknown') return true;
  if (!previouslyDispatched) return false;
  if (error.outcome === 'not-dispatched') return true;
  return (
    error.status === 401 ||
    error.status === 403 ||
    error.status === 429 ||
    NON_CONCLUSIVE_AUTH_CODES.has(error.code)
  );
}
