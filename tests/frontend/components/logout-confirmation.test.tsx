import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '@/features/api/api-provider';
import { ApiAccount } from '@/features/api/api-account';
import { ApiLogin } from '@/features/api/api-login';
import { SessionGate } from '@/features/api/session-gate';
import { StaffSessionGate } from '@/features/staff/staff-session-gate';
import { AdminSessionGate } from '@/features/admin/admin-session-gate';
import { ApiServices } from '@/services/api/client';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/appointments',
  useSearchParams: () => new URLSearchParams(),
}));

// JSDOM lacks native dialogs; Chromium checks actual top-layer modality and focus.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => router.replace.mockClear());

const title = 'Bạn có chắc muốn đăng xuất?';
const user = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Fictional account',
  email: 'account@example.invalid',
  session_generation: 'a'.repeat(43),
  role: 'STUDENT',
};
const roles = ['STUDENT', 'STAFF', 'ADMIN'] as const;

function fixture(
  role: string = 'STUDENT',
  response: () => Promise<Response> = async () => new Response(null, { status: 204 }),
) {
  const fetcher = vi.fn<typeof fetch>(async (path) => {
    if (String(path).endsWith('/me')) return Response.json({ ...user, role });
    if (String(path).endsWith('/csrf'))
      return Response.json({
        csrf_token: 'csrf-token',
        user_id: user.id,
        session_generation: user.session_generation,
      });
    if (String(path).endsWith('/logout')) return response();
    throw new Error(`Unexpected path: ${String(path)}`);
  });
  return { fetcher, services: new ApiServices(fetcher) };
}
async function open() {
  const trigger = await screen.findByRole('button', { name: 'Đăng xuất' });
  await userEvent.click(trigger);
  return { trigger, dialog: screen.getByRole('dialog', { name: title }) };
}

