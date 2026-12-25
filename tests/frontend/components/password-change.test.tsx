import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '@/features/api/api-provider';
import { PasswordChange } from '@/features/profile/password-change';
import { ApiLogin } from '@/features/api/api-login';
import { ApiServices } from '@/services/api/client';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams(),
}));
const user = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Test user',
  email: 'test@example.invalid',
  role: 'STUDENT',
  session_generation: 'a'.repeat(43),
};
function setup(role = 'STUDENT', failure?: string) {
  const fetcher = vi.fn<typeof fetch>(async (path) => {
    if (String(path).endsWith('/auth/password'))
      return failure
        ? Response.json({ error: { code: failure } }, { status: 400 })
        : new Response(null, { status: 204 });
    if (String(path).endsWith('/auth/csrf'))
      return Response.json({
        csrf_token: 'csrf',
        user_id: user.id,
        session_generation: user.session_generation,
      });
    return Response.json({ ...user, role });
  });
  render(
    <ApiProvider services={new ApiServices(fetcher)}>
      <PasswordChange />
      <ApiLogin />
    </ApiProvider>,
  );
  return fetcher;
}
async function fill(confirmation = 'A-new-password-123!') {
  const actor = userEvent.setup();
  await screen.findByLabelText('Mật khẩu hiện tại');
  await actor.type(screen.getByLabelText('Mật khẩu hiện tại'), 'old-password-123!');
  await actor.type(screen.getByLabelText('Mật khẩu mới', { exact: true }), 'A-new-password-123!');
  await actor.type(screen.getByLabelText('Xác nhận mật khẩu mới'), confirmation);
  await actor.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }));
}
describe('self-service password change', () => {
  it.each(['STUDENT', 'STAFF'])('changes the %s password and returns to login', async (role) => {
    const fetcher = setup(role);
    await fill();
    await waitFor(() =>
      expect(screen.queryByLabelText('Mật khẩu hiện tại')).not.toBeInTheDocument(),
    );
    expect(screen.getByText(/Đã đổi mật khẩu/)).toBeVisible();
    const calls = fetcher.mock.calls.filter(([path]) => String(path).endsWith('/auth/password'));
    expect(calls).toHaveLength(1);
    expect(calls[0][1]?.headers).toMatchObject({ 'X-CSRF-Token': 'csrf' });
    expect(JSON.parse(String(calls[0][1]?.body))).toEqual({
      current_password: 'old-password-123!',
      new_password: 'A-new-password-123!',
    });
    expect(replace).toHaveBeenCalledWith('/login');
  });
  it('rejects a confirmation mismatch before dispatch', async () => {
    const fetcher = setup();
    await fill('different-password');
    expect(await screen.findByRole('alert')).toHaveTextContent('Xác nhận mật khẩu mới chưa khớp.');
    expect(
      fetcher.mock.calls.filter(([path]) => String(path).endsWith('/auth/password')),
    ).toHaveLength(0);
  });
  it('shows an incorrect current password without retaining submitted secrets', async () => {
    setup('STAFF', 'CURRENT_PASSWORD_INVALID');
    await fill();
    expect(await screen.findByRole('alert')).toHaveTextContent('Mật khẩu hiện tại chưa đúng.');
    expect(screen.getByLabelText('Mật khẩu hiện tại')).toHaveValue('');
    expect(screen.getByLabelText('Mật khẩu mới', { exact: true })).toHaveValue('');
    expect(screen.getByLabelText('Xác nhận mật khẩu mới')).toHaveValue('');
  });
});
