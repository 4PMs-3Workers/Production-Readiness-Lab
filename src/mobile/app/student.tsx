import { SessionGuard } from '../components/session-guard';
import { WorkspaceScreen } from '../components/workspace-screen';

export default function StudentWorkspace() {
  return (
    <SessionGuard requiredRole="STUDENT">
      <WorkspaceScreen role="STUDENT" />
    </SessionGuard>
  );
}
