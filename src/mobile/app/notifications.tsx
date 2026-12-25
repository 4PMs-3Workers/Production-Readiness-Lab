import { useRouter } from 'expo-router';
import { NotificationInbox } from '../components/notification-inbox';
import { SessionGuard } from '../components/session-guard';

export default function NotificationsRoute() {
  const router = useRouter();
  return (
    <SessionGuard>
      <NotificationInbox
        onOpenAppointment={(appointmentId) =>
          router.push({ pathname: '/student', params: { appointmentId } })
        }
        onOpenSupport={(supportRequestId) =>
          router.push({ pathname: '/support', params: { id: supportRequestId } })
        }
      />
    </SessionGuard>
  );
}
