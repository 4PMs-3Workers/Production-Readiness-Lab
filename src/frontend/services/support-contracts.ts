export const states = {
  AWAITING_CLASSIFICATION: 'Chờ phân loại',
  AWAITING_INFORMATION: 'Chờ bổ sung',
  CLASSIFIED: 'Đã phân loại',
  BOOKED: 'Đã đặt lịch',
  CLOSED: 'Đã đóng',
} as const;
export type State = keyof typeof states;
export type Receipt = {
  id: string;
  version: number;
  state: State;
  appointment?: { id: string; status: 'UPCOMING'; created_at: string };
};
export type Summary = Receipt & {
  title: string;
  faculty_name: string;
  major_name: string;
  needs_review: boolean;
  created_at: string;
};
export type Decision = {
  version: number;
  action: string;
  state: State;
  message?: string;
  created_at: string;
};
export type Detail = Summary & {
  description: string;
  history: Decision[];
  question?: string;
  guidance?: string;
  close_reason?: string;
  staff_name?: string;
  purpose_name?: string;
  purpose_id?: string;
  duration_minutes?: number;
  requires_free_text?: boolean;
  appointment_id?: string;
  owner_name?: string;
  current_profile?: { faculty_name: string; major_name: string };
};
export type Slice<T> = { items: T[]; next_cursor: string | null };
export type Slots = {
  date: string;
  timezone: string;
  configuration_revision: string;
  duration_minutes: number;
  requires_free_text: boolean;
  slots: { starts_at: string; ends_at: string }[];
};

export type Choice = { id: string; name: string };
export type Command = { path: string; body: Record<string, string | number>; key: string };
