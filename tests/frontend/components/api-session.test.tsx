import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider, useApi, useBookingIntent } from '@/features/api/api-provider';
import { SessionGate, safeReturnPath } from '@/features/api/session-gate';
import { ApiServices } from '@/services/api/client';
import { ApiResult } from '@/features/api/api-appointments';
import { ApiLogin } from '@/features/api/api-login';
import { StaffSessionGate } from '@/features/staff/staff-session-gate';
import { StaffAppointmentActions } from '@/features/staff/appointments/staff-appointments';
import type { StaffAppointmentDetail } from '@/services/staff-contracts';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/appointments',
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('@/features/proposals/proposal-panel', () => ({ ProposalPanel: () => null }));
const STUDENT_A = '10000000-0000-4000-8000-000000000001';
const STUDENT_B = '10000000-0000-4000-8000-000000000002';
const STAFF_A = '20000000-0000-4000-8000-000000000001';
const STAFF_B = '20000000-0000-4000-8000-000000000002';
const user = {
  id: STUDENT_A,
  name: 'Fictional Student A',
  email: 'a@example.invalid',
  session_generation: 'a'.repeat(43),
  role: 'STUDENT',
};
const error = (code: string, status: number) => Response.json({ error: { code } }, { status });
const json = (value: unknown) => Response.json(value);
const staffAppointment: StaffAppointmentDetail = {
  id: 'appointment-1',
  purposeId: 'purpose-1',
  purposeCode: 'ACADEMIC',
  purposeName: 'Tư vấn học tập',
  studentId: 'student-1',
  studentName: 'Fictional Student',
  durationMinutes: 45,
  startsAt: '2026-10-20T01:00:00Z',
  endsAt: '2026-10-20T01:45:00Z',
  location: null,
  status: 'UPCOMING',
  createdAt: '2026-10-17T03:00:00Z',
  cancelledAt: null,
  outcomeAt: null,
  description: 'Private consultation',
  cancelledBy: null,
  cancelReason: null,
  outcomeBy: null,
};
beforeEach(() => router.replace.mockClear());

function PrivateView() {
  const { session, logout, intents } = useApi();
  const intent = useBookingIntent();
  return (
    <>
      <p>private:{session.status === 'authenticated' ? session.user.displayName : ''}</p>
      {intent && <p>pending:{intent.body.description}</p>}
      <button onClick={() => void logout().catch(() => {})}>logout</button>
      <button
        onClick={() =>
          intents.prepare(STUDENT_A, {
            purpose_id: 'p',
            staff_id: 's',
            starts_at: '2026-10-20T01:00:00Z',
            description: 'fictional',
          })
        }
      >
        draft
      </button>
    </>
  );
}

