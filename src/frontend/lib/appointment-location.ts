// Legacy demo scenarios stored these placeholders as room values.
const DEMO_ROOM = /^(?:Phòng tư vấn mô phỏng|Phòng mô phỏng [1-9]\d*)$/;

export function editableAppointmentLocation(location: string | null | undefined): string | null {
  return !location?.trim() || DEMO_ROOM.test(location.trim()) ? null : location;
}

export function formatAppointmentLocation(location: string | null | undefined): string {
  return editableAppointmentLocation(location) ?? 'Chưa cập nhật phòng';
}
