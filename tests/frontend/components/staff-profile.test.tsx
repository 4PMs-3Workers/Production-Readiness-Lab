import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '@/features/api/api-provider';
import { ApiServices } from '@/services/api/client';
import { StaffPortalLayout } from '@/features/staff/staff-layout';
import StaffProfilePage from '@/app/staff/profile/page';
import { safeStaffReturnPath } from '@/features/staff/staff-session-gate';
import { safeReturnPath } from '@/features/api/session-gate';

const router = vi.hoisted(() => ({ replace: vi.fn(), path: '/staff/profile' }));
// Keep the /auth/me response sequence scoped to the staff profile and its session gates.
vi.mock('@/features/notifications/notification-bell', () => ({ NotificationBell: () => null }));
vi.mock('@/lib/application-mode', () => ({ isMockMode: () => false }));
vi.mock('next/navigation', () => ({
  usePathname: () => router.path,
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}));
const staff = {
  id: '20000000-0000-4000-8000-000000000001',
  name: 'Fictional Staff A',
  email: 'staff-a@example.invalid',
  role: 'STAFF',
  session_generation: 'a'.repeat(43),
};
const failure = (code: string, status: number) => Response.json({ error: { code } }, { status });
// This suite isolates session verification; managed-profile data has its own contract tests.
function withRouting(fetcher: typeof fetch): typeof fetch {
  let currentId = staff.id;
  return async (input, init) => {
    if (String(input).endsWith('/staff/me/routing'))
      return Response.json({ revision: 0, user_id: currentId, memberships: [], scopes: [] });
    const response = await fetcher(input, init);
    if (String(input).endsWith('/auth/me') && response.ok) {
      const body = await response.clone().json();
      if (typeof body.id === 'string') currentId = body.id;
    }
    return response;
  };
}
function mount(fetcher: typeof fetch) {
  return render(
    <ApiProvider services={new ApiServices(withRouting(fetcher))}>
      <StaffPortalLayout>
        <StaffProfilePage />
      </StaffPortalLayout>
    </ApiProvider>,
  );
}
beforeEach(() => {
  router.replace.mockClear();
  router.path = '/staff/profile';
});

