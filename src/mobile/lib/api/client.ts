import { notificationTarget, type NoticeReference } from './notification-target';
import type { MobileEnvironment } from '../environment';
import type {
  AuthenticatedUser,
  CsrfBootstrap,
  LoginCredentials,
  MobileNotificationPage,
  MobileRequestOptions,
  NotificationReadReceipt,
  NotificationTimezoneContext,
  SessionIdentity,
  SessionRole,
  StaffRequestOptions,
} from './contracts';
import { SESSION_ROLES } from './contracts';
import { MobileApiError, type OperationOutcome } from './errors';

export type MobileFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface MobileTransport {
  request(input: RequestInfo | URL, init: RequestInit): Promise<Response>;
}

/**
 * Candidate native cookie transport. Its Android/iOS cookie round trip still needs physical-device
 * evidence before release. The adapter keeps a replacement implementation injectable and never
 * reads or exposes the HttpOnly session cookie to JavaScript.
 */
export class FetchCookieTransport implements MobileTransport {
  constructor(private readonly fetcher: MobileFetcher = (input, init) => fetch(input, init)) {}

  request(input: RequestInfo | URL, init: RequestInit): Promise<Response> {
    return this.fetcher(input, {
      ...init,
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
    });
  }
}

interface InternalRequestOptions extends MobileRequestOptions {
  onDispatch?: () => void;
  onStatus?: (status: number) => void;
  expectedStatus?: number | readonly number[];
  scopeGeneration?: number;
  suppressInvalidSessionHandler?: boolean;
}

interface SessionFlowOptions extends InternalRequestOptions {
  scopeGeneration: number;
}

const REQUEST_ID_MAX_LENGTH = 128;
const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function validInstant(value: unknown): value is string {
  return (
    typeof value === 'string' && INSTANT_PATTERN.test(value) && Number.isFinite(Date.parse(value))
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeHeaderValue(value: string | null): string | undefined {
  const normalized = value?.trim();
  if (!normalized || normalized.length > REQUEST_ID_MAX_LENGTH) return undefined;
  for (const character of normalized) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f)) return undefined;
  }
  return normalized;
}

function readRetryAfter(value: string | null): number | undefined {
  if (!value || !/^\d+$/.test(value.trim())) return undefined;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
}

function validRole(value: unknown): value is SessionRole {
  return typeof value === 'string' && SESSION_ROLES.includes(value as SessionRole);
}

function parseAuthenticatedUser(value: unknown): AuthenticatedUser {
  const body = asRecord(value);
  if (
    !body ||
    typeof body.id !== 'string' ||
    typeof body.email !== 'string' ||
    typeof body.name !== 'string' ||
    !validRole(body.role) ||
    typeof body.session_generation !== 'string' ||
    body.session_generation.length === 0
  ) {
    throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
  }

  return {
    id: body.id,
    email: body.email,
    name: body.name,
    role: body.role,
    sessionGeneration: body.session_generation,
  };
}

function parseCsrfBootstrap(value: unknown): CsrfBootstrap {
  const body = asRecord(value);
  if (
    !body ||
    typeof body.csrf_token !== 'string' ||
    body.csrf_token.length === 0 ||
    typeof body.user_id !== 'string' ||
    typeof body.session_generation !== 'string' ||
    body.session_generation.length === 0
  ) {
    throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
  }

  return {
    csrfToken: body.csrf_token,
    userId: body.user_id,
    sessionGeneration: body.session_generation,
  };
}

function parseNotificationRead(value: unknown): NotificationReadReceipt {
  const body = asRecord(value);
  if (!body || typeof body.id !== 'string' || !validInstant(body.read_at)) {
    throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
  }

  return { id: body.id, readAt: body.read_at };
}

