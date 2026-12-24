import { NotificationInbox } from '../components/notification-inbox';
import { SessionGuard } from '../components/session-guard';

export default function NotificationsRoute() {
  return (
    <SessionGuard>
      <NotificationInbox />
    </SessionGuard>
  );
}
