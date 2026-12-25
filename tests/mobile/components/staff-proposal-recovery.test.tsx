import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import StaffProposalRoute from '../../../src/mobile/app/staff/proposals/[appointmentId]';
import {
  MobileIntentStore,
  type IntentBarrier,
} from '../../../src/mobile/lib/session/intent-store';
import { useMobileSession } from '../../../src/mobile/lib/session/session-provider';
import {
  staffAppointment,
  staffContext,
  staffProposalHistory,
  createStaffProposal,
} from '../../../src/mobile/lib/api/staff';

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ appointmentId: 'appointment-1' }),
  useRouter: () => ({ replace: jest.fn() }),
}));
jest.mock('../../../src/mobile/lib/session/session-provider', () => ({
  useMobileSession: jest.fn(),
}));
jest.mock('../../../src/mobile/lib/api/staff');

const user = {
  id: 'staff-1',
  role: 'STAFF' as const,
  name: 'Staff',
  email: 'staff@example.invalid',
  sessionGeneration: 'session-1',
};
const operation = 'staff-proposal-appointment-1';
const owner = { userId: user.id, role: user.role };

describe('staff proposal recovery after process death', () => {
  it.each([false, true])(
    'keeps the original barrier after refreshing history (has history: %s)',
    async (hasHistory) => {
      let saved: IntentBarrier | null = {
        version: 1,
        operation,
        userId: user.id,
        role: user.role,
        key: 'original-key',
      };
      const remove = jest.fn(async () => {
        saved = null;
      });
      const intents = new MobileIntentStore({
        read: async () => saved,
        write: async () => {},
        remove,
      });
      jest.mocked(useMobileSession).mockReturnValue({
        session: { status: 'authenticated', user },
        intents,
      } as ReturnType<typeof useMobileSession>);
      jest
        .mocked(staffContext)
        .mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh', businessDate: '2027-01-15' });
      jest.mocked(staffAppointment).mockResolvedValue({
        id: 'appointment-1',
        purposeName: 'Tư vấn',
        studentName: 'Sinh viên',
        startsAt: '2027-01-20T03:00:30Z',
        endsAt: '2027-01-20T03:30:30Z',
        durationMinutes: 30,
        status: 'UPCOMING',
        location: 'A101',
      } as Awaited<ReturnType<typeof staffAppointment>>);
      jest.mocked(staffProposalHistory).mockResolvedValue({
        items: hasHistory
          ? [
              {
                id: 'unrelated-proposal',
                appointmentId: 'appointment-1',
                createdBy: user.id,
                createdVersion: 1,
                proposedStartsAt: '2027-01-21T03:00:30Z',
                proposedEndsAt: '2027-01-21T03:30:30Z',
                proposedLocation: 'A101',
                status: 'ACCEPTED',
                createdAt: '2027-01-14T03:00:00Z',
                expiresAt: '2027-01-19T17:00:00Z',
                resolvedAt: '2027-01-14T04:00:00Z',
                resolvedBy: 'student-1',
              },
            ]
          : [],
        total: hasHistory ? 1 : 0,
        page: 1,
        pageSize: 20,
        context: {
          appointmentId: 'appointment-1',
          appointmentStatus: 'UPCOMING',
          proposalVersion: hasHistory ? 1 : 0,
          pendingProposalId: null,
        },
      });

      await render(<StaffProposalRoute />);
      await screen.findByText('Cần đối chiếu một lần gửi trước');
      // Exercise the former acknowledgement path as well as the safe refresh replacement.
      const acknowledgement = screen.queryByRole('button', {
        name: 'Đã kiểm tra lịch sử, tiếp tục từ dữ liệu hiện tại',
      });
      if (acknowledgement) await fireEvent.press(acknowledgement);
      else await fireEvent.press(screen.getByRole('button', { name: 'Tải lại lịch sử đề xuất' }));
      expect(remove).not.toHaveBeenCalled();
      await waitFor(() => expect(staffProposalHistory).toHaveBeenCalledTimes(2));
      await screen.findByText('Cần đối chiếu một lần gửi trước');
      await fireEvent.press(screen.getByRole('button', { name: 'Gửi đề xuất cho sinh viên' }));

      expect(remove).not.toHaveBeenCalled();
      expect(saved?.key).toBe('original-key');
      expect(intents.get(operation, owner)).toMatchObject({ key: 'original-key', payload: null });
      expect(createStaffProposal).not.toHaveBeenCalled();
      await expect(intents.prepare(operation, owner, 'replacement-key', {})).rejects.toMatchObject({
        code: 'INTENT_RECOVERY_REQUIRED',
      });
      const restarted = new MobileIntentStore({
        read: async () => saved,
        write: async () => {},
        remove,
      });
      expect(await restarted.restore(operation, owner)).toMatchObject({
        key: 'original-key',
        payload: null,
      });
    },
  );

  it('reads proposal history before fetching the appointment snapshot', async () => {
    const intents = new MobileIntentStore({
      read: async () => null,
      write: async () => {},
      remove: async () => {},
    });
    jest.mocked(useMobileSession).mockReturnValue({
      session: { status: 'authenticated', user },
      intents,
    } as ReturnType<typeof useMobileSession>);

    let resolveHistory!: (value: Awaited<ReturnType<typeof staffProposalHistory>>) => void;
    jest.mocked(staffProposalHistory).mockReturnValue(
      new Promise((resolve) => {
        resolveHistory = resolve;
      }),
    );
    jest
      .mocked(staffContext)
      .mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh', businessDate: '2027-01-15' });
    jest.mocked(staffAppointment).mockResolvedValue({
      id: 'appointment-1',
      purposeName: 'Tư vấn',
      studentName: 'Sinh viên',
      startsAt: '2027-01-20T03:00:30Z',
      endsAt: '2027-01-20T03:30:30Z',
      durationMinutes: 30,
      status: 'UPCOMING',
      location: 'B202',
    } as Awaited<ReturnType<typeof staffAppointment>>);

    await render(<StaffProposalRoute />);
    await waitFor(() => expect(staffProposalHistory).toHaveBeenCalledTimes(1));
    expect(staffAppointment).not.toHaveBeenCalled();

    resolveHistory({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      context: {
        appointmentId: 'appointment-1',
        appointmentStatus: 'UPCOMING',
        proposalVersion: 2,
        pendingProposalId: null,
      },
    });

    await screen.findByText(/B202/);
    expect(staffAppointment).toHaveBeenCalledTimes(1);
  });
});
