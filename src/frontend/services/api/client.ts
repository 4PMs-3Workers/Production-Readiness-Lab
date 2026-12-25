import type { RoutingWriteBody } from '../routing-contracts';
import {
  parseRoutingCatalog,
  parseRoutingReceipt,
  parseStudentRouting,
  parseStaffRouting,
} from './routing-mapping';
import type {
  AvailableSlotsQuery,
  BookingRequestOptions,
  LoginCredentials,
  ServiceRequestOptions,
} from '../contracts';
import type { Purpose, Staff } from '@/types/booking';
import type {
  Appointment,
  AppointmentDetail,
  AppointmentStatus,
  BookingBody,
  BookingContext,
  AvailabilitySnapshot,
  BookingReceipt,
  Page,
  SessionUser,
  StudentProfile,
} from '@/types/api';
import type {
  StaffAppointment,
  StaffAppointmentDetail,
  StaffAppointmentQuery,
  StaffContext,
  StaffOutcomeStatus,
  StaffLocationBody,
  StaffPage,
  StaffPurpose,
  StaffUnavailability,
  StaffUnavailabilityQuery,
} from '@/services/staff-contracts';
import type {
  NotificationItem,
  NotificationPage,
  NotificationQuery,
} from '@/services/notification-contracts';
import type {
  ProposalAccessOptions,
  ProposalCreateBody,
  ProposalCreateReceipt,
  ProposalHistoryPage,
  ProposalResolution,
  ProposalWriteOptions,
} from '@/services/proposal-contracts';
import { isBusinessDate } from '@/lib/business-time';
import { isUtcConfigurationRevision, parseServiceTimezone } from './booking-context';
import type {
  AdminAccessOptions,
  AdminWriteOptions,
  AdminAccountQuery,
  AccountCreateBody,
  AccountUpdateBody,
  AccountPasswordBody,
} from '@/services/admin-contracts';
import { parseAdminAccount, parseAdminAccountPage } from './admin-account-mapping';
import type {
  AdminPurposeQuery,
  PurposeCreateBody,
  PurposeReplaceBody,
} from '@/services/admin-catalog-contracts';
import type { BookingConfigurationReplaceBody } from '@/services/admin-configuration-contracts';
import { parseAdminPurpose, parseAdminPurposePage, purposeMatches } from './admin-catalog-mapping';
import { copyPolicy, parseAdminConfiguration, policyMatches } from './admin-configuration-mapping';
import { ApiError, BookingRejection } from './errors';
import { parseBookingContext } from './booking-context';
import {
  parseProposalHistory,
  parseProposalReceipt,
  parseProposalResolution,
} from './proposal-mapping';

interface StaffWriteOptions extends ServiceRequestOptions {
  readonly expectedUserId: string;
}

/** A complete proposal POST rejected the operation after checking its saved result. */
export class ProposalRejection extends ApiError {}

function throwProposalFailure(
  error: unknown,
  dispatched: boolean,
  codes: readonly string[],
): never {
  if (dispatched && error instanceof ApiError && error.status === 409 && codes.includes(error.code))
    throw new ProposalRejection(error.code, error.status, error.requestId, error.retryAfter);
  throw error;
}

interface NotificationAccessOptions extends ServiceRequestOptions {
  readonly expectedSessionGeneration?: string;
  readonly expectedUserId?: string;
  readonly expectedRole?: SessionUser['role'];
}

function notificationOwnerHeaders(options?: NotificationAccessOptions): Record<string, string> {
  if (!options?.expectedUserId || !options.expectedRole) return {};
  return {
    'X-Expected-User-ID': options.expectedUserId,
    'X-Expected-Role': options.expectedRole,
  };
}

interface WirePage<T> {
  items: T[];
  page: number;
  page_size: number;
  total: number;
}
interface WirePurpose {
  id: string;
  code: string;
  name: string;
  duration_minutes: number;
  requires_free_text: boolean;
}
interface WireUser {
  id: string;
  name: string;
  email: string;
  role: SessionUser['role'];
}
interface WireStudentProfile extends WireUser {
  student_code: string | null;
  faculty: string | null;
  major: string | null;
  gender: StudentProfile['gender'];
}
interface WireAppointment {
  id: string;
  purpose_id: string;
  purpose_code: string;
  purpose_name: string;
  staff_id: string;
  staff_name: string;
  duration_minutes: number;
  starts_at: string;
  ends_at: string;
  location: string | null;
  status: AppointmentStatus;
  created_at: string;
}
interface WireDetail extends WireAppointment {
  description: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
}
interface WireStaffAppointment {
  id: string;
  purpose_id: string;
  purpose_code: string;
  purpose_name: string;
  student_id: string;
  student_name: string;
  duration_minutes: number;
  starts_at: string;
  ends_at: string;
  location: string | null;
  status: StaffAppointment['status'];
  created_at: string;
  cancelled_at: string | null;
  outcome_at: string | null;
}
interface WireStaffAppointmentDetail extends WireStaffAppointment {
  support_request_id?: string | null;
  description: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  outcome_by: string | null;
}
interface WireStaffPurpose extends WirePurpose {
  is_active: boolean;
  is_accepting: boolean;
}
interface WireStaffUnavailability {
  id: string;
  starts_at: string;
  ends_at: string;
  created_at: string;
}
interface WireNotification {
  support_request_id?: string | null;
  id: string;
  event_type: string;
  summary: string;
  created_at: string;
  read_at: string | null;
  appointment_id: string | null;
  appointment_starts_at: string | null;
  appointment_location?: string | null;
  appointment_status: AppointmentStatus | null;
}

