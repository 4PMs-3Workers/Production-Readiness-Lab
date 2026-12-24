'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { AppointmentStatus } from '@/types/api';

const MAX_TIMEOUT = 2_147_483_647;
const serverSnapshot = () => false;

/** Time changes the display label; only the API can record a consultation outcome. */
export function AppointmentStatusLabel({
  status,
  endsAt,
  label,
}: {
  status: AppointmentStatus;
  endsAt: string;
  label: string;
}) {
  const end = Date.parse(endsAt);
  const eligible = status === 'UPCOMING' && Number.isFinite(end);
  const getSnapshot = useCallback(() => eligible && Date.now() > end, [eligible, end]);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!eligible) return () => {};
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = () => {
        clearTimeout(timer);
        notify();
        // Long booking horizons must not overflow the browser's signed 32-bit timer.
        if (Date.now() <= end) {
          timer = setTimeout(check, Math.min(end - Date.now() + 1, MAX_TIMEOUT));
        }
      };
      check();
      window.addEventListener('focus', check);
      document.addEventListener('visibilitychange', check);
      return () => {
        clearTimeout(timer);
        window.removeEventListener('focus', check);
        document.removeEventListener('visibilitychange', check);
      };
    },
    [eligible, end],
  );
  const elapsed = useSyncExternalStore(subscribe, getSnapshot, serverSnapshot);
  return <>{elapsed ? 'Đã qua giờ · Chờ ghi nhận kết quả' : label}</>;
}
