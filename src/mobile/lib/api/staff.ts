import type {
  MobilePage,
  SessionIdentity,
  StaffAppointment,
  StaffAppointmentDetail,
  StaffAppointmentStatus,
  StaffContext,
  StaffOutcomeStatus,
  StaffProposal,
  StaffProposalBody,
  StaffProposalPage,
  StaffProposalReceipt,
  StaffPurpose,
  StaffRoutingProfile,
  StaffSupportRequestSummary,
  StaffUnavailability,
} from './contracts';
import { MobileApiClient } from './client';
import { MobileApiError } from './errors';
import type { MobileRequestOptions } from './contracts';

type JsonRecord = Record<string, unknown>;

function invalidResponse(): never {
  throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
}

function record(value: unknown): JsonRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return invalidResponse();
  return value as JsonRecord;
}

function text(value: unknown): string {
  if (typeof value !== 'string') return invalidResponse();
  return value;
}

function nullableText(value: unknown): string | null {
  return value === null ? null : text(value);
}

function integer(value: unknown, minimum = 0): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum) return invalidResponse();
  return value as number;
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') return invalidResponse();
  return value;
}

function timestamp(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ||
    !Number.isFinite(Date.parse(value))
  ) {
    return invalidResponse();
  }
  return value;
}

const APPOINTMENT_STATUSES: readonly StaffAppointmentStatus[] = [
  'UPCOMING',
  'CHANGE_PENDING',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
];

function appointmentStatus(value: unknown): StaffAppointmentStatus {
  if (typeof value !== 'string' || !APPOINTMENT_STATUSES.includes(value as StaffAppointmentStatus))
    return invalidResponse();
  return value as StaffAppointmentStatus;
}

function proposalStatus(value: unknown): StaffProposal['status'] {
  if (
    value !== 'PENDING' &&
    value !== 'ACCEPTED' &&
    value !== 'DECLINED' &&
    value !== 'EXPIRED' &&
    value !== 'SUPERSEDED' &&
    value !== 'CANCELLED'
  ) {
    return invalidResponse();
  }
  return value;
}

function parsePage<T>(value: unknown, parseItem: (item: unknown) => T): MobilePage<T> {
  const data = record(value);
  if (!Array.isArray(data.items)) return invalidResponse();
  const page = integer(data.page, 1);
  const pageSize = integer(data.page_size, 1);
  const total = integer(data.total);
  if (pageSize > 100 || data.items.length > pageSize) return invalidResponse();
  return { items: data.items.map(parseItem), page, pageSize, total };
}

function parseAppointment(value: unknown): StaffAppointment {
  const data = record(value);
  return {
    id: text(data.id),
    purposeId: text(data.purpose_id),
    purposeCode: text(data.purpose_code),
    purposeName: text(data.purpose_name),
    studentId: text(data.student_id),
    studentName: text(data.student_name),
    durationMinutes: integer(data.duration_minutes, 1),
    startsAt: timestamp(data.starts_at),
    endsAt: timestamp(data.ends_at),
    location: nullableText(data.location),
    status: appointmentStatus(data.status),
    createdAt: timestamp(data.created_at),
    cancelledAt: data.cancelled_at === null ? null : timestamp(data.cancelled_at),
    outcomeAt: data.outcome_at === null ? null : timestamp(data.outcome_at),
  };
}

function parseAppointmentDetail(value: unknown): StaffAppointmentDetail {
  const data = record(value);
  return {
    ...parseAppointment(data),
    supportRequestId: nullableText(data.support_request_id),
    description: nullableText(data.description),
    cancelledBy: nullableText(data.cancelled_by),
    cancelReason: nullableText(data.cancel_reason),
    outcomeBy: nullableText(data.outcome_by),
  };
}

function parsePurpose(value: unknown): StaffPurpose {
  const data = record(value);
  return {
    id: text(data.id),
    code: text(data.code),
    name: text(data.name),
    durationMinutes: integer(data.duration_minutes, 1),
    requiresFreeText: bool(data.requires_free_text),
    isActive: bool(data.is_active),
    isAccepting: bool(data.is_accepting),
  };
}

function parseUnavailability(value: unknown): StaffUnavailability {
  const data = record(value);
  return {
    id: text(data.id),
    startsAt: timestamp(data.starts_at),
    endsAt: timestamp(data.ends_at),
    createdAt: timestamp(data.created_at),
  };
}

function parseProposal(value: unknown): StaffProposal {
  const data = record(value);
  return {
    id: text(data.id),
    appointmentId: text(data.appointment_id),
    createdBy: text(data.created_by),
    createdVersion: data.created_version === null ? null : integer(data.created_version, 1),
    proposedStartsAt: timestamp(data.proposed_starts_at),
    proposedEndsAt: timestamp(data.proposed_ends_at),
    proposedLocation: nullableText(data.proposed_location),
    status: proposalStatus(data.status),
    createdAt: timestamp(data.created_at),
    expiresAt: timestamp(data.expires_at),
    resolvedAt: data.resolved_at === null ? null : timestamp(data.resolved_at),
    resolvedBy: nullableText(data.resolved_by),
  };
}

