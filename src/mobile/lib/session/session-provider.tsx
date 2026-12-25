import { AppState, type AppStateStatus } from 'react-native';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import type { NoticeReference } from '../api/notification-target';
import { MobileApiClient } from '../api/client';
import type {
  AuthenticatedUser,
  LoginCredentials,
  NotificationReadReceipt,
  SessionIdentity,
} from '../api/contracts';
import { MobileApiError } from '../api/errors';
import { MobileIntentStore } from './intent-store';

export type MobileSession =
  | { status: 'loading' }
  | { status: 'checking' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; user: AuthenticatedUser }
  | { status: 'error'; error: unknown };

export type NotificationBadge =
  | { status: 'idle' | 'loading' | 'error'; owner: string; count?: undefined }
  | { status: 'ready'; owner: string; count: number };

type Selection = { owner: string; notice: NoticeReference; zone: string | null };
interface MobileSessionContextValue {
  selectedNotice: Selection | null;
  selectNotice: (selection: Selection | null) => void;
  deniedNotices: ReadonlySet<string>;
  denyNotice: (id: string) => void;
  api: MobileApiClient;
  intents: MobileIntentStore;
  session: MobileSession;
  login: (credentials: LoginCredentials) => Promise<AuthenticatedUser>;
  logout: () => Promise<void>;
  changePassword: (credentials: {
    current_password: string;
    new_password: string;
  }) => Promise<void>;
  refreshSession: () => Promise<void>;
  notificationBadge: NotificationBadge;
  notificationRevision: number;
  signalNotificationsChanged: () => void;
  markNotificationRead: (
    notificationId: string,
    expected: SessionIdentity,
  ) => Promise<NotificationReadReceipt>;
}

const MobileSessionContext = createContext<MobileSessionContextValue | null>(null);

function identityFor(user: AuthenticatedUser): SessionIdentity {
  return {
    userId: user.id,
    role: user.role,
    sessionGeneration: user.sessionGeneration,
  };
}

