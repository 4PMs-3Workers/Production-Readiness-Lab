import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { NotificationInbox } from '../components/notification-inbox';
import { SessionGuard } from '../components/session-guard';

export default function NotificationsRoute() {
  const router = useRouter();
  const [focus, set] = useState(false);
  useFocusEffect(
    useCallback(() => {
      set(true);
      return () => set(false);
    }, []),
  );
  return (
    <SessionGuard>
      {focus && (
        <NotificationInbox
          onOpenAppointment={(appointmentId) =>
            router.push({ pathname: '/student', params: { appointmentId } })
          }
        />
      )}
    </SessionGuard>
  );
}