function parseProposalPage(value: unknown, appointmentId: string): StaffProposalPage {
  const data = record(value);
  const page = parsePage(data, parseProposal);
  const context = record(data.context);
  const pendingProposalId = nullableText(context.pending_proposal_id);
  const status = appointmentStatus(context.appointment_status);
  if (
    context.appointment_id !== appointmentId ||
    (status === 'CHANGE_PENDING') !== (pendingProposalId !== null)
  ) {
    return invalidResponse();
  }
  return {
    ...page,
    context: {
      appointmentId,
      appointmentStatus: status,
      proposalVersion: integer(context.proposal_version),
      pendingProposalId,
    },
  };
}

function parseProposalReceipt(value: unknown, appointmentId: string): StaffProposalReceipt {
  const data = record(value);
  if (data.appointment_id !== appointmentId) return invalidResponse();
  return {
    id: text(data.id),
    appointmentId,
    createdVersion: integer(data.created_version, 1),
    createdAt: timestamp(data.created_at),
    expiresAt: timestamp(data.expires_at),
  };
}

export async function staffContext(
  api: MobileApiClient,
  identity: SessionIdentity,
  options?: MobileRequestOptions,
): Promise<StaffContext> {
  const data = record(
    await api.staffRequest<unknown>(identity, '/staff/me/context', { signal: options?.signal }),
  );
  const timezone = text(data.timezone);
  const businessDate = text(data.business_date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) return invalidResponse();
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    return invalidResponse();
  }
  return { timezone, businessDate };
}

export async function staffAppointments(
  api: MobileApiClient,
  identity: SessionIdentity,
  query: { page?: number; pageSize?: number; status?: StaffAppointmentStatus; date?: string },
  options?: MobileRequestOptions,
): Promise<MobilePage<StaffAppointment>> {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 20;
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  )
    throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
  const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
  if (query.status) params.set('status', query.status);
  if (query.date) params.set('date', query.date);
  const data = await api.staffRequest<unknown>(
    identity,
    `/staff/me/appointments?${params.toString()}`,
    { signal: options?.signal },
  );
  return parsePage(data, parseAppointment);
}

export async function staffAppointment(
  api: MobileApiClient,
  identity: SessionIdentity,
  id: string,
  options?: MobileRequestOptions,
): Promise<StaffAppointmentDetail> {
  return parseAppointmentDetail(
    await api.staffRequest<unknown>(identity, `/staff/me/appointments/${encodeURIComponent(id)}`, {
      signal: options?.signal,
    }),
  );
}

export async function cancelStaffAppointment(
  api: MobileApiClient,
  identity: SessionIdentity,
  id: string,
  reason: string,
  options?: MobileRequestOptions,
): Promise<void> {
  const data = record(
    await api.staffRequest<unknown>(
      identity,
      `/staff/me/appointments/${encodeURIComponent(id)}/cancel`,
      {
        method: 'POST',
        body: reason.trim() ? { reason } : {},
        signal: options?.signal,
      },
    ),
  );
  if (data.id !== id || data.status !== 'CANCELLED') return invalidResponse();
  timestamp(data.cancelled_at);
}

export async function recordStaffOutcome(
  api: MobileApiClient,
  identity: SessionIdentity,
  id: string,
  status: StaffOutcomeStatus,
  options?: MobileRequestOptions,
): Promise<void> {
  const data = record(
    await api.staffRequest<unknown>(
      identity,
      `/staff/me/appointments/${encodeURIComponent(id)}/outcome`,
      {
        method: 'POST',
        body: { status },
        signal: options?.signal,
      },
    ),
  );
  if (data.id !== id || data.status !== status) return invalidResponse();
  timestamp(data.outcome_at);
}

export async function updateStaffLocation(
  api: MobileApiClient,
  identity: SessionIdentity,
  id: string,
  body: { location: string; expected_location: string | null; expected_proposal_version: number },
  options?: MobileRequestOptions,
): Promise<void> {
  const data = record(
    await api.staffRequest<unknown>(
      identity,
      `/staff/me/appointments/${encodeURIComponent(id)}/location`,
      {
        method: 'PUT',
        body,
        signal: options?.signal,
      },
    ),
  );
  if (
    data.id !== id ||
    data.location !== body.location ||
    typeof data.status !== 'string' ||
    !Number.isSafeInteger(data.proposal_version)
  )
    return invalidResponse();
}

export async function staffProposalHistory(
  api: MobileApiClient,
  identity: SessionIdentity,
  appointmentId: string,
  page = 1,
  options?: MobileRequestOptions,
): Promise<StaffProposalPage> {
  if (!Number.isInteger(page) || page < 1)
    throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
  const data = await api.staffRequest<unknown>(
    identity,
    `/staff/me/appointments/${encodeURIComponent(appointmentId)}/change-proposals?page=${page}&page_size=20`,
    { signal: options?.signal },
  );
  return parseProposalPage(data, appointmentId);
}

