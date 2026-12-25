export const SESSION_ROLES = ['STUDENT', 'STAFF', 'ADMIN'] as const;

export type SessionRole = (typeof SESSION_ROLES)[number];

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: SessionRole;
  sessionGeneration: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface CsrfBootstrap {
  csrfToken: string;
  userId: string;
  sessionGeneration: string;
}

export interface SessionIdentity {
  userId: string;
  role: SessionRole;
  sessionGeneration: string;
}

export interface NotificationReadReceipt {
  id: string;
  readAt: string;
}

export interface MobileNotification {
  id: string;
  eventType: string;
  supportRequestId: string | null;
  appointmentId: string | null;
  appointmentStartsAt: string | null;
  appointmentStatus: string | null;
  appointmentLocation: string | null;
  summary: string;
  createdAt: string;
  readAt: string | null;
}

export type NotificationTimezoneContext = { timezone: string };

export interface MobileNotificationPage {
  items: MobileNotification[];
  page: number;
  pageSize: number;
  total: number;
}

export interface MobileRequestOptions {
  signal?: AbortSignal;
}

export type StaffAppointmentStatus =
  'UPCOMING' | 'CHANGE_PENDING' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW';

export type StaffOutcomeStatus = 'COMPLETED' | 'NO_SHOW';

export type ProposalStatus =
  'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'SUPERSEDED' | 'CANCELLED';

export interface MobilePage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface StaffContext {
  timezone: string;
  businessDate: string;
}

export interface StaffAppointment {
  id: string;
  purposeId: string;
  purposeCode: string;
  purposeName: string;
  studentId: string;
  studentName: string;
  durationMinutes: number;
  startsAt: string;
  endsAt: string;
  location: string | null;
  status: StaffAppointmentStatus;
  createdAt: string;
  cancelledAt: string | null;
  outcomeAt: string | null;
}

export interface StaffAppointmentDetail extends StaffAppointment {
  supportRequestId: string | null;
  description: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  outcomeBy: string | null;
}

export interface StaffProposalContext {
  appointmentId: string;
  appointmentStatus: StaffAppointmentStatus;
  proposalVersion: number;
  pendingProposalId: string | null;
}

export interface StaffProposal {
  id: string;
  appointmentId: string;
  createdBy: string;
  createdVersion: number | null;
  proposedStartsAt: string;
  proposedEndsAt: string;
  proposedLocation: string | null;
  status: ProposalStatus;
  createdAt: string;
  expiresAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export interface StaffProposalPage extends MobilePage<StaffProposal> {
  context: StaffProposalContext;
}

export interface StaffProposalBody extends Record<string, unknown> {
  expected_proposal_version: number;
  expected_pending_proposal_id: string | null;
  proposed_starts_at: string;
  proposed_location: string | null;
}

export interface StaffProposalReceipt {
  id: string;
  appointmentId: string;
  createdVersion: number;
  createdAt: string;
  expiresAt: string;
}

export interface StaffPurpose {
  id: string;
  code: string;
  name: string;
  durationMinutes: number;
  requiresFreeText: boolean;
  isActive: boolean;
  isAccepting: boolean;
}

export interface StaffUnavailability {
  id: string;
  startsAt: string;
  endsAt: string;
  createdAt: string;
}

export interface StaffRoutingMembership {
  facultyId: string;
  facultyName: string;
  facultyActive: boolean;
  isActive: boolean;
}

export interface StaffRoutingScope {
  id: string;
  facultyId: string;
  facultyName: string;
  majorId: string;
  majorName: string;
  purposeId: string;
  purposeName: string;
  catalogActive: boolean;
  isAccepting: boolean;
  isActive: boolean;
}

export interface StaffRoutingProfile {
  userId: string;
  revision: number;
  memberships: StaffRoutingMembership[];
  scopes: StaffRoutingScope[];
}

export interface StaffSupportRequestSummary {
  id: string;
  state: 'CLASSIFIED' | 'BOOKED';
  purposeId: string;
}

export interface StaffRequestOptions extends MobileRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: HeadersInit;
  expectedStatus?: number;
}
