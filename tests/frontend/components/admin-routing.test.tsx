import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider, useApi } from '@/features/api/api-provider';
import { AdminRouting } from '@/features/admin/routing/routing-workspace';
import { ApiServices } from '@/services/api/client';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const actor = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Admin',
  email: 'admin@example.invalid',
  role: 'ADMIN',
  session_generation: 'a'.repeat(43),
};
function Ready() {
  const { session } = useApi();
  return session.status === 'authenticated' ? <AdminRouting /> : <p>Đang kiểm tra</p>;
}

describe('routing administration', () => {
  it('blocks stale writes until the operator reloads the current catalog', async () => {
    let revision = 0;
    const writes: unknown[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.endsWith('/auth/me')) return Response.json(actor);
      if (path.endsWith('/auth/csrf'))
        return Response.json({
          csrf_token: 'signed',
          user_id: actor.id,
          session_generation: actor.session_generation,
        });
      if (init?.method === 'PUT') {
        writes.push(JSON.parse(String(init.body)));
        revision = 1;
        return Response.json({ error: { code: 'ROUTING_VERSION_CONFLICT' } }, { status: 409 });
      }
      if (path.includes('/admin/routing?'))
        return Response.json({ revision, items: [], page: 1, page_size: 100, total: 0 });
      if (path.includes('/admin/purposes?'))
        return Response.json({ items: [], page: 1, page_size: 100, total: 0 });
      throw new Error('Unexpected request');
    });
    render(
      <ApiProvider services={new ApiServices(fetcher)}>
        <Ready />
      </ApiProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Tạo khoa' }));
    await user.type(screen.getByLabelText('Mã ổn định'), 'SCI');
    await user.type(screen.getByLabelText('Tên hiển thị'), 'Science');
    await user.click(screen.getByRole('button', { name: 'Lưu danh mục' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu danh mục' })).toBeDisabled(),
    );
    expect(writes).toEqual([
      { expected_revision: 0, code: 'SCI', name: 'Science', is_active: true },
    ]);
    expect(await screen.findByText(/Chưa thể tiếp tục lưu/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Tải bản hiện tại' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo khoa' })).toBeEnabled());
    expect(screen.queryByLabelText('Mã ổn định')).toBeNull();
    expect(writes).toHaveLength(1);
  });
});
