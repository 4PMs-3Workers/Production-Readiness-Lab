'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ApiServices } from '@/services/api/client';
import { ApiError } from '@/services/api/errors';
import { LogoutConfirmation } from '@/components/logout-confirmation';
import { NotificationRefreshProvider } from '@/features/notifications/notification-refresh';
import { BookingIntentStore } from '@/services/api/booking-intent';
import { StaffChangeIntentStore } from '@/services/api/staff-change-intent';
import { ProposalIntentStore } from '@/services/api/proposal-intent';
import type { LoginCredentials, ServiceRequestOptions } from '@/services/contracts';
import { reconcileSupportStorage } from '@/features/support/support-storage';
import type { SessionUser } from '@/types/api';

type Session =
  | { status: 'loading' }
  | { status: 'anonymous'; reason?: 'logout' | 'password-changed' }
  | { status: 'authenticated'; user: SessionUser; verifying?: boolean }
  | { status: 'error'; error: unknown };
interface ApiContextValue {
  services: ApiServices;
  intents: BookingIntentStore;
  staffChanges: StaffChangeIntentStore;
  proposalIntents: ProposalIntentStore;
  session: Session;
  revision: number;
  refreshSession: () => Promise<void>;
  login: (credentials: LoginCredentials, options?: ServiceRequestOptions) => Promise<SessionUser>;
  logout: () => Promise<void>;
  changePassword: (
    currentPassword: string,
    newPassword: string,
    options?: ServiceRequestOptions,
  ) => Promise<void>;
  requestLogout: (trigger: HTMLButtonElement) => void;
}
const ApiContext = createContext<ApiContextValue | null>(null);