const STAFF_APPOINTMENT_STATUSES = [
  'UPCOMING',
  'CHANGE_PENDING',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
] as const;

export type RoomItem = { id: string; name: string };
function parseRoom(value: unknown): RoomItem {
  requireContract(
    typeof value === 'object' &&
      value !== null &&
      'id' in value &&
      typeof value.id === 'string' &&
      'name' in value &&
      typeof value.name === 'string' &&
      value.name.trim(),
  );
  return { id: value.id, name: value.name };
}
function requireContract(condition: unknown): asserts condition {
  if (!condition) throw new ApiError('SERVICE_UNAVAILABLE');
}

function mapPage<T, U>(data: WirePage<T>, convert: (item: T) => U): Page<U> {
  requireContract(
    Array.isArray(data.items) &&
      Number.isInteger(data.page) &&
      data.page > 0 &&
      Number.isInteger(data.page_size) &&
      data.page_size > 0 &&
      Number.isInteger(data.total) &&
      data.total >= 0,
  );
  return {
    items: data.items.map(convert),
    page: data.page,
    pageSize: data.page_size,
    total: data.total,
  };
}
function purpose(data: WirePurpose): Purpose {
  return {
    id: data.id,
    code: data.code,
    name: data.name,
    durationMinutes: data.duration_minutes,
    requiresFreeText: data.requires_free_text,
  };
}
function user(data: WireUser): Omit<SessionUser, 'sessionGeneration'> {
  requireContract(
    data &&
      typeof data.id === 'string' &&
      data.id.length > 0 &&
      typeof data.name === 'string' &&
      typeof data.email === 'string' &&
      ['STUDENT', 'STAFF', 'ADMIN'].includes(data.role),
  );
  return { id: data.id, displayName: data.name, email: data.email, role: data.role };
}
function authenticatedUser(data: WireUser & { session_generation: string }): SessionUser {
  const identity = user(data);
  requireContract(
    typeof data.session_generation === 'string' && /^[\w-]{43}$/.test(data.session_generation),
  );
  return { ...identity, sessionGeneration: data.session_generation };
}
function appointment(data: WireAppointment): Appointment {
  return {
    id: data.id,
    purpose: {
      id: data.purpose_id,
      code: data.purpose_code,
      name: data.purpose_name,
      durationMinutes: data.duration_minutes,
      requiresFreeText: false,
    },
    staff: { id: data.staff_id, displayName: data.staff_name },
    startsAt: data.starts_at,
    endsAt: data.ends_at,
    location: data.location,
    status: data.status,
    createdAt: data.created_at,
  };
}
function staffAppointment(data: WireStaffAppointment): StaffAppointment {
  requireContract(
    data &&
      typeof data.id === 'string' &&
      typeof data.purpose_id === 'string' &&
      typeof data.purpose_code === 'string' &&
      typeof data.purpose_name === 'string' &&
      typeof data.student_id === 'string' &&
      typeof data.student_name === 'string' &&
      Number.isInteger(data.duration_minutes) &&
      typeof data.starts_at === 'string' &&
      typeof data.ends_at === 'string' &&
      (data.location === null || typeof data.location === 'string') &&
      STAFF_APPOINTMENT_STATUSES.includes(data.status) &&
      typeof data.created_at === 'string',
  );
  return {
    id: data.id,
    purposeId: data.purpose_id,
    purposeCode: data.purpose_code,
    purposeName: data.purpose_name,
    studentId: data.student_id,
    studentName: data.student_name,
    durationMinutes: data.duration_minutes,
    startsAt: data.starts_at,
    endsAt: data.ends_at,
    location: data.location,
    status: data.status,
    createdAt: data.created_at,
    cancelledAt: data.cancelled_at,
    outcomeAt: data.outcome_at,
  };
}
function staffPurpose(data: WireStaffPurpose): StaffPurpose {
  requireContract(
    data &&
      typeof data.id === 'string' &&
      typeof data.code === 'string' &&
      typeof data.name === 'string' &&
      Number.isInteger(data.duration_minutes) &&
      typeof data.requires_free_text === 'boolean' &&
      typeof data.is_active === 'boolean' &&
      typeof data.is_accepting === 'boolean',
  );
  return {
    id: data.id,
    code: data.code,
    name: data.name,
    durationMinutes: data.duration_minutes,
    requiresFreeText: data.requires_free_text,
    isActive: data.is_active,
    isAccepting: data.is_accepting,
  };
}
function staffUnavailability(data: WireStaffUnavailability): StaffUnavailability {
  requireContract(
    data &&
      typeof data.id === 'string' &&
      typeof data.starts_at === 'string' &&
      typeof data.ends_at === 'string' &&
      typeof data.created_at === 'string',
  );
  return {
    id: data.id,
    startsAt: data.starts_at,
    endsAt: data.ends_at,
    createdAt: data.created_at,
  };
}
function notification(data: WireNotification): NotificationItem {
  requireContract(
    data &&
      typeof data.id === 'string' &&
      data.id.length > 0 &&
      typeof data.event_type === 'string' &&
      data.event_type.length > 0 &&
      typeof data.summary === 'string' &&
      typeof data.created_at === 'string' &&
      (data.read_at === null || typeof data.read_at === 'string') &&
      (data.appointment_id === null || typeof data.appointment_id === 'string') &&
      (data.appointment_starts_at === null || typeof data.appointment_starts_at === 'string') &&
      (data.appointment_location == null || typeof data.appointment_location === 'string') &&
      (data.appointment_status === null ||
        STAFF_APPOINTMENT_STATUSES.includes(data.appointment_status)),
  );
  return {
    id: data.id,
    eventType: data.event_type,
    summary: data.summary,
    createdAt: data.created_at,
    readAt: data.read_at,
    appointmentId: data.appointment_id,
    ...(data.support_request_id ? { supportRequestId: data.support_request_id } : {}),
    appointmentStartsAt: data.appointment_starts_at,
    ...((data.event_type === 'APPOINTMENT_CREATED' ||
      data.event_type === 'APPOINTMENT_REMINDER_15M' ||
      data.event_type === 'APPOINTMENT_LOCATION_UPDATED') &&
    data.appointment_id &&
    data.appointment_location
      ? { appointmentLocation: data.appointment_location }
      : {}),
    appointmentStatus: data.appointment_status,
  };
}