function parseNotificationPage(value: unknown): MobileNotificationPage {
  const body = asRecord(value);
  if (
    !body ||
    !Array.isArray(body.items) ||
    typeof body.page !== 'number' ||
    typeof body.page_size !== 'number' ||
    typeof body.total !== 'number' ||
    !Number.isSafeInteger(body.page) ||
    body.page < 1 ||
    !Number.isSafeInteger(body.page_size) ||
    body.page_size < 1 ||
    body.page_size > 100 ||
    !Number.isSafeInteger(body.total) ||
    body.total < 0 ||
    body.items.length > body.page_size
  ) {
    throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
  }

  const items = body.items.map((item): MobileNotificationPage['items'][number] => {
    const notification = asRecord(item);
    if (
      !notification ||
      typeof notification.id !== 'string' ||
      typeof notification.event_type !== 'string' ||
      typeof notification.summary !== 'string' ||
      typeof notification.created_at !== 'string' ||
      !validInstant(notification.created_at) ||
      (notification.read_at !== null && !validInstant(notification.read_at)) ||
      (notification.support_request_id != null &&
        typeof notification.support_request_id !== 'string') ||
      (notification.appointment_id !== null && typeof notification.appointment_id !== 'string') ||
      (notification.appointment_starts_at !== null &&
        !validInstant(notification.appointment_starts_at)) ||
      (notification.appointment_status !== null &&
        typeof notification.appointment_status !== 'string') ||
      (notification.appointment_location != null &&
        typeof notification.appointment_location !== 'string')
    ) {
      throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
    }
    return {
      id: notification.id,
      eventType: notification.event_type,
      supportRequestId: notification.support_request_id ?? null,
      appointmentId: notification.appointment_id,
      appointmentStartsAt: notification.appointment_starts_at,
      appointmentStatus: notification.appointment_status,
      appointmentLocation: notification.appointment_location ?? null,
      summary: notification.summary,
      createdAt: notification.created_at,
      readAt: notification.read_at,
    };
  });

  return { items, page: body.page, pageSize: body.page_size, total: body.total };
}

function operationOutcome(method: string, dispatched: boolean, status?: number): OperationOutcome {
  if (!dispatched) return 'not-dispatched';
  if (method === 'GET' || method === 'HEAD') return status ? 'rejected' : 'unknown';
  if (status === undefined || status >= 500) return 'unknown';
  return status >= 200 && status < 300 ? 'applied' : 'rejected';
}

function combineSignals(signals: Array<AbortSignal | undefined>): {
  signal: AbortSignal;
  dispose: () => void;
} {
  const controller = new AbortController();
  const cleanups: Array<() => void> = [];

  for (const signal of signals) {
    if (!signal) continue;
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    cleanups.push(() => signal.removeEventListener('abort', abort));
  }

  return {
    signal: controller.signal,
    dispose: () => cleanups.forEach((cleanup) => cleanup()),
  };
}

export class MobileApiClient {
  private scope = new AbortController();
  private scopeGeneration = 0;
  private sessionFlow: Promise<void> = Promise.resolve();
  private invalidSessionHandler?: () => void;

  constructor(
    private readonly environment: MobileEnvironment,
    private readonly transport: MobileTransport = new FetchCookieTransport(),
    private readonly timeoutMs = 15_000,
  ) {}

  setInvalidSessionHandler(handler?: () => void): void {
    this.invalidSessionHandler = handler;
  }

  clearSession(): void {
    this.scopeGeneration += 1;
    this.scope.abort();
    this.scope = new AbortController();
  }

