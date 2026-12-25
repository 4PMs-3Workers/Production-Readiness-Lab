import { MobileApiError } from '../api/errors';

export function shouldPreserveUnresolvedIntent(
  previouslyDispatched: boolean,
  error: unknown,
): boolean {
  if (!(error instanceof MobileApiError)) return previouslyDispatched;
  if (error.outcome === 'unknown') return true;
  return error.outcome === 'not-dispatched' && previouslyDispatched;
}
