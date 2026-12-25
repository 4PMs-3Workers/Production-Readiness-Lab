import { BackHandler } from 'react-native';
import { useRouter, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { SessionGuard } from '../components/session-guard';
import { useMobileSession } from '../lib/session/session-provider';
import { studentTarget } from '../features/support/links';
import { createStudentHost, StudentWorkspace } from '../features/student/workspace';
import { protectedBookings, studentSession } from '../features/student/native';
import type { Route } from '../features/student/shared';
import type { AuthenticatedUser } from '../lib/api/contracts';

export default function StudentRoute() {
  const { session } = useMobileSession();
  const target = useLocalSearchParams<{
    appointmentId?: string;
    proposalId?: string;
    tab?: string;
  }>();
  return (
    <SessionGuard requiredRole="STUDENT">
      {session.status === 'authenticated' && session.user.role === 'STUDENT' && (
        <StudentHome
          key={JSON.stringify([
            session.user.id,
            session.user.role,
            session.user.sessionGeneration,
            target.appointmentId,
            target.proposalId,
            target.tab,
          ])}
          user={session.user}
        />
      )}
    </SessionGuard>
  );
}

function StudentHome({ user }: { user: AuthenticatedUser }) {
  const { api, logout, notificationBadge } = useMobileSession();
  const router = useRouter();
  const params = useLocalSearchParams<{
    appointmentId?: string;
    proposalId?: string;
    tab?: string;
  }>();
  const [route, navigate] = useState<Route>(() =>
    typeof params.appointmentId === 'string'
      ? {
          name: 'detail',
          id: params.appointmentId,
          proposalId: typeof params.proposalId === 'string' ? params.proposalId : undefined,
        }
      : {
          name:
            params.tab === 'booking' || params.tab === 'appointments' || params.tab === 'profile'
              ? params.tab
              : 'home',
        },
  );
  useFocusEffect(
    useCallback(() => {
      const listener = BackHandler.addEventListener('hardwareBackPress', () => {
        if (route.name === 'home') return false;
        navigate({ name: 'home' });
        return true;
      });
      return () => listener.remove();
    }, [route.name]),
  );
  const [epoch, refresh] = useState(0);
  const changed = useCallback(() => refresh((n) => n + 1), []);
  useFocusEffect(changed);
  const host = useMemo(
    () =>
      createStudentHost(studentSession(api, user), protectedBookings, {
        navigate,
        changed,
        inbox: () => router.push('/notifications'),
        support: (targetRoute) => {
          const href = studentTarget(targetRoute);
          if (href) router.push(href as Href);
        },
      }),
    [api, user, router, changed],
  );
  const connected = useMemo(
    () => ({
      ...host,
      account: { user, logout },
      notificationBadge,
      password: () => router.push('/change-password'),
    }),
    [host, user, logout, notificationBadge, router],
  );
  return <StudentWorkspace host={connected} route={route} refreshEpoch={epoch} />;
}
