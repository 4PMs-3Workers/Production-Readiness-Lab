import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { it, expect, vi } from 'vitest';
import AdminRoomsPage from '@/app/admin/rooms/page';

const services = vi.hoisted(() => ({ listAdminRooms: vi.fn(), changeRoom: vi.fn() }));
vi.mock('@/features/api/api-provider', () => ({
  useApi: () => ({
    services,
    session: { status: 'authenticated', user: { id: 'admin', sessionGeneration: 'a' } },
  }),
}));
it('adds, renames and confirms deleting a catalog room', async () => {
  const user = userEvent.setup();
  const first = { id: '1', name: 'B201' };
  const second = { ...first, name: 'B202' };
  services.listAdminRooms
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([first])
    .mockResolvedValueOnce([second])
    .mockResolvedValue([]);
  services.changeRoom.mockResolvedValueOnce(first).mockResolvedValue(second);
  render(<AdminRoomsPage />);
  await screen.findByText(/Chưa có phòng/);
  await user.type(screen.getByLabelText('Tên phòng mới'), 'B201');
  await user.click(screen.getByText('Thêm phòng'));
  await user.click(await screen.findByLabelText('Sửa B201'));
  const field = screen.getByLabelText(/Đổi tên “B201”/);
  await user.clear(field);
  await user.type(field, 'B202');
  await user.click(screen.getByText('Lưu tên phòng'));
  const remove = await screen.findByLabelText('Xóa B202');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  await user.click(remove);
  expect(services.changeRoom).toHaveBeenCalledTimes(2);
  await user.click(remove);
  await screen.findByText(/Chưa có phòng/);
  expect(services.changeRoom).toHaveBeenLastCalledWith(
    second,
    null,
    expect.objectContaining({ expectedUserId: 'admin' }),
  );
  confirm.mockRestore();
});