export class ApiServices {
  private scope = new AbortController();
  private onInvalidSession?: () => void;

  setInvalidSessionHandler(handler?: () => void) {
    this.onInvalidSession = handler;
  }
  invalidateSession() {
    this.onInvalidSession?.();
  }

  constructor(
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
    private readonly timeoutMs = 15_000,
  ) {}

  get sessionSignal(): AbortSignal {
    return this.scope.signal;
  }

  clearSession() {
    this.scope.abort();
    this.scope = new AbortController();
  }

  private async request<T>(
    path: string,
    options: ServiceRequestOptions = {},
    init: RequestInit = {},
    onDispatch?: () => void,
    expectedStatus?: number,
  ): Promise<T> {
    const deadline = new AbortController();
    const scopeSignal = this.scope.signal;
    const signal = AbortSignal.any([
      scopeSignal,
      deadline.signal,
      ...(options.signal ? [options.signal] : []),
    ]);
    const timer = setTimeout(() => deadline.abort(), this.timeoutMs);
    try {
      signal.throwIfAborted();
      onDispatch?.();
      const response = await this.fetcher(`/api/v1${path}`, {
        ...init,
        headers: { Accept: 'application/json', ...init.headers },
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal,
      });
      signal.throwIfAborted();
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        signal.throwIfAborted();
        const code =
          typeof body?.error?.code === 'string' ? body.error.code : 'SERVICE_UNAVAILABLE';
        const requestId = response.headers.get('X-Request-ID') ?? undefined;
        if (code === 'INVALID_SESSION' || code === 'ACCOUNT_CHANGED') this.onInvalidSession?.();
        throw new ApiError(
          code,
          response.status,
          requestId,
          response.headers.get('Retry-After') ?? undefined,
        );
      }
      if (expectedStatus !== undefined && response.status !== expectedStatus)
        throw new ApiError('UNEXPECTED_RESPONSE');
      if (response.status === 204) return undefined as T;
      const data = (await response.json()) as T;
      signal.throwIfAborted();
      return data;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (options.signal?.aborted || scopeSignal.aborted)
        throw new DOMException('Request cancelled', 'AbortError');
      throw new ApiError(deadline.signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }

  private async write<T>(
    path: string,
    body: object | undefined,
    options?: ServiceRequestOptions,
    headers: Record<string, string> = {},
    expectedUserId?: string,
    onDispatch?: () => void,
    method: 'POST' | 'PUT' | 'DELETE' | 'PATCH' = 'POST',
    expectedRole: SessionUser['role'] = 'STUDENT',
    expectedSessionGeneration?: string,
    expectedStatus?: number,
  ): Promise<T> {
    const signal = AbortSignal.any([
      this.scope.signal,
      ...(options?.signal ? [options.signal] : []),
    ]);
    const scopedOptions = { signal };
    const csrf = await this.request<{
      csrf_token: string;
      user_id: string;
      session_generation: string;
    }>('/auth/csrf', scopedOptions);
    requireContract(typeof csrf.csrf_token === 'string' && csrf.csrf_token.length > 0);
    if (expectedUserId !== undefined) {
      // The owner and signed token come from the same authenticated backend context.
      // Keep this exact token: a later cookie switch must fail the server's CSRF check.
      requireContract(typeof csrf.user_id === 'string' && csrf.user_id.length > 0);
      if (
        csrf.user_id !== expectedUserId ||
        (expectedSessionGeneration !== undefined &&
          csrf.session_generation !== expectedSessionGeneration)
      ) {
        this.onInvalidSession?.();
        throw new ApiError('ACCOUNT_CHANGED', 401);
      }
      const verified = await this.me(scopedOptions);
      if (
        verified.id !== expectedUserId ||
        verified.role !== expectedRole ||
        (expectedSessionGeneration !== undefined &&
          verified.sessionGeneration !== expectedSessionGeneration)
      ) {
        this.onInvalidSession?.();
        throw new ApiError('ACCOUNT_CHANGED', 401);
      }
    }
    signal.throwIfAborted();
    return this.request(
      path,
      scopedOptions,
      {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf.csrf_token,
          ...headers,
        },
      },
      onDispatch,
      expectedStatus,
    );
  }

