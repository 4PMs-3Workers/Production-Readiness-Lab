import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalAccount } from '@/components/portal-account';
import { DemoProvider, useDemo } from '@/features/demo/demo-provider';
import { createMockServices } from '@/services';

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => router.replace.mockClear());

async function setup() {
  const services = createMockServices({ delayMs: 0 });
  const purpose = (await services.listPurposes())[0];
  const staff = (await services.listStaff(purpose.id))[0];
  const date = services.getConfiguration().bookingDates[0];
  const slot = (
    await services.listAvailableSlots({ purposeId: purpose.id, staffId: staff.id, date })
  )[0];
  const booking = await services.createBooking({
    studentId: services.getDemoStudent().id,
    purposeId: purpose.id,
    staffId: staff.id,
    date,
    slotId: slot.id,
    description: 'Fictional demo booking',
  });
  let demo!: ReturnType<typeof useDemo>;
  function Capture() {
    demo = useDemo();
    return null;
  }
  render(
    <DemoProvider services={services}>
      <Capture />
      <PortalAccount />
    </DemoProvider>,
  );
  const controller = new AbortController();
  act(() => {
    demo.setStudent(services.getDemoStudent());
    demo.recordBooking(booking);
    demo.beginSubmission(controller);
  });
  const reset = vi.spyOn(services, 'reset');
  const trigger = screen.getByRole('button', { name: 'Đăng xuất' });
  await userEvent.click(trigger);
  return {
    services,
    reset,
    trigger,
    controller,
    booking,
    demo: () => demo,
    dialog: screen.getByRole('dialog', { name: 'Bạn có chắc muốn đăng xuất?' }),
  };
}

describe('explicit mock logout', () => {
  it.each(['cancel', 'Escape'])(
    'preserves session, bookings and in-flight work on %s',
    async (action) => {
      const f = await setup();
      expect(f.reset).not.toHaveBeenCalled();
      if (action === 'cancel')
        await userEvent.click(within(f.dialog).getByRole('button', { name: 'Ở lại' }));
      else await userEvent.keyboard('{Escape}');
      expect(f.demo().student).toEqual(f.services.getDemoStudent());
      expect(f.demo().bookings).toEqual([f.booking]);
      expect(f.controller.signal.aborted).toBe(false);
      expect(f.reset).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
      expect(f.trigger).toHaveFocus();
    },
  );

  it('confirms once, clears the actual demo state and cancels in-flight work', async () => {
    const f = await setup();
    await userEvent.dblClick(within(f.dialog).getByRole('button', { name: 'Đăng xuất' }));
    expect(f.reset).toHaveBeenCalledTimes(1);
    expect(f.demo().student).toBeNull();
    expect(f.demo().bookings).toEqual([]);
    expect(f.demo().result).toBeNull();
    expect(f.demo().busy).toBe(false);
    expect(f.controller.signal.aborted).toBe(true);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/login');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('reports a failed demo reset without navigating or claiming successful logout', async () => {
    const f = await setup();
    f.reset.mockImplementation(() => {
      throw new Error('Fictional storage failure');
    });
    await userEvent.click(within(f.dialog).getByRole('button', { name: 'Đăng xuất' }));
    const alert = await within(f.dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Chưa thể đăng xuất demo');
    expect(alert).not.toHaveTextContent('máy chủ');
    expect(f.demo().student).not.toBeNull();
    expect(f.demo().bookings).toEqual([f.booking]);
    expect(router.replace).not.toHaveBeenCalled();
    expect(within(f.dialog).getByRole('button', { name: 'Đóng' })).toHaveFocus();
    await userEvent.click(within(f.dialog).getByRole('button', { name: 'Đóng' }));
    expect(f.trigger).toHaveFocus();
  });
});
