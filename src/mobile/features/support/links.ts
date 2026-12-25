import type { MobileNotification, SessionRole } from '../../lib/api/contracts';
import { validId } from './model';
export function inboxTarget(
  n: Pick<MobileNotification, 'eventType'> & { supportRequestId?: string | null },
  role: SessionRole,
) {
  const allowed = {
    ADMIN: ['SUPPORT_SUBMITTED', 'SUPPORT_RESUBMITTED'],
    STUDENT: ['SUPPORT_INFORMATION_REQUESTED', 'SUPPORT_CLASSIFIED', 'SUPPORT_CLOSED'],
    STAFF: [] as string[],
  };
  return validId(n.supportRequestId) && allowed[role].includes(n.eventType)
    ? n.supportRequestId
    : null;
}
export function studentTarget(
  route: { name: 'support' | 'support-new' } | { name: 'support-detail'; id: string },
) {
  if (route.name === 'support-detail') return validId(route.id) ? '/support?id=' + route.id : null;
  return route.name === 'support-new' ? '/support?id=new' : '/support';
}
export function staffTarget(detail: { support_request_id?: string | null; status: string }) {
  return validId(detail.support_request_id) &&
    ['UPCOMING', 'CHANGE_PENDING'].includes(detail.status)
    ? '/support?id=' + detail.support_request_id
    : null;
}