  private withSessionFlow<T>(
    options: MobileRequestOptions | undefined,
    run: (flowOptions: SessionFlowOptions) => Promise<T>,
  ): Promise<T> {
    const scopeGeneration = this.scopeGeneration;
    const task = this.sessionFlow.then(async () => {
      if (scopeGeneration !== this.scopeGeneration || options?.signal?.aborted) {
        throw new MobileApiError(
          'REQUEST_CANCELLED',
          undefined,
          undefined,
          undefined,
          'not-dispatched',
        );
      }
      return run({ ...options, scopeGeneration });
    });
    this.sessionFlow = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private async request<T>(
    path: string,
    options: InternalRequestOptions = {},
    init: RequestInit = {},
  ): Promise<T> {
    if (options.scopeGeneration !== undefined && options.scopeGeneration !== this.scopeGeneration) {
      throw new MobileApiError(
        'REQUEST_CANCELLED',
        undefined,
        undefined,
        undefined,
        'not-dispatched',
      );
    }
    const method = (init.method ?? 'GET').toUpperCase();
    const mutating = method !== 'GET' && method !== 'HEAD';
    const timeout = new AbortController();
    const combined = combineSignals([this.scope.signal, options.signal, timeout.signal]);
    const timer = setTimeout(() => timeout.abort(), this.timeoutMs);
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');
    if (mutating) headers.set('Origin', this.environment.applicationOrigin);
    let dispatched = false;

    try {
      if (combined.signal.aborted) throw new Error('aborted');
      const url = new URL(`/api/v1${path}`, `${this.environment.apiBaseUrl}/`).toString();
      options.onDispatch?.();
      dispatched = true;
      const response = await this.transport.request(url, {
        ...init,
        method,
        headers,
        signal: combined.signal,
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
      });
      if (combined.signal.aborted) throw new Error('aborted');

      const requestId = safeHeaderValue(response.headers.get('X-Request-ID'));
      const retryAfter = readRetryAfter(response.headers.get('Retry-After'));
      if (!response.ok) {
        const body = asRecord(await response.json().catch(() => null));
        if (combined.signal.aborted) throw new Error('aborted');
        const apiError = asRecord(body?.error);
        const code =
          typeof apiError?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(apiError.code)
            ? apiError.code
            : 'SERVICE_UNAVAILABLE';
        if (
          !options.suppressInvalidSessionHandler &&
          (code === 'INVALID_SESSION' || code === 'ACCOUNT_CHANGED')
        )
          this.invalidSessionHandler?.();
        throw new MobileApiError(
          code,
          response.status,
          requestId,
          retryAfter,
          operationOutcome(method, dispatched, response.status),
        );
      }

      const expected = options.expectedStatus;
      if (
        expected !== undefined &&
        (typeof expected === 'number'
          ? response.status !== expected
          : !expected.includes(response.status))
      ) {
        throw new MobileApiError(
          'UNEXPECTED_RESPONSE',
          response.status,
          requestId,
          retryAfter,
          operationOutcome(method, dispatched, response.status),
        );
      }
      if (response.status === 204) return undefined as T;

      const body: unknown = await response.json();
      if (combined.signal.aborted) throw new Error('aborted');
      options.onStatus?.(response.status);
      return body as T;
    } catch (error) {
      if (error instanceof MobileApiError) throw error;
      const cancelled =
        this.scope.signal.aborted || options.signal?.aborted || combined.signal.aborted;
      const code = timeout.signal.aborted
        ? 'TIMEOUT'
        : cancelled
          ? 'REQUEST_CANCELLED'
          : 'NETWORK_ERROR';
      throw new MobileApiError(
        code,
        undefined,
        undefined,
        undefined,
        mutating && dispatched ? 'unknown' : 'not-dispatched',
      );
    } finally {
      clearTimeout(timer);
      combined.dispose();
    }
  }

  async login(
    credentials: LoginCredentials,
    options?: MobileRequestOptions,
  ): Promise<AuthenticatedUser> {
    return this.withSessionFlow(options, async (flowOptions) => {
      const response = await this.request<unknown>('/auth/login', flowOptions, {
        method: 'POST',
        body: JSON.stringify(credentials),
      });
      return parseAuthenticatedUser(response);
    });
  }

  async me(options?: MobileRequestOptions): Promise<AuthenticatedUser> {
    return this.withSessionFlow(options, (flowOptions) => this.readMe(flowOptions));
  }

  async changePassword(
    credentials: { current_password: string; new_password: string },
    expected: SessionIdentity,
  ): Promise<void> {
    return this.withSessionFlow(undefined, async (options) => {
      const csrf = await this.verifyIdentity(expected, options);
      await this.request<void>(
        '/auth/password',
        { ...options, expectedStatus: 204 },
        {
          method: 'POST',
          body: JSON.stringify(credentials),
          headers: { 'X-CSRF-Token': csrf.csrfToken },
        },
      );
    });
  }

  private async readMe(options: SessionFlowOptions): Promise<AuthenticatedUser> {
    return parseAuthenticatedUser(await this.request<unknown>('/auth/me', options));
  }

  private async csrf(options: SessionFlowOptions): Promise<CsrfBootstrap> {
    return parseCsrfBootstrap(await this.request<unknown>('/auth/csrf', options));
  }

  private async verifyIdentity(
    expected: SessionIdentity,
    options: SessionFlowOptions,
  ): Promise<CsrfBootstrap> {
    const csrf = await this.csrf(options);
    if (csrf.userId !== expected.userId || csrf.sessionGeneration !== expected.sessionGeneration) {
      this.invalidSessionHandler?.();
      throw new MobileApiError('ACCOUNT_CHANGED', 409, undefined, undefined, 'not-dispatched');
    }

    const user = await this.readMe(options);
    if (
      user.id !== expected.userId ||
      user.role !== expected.role ||
      user.sessionGeneration !== expected.sessionGeneration
    ) {
      this.invalidSessionHandler?.();
      throw new MobileApiError('ACCOUNT_CHANGED', 409, undefined, undefined, 'not-dispatched');
    }
    return csrf;
  }

  private async assertIdentity(
    expected: SessionIdentity,
    options: SessionFlowOptions,
  ): Promise<void> {
    const user = await this.readMe(options);
    if (
      user.id !== expected.userId ||
      user.role !== expected.role ||
      user.sessionGeneration !== expected.sessionGeneration
    ) {
      this.invalidSessionHandler?.();
      throw new MobileApiError('ACCOUNT_CHANGED', 409, undefined, undefined, 'not-dispatched');
    }
  }

  get sessionEpoch() {
    return this.scopeGeneration;
  }

  studentRequest(
    expected: SessionIdentity,
    path: string,
    signal?: AbortSignal,
    write?: { body: Readonly<object>; onDispatch: () => void; key?: string },
  ) {
    return this.withSessionFlow({ signal }, async (options) => {
      if (expected.role !== 'STUDENT')
        throw new MobileApiError('FORBIDDEN_ROLE', 403, undefined, undefined, 'not-dispatched');
      const headers: Record<string, string> = {
        'X-Expected-User-ID': expected.userId,
        'X-Expected-Role': expected.role,
      };
      const create = !!write && path === '/appointments';
      if (write) {
        if (create && !write.key)
          throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
        const csrf = await this.verifyIdentity(expected, options);
        headers['X-CSRF-Token'] = csrf.csrfToken;
        if (write.key) headers['Idempotency-Key'] = write.key;
      } else await this.assertIdentity(expected, options);
      let status = 0;
      const data = await this.request<unknown>(
        path,
        {
          ...options,
          expectedStatus: create ? [200, 201] : 200,
          onDispatch: write?.onDispatch,
          onStatus: (code) => {
            status = code;
          },
        },
        write ? { method: 'POST', body: JSON.stringify(write.body), headers } : { headers },
      );
      return { status, data };
    });
  }

  get supportEnvironment() {
    return JSON.stringify([this.environment.apiBaseUrl, this.environment.applicationOrigin]);
  }

  /** Access only the signed-in staff member's own API resources. */
  async staffRequest<T>(
    expected: SessionIdentity,
    path: `/staff/me/${string}`,
    options: StaffRequestOptions = {},
  ): Promise<T> {
    if (expected.role !== 'STAFF' || !path.startsWith('/staff/me/')) {
      throw new MobileApiError('FORBIDDEN_ROLE', 403, undefined, undefined, 'not-dispatched');
    }
    const method = options.method ?? 'GET';
    return this.withSessionFlow(options, async (flowOptions) => {
      const headers = new Headers(options.headers);
      if (method === 'GET') {
        await this.assertIdentity(expected, flowOptions);
      } else {
        const csrf = await this.verifyIdentity(expected, flowOptions);
        headers.set('X-CSRF-Token', csrf.csrfToken);
      }
      return this.request<T>(
        path,
        { ...flowOptions, expectedStatus: options.expectedStatus },
        {
          method,
          headers,
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        },
      );
    });
  }

  supportRequest(
    expected: SessionIdentity,
    path: string,
    signal: AbortSignal,
    write?: { key: string; body: Record<string, unknown> },
  ): Promise<unknown> {
    return this.withSessionFlow({ signal }, async (options) => {
      const headers: Record<string, string> = {
        'X-Expected-User-ID': expected.userId,
        'X-Expected-Role': expected.role,
      };
      if (write) {
        const csrf = await this.verifyIdentity(expected, options);
        headers['X-CSRF-Token'] = csrf.csrfToken;
        headers['Idempotency-Key'] = write.key;
      } else await this.assertIdentity(expected, options);
      return this.request<unknown>(
        path,
        {
          ...options,
          expectedStatus:
            write && (path === '/support-requests' || path.endsWith('/book')) ? [200, 201] : 200,
        },
        write ? { method: 'POST', headers, body: JSON.stringify(write.body) } : { headers },
      );
    });
  }

  async adminRequest<T>(
    expected: SessionIdentity,
    path: string,
    decode: (raw: unknown) => T,
    write?: { method: 'PATCH' | 'PUT' | 'POST' | 'DELETE'; body: object; created?: boolean },
    options?: MobileRequestOptions,
  ): Promise<T> {
    if (
      expected.role !== 'ADMIN' ||
      !/^\/(accounts|purposes|routing|booking-configuration)(?:[/?]|$)/.test(path) ||
      path.split('?')[0]?.includes('..')
    ) {
      throw new MobileApiError('FORBIDDEN_ROLE', 403, undefined, undefined, 'not-dispatched');
    }
    const body = write ? JSON.stringify(write.body) : undefined;
    return this.withSessionFlow(options, async (flow) => {
      const headers = new Headers();
      if (write) {
        const csrf = await this.verifyIdentity(expected, flow);
        headers.set('X-CSRF-Token', csrf.csrfToken);
      } else await this.assertIdentity(expected, flow);
      const raw = await this.request<unknown>(
        '/admin' + path,
        { ...flow, expectedStatus: write?.created ? 201 : 200 },
        { method: write?.method ?? 'GET', headers, body },
      );
      try {
        return decode(raw);
      } catch {
        throw new MobileApiError(
          'UNEXPECTED_RESPONSE',
          undefined,
          undefined,
          undefined,
          write ? 'unknown' : 'rejected',
        );
      }
    });
  }
  async listNotifications(
    expected: SessionIdentity,
    options?: MobileRequestOptions & { page?: number; pageSize?: number; unreadOnly?: boolean },
  ): Promise<MobileNotificationPage> {
    const page = options?.page ?? 1;
    const pageSize = options?.pageSize ?? 20;
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 100
    ) {
      throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
    }
    return this.withSessionFlow(options, async (flowOptions) => {
      await this.assertIdentity(expected, flowOptions);
      const query = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
        unread_only: String(options?.unreadOnly ?? false),
      });
      const response = await this.request<unknown>(
        `/notifications?${query.toString()}`,
        flowOptions,
        {
          headers: {
            'X-Expected-User-ID': expected.userId,
            'X-Expected-Role': expected.role,
          },
        },
      );
      await this.assertIdentity(expected, flowOptions);
      const result = parseNotificationPage(response);
      if (result.page !== page || result.pageSize !== pageSize) {
        throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
      }
      return result;
    });
  }

  async notificationDetail(
    expected: SessionIdentity,
    notice: NoticeReference,
    options?: MobileRequestOptions,
    page = 1,
  ) {
    const target = notificationTarget(expected.role, notice);
    if (!target || !Number.isSafeInteger(page) || page < 1)
      throw new MobileApiError('VALIDATION_ERROR', 422, undefined, undefined, 'not-dispatched');
    return this.withSessionFlow(options, async (flow) => {
      const get = async (path: string) => {
        await this.assertIdentity(expected, flow);
        const data = await this.request<unknown>(path, flow, {
          headers: { 'X-Expected-User-ID': expected.userId, 'X-Expected-Role': expected.role },
        });
        await this.assertIdentity(expected, flow);
        return asRecord(data);
      };
      const invalid = () =>
        new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
      const detail = await get(target.path);
      if (!detail || detail.id !== target.id) throw invalid();
      if (target.kind === 'support') {
        if (
          typeof detail.title !== 'string' ||
          typeof detail.description !== 'string' ||
          typeof detail.state !== 'string'
        )
          throw invalid();
        return {
          kind: 'support' as const,
          title: detail.title,
          status: detail.state,
          description: detail.description,
          question: typeof detail.question === 'string' ? detail.question : null,
          guidance: typeof detail.guidance === 'string' ? detail.guidance : null,
          reason: typeof detail.close_reason === 'string' ? detail.close_reason : null,
        };
      }
      if (
        typeof detail.purpose_name !== 'string' ||
        !validInstant(detail.starts_at) ||
        typeof detail.status !== 'string'
      )
        throw invalid();
      const appointment = {
        title: detail.purpose_name,
        status: detail.status,
        startsAt: detail.starts_at,
        location: typeof detail.location === 'string' ? detail.location : null,
      };
      if (target.kind === 'appointment') return { kind: 'appointment' as const, ...appointment };
      const history = await get(target.path + '/change-proposals?page=' + page + '&page_size=20');
      if (
        !history ||
        history.page !== page ||
        history.page_size !== 20 ||
        typeof history.total !== 'number' ||
        !Number.isSafeInteger(history.total) ||
        history.total < 0 ||
        !Array.isArray(history.items) ||
        history.items.length > 20
      )
        throw invalid();
      const items = history.items.map((raw: unknown) => {
        const item = asRecord(raw);
        if (
          !item ||
          item.appointment_id !== target.id ||
          typeof item.id !== 'string' ||
          typeof item.status !== 'string' ||
          !validInstant(item.proposed_starts_at)
        )
          throw invalid();
        return { id: item.id, status: item.status, startsAt: item.proposed_starts_at };
      });
      return { kind: 'history' as const, ...appointment, items, total: history.total };
    });
  }

  async markNotificationRead(
    notificationId: string,
    expected: SessionIdentity,
    options?: MobileRequestOptions,
  ): Promise<NotificationReadReceipt> {
    return this.withSessionFlow(options, async (flowOptions) => {
      const csrf = await this.verifyIdentity(expected, flowOptions);
      const response = await this.request<unknown>(
        `/notifications/${encodeURIComponent(notificationId)}/read`,
        flowOptions,
        {
          method: 'POST',
          body: '{}',
          headers: {
            'X-CSRF-Token': csrf.csrfToken,
            'X-Expected-User-ID': expected.userId,
            'X-Expected-Role': expected.role,
          },
        },
      );
      const receipt = parseNotificationRead(response);
      if (receipt.id !== notificationId) {
        throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
      }
      return receipt;
    });
  }

  async notificationTimezone(
    expected: SessionIdentity,
    options?: MobileRequestOptions,
  ): Promise<NotificationTimezoneContext> {
    const path =
      expected.role === 'STUDENT'
        ? '/booking-context'
        : expected.role === 'STAFF'
          ? '/staff/me/context'
          : '/admin/booking-configuration';
    return this.withSessionFlow(options, async (flowOptions) => {
      await this.assertIdentity(expected, flowOptions);
      const response = asRecord(await this.request<unknown>(path, flowOptions));
      const timezone = response?.timezone;
      if (typeof timezone !== 'string' || timezone.length === 0) {
        throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
      }
      try {
        new Intl.DateTimeFormat('en', { timeZone: timezone }).format(0);
      } catch {
        throw new MobileApiError('INVALID_RESPONSE', undefined, undefined, undefined, 'unknown');
      }
      await this.assertIdentity(expected, flowOptions);
      return { timezone };
    });
  }

  async logout(expected?: SessionIdentity, options?: MobileRequestOptions): Promise<void> {
    return this.withSessionFlow(options, async (flowOptions) => {
      let csrfToken: string | undefined;
      if (expected) {
        try {
          csrfToken = (
            await this.verifyIdentity(expected, {
              ...flowOptions,
              suppressInvalidSessionHandler: true,
            })
          ).csrfToken;
        } catch (error) {
          if (!(error instanceof MobileApiError) || error.code !== 'INVALID_SESSION') throw error;
        }
      }

      await this.request<void>(
        '/auth/logout',
        { ...flowOptions, expectedStatus: 204 },
        {
          method: 'POST',
          body: '{}',
          headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {},
        },
      );
    });
  }
}
