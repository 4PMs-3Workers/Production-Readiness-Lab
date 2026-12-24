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
import { MobileApiClient } from '../api/client';
import type { AuthenticatedUser, LoginCredentials, SessionIdentity } from '../api/contracts';
import { MobileApiError } from '../api/errors';
import { MobileIntentStore } from './intent-store';

export type MobileSession =
  | { status: 'loading' }
  | { status: 'checking' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; user: AuthenticatedUser }
  | { status: 'error'; error: unknown };

interface MobileSessionContextValue {
  api: MobileApiClient;
  intents: MobileIntentStore;
  session: MobileSession;
  login: (credentials: LoginCredentials) => Promise<AuthenticatedUser>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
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
  const requestEpoch = useRef(0);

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

  useEffect(() => {
    api.setInvalidSessionHandler(() => {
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
  }, [api, intents, refreshSession]);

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
  }, [api, intents, session]);

  return (
    <MobileSessionContext.Provider value={{ api, intents, session, login, logout, refreshSession }}>
      {children}
    </MobileSessionContext.Provider>
  );
}

export function useMobileSession(): MobileSessionContextValue {
  const context = useContext(MobileSessionContext);
  if (!context) throw new Error('useMobileSession must be used inside MobileSessionProvider.');
  return context;
}
