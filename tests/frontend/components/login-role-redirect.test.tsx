import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiProvider } from '@/features/api/api-provider';
import { ApiLogin } from '@/features/api/api-login';
import { ApiServices } from '@/services/api/client';

const navigation = vi.hoisted(() => ({ replace: vi.fn(), returnTo: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  usePathname: () => '/login',
  useSearchParams: () => new URLSearchParams({ returnTo: navigation.returnTo }),
}));

const roles = ['STUDENT', 'STAFF', 'ADMIN'] as const;
// Expected destinations are ordered STUDENT, STAFF, ADMIN.
const cases = [
  [null, ['/home', '/staff/appointments', '/admin/accounts']],
  ['/home', ['/home', '/staff/appointments', '/admin/accounts']],
  ['/notifications?page=2', ['/notifications?page=2', '/staff/appointments', '/admin/accounts']],
  ['/staff/profile', ['/home', '/staff/profile', '/admin/accounts']],
  ['/staff/appointments/abc', ['/home', '/staff/appointments/abc', '/admin/accounts']],
  ['/admin/accounts', ['/home', '/staff/appointments', '/admin/accounts']],
  [
    '/staff/support-requests/10000000-0000-4000-8000-000000000001',
    ['/home', '/staff/appointments', '/admin/accounts'],
  ],
] as const;
const user = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Fictional account',
  email: 'account@example.invalid',
  session_generation: 'a'.repeat(43),
};

beforeEach(() => navigation.replace.mockClear());

it.each(
  roles.flatMap((role, index) =>
    cases.map(([returnTo, expected]) => ({
      role,
      returnTo,
      expected: expected[index],
    })),
  ),
)(
  'routes $role login with returnTo=$returnTo into its own portal',
  async ({ role, expected, returnTo }) => {
    navigation.returnTo = returnTo ?? '';
    const services = new ApiServices(
      vi.fn<typeof fetch>(async (path) =>
        String(path).endsWith('/login')
          ? Response.json({ ...user, role })
          : Response.json({ error: { code: 'INVALID_SESSION' } }, { status: 401 }),
      ),
    );
    render(
      <ApiProvider services={services}>
        <ApiLogin />
      </ApiProvider>,
    );
    await userEvent.type(await screen.findByLabelText('Email'), user.email);
    await userEvent.type(screen.getByLabelText('Mật khẩu'), 'Fictional-password');
    await userEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith(expected));
    const link = screen.getByRole('link', { name: /Vào cổng/ });
    expect(link).toHaveAttribute('href', expected);
  },
);
