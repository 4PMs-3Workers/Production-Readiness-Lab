import { SessionGuard } from '../components/session-guard';
import { WorkspaceScreen } from '../components/workspace-screen';

export default function AdminWorkspace() {
  return (
    <SessionGuard requiredRole="ADMIN">
      <WorkspaceScreen role="ADMIN" />
    </SessionGuard>
  );
}
