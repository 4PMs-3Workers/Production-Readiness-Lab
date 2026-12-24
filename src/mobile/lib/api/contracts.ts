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