describe('API session boundaries', () => {
  it('ignores an obsolete invalid session while decoding an error', async () => {
    const body = Promise.withResolvers<{ error: { code: string } }>();
    const response = error('INVALID_SESSION', 401);
    const decode = vi.spyOn(response, 'json').mockReturnValue(body.promise);
    const services = new ApiServices(vi.fn<typeof fetch>(async () => response));
    const invalidate = vi.fn();
    services.setInvalidSessionHandler(invalidate);
    const request = services.me();
    await waitFor(() => expect(decode).toHaveBeenCalled());
    services.clearSession();
    body.resolve({ error: { code: 'INVALID_SESSION' } });
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(invalidate).not.toHaveBeenCalled();
  });
  it.each(['generation', 'account', 'role', 'invalid', 'logout'])(
    'reconciles unmounted support recovery on %s',
    async (change) => {
      const slot = `prl:support-submit:${user.id}:${user.session_generation}`;
      let response = () => json(user);
      const services = new ApiServices(vi.fn<typeof fetch>(async () => response()));
      vi.spyOn(services, 'logout').mockResolvedValue(undefined);
      let api!: ReturnType<typeof useApi>;
      function Capture() {
        const value = useApi();
        useEffect(() => {
          api = value;
        }, [value]);
        return null;
      }
      render(
        <ApiProvider services={services}>
          <Capture />
        </ApiProvider>,
      );
      await waitFor(() => expect(api.session.status).toBe('authenticated'));
      sessionStorage.setItem(slot, 'pending');
      sessionStorage.setItem('unrelated', 'keep');
      const focus = () =>
        act(async () => {
          window.dispatchEvent(new Event('focus'));
        });
      await focus();
      expect(sessionStorage.getItem(slot) !== null).toBe(true);
      response = () => error('SERVICE_UNAVAILABLE', 503);
      await focus();
      expect(api.session.status).toBe('error');
      expect(sessionStorage.getItem(slot) !== null).toBe(true);
      response = () => json(user);
      await act(() => api.refreshSession());
      expect(sessionStorage.getItem(slot) !== null).toBe(true);
      response = () =>
        change === 'invalid'
          ? error('INVALID_SESSION', 401)
          : json({
              ...user,
              ...(change === 'role'
                ? { role: 'STAFF' }
                : change === 'account'
                  ? { id: STAFF_B }
                  : { session_generation: 'b'.repeat(43) }),
            });
      if (change === 'logout') await act(() => api.logout());
      else await focus();
      expect(sessionStorage.getItem(slot) === null).toBe(true);
      expect(sessionStorage.getItem('unrelated')).toBe('keep');
      sessionStorage.removeItem('unrelated');
    },
  );
  it('shows shared sign-in guidance for students, staff and administrators', async () => {
    const services = new ApiServices(
      vi.fn<typeof fetch>(async () => error('INVALID_SESSION', 401)),
    );
    render(
      <ApiProvider services={services}>
        <ApiLogin />
      </ApiProvider>,
    );
    expect(
      await screen.findByText(
        'Sử dụng tài khoản được cấp để truy cập hệ thống dành cho sinh viên, nhân viên và quản trị viên.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('form', { name: 'Đăng nhập' })).toBeVisible();
    expect(screen.getByLabelText('Email')).toBeEnabled();
    expect(screen.getByLabelText('Mật khẩu')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Đăng nhập' })).toBeEnabled();
  });

  it.each(
    (['pending', 'unknown'] as const).flatMap((phase) =>
      (['CANCELLED', 'COMPLETED', 'NO_SHOW'] as const).map((status) => ({ phase, status })),
    ),
  )(
    'preserves a same-STAFF replacement session recovery: $phase $status',
    async ({ phase, status }) => {
      let active = { ...user, id: STAFF_A, role: 'STAFF' };
      const posted: RequestInit[] = [];
      const services = new ApiServices(
        vi.fn<typeof fetch>(async (path, init) => {
          if (String(path).endsWith('/auth/me')) return json(active);
          if (String(path).endsWith('/auth/csrf'))
            return json({ csrf_token: active.session_generation, user_id: active.id });
          posted.push(init!);
          if (posted.length > 1) return json({ id: staffAppointment.id, status });
          if (phase === 'unknown') throw new TypeError('lost receipt');
          return new Promise<Response>((_resolve, reject) => {
            init!.signal!.addEventListener(
              'abort',
              () => reject(new DOMException('Old session cancelled', 'AbortError')),
              { once: true },
            );
          });
        }),
      );
      let api!: ReturnType<typeof useApi>;
      let latest = staffAppointment;
      const reload = vi.fn(async () => latest);
      function Capture() {
        const value = useApi();
        useEffect(() => {
          api = value;
        }, [value]);
        return null;
      }
      render(
        <ApiProvider services={services}>
          <Capture />
          <StaffSessionGate>
            <StaffAppointmentActions appointment={staffAppointment} onReload={reload} />
          </StaffSessionGate>
        </ApiProvider>,
      );
      const trigger =
        status === 'CANCELLED'
          ? 'Hủy lịch'
          : status === 'COMPLETED'
            ? 'Đánh dấu hoàn thành'
            : 'Đánh dấu vắng mặt';
      const confirm =
        status === 'CANCELLED'
          ? 'Xác nhận hủy'
          : status === 'COMPLETED'
            ? 'Xác nhận hoàn thành'
            : 'Xác nhận vắng mặt';
      await userEvent.click(await screen.findByRole('button', { name: trigger }));
      if (status === 'CANCELLED')
        await userEvent.type(
          screen.getByLabelText('Lý do hủy (không bắt buộc)'),
          'Original cancellation',
        );
      await userEvent.click(screen.getByRole('button', { name: confirm }));
      await waitFor(() => expect(posted).toHaveLength(1));
      await waitFor(() =>
        expect(api.staffChanges.get(STAFF_A, staffAppointment.id)?.phase).toBe(phase),
      );
      const original = api.staffChanges.get(STAFF_A, staffAppointment.id)!;
      const revision = api.revision;
      active = { ...active, session_generation: 'b'.repeat(43) };
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });
      await waitFor(() => expect(api.revision).toBeGreaterThan(revision));
      expect(posted[0].signal!.aborted).toBe(true);
      expect(api.staffChanges.get(STAFF_A, staffAppointment.id)).toMatchObject({
        phase: 'unknown',
        change: original.change,
      });
      expect(await screen.findByRole('button', { name: 'Thử lại thao tác này' })).toBeVisible();
      for (const name of ['Hủy lịch', 'Đánh dấu hoàn thành', 'Đánh dấu vắng mặt'])
        expect(screen.getByRole('button', { name })).toBeDisabled();
      const reads = reload.mock.calls.length;
      await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra trạng thái' }));
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(reads + 1));
      expect(api.staffChanges.get(STAFF_A, staffAppointment.id)?.change).toEqual(original.change);
      expect(screen.getByRole('button', { name: 'Đánh dấu hoàn thành' })).toBeDisabled();
      expect(posted).toHaveLength(1);
      latest = { ...staffAppointment, status };
      await userEvent.click(screen.getByRole('button', { name: 'Thử lại thao tác này' }));
      await waitFor(() => expect(api.staffChanges.get(STAFF_A, staffAppointment.id)).toBeNull());
      expect(posted).toHaveLength(2);
      expect(posted[1].body).toBe(posted[0].body);
      expect(new Headers(posted[1].headers).get('X-CSRF-Token')).toBe(active.session_generation);
    },
  );
  it.each(['different-staff', 'different-role', 'logout'])(
    'clears staff recovery for %s',
    async (replacement) => {
      let active = { ...user, id: STAFF_A, role: 'STAFF' };
      const services = new ApiServices(
        vi.fn<typeof fetch>(async (path) => {
          if (String(path).endsWith('/auth/me')) return json(active);
          if (String(path).endsWith('/auth/csrf'))
            return json({ csrf_token: 'csrf', user_id: active.id });
          return new Response(null, { status: 204 });
        }),
      );
      let api!: ReturnType<typeof useApi>;
      function Capture() {
        const value = useApi();
        useEffect(() => {
          api = value;
        }, [value]);
        return null;
      }
      render(
        <ApiProvider services={services}>
          <Capture />
        </ApiProvider>,
      );
      await waitFor(() => expect(api.session.status).toBe('authenticated'));
      act(() => {
        api.staffChanges.begin({
          userId: STAFF_A,
          appointmentId: staffAppointment.id,
          status: 'COMPLETED',
        });
      });
      await act(async () => {
        if (replacement === 'logout') await api.logout();
        else {
          active = {
            ...active,
            session_generation: 'b'.repeat(43),
            ...(replacement === 'different-staff' ? { id: STAFF_B } : { role: 'STUDENT' }),
          };
          window.dispatchEvent(new Event('focus'));
        }
      });
      await waitFor(() => expect(api.staffChanges.get(STAFF_A, staffAppointment.id)).toBeNull());
    },
  );
  it.each(['same-student', 'different-student', 'different-role'])(
    'handles a replacement session before observing 401: %s',
    async (replacement) => {
      let active = user;
      const posted: RequestInit[] = [];
      const services = new ApiServices(
        vi.fn<typeof fetch>(async (path, init) => {
          if (String(path).endsWith('/auth/me')) return json(active);
          if (String(path).endsWith('/auth/csrf'))
            return json({ csrf_token: 'csrf', user_id: active.id });
          posted.push(init!);
          if (posted.length === 1) throw new TypeError('lost receipt');
          return json({ id: 'receipt', status: 'UPCOMING', created_at: '2026-10-18T01:00:00Z' });
        }),
      );
      let api!: ReturnType<typeof useApi>;
      function Capture() {
        const value = useApi();
        useEffect(() => {
          api = value;
        }, [value]);
        return null;
      }
      render(
        <ApiProvider services={services}>
          <Capture />
        </ApiProvider>,
      );
      await waitFor(() => expect(api.session.status).toBe('authenticated'));
      act(() => {
        api.intents.prepare(user.id, {
          purpose_id: 'p',
          staff_id: 's',
          starts_at: '2026-11-07T01:00:00Z',
          description: 'unchanged draft',
        });
      });
      await act(async () => {
        await api.intents.submit(services, user.id).catch(() => {});
      });
      const old = api.intents.snapshot()!;
      expect(old.phase).toBe('unknown');
      const revision = api.revision;
      const aborts = vi.spyOn(services, 'clearSession');
      active = {
        ...user,
        session_generation: 'b'.repeat(43),
        ...(replacement === 'different-student'
          ? { id: STUDENT_B }
          : replacement === 'different-role'
            ? { role: 'STAFF' }
            : {}),
      };
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });
      await waitFor(() => expect(api.revision).toBeGreaterThan(revision));
      expect(aborts).toHaveBeenCalled();
      expect(posted).toHaveLength(1);
      if (replacement !== 'same-student') {
        expect(api.intents.snapshot()).toBeNull();
        return;
      }
      expect(api.intents.snapshot()).toMatchObject({
        key: old.key,
        body: old.body,
        phase: 'unknown',
      });
      await act(async () => {
        await api.intents.submit(services, user.id);
      });
      expect(posted).toHaveLength(2);
      expect(posted[1].body).toBe(posted[0].body);
      expect(new Headers(posted[1].headers).get('Idempotency-Key')).toBe(old.key);
    },
  );
  it.each(['nguyễn@example.invalid', '😀'.repeat(250)])(
    'submits backend-valid email without native email or UTF-16 restrictions: %s',
    async (email) => {
      const fetcher = vi.fn<typeof fetch>(async (path) =>
        String(path).endsWith('/auth/me') ? error('INVALID_SESSION', 401) : json(user),
      );
      render(
        <ApiProvider services={new ApiServices(fetcher)}>
          <ApiLogin />
        </ApiProvider>,
      );
      await screen.findByLabelText('Email');
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: ` ${email} ` } });
      const password = ` ${'😀'.repeat(1022)} `;
      fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: password } });
      await userEvent.click(screen.getByRole('button', { name: /Đăng nhập/ }));
      await waitFor(() =>
        expect(fetcher.mock.calls.some(([path]) => String(path).endsWith('/auth/login'))).toBe(
          true,
        ),
      );
      const call = fetcher.mock.calls.find(([path]) => String(path).endsWith('/auth/login'))!;
      expect(JSON.parse(String(call[1]?.body))).toEqual({ email, password });
    },
  );
  it.each([
    ['a'.repeat(255), 'valid'],
    ['valid', '😀'.repeat(1025)],
  ])('rejects credentials outside LoginRequest bounds', async (email, password) => {
    const fetcher = vi.fn<typeof fetch>(async () => error('INVALID_SESSION', 401));
    render(
      <ApiProvider services={new ApiServices(fetcher)}>
        <ApiLogin />
      </ApiProvider>,
    );
    await screen.findByLabelText('Email');
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: password } });
    fireEvent.submit(screen.getByRole('form', { name: 'Đăng nhập' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/cần có từ/);
    expect(fetcher.mock.calls.every(([path]) => !String(path).endsWith('/auth/login'))).toBe(true);
  });
  it('makes a staff write recoverable after focus failure aborts it and the session recovers', async () => {
    const staff = {
      id: STAFF_A,
      name: 'Fictional Staff A',
      email: 'staff-a@example.invalid',
      session_generation: 'a'.repeat(43),
      role: 'STAFF',
    };
    const appointment: StaffAppointmentDetail = {
      id: 'appointment-1',
      purposeId: 'purpose-1',
      purposeCode: 'ACADEMIC',
      purposeName: 'Tư vấn học tập',
      studentId: 'student-1',
      studentName: 'Fictional Student',
      durationMinutes: 45,
      startsAt: '2026-10-20T01:00:00Z',
      endsAt: '2026-10-20T01:45:00Z',
      location: null,
      status: 'UPCOMING',
      createdAt: '2026-10-17T03:00:00Z',
      cancelledAt: null,
      outcomeAt: null,
      description: 'Private consultation',
      cancelledBy: null,
      cancelReason: null,
      outcomeBy: null,
    };
    let meCalls = 0;
    let postStarted!: () => void;
    const postReached = new Promise<void>((resolve) => (postStarted = resolve));
    let postAborted!: () => void;
    const abortObserved = new Promise<void>((resolve) => (postAborted = resolve));
    const fetcher = vi.fn<typeof fetch>(async (path, init) => {
      if (String(path).endsWith('/auth/me'))
        return ++meCalls === 3 ? error('SERVICE_UNAVAILABLE', 503) : json(staff);
      if (String(path).endsWith('/auth/csrf'))
        return json({ csrf_token: 'csrf', user_id: staff.id });
      if (String(path).endsWith('/staff/me/appointments/appointment-1/outcome'))
        return new Promise<Response>((_resolve, reject) => {
          postStarted();
          init?.signal?.addEventListener(
            'abort',
            () => {
              postAborted();
              reject(new DOMException('Request cancelled', 'AbortError'));
            },
            { once: true },
          );
        });
      throw new Error(`Unexpected request: ${path}`);
    });
    const services = new ApiServices(fetcher);
    let api!: ReturnType<typeof useApi>;
    function Capture() {
      const value = useApi();
      useEffect(() => {
        api = value;
      }, [value]);
      return null;
    }
    render(
      <ApiProvider services={services}>
        <Capture />
        <StaffSessionGate>
          <StaffAppointmentActions appointment={appointment} onReload={vi.fn()} />
        </StaffSessionGate>
      </ApiProvider>,
    );
    await screen.findByRole('button', { name: 'Đánh dấu hoàn thành' });
    await userEvent.click(screen.getByRole('button', { name: 'Đánh dấu hoàn thành' }));
    await userEvent.click(screen.getByRole('button', { name: 'Xác nhận hoàn thành' }));
    await postReached;
    expect(api.staffChanges.get(staff.id, appointment.id)?.phase).toBe('pending');

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await abortObserved;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(api.staffChanges.get(staff.id, appointment.id)?.phase).toBe('unknown');
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Dịch vụ tạm thời');
    await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại phiên' }));
    expect(await screen.findByRole('button', { name: 'Thử lại thao tác này' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Đánh dấu hoàn thành' })).toBeDisabled();
    expect(api.staffChanges.get(staff.id, appointment.id)).toMatchObject({
      phase: 'unknown',
      change: { status: 'COMPLETED' },
    });
  });

  it.each([
    ['another STAFF account', { id: STAFF_B, role: 'STAFF' }],
    ['a STUDENT role', { id: STAFF_A, role: 'STUDENT' }],
  ])('hides private staff content when mutation preflight detects %s', async (_, changed) => {
    const staff = {
      id: STAFF_A,
      name: 'Fictional Staff A',
      email: 'staff-a@example.invalid',
      session_generation: 'a'.repeat(43),
      role: 'STAFF',
    };
    let switched = false;
    const fetcher = vi.fn<typeof fetch>(async (path) => {
      if (String(path).endsWith('/auth/me'))
        return json(switched ? { ...staff, ...changed } : staff);
      if (String(path).endsWith('/auth/csrf'))
        return json({ csrf_token: 'csrf', user_id: changed.id });
      throw new Error(`Unexpected request: ${path}`);
    });
    const services = new ApiServices(fetcher);
    let staffChanges!: ReturnType<typeof useApi>['staffChanges'];
    function StaffPrivateView() {
      const api = useApi();
      useEffect(() => {
        staffChanges = api.staffChanges;
      }, [api.staffChanges]);
      return (
        <>
          <p>Nội dung trao đổi riêng của STAFF A</p>
          <button
            onClick={() =>
              void api.services
                .recordStaffOutcome('appointment-1', 'COMPLETED', {
                  expectedUserId: STAFF_A,
                })
                .catch(() => {})
            }
          >
            Ghi kết quả
          </button>
        </>
      );
    }
    render(
      <ApiProvider services={services}>
        <StaffSessionGate>
          <StaffPrivateView />
        </StaffSessionGate>
      </ApiProvider>,
    );
    await screen.findByText('Nội dung trao đổi riêng của STAFF A');
    await waitFor(() => expect(staffChanges).toBeDefined());
    act(() => {
      staffChanges.begin({
        userId: STAFF_A,
        appointmentId: 'appointment-1',
        status: 'COMPLETED',
      });
    });
    expect(staffChanges.get(STAFF_A, 'appointment-1')).not.toBeNull();
    switched = true;
    await userEvent.click(screen.getByRole('button', { name: 'Ghi kết quả' }));

    await waitFor(() =>
      expect(screen.queryByText('Nội dung trao đổi riêng của STAFF A')).not.toBeInTheDocument(),
    );
    expect(fetcher.mock.calls.every(([path]) => !String(path).endsWith('/outcome'))).toBe(true);
    expect(staffChanges.get(STAFF_A, 'appointment-1')).toBeNull();
    expect(router.replace).toHaveBeenCalled();
  });

  it.each(['same-student', 'different-student', 'logout'])(
    'keeps an unresolved result private through expiry and handles %s recovery',
    async (recovery) => {
      let active = user;
      let expired = false;
      const posted: RequestInit[] = [];
      const services = new ApiServices(
        vi.fn<typeof fetch>(async (path, init) => {
          if (String(path).endsWith('/login')) {
            expired = false;
            return json(active);
          }
          if (String(path).endsWith('/logout')) return new Response(null, { status: 204 });
          if (expired) return error('INVALID_SESSION', 401);
          if (String(path).endsWith('/csrf'))
            return json({ csrf_token: 'csrf', user_id: active.id });
          if (String(path).endsWith('/me')) return json(active);
          posted.push(init!);
          if (posted.length === 1) throw new TypeError('Committed response lost');
          return json({ id: 'receipt', status: 'UPCOMING', created_at: '2026-10-18T01:00:00Z' });
        }),
      );
      let api!: ReturnType<typeof useApi>;
      function Capture() {
        const value = useApi();
        useEffect(() => {
          api = value;
        }, [value]);
        return null;
      }
      render(
        <ApiProvider services={services}>
          <Capture />
          <SessionGate>
            <PrivateView />
          </SessionGate>
        </ApiProvider>,
      );
      await screen.findByText('private:Fictional Student A');
      await userEvent.click(screen.getByRole('button', { name: 'draft' }));
      const original = api.intents.snapshot()!;
      await act(async () => {
        await expect(api.intents.submit(services, user.id)).rejects.toMatchObject({
          code: 'NETWORK_ERROR',
        });
      });
      expired = true;
      await act(async () => {
        await expect(api.intents.submit(services, user.id)).rejects.toMatchObject({
          code: 'INVALID_SESSION',
        });
      });
      expect(api.session.status).toBe('anonymous');
      expect(screen.queryByText(/private:|pending:/)).not.toBeInTheDocument();
      expect(api.intents.snapshot()).toMatchObject({ key: original.key, phase: 'unknown' });
      if (recovery === 'logout') {
        // Explicit logout discards even an unresolved intent; expired sessions may return 401.
        await act(async () => api.logout());
        expect(api.intents.snapshot()).toBeNull();
        return;
      }
      if (recovery === 'different-student') active = { ...user, id: STUDENT_B, name: 'Student B' };
      await act(async () => api.login({ email: active.email, password: 'fictional' }));
      if (recovery === 'different-student') {
        expect(api.intents.snapshot()).toBeNull();
        expect(screen.queryByText('pending:fictional')).not.toBeInTheDocument();
        expect(posted).toHaveLength(1);
      } else {
        expect(screen.getByText('pending:fictional')).toBeVisible();
        await act(async () => {
          await expect(api.intents.submit(services, user.id)).resolves.toMatchObject({
            id: 'receipt',
          });
        });
        expect(posted).toHaveLength(2);
        expect(posted[1].body).toBe(posted[0].body);
        expect(new Headers(posted[1].headers).get('Idempotency-Key')).toBe(original.key);
      }
    },
  );

  it('opens booking instructions while signed out without navigating to a protected route', async () => {
    const services = new ApiServices(
      vi.fn<typeof fetch>(async () => error('INVALID_SESSION', 401)),
    );
    render(
      <ApiProvider services={services}>
        <ApiLogin />
      </ApiProvider>,
    );
    await screen.findByLabelText('Email');
    const instruction = screen.getByText('Chọn nhu cầu tư vấn và người tư vấn phù hợp.');
    expect(instruction).not.toBeVisible();
    await userEvent.click(screen.getByText('Cách đặt lịch tư vấn dành cho sinh viên'));
    expect(instruction).toBeVisible();
    expect(screen.getByRole('form', { name: 'Đăng nhập' })).toBeVisible();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('retains the pending body through a failed focus check and same-student session recovery', async () => {
    let calls = 0;
    const services = new ApiServices(
      vi.fn<typeof fetch>(async () =>
        ++calls === 2 ? error('SERVICE_UNAVAILABLE', 503) : json(user),
      ),
    );
    render(
      <ApiProvider services={services}>
        <SessionGate>
          <PrivateView />
        </SessionGate>
      </ApiProvider>,
    );
    await screen.findByText('private:Fictional Student A');
    await userEvent.click(screen.getByRole('button', { name: 'draft' }));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Dịch vụ tạm thời');
    await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại phiên' }));
    expect(await screen.findByText('pending:fictional')).toBeVisible();
  });
  it('retains unsent form state after same-account focus verification', async () => {
    let finish!: (response: Response) => void;
    let calls = 0;
    const services = new ApiServices(
      vi.fn<typeof fetch>(() =>
        ++calls === 1
          ? Promise.resolve(json(user))
          : new Promise((resolve) => {
              finish = resolve;
            }),
      ),
    );
    render(
      <ApiProvider services={services}>
        <SessionGate>
          <label>
            Unsent draft
            <input aria-label="Unsent draft" defaultValue="" />
          </label>
        </SessionGate>
      </ApiProvider>,
    );
    const input = await screen.findByLabelText('Unsent draft');
    await userEvent.type(input, 'fictional draft');
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(input).not.toBeVisible();
    await act(async () => finish(json(user)));
    expect(await screen.findByLabelText('Unsent draft')).toHaveValue('fictional draft');
    expect(screen.getByLabelText('Unsent draft')).toBeVisible();
  });
  it('hides previous private data during focus verification and clears pending bodies on an account switch', async () => {
    let finish!: (response: Response) => void;
    let calls = 0;
    const services = new ApiServices(
      vi.fn<typeof fetch>(() =>
        ++calls === 1
          ? Promise.resolve(json(user))
          : new Promise((resolve) => {
              finish = resolve;
            }),
      ),
    );
    render(
      <ApiProvider services={services}>
        <SessionGate>
          <PrivateView />
        </SessionGate>
      </ApiProvider>,
    );
    await screen.findByText('private:Fictional Student A');
    await userEvent.click(screen.getByRole('button', { name: 'draft' }));
    expect(screen.getByText('pending:fictional')).toBeVisible();
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(screen.getByText('private:Fictional Student A')).not.toBeVisible();
    await act(async () => finish(json({ ...user, id: STUDENT_B, name: 'Fictional Student B' })));
    expect(await screen.findByText('private:Fictional Student B')).toBeVisible();
    expect(screen.queryByText('pending:fictional')).not.toBeInTheDocument();
  });
  it('hides private UI during bootstrap and redirects unauthenticated deep links', async () => {
    let finish!: (value: Response) => void;
    const services = new ApiServices(
      vi.fn<typeof fetch>(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      ),
    );
    render(
      <ApiProvider services={services}>
        <SessionGate>
          <PrivateView />
        </SessionGate>
      </ApiProvider>,
    );
    expect(screen.queryByText(/private:/)).not.toBeInTheDocument();
    await act(async () => finish(error('INVALID_SESSION', 401)));
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/login?returnTo=%2Fappointments'),
    );
    expect(screen.queryByText(/private:/)).not.toBeInTheDocument();
  });
  it('does not impersonate unsupported roles', async () => {
    const services = new ApiServices(
      vi.fn<typeof fetch>(async () => json({ ...user, role: 'STAFF' })),
    );
    render(
      <ApiProvider services={services}>
        <SessionGate>
          <PrivateView />
        </SessionGate>
      </ApiProvider>,
    );
    expect(
      await screen.findByRole('heading', { name: 'Tài khoản chưa được hỗ trợ' }),
    ).toBeVisible();
    expect(screen.queryByText(/private:/)).not.toBeInTheDocument();
  });
  it('clears private UI on failed logout and reports failure without claiming revocation', async () => {
    const services = new ApiServices(
      vi.fn<typeof fetch>(async (path) =>
        String(path).endsWith('/me')
          ? json(user)
          : String(path).endsWith('/csrf')
            ? json({ csrf_token: 'csrf' })
            : error('SERVICE_UNAVAILABLE', 503),
      ),
    );
    render(
      <ApiProvider services={services}>
        <SessionGate>
          <PrivateView />
        </SessionGate>
      </ApiProvider>,
    );
    await screen.findByText('private:Fictional Student A');
    await userEvent.click(screen.getByRole('button', { name: 'logout' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Dịch vụ tạm thời');
    expect(screen.queryByText(/private:/)).not.toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });
  it.each([
    'https://evil.invalid',
    '//evil.invalid',
    '/\\evil.invalid',
    '/login',
    '/booking/../../evil',
  ])('rejects unsafe return path %s', (value) => expect(safeReturnPath(value)).toBe('/home'));
  it('preserves authorized internal result/detail return paths', () => {
    expect(safeReturnPath('/booking/result?id=abc')).toBe('/booking/result?id=abc');
    expect(safeReturnPath('/appointments/abc')).toBe('/appointments/abc');
  });
});

describe('current appointment retrieval', () => {
  const context = {
    timezone: 'Asia/Ho_Chi_Minh',
    business_date: '2026-10-17',
    min_booking_date: '2026-10-18',
    max_booking_date: '2026-11-16',
    service_weekdays: [1, 2, 3, 4, 5, 6, 7],
    configuration_revision: '2026-10-17T08:07:06.123456Z',
  };
  const appointment = {
    id: 'appointment-a',
    purpose_id: 'inactive-purpose',
    purpose_code: 'CUSTOM',
    purpose_name: 'Historical Purpose',
    staff_id: 'inactive-staff',
    staff_name: 'Historical Advisor',
    duration_minutes: 45,
    starts_at: '2026-10-20T01:00:00.123456Z',
    ends_at: '2026-10-20T01:45:00.123456Z',
    created_at: '2026-10-17T02:00:00Z',
    location: null,
    status: 'CANCELLED',
    description: null,
    cancelled_at: '2026-10-17T03:00:00Z',
    cancel_reason: null,
  };
  it('renders current cancelled state and historical display data without querying the active catalog', async () => {
    const fetcher = vi.fn<typeof fetch>(async (path) =>
      String(path).endsWith('/me')
        ? json(user)
        : String(path).endsWith('/booking-context')
          ? json(context)
          : json(appointment),
    );
    render(
      <ApiProvider services={new ApiServices(fetcher)}>
        <ApiResult bookingId="appointment-a" />
      </ApiProvider>,
    );
    expect(await screen.findByText('Đã hủy')).toBeVisible();
    expect(screen.getByText('Historical Purpose')).toBeVisible();
    expect(screen.getByText('Historical Advisor')).toBeVisible();
    expect(screen.getByText('45 phút')).toBeVisible();
    expect(screen.getByText('08:00 – 08:45')).toBeVisible();
    expect(fetcher.mock.calls.every(([path]) => !String(path).includes('/purposes'))).toBe(true);
  });
  it('retains a confirmed identifier after detail failure and retries GET without POSTing', async () => {
    let detailAttempts = 0;
    const fetcher = vi.fn<typeof fetch>(async (path) =>
      String(path).endsWith('/me')
        ? json(user)
        : String(path).endsWith('/booking-context')
          ? json(context)
          : ++detailAttempts === 1
            ? error('SERVICE_UNAVAILABLE', 503)
            : json(appointment),
    );
    render(
      <ApiProvider services={new ApiServices(fetcher)}>
        <ApiResult bookingId="appointment-a" />
      </ApiProvider>,
    );
    expect(await screen.findByText(/Mã lịch hẹn: appointment-a/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Đã hủy')).toBeVisible();
    expect(fetcher.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
  });
  it('shows the same inaccessible state for missing and foreign appointments', async () => {
    const services = new ApiServices(
      vi.fn<typeof fetch>(async (path) =>
        String(path).endsWith('/me')
          ? json(user)
          : String(path).endsWith('/booking-context')
            ? json(context)
            : error('NOT_FOUND', 404),
      ),
    );
    render(
      <ApiProvider services={services}>
        <ApiResult bookingId="foreign-id" />
      </ApiProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Không tìm thấy lịch hẹn.' })).toBeVisible();
    expect(screen.queryByText('Historical Purpose')).not.toBeInTheDocument();
  });
});
