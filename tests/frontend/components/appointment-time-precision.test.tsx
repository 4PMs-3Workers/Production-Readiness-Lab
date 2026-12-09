import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiDateStep } from '@/features/api/api-booking-fields';
import { SelectionSummary } from '@/features/booking/booking-steps';
import { ProposalForm } from '@/features/proposals/proposal-form';
import { ProposalHistory } from '@/features/proposals/proposal-history';
import type { BookingSelection } from '@/features/booking/booking-state';

const api = vi.hoisted(() => ({ slots: vi.fn() }));
vi.mock('@/features/api/api-provider', () => ({ useApi: () => ({ services: api }) }));

const slot = {
  id: 'slot',
  purposeId: 'purpose',
  staffId: 'staff',
  date: '2026-10-28',
  startsAt: '2026-10-28T01:00:30.123456Z',
  endsAt: '2026-10-28T01:30:45.123456Z',
  location: null,
};
const selection = {
  purpose: {
    id: 'purpose',
    code: 'ACADEMIC',
    name: 'Tư vấn',
    durationMinutes: 30,
    requiresFreeText: false,
  },
  staff: { id: 'staff', displayName: 'Cố vấn' },
  date: slot.date,
  slot,
  description: '',
} satisfies BookingSelection;

describe('appointment whole-second presentation', () => {
  it.each([
    ['UTC', '01:00:30 – 01:30:45'],
    ['Asia/Ho_Chi_Minh', '08:00:30 – 08:30:45'],
  ])('keeps slot accessible labels and confirmation seconds in %s', async (timezone, label) => {
    api.slots.mockResolvedValue({
      date: slot.date,
      timezone,
      configurationRevision: '2026-10-27T09:08:07.123456Z',
      slots: [slot],
    });
    const onSlot = vi.fn();
    const controls = userEvent.setup();
    render(
      <>
        <ApiDateStep
          refresh={0}
          selection={{ ...selection, slot: null }}
          context={{
            timezone,
            businessDate: '2026-10-27',
            minBookingDate: '2026-10-28',
            maxBookingDate: '2026-11-03',
            serviceWeekdays: [1, 2, 3, 4, 5],
            configurationRevision: '2026-10-27T09:08:07.123456Z',
          }}
          onDate={vi.fn()}
          onSlot={onSlot}
          onContextRefresh={vi.fn()}
        />
        <SelectionSummary selection={selection} timezone={timezone} />
      </>,
    );
    const radio = await screen.findByRole('radio', { name: new RegExp(label) });
    await controls.click(radio);
    expect(onSlot).toHaveBeenCalledWith(slot);
    expect(screen.getByText(label, { selector: 'dd' })).toBeVisible();
  });

  it('keeps exact server seconds and microseconds when only the proposal location changes', async () => {
    const controls = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <ProposalForm
        appointment={{
          id: 'appointment',
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          durationMinutes: 30,
          location: 'Room',
          status: 'UPCOMING',
        }}
        context={{
          appointmentId: 'appointment',
          appointmentStatus: 'UPCOMING',
          proposalVersion: 0,
          pendingProposalId: null,
        }}
        timezone="Asia/Ho_Chi_Minh"
        busy={false}
        onSubmit={onSubmit}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Giờ đề xuất')).toHaveValue('08:00:30');
    expect(screen.getByLabelText('Giờ đề xuất')).toHaveAttribute('step', '1');
    await controls.selectOptions(screen.getByLabelText('Thay đổi địa điểm'), 'clear');
    await controls.click(screen.getByRole('button', { name: 'Xem lại đề xuất' }));
    expect(screen.getAllByText(/08:00:30/).length).toBeGreaterThan(0);
    await controls.click(screen.getByRole('button', { name: 'Xác nhận gửi đề xuất' }));
    expect(onSubmit).toHaveBeenCalledWith({
      expected_proposal_version: 0,
      expected_pending_proposal_id: null,
      proposed_starts_at: slot.startsAt,
      proposed_location: null,
    });
  });

  it('shows proposal start/end, creation, deadline and resolution seconds across midnight', () => {
    render(
      <ProposalHistory
        timezone="Asia/Ho_Chi_Minh"
        durationMinutes={30}
        items={[
          {
            id: 'proposal',
            appointmentId: 'appointment',
            createdBy: 'staff',
            createdVersion: 1,
            proposedStartsAt: '2026-10-28T16:45:30Z',
            proposedEndsAt: '2026-10-28T17:15:30Z',
            proposedLocation: null,
            status: 'ACCEPTED',
            createdAt: '2026-10-25T17:00:31Z',
            expiresAt: '2026-10-27T17:00:32Z',
            resolvedAt: '2026-10-26T17:00:33Z',
            resolvedBy: 'student',
          },
        ]}
      />,
    );
    expect(screen.getByText(/28\/10\/2026 · 23:45:30/)).toBeVisible();
    expect(screen.getByText(/29\/10\/2026 ·/)).toBeVisible();
    expect(screen.getByText(/00:15:30/)).toBeVisible();
    expect(screen.getByText(/26\/10\/2026 · 00:00:31/)).toBeVisible();
    expect(screen.getByText(/28\/10\/2026 · 00:00:32/)).toBeVisible();
    expect(screen.getByText(/27\/10\/2026 · 00:00:33/)).toBeVisible();
  });
});