  async me(options?: ServiceRequestOptions) {
    return authenticatedUser(
      await this.request<WireUser & { session_generation: string }>('/auth/me', options),
    );
  }
  private async verifyAdmin(options: AdminAccessOptions) {
    options.signal?.throwIfAborted();
    const actor = await this.me(options);
    options.signal?.throwIfAborted();
    if (
      actor.id !== options.expectedUserId ||
      actor.role !== 'ADMIN' ||
      actor.sessionGeneration !== options.expectedSessionGeneration
    ) {
      this.invalidateSession();
      throw new ApiError('ACCOUNT_CHANGED', 401);
    }
  }
  async listAdminAccounts(query: AdminAccountQuery, options: AdminAccessOptions) {
    const scoped = {
      ...options,
      signal: AbortSignal.any([this.scope.signal, ...(options.signal ? [options.signal] : [])]),
    };
    const params = new URLSearchParams({
      page: String(query.page),
      page_size: String(query.pageSize ?? 20),
    });
    if (query.role) params.set('role', query.role);
    if (query.isActive !== undefined) params.set('is_active', String(query.isActive));
    if (query.search?.trim()) params.set('search', query.search.trim());
    await this.verifyAdmin(scoped);
    const data = await this.request<unknown>(`/admin/accounts?${params}`, scoped);
    await this.verifyAdmin(scoped);
    return parseAdminAccountPage(data);
  }
  private async adminRead(path: string, options: AdminAccessOptions) {
    const scoped = {
      ...options,
      signal: AbortSignal.any([this.scope.signal, ...(options.signal ? [options.signal] : [])]),
    };
    await this.verifyAdmin(scoped);
    const data = await this.request<unknown>(path, scoped);
    await this.verifyAdmin(scoped);
    return data;
  }
  async listAdminRooms(options: AdminAccessOptions) {
    const rows = await this.adminRead('/admin/rooms', options);
    requireContract(Array.isArray(rows));
    return rows.map(parseRoom);
  }
  async listStaffRooms(options: ProposalAccessOptions) {
    await this.verifyProposalOwner(options);
    const rows = await this.request<unknown>('/staff/me/rooms', options);
    await this.verifyProposalOwner(options);
    requireContract(Array.isArray(rows));
    return rows.map(parseRoom);
  }
  async changeRoom(room: RoomItem | null, name: string | null, options: AdminWriteOptions) {
    const body = room ? { id: room.id, expected_name: room.name, name } : { name };
    return parseRoom(
      await this.write<unknown>(
        '/admin/rooms',
        body,
        options,
        {},
        options.expectedUserId,
        options.onDispatch,
        'POST',
        'ADMIN',
        options.expectedSessionGeneration,
      ),
    );
  }
  async listAdminRouting(kind: 'faculties' | 'majors', page: number, options: AdminAccessOptions) {
    return parseRoutingCatalog(
      await this.adminRead(`/admin/routing?kind=${kind}&page=${page}&page_size=100`, options),
    );
  }
  async adminStudentRouting(id: string, options: AdminAccessOptions) {
    const profile = parseStudentRouting(
      await this.adminRead(`/admin/routing/students/${encodeURIComponent(id)}`, options),
    );
    requireContract(profile.user_id === id);
    return profile;
  }
  async adminStaffRouting(id: string, options: AdminAccessOptions) {
    const profile = parseStaffRouting(
      await this.adminRead(`/admin/routing/staff/${encodeURIComponent(id)}`, options),
    );
    requireContract(profile.user_id === id);
    return profile;
  }
  async putAdminRouting(
    kind: 'faculties' | 'majors' | 'students' | 'staff',
    id: string,
    body: RoutingWriteBody,
    options: AdminWriteOptions,
  ) {
    const result = parseRoutingReceipt(
      await this.write<unknown>(
        `/admin/routing/${kind}/${encodeURIComponent(id)}`,
        structuredClone(body),
        options,
        {},
        options.expectedUserId,
        options.onDispatch,
        'PUT',
        'ADMIN',
        options.expectedSessionGeneration,
        200,
      ),
    );
    requireContract(result.revision >= body.expected_revision);
    return result;
  }
  async myStudentRouting(expected: SessionUser, options?: ServiceRequestOptions) {
    const result = parseStudentRouting(
      await this.request<unknown>('/students/me/routing', options),
    );
    requireContract(result.user_id === expected.id && expected.role === 'STUDENT');
    return result;
  }
  async myStaffRouting(expected: SessionUser, options?: ServiceRequestOptions) {
    const result = parseStaffRouting(await this.request<unknown>('/staff/me/routing', options));
    requireContract(result.user_id === expected.id && expected.role === 'STAFF');
    return result;
  }
  async listAdminPurposes(query: AdminPurposeQuery, options: AdminAccessOptions) {
    const params = new URLSearchParams({
      page: String(query.page),
      page_size: String(query.pageSize ?? 20),
    });
    if (query.isActive !== undefined) params.set('is_active', String(query.isActive));
    return parseAdminPurposePage(await this.adminRead(`/admin/purposes?${params}`, options));
  }
  async getAdminPurpose(id: string, options: AdminAccessOptions) {
    const purpose = parseAdminPurpose(
      await this.adminRead(`/admin/purposes/${encodeURIComponent(id)}`, options),
    );
    requireContract(purpose.id === id);
    return purpose;
  }
  async createAdminPurpose(body: PurposeCreateBody, options: AdminWriteOptions) {
    const payload: PurposeCreateBody = {
      code: body.code,
      name: body.name.trim(),
      duration_minutes: body.duration_minutes,
      requires_free_text: body.requires_free_text,
      is_active: body.is_active,
    };
    const purpose = parseAdminPurpose(
      await this.write<unknown>(
        '/admin/purposes',
        payload,
        options,
        {},
        options.expectedUserId,
        options.onDispatch,
        'POST',
        'ADMIN',
        options.expectedSessionGeneration,
      ),
    );
    requireContract(purpose.code === payload.code && purposeMatches(purpose, payload));
    return purpose;
  }
  async replaceAdminPurpose(id: string, body: PurposeReplaceBody, options: AdminWriteOptions) {
    const payload: PurposeReplaceBody = {
      expected_updated_at: body.expected_updated_at,
      name: body.name.trim(),
      duration_minutes: body.duration_minutes,
      requires_free_text: body.requires_free_text,
      is_active: body.is_active,
    };
    const purpose = parseAdminPurpose(
      await this.write<unknown>(
        `/admin/purposes/${encodeURIComponent(id)}`,
        payload,
        options,
        {},
        options.expectedUserId,
        options.onDispatch,
        'PUT',
        'ADMIN',
        options.expectedSessionGeneration,
      ),
    );
    requireContract(purpose.id === id && purposeMatches(purpose, payload));
    return purpose;
  }
  async getAdminBookingConfiguration(options: AdminAccessOptions) {
    return parseAdminConfiguration(await this.adminRead('/admin/booking-configuration', options));
  }
  async replaceAdminBookingConfiguration(
    body: BookingConfigurationReplaceBody,
    options: AdminWriteOptions,
  ) {
    const payload: BookingConfigurationReplaceBody = {
      ...copyPolicy(body),
      expected_updated_at: body.expected_updated_at,
    };
    const configuration = parseAdminConfiguration(
      await this.write<unknown>(
        '/admin/booking-configuration',
        payload,
        options,
        {},
        options.expectedUserId,
        options.onDispatch,
        'PUT',
        'ADMIN',
        options.expectedSessionGeneration,
      ),
    );
    requireContract(policyMatches(configuration, payload));
    return configuration;
  }
  async createAdminAccount(body: AccountCreateBody, options: AdminWriteOptions) {
    const payload = { ...body };
    return parseAdminAccount(
      await this.write<unknown>(
        '/admin/accounts',
        payload,
        options,
        {},
        options.expectedUserId,
        options.onDispatch,
        'POST',
        'ADMIN',
        options.expectedSessionGeneration,
      ),
    );
  }
  async updateAdminAccount(id: string, body: AccountUpdateBody, options: AdminWriteOptions) {
    const payload = { ...body };
    const account = parseAdminAccount(
      await this.write<unknown>(
        `/admin/accounts/${encodeURIComponent(id)}`,
        payload,
        options,
        {},
        options.expectedUserId,
        options.onDispatch,
        'PATCH',
        'ADMIN',
        options.expectedSessionGeneration,
      ),
    );
    requireContract(account.id === id);
    return account;
  }
  async resetAdminAccountPassword(
    id: string,
    body: AccountPasswordBody,
    options: AdminWriteOptions,
  ) {
    const payload = { ...body };
    const account = parseAdminAccount(
      await this.write<unknown>(
        `/admin/accounts/${encodeURIComponent(id)}/password`,
        payload,
        options,
        {},
        options.expectedUserId,
        options.onDispatch,
        'POST',
        'ADMIN',
        options.expectedSessionGeneration,
      ),
    );
    requireContract(account.id === id);
    return account;
  }
  changePassword(
    currentPassword: string,
    newPassword: string,
    user: SessionUser,
    options?: ServiceRequestOptions,
  ) {
    return this.write<void>(
      '/auth/password',
      { current_password: currentPassword, new_password: newPassword },
      options,
      {},
      user.id,
      undefined,
      'POST',
      user.role,
      user.sessionGeneration,
      204,
    );
  }
  async login(credentials: LoginCredentials, options?: ServiceRequestOptions) {
    return authenticatedUser(
      await this.request<WireUser & { session_generation: string }>('/auth/login', options, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      }),
    );
  }
  logout(options?: ServiceRequestOptions, expectedUser?: SessionUser) {
    return this.write<void>(
      '/auth/logout',
      {},
      options,
      {},
      expectedUser?.id,
      undefined,
      'POST',
      expectedUser?.role ?? 'STUDENT',
      expectedUser?.sessionGeneration,
      204,
    );
  }
  async context(options?: ServiceRequestOptions): Promise<BookingContext> {
    return parseBookingContext(await this.request<unknown>('/booking-context', options));
  }
  async serviceTimezone(options?: ServiceRequestOptions): Promise<string> {
    return parseServiceTimezone(await this.request<unknown>('/booking-context', options));
  }
  async staffContext(options?: ServiceRequestOptions): Promise<StaffContext> {
    const data = await this.request<{ timezone: string; business_date: string }>(
      '/staff/me/context',
      options,
    );
    try {
      new Intl.DateTimeFormat('en', { timeZone: data.timezone });
    } catch {
      throw new ApiError('SERVICE_UNAVAILABLE');
    }
    requireContract(typeof data.timezone === 'string' && isBusinessDate(data.business_date));
    return { timezone: data.timezone, businessDate: data.business_date };
  }
  async profile(options?: ServiceRequestOptions): Promise<StudentProfile> {
    const data = await this.request<WireStudentProfile>('/students/me', options);
    const identity = user(data);
    requireContract(
      identity.role === 'STUDENT' &&
        [data.student_code, data.faculty, data.major].every(
          (value) => value === null || typeof value === 'string',
        ) &&
        (data.gender === null || ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'].includes(data.gender)),
    );
    return {
      id: identity.id,
      displayName: identity.displayName,
      email: identity.email,
      studentCode: data.student_code,
      faculty: data.faculty,
      major: data.major,
      gender: data.gender,
    };
  }
  async purposes(page = 1, options?: ServiceRequestOptions): Promise<Page<Purpose>> {
    return mapPage(
      await this.request<WirePage<WirePurpose>>(`/purposes?page=${page}&page_size=20`, options),
      purpose,
    );
  }
  async staff(purposeId: string, page = 1, options?: ServiceRequestOptions): Promise<Page<Staff>> {
    return mapPage(
      await this.request<
        WirePage<{
          id: string;
          name: string;
          faculty_id: string;
          faculty_name: string;
          major_id: string;
          major_name: string;
        }>
      >(`/staff?purpose_id=${encodeURIComponent(purposeId)}&page=${page}&page_size=20`, options),
      (staff) => {
        requireContract(
          typeof staff.faculty_name === 'string' &&
            typeof staff.major_name === 'string' &&
            typeof staff.faculty_id === 'string' &&
            typeof staff.major_id === 'string',
        );
        return {
          id: staff.id,
          displayName: staff.name,
          facultyName: staff.faculty_name,
          specialtyName: staff.major_name,
        };
      },
    );
  }
  async slots(
    query: AvailableSlotsQuery,
    options?: ServiceRequestOptions,
  ): Promise<AvailabilitySnapshot> {
    const params = new URLSearchParams({
      purpose_id: query.purposeId,
      staff_id: query.staffId,
      date: query.date,
    });
    const data = await this.request<{
      date: string;
      timezone: string;
      configuration_revision?: string;
      slots: { starts_at: string; ends_at: string }[];
    }>(`/availability?${params}`, options);
    const hasConfigurationRevision = Object.prototype.hasOwnProperty.call(
      data,
      'configuration_revision',
    );
    requireContract(
      isBusinessDate(data.date) &&
        typeof data.timezone === 'string' &&
        (!hasConfigurationRevision || isUtcConfigurationRevision(data.configuration_revision)) &&
        Array.isArray(data.slots),
    );
    try {
      new Intl.DateTimeFormat('en', { timeZone: data.timezone });
    } catch {
      throw new ApiError('SERVICE_UNAVAILABLE');
    }
    return {
      date: data.date,
      timezone: data.timezone,
      configurationRevision: hasConfigurationRevision ? data.configuration_revision! : null,
      slots: data.slots.map((slot) => ({
        id: `${query.purposeId}:${query.staffId}:${data.date}:${slot.starts_at}:${slot.ends_at}`,
        purposeId: query.purposeId,
        staffId: query.staffId,
        date: data.date,
        startsAt: slot.starts_at,
        endsAt: slot.ends_at,
        location: null,
      })),
    };
  }
  async create(body: BookingBody, key: string, userId: string, options?: BookingRequestOptions) {
    let dispatched = false;
    let receipt: BookingReceipt;
    try {
      receipt = await this.write<BookingReceipt>(
        '/appointments',
        body,
        options,
        { 'Idempotency-Key': key },
        userId,
        () => {
          dispatched = true;
          options?.onDispatch?.();
        },
      );
    } catch (error) {
      // These business conflicts are evaluated after idempotent replay lookup.
      // Auth/bootstrap errors, input validation and transport failures remain ambiguous.
      if (
        dispatched &&
        error instanceof ApiError &&
        error.status === 409 &&
        [
          'BOOKING_CONFLICT',
          'BOOKING_QUOTA_EXCEEDED',
          'STAFF_NOT_ELIGIBLE',
          'STUDENT_ROUTING_PROFILE_REQUIRED',
        ].includes(error.code)
      )
        throw new BookingRejection(error.code, error.status, error.requestId, error.retryAfter);
      throw error;
    }
    requireContract(
      receipt &&
        typeof receipt.id === 'string' &&
        receipt.id.length > 0 &&
        receipt.status === 'UPCOMING' &&
        typeof receipt.created_at === 'string',
    );
    return receipt;
  }
  async appointments(
    page = 1,
    status?: AppointmentStatus,
    options?: ServiceRequestOptions,
  ): Promise<Page<Appointment>> {
    const params = new URLSearchParams({
      page: String(page),
      page_size: '20',
      ...(status ? { status } : {}),
    });
    return mapPage(
      await this.request<WirePage<WireAppointment>>(`/appointments?${params}`, options),
      appointment,
    );
  }
  async detail(id: string, options?: ServiceRequestOptions): Promise<AppointmentDetail> {
    const data = await this.request<WireDetail>(`/appointments/${encodeURIComponent(id)}`, options);
    return {
      ...appointment(data),
      description: data.description,
      cancelledAt: data.cancelled_at,
      cancelReason: data.cancel_reason,
    };
  }
  async supportRead<T>(user: SessionUser, path: string, signal: AbortSignal): Promise<T> {
    const options = { expectedUserId: user.id, expectedRole: user.role, signal };
    const data = await this.request<T>(path, options, {
      headers: notificationOwnerHeaders(options),
    });
    const live = await this.me(options);
    if (
      live.id !== user.id ||
      live.role !== user.role ||
      live.sessionGeneration !== user.sessionGeneration
    ) {
      this.invalidateSession();
      throw new ApiError('ACCOUNT_CHANGED', 409);
    }
    return data;
  }
  async supportWrite(
    user: SessionUser,
    path: string,
    body: object,
    key: string,
    signal: AbortSignal,
  ) {
    const data = await this.write<import('../support-contracts').Receipt>(
      path,
      body,
      { signal },
      {
        'Idempotency-Key': key,
        ...notificationOwnerHeaders({ expectedRole: user.role, expectedUserId: user.id }),
      },
      user.id,
      undefined,
      'POST',
      user.role,
      user.sessionGeneration,
    );
    requireContract(data && typeof data.id === 'string' && Number.isSafeInteger(data.version));
    return data;
  }
  async notificationPage(
    query: NotificationQuery,
    options?: NotificationAccessOptions,
  ): Promise<NotificationPage> {
    await this.verifyNotificationOwner(options);
    const params = new URLSearchParams({
      page: String(query.page),
      page_size: String(query.pageSize),
      unread_only: String(query.unreadOnly),
    });
    const page = mapPage(
      await this.request<WirePage<WireNotification>>(`/notifications?${params}`, options, {
        headers: notificationOwnerHeaders(options),
      }),
      notification,
    );
    await this.verifyNotificationOwner(options);
    return page;
  }
  private async verifyNotificationOwner(options?: NotificationAccessOptions) {
    if (!options?.expectedUserId || !options.expectedRole) return;
    const currentUser = await this.me(options);
    if (
      currentUser.id !== options.expectedUserId ||
      currentUser.role !== options.expectedRole ||
      (options.expectedSessionGeneration !== undefined &&
        currentUser.sessionGeneration !== options.expectedSessionGeneration)
    ) {
      this.invalidateSession();
      throw new ApiError('ACCOUNT_CHANGED', 401);
    }
  }
  async markNotificationRead(id: string, options?: NotificationAccessOptions) {
    const currentUser = await this.me(options);
    if (
      options?.expectedUserId &&
      (currentUser.id !== options.expectedUserId ||
        currentUser.role !== options.expectedRole ||
        (options.expectedSessionGeneration !== undefined &&
          currentUser.sessionGeneration !== options.expectedSessionGeneration))
    ) {
      this.invalidateSession();
      throw new ApiError('ACCOUNT_CHANGED', 401);
    }
    const result = await this.write<{ id: string; read_at: string }>(
      `/notifications/${encodeURIComponent(id)}/read`,
      {},
      options,
      notificationOwnerHeaders(options),
      currentUser.id,
      undefined,
      'POST',
      currentUser.role,
      options?.expectedSessionGeneration,
    );
    requireContract(result && result.id === id && typeof result.read_at === 'string');
    return { id: result.id, readAt: result.read_at };
  }
  cancel(id: string, reason: string | undefined, options?: ServiceRequestOptions) {
    return this.write<{ id: string; status: 'CANCELLED'; cancelled_at: string }>(
      `/appointments/${encodeURIComponent(id)}/cancel`,
      reason === undefined ? {} : { reason },
      options,
    );
  }
  async staffAppointments(
    query: StaffAppointmentQuery = {},
    options?: ServiceRequestOptions,
  ): Promise<StaffPage<StaffAppointment>> {
    const params = new URLSearchParams({
      page: String(query.page ?? 1),
      page_size: String(query.pageSize ?? 20),
      ...(query.status ? { status: query.status } : {}),
      ...(query.date ? { date: query.date } : {}),
    });
    return mapPage(
      await this.request<WirePage<WireStaffAppointment>>(
        `/staff/me/appointments?${params}`,
        options,
      ),
      staffAppointment,
    );
  }
  async staffAppointment(
    id: string,
    options?: ServiceRequestOptions,
  ): Promise<StaffAppointmentDetail> {
    const data = await this.request<WireStaffAppointmentDetail>(
      `/staff/me/appointments/${encodeURIComponent(id)}`,
      options,
    );
    return {
      ...staffAppointment(data),
      ...(data.support_request_id ? { supportRequestId: data.support_request_id } : {}),
      description: data.description,
      cancelledBy: data.cancelled_by,
      cancelReason: data.cancel_reason,
      outcomeBy: data.outcome_by,
    };
  }
  updateStaffLocation(id: string, body: StaffLocationBody, options: StaffWriteOptions) {
    return this.write<{ id: string; location: string; status: string; proposal_version: number }>(
      `/staff/me/appointments/${encodeURIComponent(id)}/location`,
      { ...body },
      options,
      {},
      options.expectedUserId,
      undefined,
      'PUT',
      'STAFF',
    );
  }
  cancelStaffAppointment(id: string, reason: string | undefined, options: StaffWriteOptions) {
    return this.write<{ id: string; status: 'CANCELLED'; cancelled_at: string }>(
      `/staff/me/appointments/${encodeURIComponent(id)}/cancel`,
      reason === undefined ? {} : { reason },
      options,
      {},
      options.expectedUserId,
      undefined,
      'POST',
      'STAFF',
    );
  }
  recordStaffOutcome(id: string, status: StaffOutcomeStatus, options: StaffWriteOptions) {
    return this.write<{ id: string; status: StaffOutcomeStatus; outcome_at: string }>(
      `/staff/me/appointments/${encodeURIComponent(id)}/outcome`,
      { status },
      options,
      {},
      options.expectedUserId,
      undefined,
      'POST',
      'STAFF',
    );
  }
  async staffPurposes(page = 1, options?: ServiceRequestOptions): Promise<StaffPage<StaffPurpose>> {
    return mapPage(
      await this.request<WirePage<WireStaffPurpose>>(
        `/staff/me/purposes?page=${page}&page_size=20`,
        options,
      ),
      staffPurpose,
    );
  }
  async setStaffPurpose(
    id: string,
    isAccepting: boolean,
    options: StaffWriteOptions,
  ): Promise<StaffPurpose> {
    return staffPurpose(
      await this.write<WireStaffPurpose>(
        `/staff/me/purposes/${encodeURIComponent(id)}`,
        { is_accepting: isAccepting },
        options,
        {},
        options.expectedUserId,
        undefined,
        'PUT',
        'STAFF',
      ),
    );
  }
  async staffUnavailability(
    query: StaffUnavailabilityQuery = {},
    options?: ServiceRequestOptions,
  ): Promise<StaffPage<StaffUnavailability>> {
    const params = new URLSearchParams({
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
      page: String(query.page ?? 1),
      page_size: String(query.pageSize ?? 20),
    });
    return mapPage(
      await this.request<WirePage<WireStaffUnavailability>>(
        `/staff/me/unavailability?${params}`,
        options,
      ),
      staffUnavailability,
    );
  }
  async createStaffUnavailability(
    startsAt: string,
    endsAt: string,
    options: StaffWriteOptions,
  ): Promise<StaffUnavailability> {
    return staffUnavailability(
      await this.write<WireStaffUnavailability>(
        '/staff/me/unavailability',
        { starts_at: startsAt, ends_at: endsAt },
        options,
        {},
        options.expectedUserId,
        undefined,
        'POST',
        'STAFF',
      ),
    );
  }
  deleteStaffUnavailability(id: string, options: StaffWriteOptions) {
    return this.write<void>(
      `/staff/me/unavailability/${encodeURIComponent(id)}`,
      undefined,
      options,
      {},
      options.expectedUserId,
      undefined,
      'DELETE',
      'STAFF',
    );
  }

  private async verifyProposalOwner(options: ProposalAccessOptions) {
    const current = await this.me(options);
    if (current.id !== options.expectedUserId || current.role !== options.expectedRole) {
      this.invalidateSession();
      throw new ApiError('ACCOUNT_CHANGED', 401);
    }
  }

  async proposalHistory(
    appointmentId: string,
    page: number,
    options: ProposalAccessOptions,
  ): Promise<ProposalHistoryPage> {
    const scopedOptions: ProposalAccessOptions = {
      ...options,
      signal: AbortSignal.any([this.scope.signal, ...(options.signal ? [options.signal] : [])]),
    };
    await this.verifyProposalOwner(scopedOptions);
    const prefix =
      scopedOptions.expectedRole === 'STAFF' ? '/staff/me/appointments' : '/appointments';
    const result = await this.request<unknown>(
      `${prefix}/${encodeURIComponent(appointmentId)}/change-proposals?page=${page}&page_size=20`,
      scopedOptions,
    );
    await this.verifyProposalOwner(scopedOptions);
    return parseProposalHistory(result, appointmentId);
  }

  async createProposal(
    appointmentId: string,
    body: ProposalCreateBody,
    key: string,
    options: ProposalWriteOptions,
  ): Promise<ProposalCreateReceipt> {
    // Capture the intention before CSRF/account awaits. Never refresh its preconditions on retry.
    const payload: ProposalCreateBody = {
      expected_proposal_version: body.expected_proposal_version,
      expected_pending_proposal_id: body.expected_pending_proposal_id,
      proposed_starts_at: body.proposed_starts_at,
      proposed_location: body.proposed_location,
    };
    let dispatched = false;
    let receipt: unknown;
    try {
      receipt = await this.write<unknown>(
        `/staff/me/appointments/${encodeURIComponent(appointmentId)}/change-proposals`,
        payload,
        options,
        { 'Idempotency-Key': key },
        options.expectedUserId,
        () => {
          dispatched = true;
          options.onDispatch?.();
        },
        'POST',
        'STAFF',
      );
    } catch (error) {
      throwProposalFailure(error, dispatched, [
        'PROPOSAL_PRECONDITION_FAILED',
        'APPOINTMENT_STATE_CONFLICT',
        'PROPOSAL_EXPIRED',
        'PROPOSAL_NO_CHANGE',
        'STAFF_UNAVAILABLE',
        'STUDENT_UNAVAILABLE',
        'BOOKING_DATE_INVALID',
        'STAFF_NOT_ELIGIBLE',
        'STUDENT_ROUTING_PROFILE_REQUIRED',
      ]);
    }
    return parseProposalReceipt(receipt, appointmentId);
  }

  async decideProposal(
    appointmentId: string,
    proposalId: string,
    action: 'accept' | 'decline',
    options: ProposalWriteOptions,
  ): Promise<ProposalResolution> {
    const userId = options.expectedUserId;
    let dispatched = false;
    let resolution: unknown;
    try {
      resolution = await this.write<unknown>(
        `/appointments/${encodeURIComponent(appointmentId)}/change-proposals/${encodeURIComponent(proposalId)}/${action}`,
        {},
        options,
        {},
        userId,
        () => {
          dispatched = true;
          options.onDispatch?.();
        },
        'POST',
        'STUDENT',
      );
    } catch (error) {
      throwProposalFailure(error, dispatched, [
        'PROPOSAL_STATE_CONFLICT',
        'PROPOSAL_EXPIRED',
        'STAFF_UNAVAILABLE',
        'STUDENT_UNAVAILABLE',
        'BOOKING_DATE_INVALID',
        'STAFF_NOT_ELIGIBLE',
        'STUDENT_ROUTING_PROFILE_REQUIRED',
      ]);
    }
    return parseProposalResolution(resolution, appointmentId, proposalId, action, userId);
  }
}
