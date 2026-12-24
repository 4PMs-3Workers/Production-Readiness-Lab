import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { StaffAppointmentLocation } from '@/features/staff/appointments/staff-appointment-location';
import type { StaffAppointmentDetail } from '@/services/staff-contracts';
import { StaffChangeIntentStore } from '@/services/api/staff-change-intent';
import { ProposalIntentStore } from '@/services/api/proposal-intent';
import { ApiError } from '@/services/api/errors';

const mock = vi.hoisted(() => ({
  user: '11111111-1111-4111-8111-111111111111',
  history: vi.fn(),
  save: vi.fn(),
}));
const staffChanges = new StaffChangeIntentStore();
const proposalIntents = new ProposalIntentStore();
vi.mock('@/features/api/api-provider', () => ({
  useApi: () => ({
    session: {
      status: 'authenticated',
      user: { id: mock.user, role: 'STAFF', sessionGeneration: 'session-a' },
    },
    services: {
      listStaffRooms: async () => [{ name: 'Phòng B204' }],
      proposalHistory: mock.history,
      updateStaffLocation: mock.save,
    },
    staffChanges,
    proposalIntents,
  }),
}));
const appointment = {
  id: '44444444-4444-4444-8444-444444444444',
  location: null,
  status: 'UPCOMING',
} as StaffAppointmentDetail;
beforeEach(() => {
  vi.resetAllMocks();
  mock.user = '11111111-1111-4111-8111-111111111111';
  staffChanges.clearAll();
  proposalIntents.bindAccount(mock.user, 'STAFF');
  mock.history.mockResolvedValue({ context: { proposalVersion: 4 } });
  mock.save.mockResolvedValue({});
});

it.each(['Old room', 'Phòng tư vấn mô phỏng', 'Phòng mô phỏng 1'])(
  'saves the room from %s with refreshed preconditions and no confirmation step',
  async (previous) => {
    const reload = vi.fn().mockResolvedValue({ ...appointment, location: previous });
    const onSaved = vi.fn();
    render(
      <StaffAppointmentLocation appointment={appointment} onReload={reload} onSaved={onSaved} />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Cập nhật phòng' }));
    const field = screen.getByLabelText<HTMLInputElement>('Phòng tư vấn');
    expect(Array.from(field.list?.options ?? [], (option) => option.value)).toContain('Phòng B204');
    expect(screen.getByLabelText('Phòng tư vấn')).toHaveValue(
      previous === 'Old room' ? previous : '',
    );
    await user.clear(screen.getByLabelText('Phòng tư vấn'));
    await user.type(screen.getByLabelText('Phòng tư vấn'), '  Phòng B204  ');
    await user.click(screen.getByRole('button', { name: 'Lưu phòng và thông báo' }));
    expect(mock.save).toHaveBeenCalledWith(
      appointment.id,
      { location: '  Phòng B204  ', expected_location: previous, expected_proposal_version: 4 },
      expect.objectContaining({
        expectedUserId: '11111111-1111-4111-8111-111111111111',
        signal: expect.any(AbortSignal),
      }),
    );
    expect(await screen.findByText('Đã lưu phòng và thông báo cho sinh viên.')).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledOnce();
  },
);

it('requires a fresh read after an uncertain write before another save', async () => {
  const reload = vi
    .fn()
    .mockResolvedValueOnce(appointment)
    .mockResolvedValue({ ...appointment, location: 'Saved room' });
  mock.save.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  render(
    <StaffAppointmentLocation appointment={appointment} onReload={reload} onSaved={vi.fn()} />,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Cập nhật phòng' }));
  await user.type(screen.getByLabelText('Phòng tư vấn'), 'Saved room');
  await user.click(screen.getByRole('button', { name: 'Lưu phòng và thông báo' }));
  await user.click(await screen.findByRole('button', { name: 'Kiểm tra lại phòng' }));
  expect(await screen.findByLabelText('Phòng tư vấn')).toHaveValue('Saved room');
  expect(mock.save).toHaveBeenCalledOnce();
  expect(reload).toHaveBeenCalledTimes(2);
});

it('aborts a pending request and clears the editor when the account changes', async () => {
  let finish!: () => void;
  mock.save.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const onSaved = vi.fn();
  const props = { appointment, onReload: vi.fn().mockResolvedValue(appointment), onSaved };
  const view = render(<StaffAppointmentLocation {...props} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Cập nhật phòng' }));
  await user.type(screen.getByLabelText('Phòng tư vấn'), 'Private room draft');
  await user.click(screen.getByRole('button', { name: 'Lưu phòng và thông báo' }));
  await waitFor(() => expect(mock.save).toHaveBeenCalledOnce());
  const signal = mock.save.mock.calls[0][2].signal as AbortSignal;
  mock.user = '22222222-2222-4222-8222-222222222222';
  view.rerender(<StaffAppointmentLocation {...props} />);
  expect(signal.aborted).toBe(true);
  await act(async () => finish());
  expect(screen.queryByDisplayValue('Private room draft')).not.toBeInTheDocument();
  expect(screen.queryByText('Đã lưu phòng và thông báo cho sinh viên.')).not.toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
});