export function ApiProvider({
  children,
  services: supplied,
}: {
  children: ReactNode;
  services?: ApiServices;
}) {
  const router = useRouter();
  const [services] = useState(() => supplied ?? new ApiServices());
  const [intents] = useState(() => new BookingIntentStore());
  const [staffChanges] = useState(() => new StaffChangeIntentStore());
  const [proposalIntents] = useState(() => new ProposalIntentStore());
  const [session, setSession] = useState<Session>({ status: 'loading' });
  const [revision, setRevision] = useState(0);
  const [logoutRequest, setLogoutRequest] = useState<{
    trigger: HTMLButtonElement;
    user: SessionUser;
  } | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const previousUser = useRef<SessionUser | null>(null);
  const focusAfterVerification = useRef(false);
  useEffect(() => {
    if (!focusAfterVerification.current) return;
    if (session.status === 'authenticated' && session.verifying) return;
    focusAfterVerification.current = false;
    if (session.status === 'authenticated')
      document.querySelector<HTMLButtonElement>('button[data-logout-trigger]')?.focus();
  }, [session]);
  const clearPrivate = useCallback(
    (preserveUnknown = false, preserveStaffUserId?: string) => {
      previousUser.current = null;
      services.clearSession();
      if (preserveUnknown) intents.suspendForSessionLoss();
      else intents.clear();
      if (preserveStaffUserId) staffChanges.suspendForSessionLoss(preserveStaffUserId);
      else staffChanges.clearAll();
      proposalIntents.suspend();
      setRevision((value) => value + 1);
    },
    [services, intents, staffChanges, proposalIntents],
  );
  const acceptUser = useCallback(
    (user: SessionUser) => {
      const previous = previousUser.current;
      const pending = intents.snapshot();
      if (
        (previous &&
          (previous.id !== user.id ||
            previous.role !== user.role ||
            previous.sessionGeneration !== user.sessionGeneration)) ||
        (pending && (pending.userId !== user.id || user.role !== 'STUDENT'))
      ) {
        setLogoutRequest(null);
        clearPrivate(
          Boolean(
            previous &&
            previous.id === user.id &&
            previous.role === 'STUDENT' &&
            user.role === 'STUDENT' &&
            pending?.userId === user.id,
          ),
          previous?.id === user.id && previous.role === 'STAFF' && user.role === 'STAFF'
            ? user.id
            : undefined,
        );
      }
      setStorageWarning(!reconcileSupportStorage(user));
      previousUser.current = user;
      if (user.role === 'STUDENT' || user.role === 'STAFF')
        proposalIntents.bindAccount(user.id, user.role);
      else proposalIntents.suspend();
      setSession({ status: 'authenticated', user });
    },
    [clearPrivate, intents, proposalIntents],
  );
  const refreshSession = useCallback(async () => {
    setLogoutRequest(null);
    services.clearSession();
    setSession({ status: 'loading' });
    try {
      acceptUser(await services.me());
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setSession(
        error instanceof ApiError && error.code === 'INVALID_SESSION'
          ? { status: 'anonymous' }
          : { status: 'error', error },
      );
    }
  }, [services, acceptUser]);

  useEffect(() => {
    services.setInvalidSessionHandler(() => {
      setLogoutRequest(null);
      setStorageWarning(!reconcileSupportStorage());
      clearPrivate(true);
      setSession({ status: 'anonymous' });
    });
    const controller = new AbortController();
    services.me({ signal: controller.signal }).then(
      (user) => {
        if (!controller.signal.aborted) acceptUser(user);
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setSession(
            error instanceof ApiError && error.code === 'INVALID_SESSION'
              ? { status: 'anonymous' }
              : { status: 'error', error },
          );
      },
    );
    return () => {
      controller.abort();
      services.setInvalidSessionHandler();
      services.clearSession();
      proposalIntents.suspend();
    };
  }, [services, clearPrivate, acceptUser, proposalIntents]);

  // Verify identity when returning from another tab. Hide old private UI while checking.
  useEffect(() => {
    const onFocus = async () => {
      if (session.status !== 'authenticated' || session.verifying) return;
      const previous = session.user;
      setSession({ status: 'authenticated', user: previous, verifying: true });
      try {
        const user = await services.me();
        acceptUser(user);
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        setLogoutRequest(null);
        services.clearSession();
        setSession(
          error instanceof ApiError && error.code === 'INVALID_SESSION'
            ? { status: 'anonymous' }
            : { status: 'error', error },
        );
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [session, services, acceptUser]);

  async function login(credentials: LoginCredentials, options?: ServiceRequestOptions) {
    setLogoutRequest(null);
    clearPrivate(true);
    const user = await services.login(credentials, options);
    acceptUser(user);
    return user;
  }
  async function changePassword(
    currentPassword: string,
    newPassword: string,
    options?: ServiceRequestOptions,
  ) {
    if (session.status !== 'authenticated' || session.verifying)
      throw new ApiError('INVALID_SESSION', 401);
    await services.changePassword(currentPassword, newPassword, session.user, options);
    clearPrivate();
    setLogoutRequest(null);
    setStorageWarning(!reconcileSupportStorage());
    setSession({ status: 'anonymous', reason: 'password-changed' });
    router.replace('/login');
  }
  async function logout(expectedUser?: SessionUser) {
    clearPrivate();
    setSession({ status: 'loading' });
    try {
      await services.logout(undefined, expectedUser);
      setStorageWarning(!reconcileSupportStorage());
      setSession({ status: 'anonymous', reason: 'logout' });
      router.replace('/login');
    } catch (error) {
      // Private UI stays cleared. A failure is never reported as successful revocation.
      if (error instanceof ApiError && error.code === 'INVALID_SESSION') {
        setSession({ status: 'anonymous', reason: 'logout' });
        router.replace('/login');
      } else {
        setSession({ status: 'error', error });
        throw error;
      }
    }
  }
  return (
    <ApiContext.Provider
      value={{
        services,
        intents,
        staffChanges,
        proposalIntents,
        session,
        revision,
        refreshSession,
        login,
        logout,
        changePassword,
        requestLogout: (trigger) => {
          if (session.status === 'authenticated' && !session.verifying)
            setLogoutRequest({ trigger, user: session.user });
        },
      }}
    >
      {storageWarning && (
        <p role="alert">
          Không thể kiểm tra mã gửi đề nghị. Hãy kiểm tra quyền lưu trữ, tải lại trang và xem danh
          sách đề nghị trước khi gửi lại.
        </p>
      )}
      <NotificationRefreshProvider>{children}</NotificationRefreshProvider>
      {logoutRequest && (
        <LogoutConfirmation
          trigger={logoutRequest.trigger}
          verifying={session.status === 'authenticated' && session.verifying}
          onConfirm={() => logout(logoutRequest.user)}
          onClose={() => {
            focusAfterVerification.current =
              session.status === 'authenticated' && Boolean(session.verifying);
            setLogoutRequest(null);
          }}
        />
      )}
    </ApiContext.Provider>
  );
}

export function useApi() {
  const value = useContext(ApiContext);
  if (!value) throw new Error('ApiProvider is required.');
  return value;
}
export function useBookingIntent() {
  const { intents } = useApi();
  return useSyncExternalStore(intents.subscribe, intents.snapshot, () => null);
}