export async function createStaffProposal(
  api: MobileApiClient,
  identity: SessionIdentity,
  appointmentId: string,
  body: StaffProposalBody,
  idempotencyKey: string,
  options?: MobileRequestOptions,
): Promise<StaffProposalReceipt> {
  if (!idempotencyKey.trim())
    throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
  const receipt = await api.staffRequest<unknown>(
    identity,
    `/staff/me/appointments/${encodeURIComponent(appointmentId)}/change-proposals`,
    {
      method: 'POST',
      body,
      headers: { 'Idempotency-Key': idempotencyKey },
      signal: options?.signal,
    },
  );
  return parseProposalReceipt(receipt, appointmentId);
}

export async function staffPurposes(
  api: MobileApiClient,
  identity: SessionIdentity,
  page = 1,
  options?: MobileRequestOptions,
): Promise<MobilePage<StaffPurpose>> {
  if (!Number.isInteger(page) || page < 1)
    throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
  return parsePage(
    await api.staffRequest<unknown>(identity, `/staff/me/purposes?page=${page}&page_size=20`, {
      signal: options?.signal,
    }),
    parsePurpose,
  );
}

export async function setStaffPurpose(
  api: MobileApiClient,
  identity: SessionIdentity,
  id: string,
  isAccepting: boolean,
  options?: MobileRequestOptions,
): Promise<StaffPurpose> {
  const purpose = parsePurpose(
    await api.staffRequest<unknown>(identity, `/staff/me/purposes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: { is_accepting: isAccepting },
      signal: options?.signal,
    }),
  );
  if (purpose.id !== id || purpose.isAccepting !== isAccepting) return invalidResponse();
  return purpose;
}

export async function staffUnavailability(
  api: MobileApiClient,
  identity: SessionIdentity,
  page = 1,
  options?: MobileRequestOptions,
): Promise<MobilePage<StaffUnavailability>> {
  if (!Number.isInteger(page) || page < 1)
    throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
  return parsePage(
    await api.staffRequest<unknown>(
      identity,
      `/staff/me/unavailability?page=${page}&page_size=20`,
      { signal: options?.signal },
    ),
    parseUnavailability,
  );
}

export async function createStaffUnavailability(
  api: MobileApiClient,
  identity: SessionIdentity,
  startsAt: string,
  endsAt: string,
  options?: MobileRequestOptions,
): Promise<StaffUnavailability> {
  return parseUnavailability(
    await api.staffRequest<unknown>(identity, '/staff/me/unavailability', {
      method: 'POST',
      body: { starts_at: startsAt, ends_at: endsAt },
      signal: options?.signal,
    }),
  );
}

export async function deleteStaffUnavailability(
  api: MobileApiClient,
  identity: SessionIdentity,
  id: string,
  options?: MobileRequestOptions,
): Promise<void> {
  await api.staffRequest<unknown>(identity, `/staff/me/unavailability/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal: options?.signal,
    expectedStatus: 204,
  });
}

export async function staffRoutingProfile(
  api: MobileApiClient,
  identity: SessionIdentity,
  options?: MobileRequestOptions,
): Promise<StaffRoutingProfile> {
  const data = record(
    await api.staffRequest<unknown>(identity, '/staff/me/routing', { signal: options?.signal }),
  );
  if (!Array.isArray(data.memberships) || !Array.isArray(data.scopes)) return invalidResponse();
  const memberships = data.memberships.map((entry) => {
    const item = record(entry);
    return {
      facultyId: text(item.faculty_id),
      facultyName: text(item.faculty_name),
      facultyActive: bool(item.faculty_active),
      isActive: bool(item.is_active),
    };
  });
  const scopes = data.scopes.map((entry) => {
    const item = record(entry);
    return {
      id: text(item.id),
      facultyId: text(item.faculty_id),
      facultyName: text(item.faculty_name),
      majorId: text(item.major_id),
      majorName: text(item.major_name),
      purposeId: text(item.purpose_id),
      purposeName: text(item.purpose_name),
      catalogActive: bool(item.catalog_active),
      isAccepting: bool(item.is_accepting),
      isActive: bool(item.is_active),
    };
  });
  if (data.user_id !== identity.userId) return invalidResponse();
  return {
    userId: identity.userId,
    revision: integer(data.revision),
    memberships,
    scopes,
  };
}

export async function staffSupportRequestSummary(
  api: MobileApiClient,
  identity: SessionIdentity,
  requestId: string,
  options?: MobileRequestOptions,
): Promise<StaffSupportRequestSummary> {
  const data = record(
    await api.staffRequest<unknown>(
      identity,
      `/staff/me/support-requests/${encodeURIComponent(requestId)}`,
      { signal: options?.signal },
    ),
  );
  if (data.id !== requestId || (data.state !== 'CLASSIFIED' && data.state !== 'BOOKED')) {
    return invalidResponse();
  }
  return { id: requestId, state: data.state, purposeId: text(data.purpose_id) };
}
