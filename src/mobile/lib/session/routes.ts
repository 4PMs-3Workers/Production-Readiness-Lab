import type { SessionRole } from '../api/contracts';

export type WorkspaceRoute = '/student' | '/staff' | '/admin';

export function homeForRole(role: SessionRole): WorkspaceRoute {
  switch (role) {
    case 'STUDENT':
      return '/student';
    case 'STAFF':
      return '/staff';
    case 'ADMIN':
      return '/admin';
  }
}
