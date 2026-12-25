import type { AuthenticatedUser, SessionIdentity } from '../api/contracts';

export function staffIdentity(user: AuthenticatedUser): SessionIdentity {
  return { userId: user.id, role: user.role, sessionGeneration: user.sessionGeneration };
}

export function staffOwnerKey(user: AuthenticatedUser): string {
  return `${user.id}:${user.role}:${user.sessionGeneration}`;
}
