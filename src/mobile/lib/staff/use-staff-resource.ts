import { useCallback, useEffect, useRef, useState } from 'react';

export type StaffResourceState<T> =
  | { status: 'loading'; owner: string }
  | { status: 'ready'; owner: string; data: T }
  | { status: 'error'; owner: string; error: unknown };

export function useStaffResource<T>(owner: string, loader: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<StaffResourceState<T>>({ status: 'loading', owner });
  const [reloadCounter, setReloadCounter] = useState(0);
  const epoch = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const reload = useCallback(() => setReloadCounter((value) => value + 1), []);
  const [request, setRequest] = useState({ loader, owner, reloadCounter });

  // Invalidate the visible result in the same render that changes its request scope.
  if (
    request.loader !== loader ||
    request.owner !== owner ||
    request.reloadCounter !== reloadCounter
  ) {
    setRequest({ loader, owner, reloadCounter });
    setState({ status: 'loading', owner });
  }

  useEffect(() => {
    const currentEpoch = ++epoch.current;
    const current = new AbortController();
    controller.current?.abort();
    controller.current = current;
    const timer = setTimeout(() => {
      void loader(current.signal).then(
        (data) => {
          if (!current.signal.aborted && epoch.current === currentEpoch)
            setState({ status: 'ready', owner, data });
        },
        (error: unknown) => {
          if (!current.signal.aborted && epoch.current === currentEpoch)
            setState({ status: 'error', owner, error });
        },
      );
    }, 0);
    return () => {
      clearTimeout(timer);
      epoch.current += 1;
      current.abort();
      if (controller.current === current) controller.current = null;
    };
  }, [loader, owner, reloadCounter]);

  const visibleState = state.owner === owner ? state : { status: 'loading' as const, owner };
  return { state: visibleState, reload };
}
