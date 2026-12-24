import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppointmentStatusLabel } from '@/components/appointment-status-label';

const ENDS_AT = '2026-12-24T08:45:00+07:00';
const END = Date.parse(ENDS_AT);
const ELAPSED = 'Đã qua giờ · Chờ ghi nhận kết quả';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(END - 1000);
});
afterEach(() => vi.useRealTimers());

describe('appointment status label', () => {
  it('updates an open page only after the full end instant, including seconds', () => {
    render(<AppointmentStatusLabel status="UPCOMING" endsAt={ENDS_AT} label="Sắp diễn ra" />);
    expect(screen.getByText('Sắp diễn ra')).toBeVisible();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText('Sắp diễn ra')).toBeVisible();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText(ELAPSED)).toBeVisible();
  });

  it('recognizes an already elapsed UTC timestamp on mount', () => {
    vi.setSystemTime(END + 1);
    render(
      <AppointmentStatusLabel
        status="UPCOMING"
        endsAt="2026-12-24T01:45:00Z"
        label="Sắp diễn ra"
      />,
    );
    expect(screen.getByText(ELAPSED)).toBeVisible();
  });

  it.each(['CHANGE_PENDING', 'CANCELLED', 'COMPLETED', 'NO_SHOW'] as const)(
    'preserves the authoritative label for %s after the end time',
    (status) => {
      vi.setSystemTime(END + 1);
      render(<AppointmentStatusLabel status={status} endsAt={ENDS_AT} label="Nhãn hiện tại" />);
      expect(screen.getByText('Nhãn hiện tại')).toBeVisible();
      expect(screen.queryByText(ELAPSED)).not.toBeInTheDocument();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('reschedules when a consultation is moved and cleans up on unmount', () => {
    const view = render(
      <AppointmentStatusLabel status="UPCOMING" endsAt={ENDS_AT} label="Sắp diễn ra" />,
    );
    view.rerender(
      <AppointmentStatusLabel
        status="UPCOMING"
        endsAt="2026-12-24T01:46:00Z"
        label="Sắp diễn ra"
      />,
    );
    act(() => vi.advanceTimersByTime(1001));
    expect(screen.getByText('Sắp diễn ra')).toBeVisible();
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText(ELAPSED)).toBeVisible();
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rechecks the clock when a suspended page regains focus', () => {
    render(<AppointmentStatusLabel status="UPCOMING" endsAt={ENDS_AT} label="Sắp diễn ra" />);
    vi.setSystemTime(END + 60_000);
    fireEvent.focus(window);
    expect(screen.getByText(ELAPSED)).toBeVisible();
  });

  it('replaces the elapsed label when the API records an outcome', () => {
    vi.setSystemTime(END + 1);
    const view = render(
      <AppointmentStatusLabel status="UPCOMING" endsAt={ENDS_AT} label="Sắp diễn ra" />,
    );
    expect(screen.getByText(ELAPSED)).toBeVisible();
    view.rerender(
      <AppointmentStatusLabel status="COMPLETED" endsAt={ENDS_AT} label="Đã hoàn thành" />,
    );
    expect(screen.getByText('Đã hoàn thành')).toBeVisible();
    expect(screen.queryByText(ELAPSED)).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not overflow browser timers for distant appointments', () => {
    vi.setSystemTime(END - 3_000_000_000);
    render(<AppointmentStatusLabel status="UPCOMING" endsAt={ENDS_AT} label="Sắp diễn ra" />);
    act(() => vi.advanceTimersByTime(2_147_483_647));
    expect(screen.getByText('Sắp diễn ra')).toBeVisible();
    act(() => vi.advanceTimersByTime(3_000_000_001 - 2_147_483_647));
    expect(screen.getByText(ELAPSED)).toBeVisible();
  });
});