export function MobileSessionProvider({
  api,
  intents,
  children,
}: PropsWithChildren<{ api: MobileApiClient; intents: MobileIntentStore }>) {
  const [session, setSession] = useState<MobileSession>({ status: 'loading' });
  const [notificationBadge, setNotificationBadge] = useState<NotificationBadge>({
    status: 'idle',
    owner: '',
  });
  const [notificationRevision, setNotificationRevision] = useState(0);
  const [selection, selectNotice] = useState<Selection | null>(null);
  const [denied, setDenied] = useState(new Set<string>());
  const denyNotice = useCallback(
    (id: string) => setDenied((previous) => new Set(previous).add(id)),
    [],
  );
  const clearNavigation = useCallback(() => {
    selectNotice(null);
    setDenied(new Set());
  }, []);
  const requestEpoch = useRef(0);
  const badgeEpoch = useRef(0);
  const badgeController = useRef<AbortController | null>(null);
  const readPromises = useRef(new Map<string, Promise<NotificationReadReceipt>>());

  const refreshSession = useCallback(async () => {
    const currentEpoch = ++requestEpoch.current;
    api.clearSession();
    setSession({ status: 'checking' });
    try {
      const user = await api.me();
      if (currentEpoch === requestEpoch.current) {
        intents.bindSession(user);
        setSession({ status: 'authenticated', user });
      }
    } catch (error) {
      if (currentEpoch !== requestEpoch.current) return;
      if (error instanceof MobileApiError && error.code === 'INVALID_SESSION') {
        setSession({ status: 'anonymous' });
      } else {
        setSession({ status: 'error', error });
      }
    }
  }, [api, intents]);

  const refreshNotifications = useCallback(async () => {
    if (session.status !== 'authenticated') {
      badgeEpoch.current += 1;
      badgeController.current?.abort();
      badgeController.current = null;
      return;
    }
    badgeController.current?.abort();
    const controller = new AbortController();
    badgeController.current = controller;
    const epoch = ++badgeEpoch.current;
    const user = session.user;
    const owner = `${user.id}:${user.role}:${user.sessionGeneration}`;
    setNotificationBadge({ status: 'loading', owner });
    try {
      const page = await api.listNotifications(identityFor(user), {
        page: 1,
        pageSize: 1,
        unreadOnly: true,
        signal: controller.signal,
      });
      if (epoch === badgeEpoch.current)
        setNotificationBadge({ status: 'ready', owner, count: page.total });
    } catch {
      if (epoch === badgeEpoch.current && !controller.signal.aborted) {
        setNotificationBadge({ status: 'error', owner });
      }
    } finally {
      if (badgeController.current === controller) badgeController.current = null;
    }
  }, [api, session]);

  const signalNotificationsChanged = useCallback(() => {
    setNotificationRevision((revision) => revision + 1);
    void refreshNotifications();
  }, [refreshNotifications]);

  const markNotificationRead = useCallback(
    (notificationId: string, expected: SessionIdentity) => {
      const key = `${expected.userId}:${expected.role}:${expected.sessionGeneration}:${notificationId}`;
      const existing = readPromises.current.get(key);
      if (existing) return existing;
      const operation = api.markNotificationRead(notificationId, expected).then((receipt) => {
        signalNotificationsChanged();
        return receipt;
      });
      readPromises.current.set(key, operation);
      void operation
        .finally(() => {
          if (readPromises.current.get(key) === operation) readPromises.current.delete(key);
        })
        .catch(() => undefined);
      return operation;
    },
    [api, signalNotificationsChanged],
  );

  useEffect(() => {
    if (session.status !== 'authenticated') {
      badgeEpoch.current += 1;
      badgeController.current?.abort();
      badgeController.current = null;
      return;
    }

    let active = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const poll = async () => {
      if (!active || disposed) return;
      await refreshNotifications();
      if (active && !disposed && session.user.role !== 'ADMIN') {
        timer = setTimeout(() => void poll(), 30_000);
      }
    };
    if (active) void poll();
    const subscription = AppState.addEventListener('change', (state) => {
      active = state === 'active';
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (active) void poll();
      else {
        badgeEpoch.current += 1;
        badgeController.current?.abort();
      }
    });
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      subscription.remove();
      badgeEpoch.current += 1;
      badgeController.current?.abort();
      badgeController.current = null;
    };
  }, [refreshNotifications, session]);

  useEffect(() => {
    api.setInvalidSessionHandler(() => {
      clearNavigation();
      requestEpoch.current += 1;
      api.clearSession();
      void intents.suspendForSessionLoss();
      setSession({ status: 'anonymous' });
    });
    const initialLoad = setTimeout(() => void refreshSession(), 0);

    let needsResumeCheck = false;
    const onAppStateChange = (state: AppStateStatus) => {
      if (state === 'background' || state === 'inactive') {
        needsResumeCheck = true;
        requestEpoch.current += 1;
        api.clearSession();
        void intents.suspendForSessionLoss();
        setSession((current) =>
          current.status === 'anonymous' ? current : { status: 'checking' },
        );
      } else if (state === 'active' && needsResumeCheck) {
        needsResumeCheck = false;
        void refreshSession();
      }
    };
    const subscription = AppState.addEventListener('change', onAppStateChange);

    return () => {
      clearTimeout(initialLoad);
      requestEpoch.current += 1;
      subscription.remove();
      api.setInvalidSessionHandler(undefined);
      api.clearSession();
    };
  }, [api, intents, refreshSession, clearNavigation]);

  const login = useCallback(
    async (credentials: LoginCredentials) => {
      const currentEpoch = ++requestEpoch.current;
      api.clearSession();
      setSession({ status: 'checking' });
      try {
        await intents.suspendForSessionLoss();
        const user = await api.login(credentials);
        if (currentEpoch !== requestEpoch.current) {
          throw new MobileApiError('REQUEST_CANCELLED', undefined, undefined, undefined, 'unknown');
        }
        intents.bindSession(user);
        setSession({ status: 'authenticated', user });
        return user;
      } catch (error) {
        if (currentEpoch === requestEpoch.current) {
          if (error instanceof MobileApiError && error.outcome === 'unknown') {
            await refreshSession();
          } else {
            setSession({ status: 'anonymous' });
          }
        }
        throw error;
      }
    },
    [api, intents, refreshSession],
  );

  const logout = useCallback(async () => {
    clearNavigation();
    const previous = session.status === 'authenticated' ? session.user : undefined;
    const currentEpoch = ++requestEpoch.current;
    api.clearSession();
    setSession({ status: 'checking' });
    try {
      await intents.suspendForSessionLoss();
      await api.logout(previous ? identityFor(previous) : undefined);
      if (currentEpoch === requestEpoch.current) setSession({ status: 'anonymous' });
    } catch (error) {
      if (currentEpoch === requestEpoch.current) setSession({ status: 'error', error });
      throw error;
    }
  }, [api, intents, session, clearNavigation]);

  const notificationOwner =
    session.status === 'authenticated'
      ? `${session.user.id}:${session.user.role}:${session.user.sessionGeneration}`
      : '';

  const changePassword = useCallback(
    async (credentials: { current_password: string; new_password: string }) => {
      if (session.status !== 'authenticated')
        throw new MobileApiError('INVALID_SESSION', 401, undefined, undefined, 'not-dispatched');
      const epoch = requestEpoch.current;
      await api.changePassword(credentials, identityFor(session.user));
      if (epoch !== requestEpoch.current)
        throw new MobileApiError('REQUEST_CANCELLED', undefined, undefined, undefined, 'unknown');
      requestEpoch.current += 1;
      clearNavigation();
      api.clearSession();
      setSession({ status: 'anonymous' });
      await intents.suspendForSessionLoss();
    },
    [api, intents, session, clearNavigation],
  );
  const visibleNotificationBadge: NotificationBadge =
    session.status !== 'authenticated'
      ? { status: 'idle', owner: '' }
      : notificationBadge.owner === notificationOwner
        ? notificationBadge
        : { status: 'loading', owner: notificationOwner };

  return (
    <MobileSessionContext.Provider
      value={{
        api,
        intents,
        session,
        login,
        logout,
        changePassword,
        refreshSession,
        selectedNotice: selection?.owner === notificationOwner ? selection : null,
        selectNotice,
        deniedNotices: denied,
        denyNotice,
        notificationBadge: visibleNotificationBadge,
        notificationRevision,
        signalNotificationsChanged,
        markNotificationRead,
      }}
    >
      {children}
    </MobileSessionContext.Provider>
  );
}

export function useMobileSession(): MobileSessionContextValue {
  const context = useContext(MobileSessionContext);
  if (!context) throw new Error('useMobileSession must be used inside MobileSessionProvider.');
  return context;
}
