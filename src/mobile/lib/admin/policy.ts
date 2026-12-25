import { validTime, type Policy } from './contracts';

export const days = ['Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy', 'Chủ nhật'];
export function validNumber(s: string) {
  return /^[1-9]\d*$/.test(s) && Number(s) <= 32767;
}
export function ordered(windows: Policy['windows']) {
  return [...windows].sort((a, b) => a.weekday - b.weekday || a.opens_at.localeCompare(b.opens_at));
}
export function hoursError(windows: Policy['windows']) {
  const sorted = ordered(windows);
  for (const [i, w] of sorted.entries()) {
    const previous = sorted[i - 1];
    if (
      !days[w.weekday - 1] ||
      !validTime.test(w.opens_at) ||
      !validTime.test(w.closes_at) ||
      w.opens_at >= w.closes_at
    )
      return 'Kiểm tra giờ mở và đóng theo HH:MM:SS trong cùng ngày.';
    if (previous?.weekday === w.weekday && previous.closes_at > w.opens_at)
      return days[w.weekday - 1] + ': các khung giờ chồng lấn.';
  }
}
export function policyBody({ updated_at, windows, ...settings }: Policy) {
  return { ...settings, windows: ordered(windows), expected_updated_at: updated_at };
}
export function describePolicy(p: Policy) {
  return [
    p.timezone,
    'Bước ' + p.start_step_minutes + ' phút',
    'Đặt trước ' + p.booking_horizon_days + ' ngày',
    'Giới hạn ' + p.max_active_appointments + ' lịch',
    ...days.map(
      (day, i) =>
        day +
        ': ' +
        (p.windows
          .filter((w) => w.weekday === i + 1)
          .map((w) => w.opens_at + ' – ' + w.closes_at)
          .join(', ') || 'Đóng cửa'),
    ),
  ].join('\n');
}
