import type { SessionUser } from '@/types/api';

const prefix = 'prl:support-submit:';

export function supportSlot(user: SessionUser) {
  return prefix + user.id + ':' + user.sessionGeneration;
}

// A reload loses the previous provider's identity. Keep only the verified student's slot.
export function reconcileSupportStorage(user?: SessionUser) {
  const keep = user?.role === 'STUDENT' ? supportSlot(user) : null;
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const name = sessionStorage.key(i);
      if (name?.startsWith(prefix) && name !== keep) sessionStorage.removeItem(name);
    }
    return true;
  } catch {
    return false;
  }
}