describe('intentional API logout', () => {
  it.each(['account', 'role', 'generation'])(
    'does not revoke a changed %s after opening confirmation',
    async (change) => {
      let active = { ...user };
      const fetcher = vi.fn<typeof fetch>(async (path) => {
        if (String(path).endsWith('/me')) return Response.json(active);
        if (String(path).endsWith('/csrf'))
          return Response.json({
            csrf_token: 'csrf',
            user_id: active.id,
            session_generation: active.session_generation,
          });
        return new Response(null, { status: 204 });
      });
      const services = new ApiServices(fetcher);
      render(
        <ApiProvider services={services}>
          <SessionGate>
            <ApiAccount />
          </SessionGate>
        </ApiProvider>,
      );
      const { dialog } = await open();
      active = {
        ...user,
        ...(change === 'account'
          ? { id: '10000000-0000-4000-8000-000000000002' }
          : change === 'role'
            ? { role: 'STAFF' }
            : { session_generation: 'b'.repeat(43) }),
      };
      await userEvent.click(within(dialog).getByRole('button', { name: 'Đăng xuất' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Tài khoản đã thay đổi');
      expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/logout'))).toHaveLength(
        0,
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(router.replace).not.toHaveBeenCalled();
      expect(await services.me()).toMatchObject({
        id: active.id,
        role: active.role,
        sessionGeneration: active.session_generation,
      });
    },
  );

  it('blocks confirmation during focus verification and permits it after the same session is verified', async () => {
    let complete!: (value: Response) => void;
    let reads = 0;
    const fetcher = vi.fn<typeof fetch>(async (path) => {
      if (String(path).endsWith('/me')) {
        if (++reads === 2)
          return new Promise((resolve) => {
            complete = resolve;
          });
        return Response.json(user);
      }
      if (String(path).endsWith('/csrf'))
        return Response.json({
          csrf_token: 'csrf',
          user_id: user.id,
          session_generation: user.session_generation,
        });
      return new Response(null, { status: 204 });
    });
    render(
      <ApiProvider services={new ApiServices(fetcher)}>
        <SessionGate>
          <ApiAccount />
        </SessionGate>
      </ApiProvider>,
    );
    const { dialog } = await open();
    const confirm = within(dialog).getByRole('button', { name: 'Đăng xuất' });
    act(() => window.dispatchEvent(new Event('focus')));
    expect(confirm).toBeDisabled();
    expect(within(dialog).getByRole('status')).toHaveTextContent('Đang kiểm tra phiên');
    fireEvent.click(confirm);
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/csrf'))).toHaveLength(0);
    await act(async () => complete(Response.json(user)));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/logout'))).toHaveLength(1);
  });

  it.each([false, true])(
    'restores the login trigger after same-session verification (cancel while pending: %s)',
    async (cancelWhilePending) => {
      let finish!: (response: Response) => void;
      let reads = 0;
      const services = new ApiServices(
        vi.fn<typeof fetch>(async () => {
          if (++reads === 1) return Response.json(user);
          return new Promise((resolve) => {
            finish = resolve;
          });
        }),
      );
      render(
        <ApiProvider services={services}>
          <ApiLogin />
        </ApiProvider>,
      );
      const { trigger } = await open();
      act(() => window.dispatchEvent(new Event('focus')));
      expect(trigger).not.toBeInTheDocument();
      if (cancelWhilePending) await userEvent.keyboard('{Escape}');
      await act(async () => finish(Response.json(user)));
      if (!cancelWhilePending) await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Đăng xuất' })).toHaveFocus();
    },
  );

  it.each(roles)('%s preserves session, route and focus on open/cancel/Escape', async (role) => {
    const { services, fetcher } = fixture(role);
    const clear = vi.spyOn(services, 'clearSession');
    render(
      <ApiProvider services={services}>
        <ApiAccount />
      </ApiProvider>,
    );
    const initialClears = clear.mock.calls.length;
    const { trigger, dialog } = await open();
    const slot = `prl:support-submit:${user.id}:${user.session_generation}`;
    sessionStorage.setItem(slot, 'pending');
    expect(within(dialog).getByRole('button', { name: 'Ở lại' })).toHaveFocus();
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual(['/api/v1/auth/me']);
    expect(router.replace).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ở lại' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    await userEvent.click(trigger);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(sessionStorage.getItem(slot) !== null).toBe(true);
    sessionStorage.removeItem(slot);
    expect(clear).toHaveBeenCalledTimes(initialClears);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('contains Tab and Shift+Tab within the modal', async () => {
    render(
      <ApiProvider services={fixture().services}>
        <ApiAccount />
      </ApiProvider>,
    );
    const { dialog } = await open();
    const stay = within(dialog).getByRole('button', { name: 'Ở lại' });
    const confirm = within(dialog).getByRole('button', { name: 'Đăng xuất' });
    fireEvent.keyDown(stay, { key: 'Tab', shiftKey: true });
    expect(confirm).toHaveFocus();
    fireEvent.keyDown(confirm, { key: 'Tab' });
    expect(stay).toHaveFocus();
  });

  it.each(roles)(
    '%s confirms once while private UI is removed and request is pending',
    async (role) => {
      let finish!: (response: Response) => void;
      const { services, fetcher } = fixture(
        role,
        () => new Promise((resolve) => (finish = resolve)),
      );
      const Gate =
        role === 'STUDENT' ? SessionGate : role === 'STAFF' ? StaffSessionGate : AdminSessionGate;
      render(
        <ApiProvider services={services}>
          <Gate>
            <ApiAccount />
            <p>Private account content</p>
          </Gate>
        </ApiProvider>,
      );
      const { dialog } = await open();
      const confirm = within(dialog).getByRole('button', { name: 'Đăng xuất' });
      act(() => {
        fireEvent.click(confirm);
        fireEvent.click(confirm);
      });
      await waitFor(() =>
        expect(
          fetcher.mock.calls.filter(([path]) => String(path).endsWith('/logout')),
        ).toHaveLength(1),
      );
      expect(screen.queryByText('Private account content')).not.toBeInTheDocument();
      expect(dialog).toBeVisible();
      expect(within(dialog).getByRole('status')).toHaveTextContent('Đang đăng xuất');
      expect(within(dialog).getByRole('button', { name: 'Ở lại' })).toBeDisabled();
      await userEvent.keyboard('{Escape}{Tab}{Shift>}{Tab}{/Shift}');
      expect(dialog).toBeVisible();
      expect(dialog).toHaveFocus();
      await act(async () => finish(new Response(null, { status: 204 })));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'));
      expect(router.replace.mock.calls.every(([path]) => path === '/login')).toBe(true);
      expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/csrf'))).toHaveLength(1);
      const [, init] = fetcher.mock.calls.find(([path]) => String(path).endsWith('/logout'))!;
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('csrf-token');
    },
  );

  it.each([
    [
      'unexpected success',
      async () => Response.json({}, { status: 202 }),
      'Chưa xác định được kết quả đăng xuất',
    ],
    [
      'rejected',
      async () => Response.json({ error: { code: 'INVALID_CSRF' } }, { status: 403 }),
      'Chưa thể đăng xuất',
    ],
    [
      'network',
      async () => {
        throw new TypeError('lost response');
      },
      'Chưa xác định được kết quả đăng xuất',
    ],
    [
      'server',
      async () => Response.json({ error: { code: 'SERVICE_UNAVAILABLE' } }, { status: 503 }),
      'Chưa xác định được kết quả đăng xuất',
    ],
  ] as const)(
    'reports %s without claiming successful server revocation',
    async (_kind, response, message) => {
      const { services, fetcher } = fixture('STUDENT', response);
      render(
        <ApiProvider services={services}>
          <SessionGate>
            <ApiAccount />
            <p>Private account content</p>
          </SessionGate>
        </ApiProvider>,
      );
      const { dialog } = await open();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Đăng xuất' }));
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(message);
      expect(screen.queryByText('Private account content')).not.toBeInTheDocument();
      expect(router.replace).not.toHaveBeenCalled();
      expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/logout'))).toHaveLength(
        1,
      );
      await userEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Kiểm tra lại phiên' })).toBeVisible();
    },
  );

  it('focuses session recovery after dismissing failed logout from the login screen with Enter', async () => {
    const { services, fetcher } = fixture('STUDENT', async () =>
      Response.json({ error: { code: 'SERVICE_UNAVAILABLE' } }, { status: 503 }),
    );
    render(
      <ApiProvider services={services}>
        <ApiLogin />
      </ApiProvider>,
    );

    const { dialog } = await open();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Đăng xuất' }));
    const close = await within(dialog).findByRole('button', { name: 'Đóng' });
    expect(close).toHaveFocus();
    await userEvent.keyboard('{Enter}');

    const recovery = screen.getByRole('button', { name: 'Kiểm tra lại phiên' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(recovery).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('button', { name: 'Đăng xuất' })).toBeVisible();
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/logout'))).toHaveLength(1);
  });

  it.each(roles)('%s expires automatically even while confirmation is open', async (role) => {
    const { services, fetcher } = fixture(role);
    const Gate =
      role === 'STUDENT' ? SessionGate : role === 'STAFF' ? StaffSessionGate : AdminSessionGate;
    render(
      <ApiProvider services={services}>
        <Gate>
          <ApiAccount />
        </Gate>
      </ApiProvider>,
    );
    await open();
    act(() => services.invalidateSession());
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(router.replace.mock.calls.every(([path]) => path.startsWith('/login?returnTo='))).toBe(
      true,
    );
  });

  it.each(roles)('%s returns to clean login if its session expires during logout', async (role) => {
    const { services } = fixture(role, async () =>
      Response.json({ error: { code: 'INVALID_SESSION' } }, { status: 401 }),
    );
    const Gate =
      role === 'STUDENT' ? SessionGate : role === 'STAFF' ? StaffSessionGate : AdminSessionGate;
    render(
      <ApiProvider services={services}>
        <Gate>
          <ApiAccount />
        </Gate>
      </ApiProvider>,
    );
    const { dialog } = await open();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Đăng xuất' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'));
    expect(router.replace.mock.calls.every(([path]) => path === '/login')).toBe(true);
  });

  it.each(roles)('%s signs out directly from login without a protected-page gate', async (role) => {
    const { services } = fixture(role);
    render(
      <ApiProvider services={services}>
        <ApiLogin />
      </ApiProvider>,
    );
    const { dialog } = await open();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Đăng xuất' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/login'));
    expect(screen.getByRole('form', { name: 'Đăng nhập' })).toBeVisible();
    expect(router.replace.mock.calls.every(([path]) => path === '/login')).toBe(true);
  });

  it.each([
    ['login', ApiLogin],
    ['student wrong-role gate', SessionGate],
    ['staff wrong-role gate', StaffSessionGate],
    ['admin wrong-role gate', AdminSessionGate],
  ] as const)('also confirms from the %s entry point', async (_entry, Entry) => {
    const { services, fetcher } = fixture(
      _entry === 'staff wrong-role gate' || _entry === 'admin wrong-role gate'
        ? 'STUDENT'
        : 'STAFF',
    );
    render(
      <ApiProvider services={services}>
        <Entry>
          <p>Private child</p>
        </Entry>
      </ApiProvider>,
    );
    const { dialog } = await open();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ở lại' }));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
