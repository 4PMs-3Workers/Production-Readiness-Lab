import { SessionGuard } from '../components/session-guard';
import { WorkspaceScreen } from '../components/workspace-screen';

export default function StaffWorkspace() {
  return (
    <SessionGuard requiredRole="STAFF">
      <WorkspaceScreen role="STAFF" />
    </SessionGuard>
  );
}
