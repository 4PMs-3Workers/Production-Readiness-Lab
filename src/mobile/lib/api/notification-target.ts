import type { MobileNotification, SessionRole } from './contracts';

export const genericSummary = 'Bạn có một thông báo mới';

const appointmentEvents = new Set([
  'APPOINTMENT_CREATED',
  'APPOINTMENT_CANCELLED',
  'APPOINTMENT_OUTCOME_RECORDED',
  'APPOINTMENT_REMINDER_15M',
  'APPOINTMENT_LOCATION_UPDATED',
  'APPOINTMENT_NO_SHOW',
]);
const proposalEvents = new Set([
  'CHANGE_PROPOSAL_CREATED',
  'CHANGE_PROPOSAL_REPLACED',
  'CHANGE_PROPOSAL_ACCEPTED',
  'CHANGE_PROPOSAL_DECLINED',
  'CHANGE_PROPOSAL_EXPIRED',
]);
const intakeEvents = new Set(['SUPPORT_SUBMITTED', 'SUPPORT_RESUBMITTED']);
const ownerEvents = new Set([
  'SUPPORT_INFORMATION_REQUESTED',
  'SUPPORT_CLASSIFIED',
  'SUPPORT_CLOSED',
]);

function validId(id: string | null): id is string {
  return (
    !!id &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) &&
    id !== '00000000-0000-0000-0000-000000000000'
  );
}

export type NoticeReference = Pick<
  MobileNotification,
  'id' | 'eventType' | 'appointmentId' | 'supportRequestId'
>;

export function destinationKey(owner: string, notice: NoticeReference) {
  return (
    owner +
    (notice.supportRequestId
      ? ':support:' + notice.supportRequestId
      : ':appointment:' + notice.appointmentId)
  );
}

export function notificationTarget(role: SessionRole, notice: NoticeReference) {
  const { eventType, appointmentId, supportRequestId } = notice;
  if (validId(supportRequestId) && appointmentId === null) {
    if (role === 'ADMIN' && intakeEvents.has(eventType))
      return {
        kind: 'support',
        id: supportRequestId,
        path: '/admin/support-requests/' + supportRequestId,
        label: 'Xem đề nghị tiếp nhận',
      } as const;
    if (role === 'STUDENT' && ownerEvents.has(eventType))
      return {
        kind: 'support',
        id: supportRequestId,
        path: '/support-requests/' + supportRequestId,
        label: 'Xem đề nghị hỗ trợ',
      } as const;
  }
  if (
    (role !== 'STUDENT' && role !== 'STAFF') ||
    !validId(appointmentId) ||
    supportRequestId !== null
  )
    return null;
  const path = (role === 'STAFF' ? '/staff/me' : '') + '/appointments/' + appointmentId;
  if (proposalEvents.has(eventType))
    return { kind: 'history', id: appointmentId, path, label: 'Xem lịch sử đề xuất' } as const;
  if (appointmentEvents.has(eventType))
    return { kind: 'appointment', id: appointmentId, path, label: 'Xem lịch hẹn' } as const;
  return null;
}
