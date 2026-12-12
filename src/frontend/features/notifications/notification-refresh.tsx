'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

const NotificationRefreshContext = createContext({ revision: 0, refresh: () => {} });

export function NotificationRefreshProvider({ children }: { children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  return (
    <NotificationRefreshContext.Provider
      value={{ revision, refresh: () => setRevision((value) => value + 1) }}
    >
      {children}
    </NotificationRefreshContext.Provider>
  );
}

export function useNotificationRefresh() {
  return useContext(NotificationRefreshContext);
}