describe('current staff profile', () => {
  it('renders only verified session fields, read-only, with active menu and breadcrumb', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(staff));
    mount(fetcher);
    expect(await screen.findByRole('heading', { name: 'Hồ sơ cá nhân' })).toBeVisible();
    const card = screen.getByRole('region', { name: 'Thông tin tài khoản nhân viên' });
    expect(within(card).getByText(staff.name)).toBeVisible();
    expect(within(card).getByText(staff.email)).toBeVisible();
    expect(within(card).getByText('Nhân viên')).toBeVisible();
    expect(card.querySelectorAll('input,select,textarea,button,a')).toHaveLength(0);
    expect(
      within(card)
        .getAllByRole('term')
        .map((node) => node.textContent),
    ).toEqual(['Họ và tên', 'Email', 'Vai trò']);
    expect(card).not.toHaveTextContent(staff.session_generation);
    expect(card).not.toHaveTextContent(staff.id);
    expect(within(card).queryByText(/Mã nhân viên|Khoa|Chuyên ngành|Mật khẩu/)).toBeNull();
    const navigation = screen.getByRole('navigation', { name: 'Điều hướng nhân viên' });
    expect(within(navigation).getByRole('link', { name: 'Hồ sơ cá nhân' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(navigation).getByRole('link', { name: 'Hồ sơ cá nhân' })).toHaveAttribute(
      'href',
      '/staff/profile',
    );
    expect(
      screen.getByRole('link', { name: 'Không gian nhân viên' }).parentElement,
    ).toHaveTextContent('Hồ sơ cá nhân');
    expect(fetcher.mock.calls.every(([url]) => String(url).endsWith('/auth/me'))).toBe(true);
  });

  it('hides identity during bootstrap and supports retry after a session read error', async () => {
    let resolve!: (response: Response) => void;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValue(Response.json(staff));
    mount(fetcher);
    expect(screen.getByRole('status')).toHaveTextContent('Đang kiểm tra phiên');
    expect(screen.queryByText(staff.email)).toBeNull();
    await act(async () => resolve(failure('SERVICE_UNAVAILABLE', 503)));
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText(staff.email)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại phiên' }));
    expect(await screen.findByText(staff.email)).toBeVisible();
  });

  it.each(['STUDENT', 'ADMIN'])('does not show profile identity to %s', async (role) => {
    mount(vi.fn<typeof fetch>(async () => Response.json({ ...staff, role })));
    expect(
      await screen.findByRole('heading', { name: 'Tài khoản chưa được hỗ trợ' }),
    ).toBeVisible();
    expect(screen.queryByText(staff.email)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Hồ sơ cá nhân' })).toBeNull();
  });

  it('redirects anonymous direct navigation back to this profile after login', async () => {
    mount(vi.fn<typeof fetch>(async () => failure('INVALID_SESSION', 401)));
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/login?returnTo=%2Fstaff%2Fprofile'),
    );
    expect(screen.queryByText(staff.email)).toBeNull();
    expect(safeStaffReturnPath('/staff/profile')).toBe('/staff/profile');
    expect(safeReturnPath('/staff/profile')).toBe('/staff/profile');
    expect(safeReturnPath('/staff/profile?ignored=account-b')).toBe(
      '/staff/profile?ignored=account-b',
    );
    expect(safeStaffReturnPath('/staff/profile/another-user')).toBe('/staff/appointments');
    expect(safeReturnPath('//evil.invalid/staff/profile')).toBe('/home');
  });

  it('hides the previous identity while focus checks an account switch, then uses only the new identity', async () => {
    let resolve!: (response: Response) => void;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(staff))
      .mockImplementationOnce(
        () =>
          new Promise((done) => {
            resolve = done;
          }),
      );
    mount(fetcher);
    expect(await screen.findByText(staff.email)).toBeVisible();
    // Finish bootstrap effects before the separate native focus event. The
    // privacy assertion below stays synchronous while the next response waits.
    await act(async () => {});
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.focus(window);
    expect(screen.queryByText(staff.email)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
    await act(async () =>
      resolve(
        Response.json({
          ...staff,
          id: '20000000-0000-4000-8000-000000000002',
          name: 'Fictional Staff B',
          email: 'staff-b@example.invalid',
          session_generation: 'b'.repeat(43),
        }),
      ),
    );
    expect(await screen.findByText('staff-b@example.invalid')).toBeVisible();
    expect(screen.queryByText(staff.email)).toBeNull();
    expect(screen.queryByText(staff.name)).toBeNull();
  });

  it('removes the old identity on session expiry and after a failed focus check', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(staff))
      .mockResolvedValueOnce(failure('SERVICE_UNAVAILABLE', 503))
      .mockResolvedValueOnce(failure('INVALID_SESSION', 401));
    mount(fetcher);
    expect(await screen.findByText(staff.email)).toBeVisible();
    await act(async () => {});
    expect(fetcher).toHaveBeenCalledTimes(1);
    fireEvent.focus(window);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText(staff.email)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại phiên' }));
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/login?returnTo=%2Fstaff%2Fprofile'),
    );
    expect(screen.queryByText(staff.email)).toBeNull();
  });
});

describe('warm profile entry', () => {
  it.each(['expired', 'error', 'switched'])(
    'validates before revealing identity: %s',
    async (outcome) => {
      router.path = '/staff/appointments';
      let finish!: (response: Response) => void;
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json(staff))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = resolve;
            }),
        );
      const services = new ApiServices(withRouting(fetcher));
      const content = () => (
        <ApiProvider services={services}>
          <StaffPortalLayout>
            <StaffProfilePage />
          </StaffPortalLayout>
        </ApiProvider>
      );
      const view = render(content());
      expect(await screen.findByText(staff.email)).toBeVisible();
      router.path = '/staff/profile';
      view.rerender(content());
      expect(screen.queryByText(staff.email)).toBeNull();
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      await act(async () =>
        finish(
          outcome === 'expired'
            ? failure('INVALID_SESSION', 401)
            : outcome === 'error'
              ? failure('SERVICE_UNAVAILABLE', 503)
              : Response.json({
                  ...staff,
                  id: '20000000-0000-4000-8000-000000000002',
                  email: 'new@example.invalid',
                }),
        ),
      );
      if (outcome === 'expired')
        await waitFor(() =>
          expect(router.replace).toHaveBeenCalledWith('/login?returnTo=%2Fstaff%2Fprofile'),
        );
      else if (outcome === 'error') expect(await screen.findByRole('alert')).toBeVisible();
      else expect(await screen.findByText('new@example.invalid')).toBeVisible();
      expect(screen.queryByText(staff.email)).toBeNull();
    },
  );
});
