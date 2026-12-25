'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import styles from './portal-shell.module.css';

interface PortalNavigationProps {
  title: string;
  label: string;
  children: ReactNode;
}

export function PortalNavigation({ title, label, children }: PortalNavigationProps) {
  const pathname = usePathname();
  const route = `${pathname}:${label}:${title}`;
  const [previousRoute, setPreviousRoute] = useState(route);
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const focusedElement = useRef<Element | null>(null);
  const mobileBreakpoint = useRef(false);

  // Close before committing a new route without replacing the focused toggle.
  if (previousRoute !== route) {
    setPreviousRoute(route);
    setExpanded(false);
  }

  function close() {
    toggle.current?.focus();
    setExpanded(false);
  }

  useLayoutEffect(() => {
    if (
      window.matchMedia('(max-width: 760px)').matches &&
      navigation.current?.contains(focusedElement.current)
    )
      toggle.current?.focus();
  }, [route]);

  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 760px)');
    mobileBreakpoint.current = mobile.matches;
    // A browser can blur a hidden control before the breakpoint event arrives.
    focusedElement.current = document.activeElement;
    function rememberFocus() {
      focusedElement.current = document.activeElement;
    }
    function resize() {
      if (mobileBreakpoint.current === mobile.matches) return;
      mobileBreakpoint.current = mobile.matches;
      setExpanded(false);
      if (mobile.matches && navigation.current?.contains(focusedElement.current)) {
        toggle.current?.focus();
      } else if (!mobile.matches && focusedElement.current === toggle.current) {
        const activeLink =
          navigation.current?.querySelector<HTMLAnchorElement>('a[aria-current="page"]') ??
          navigation.current?.querySelector<HTMLAnchorElement>('a');
        activeLink?.focus();
      }
    }
    document.addEventListener('focusin', rememberFocus);
    mobile.addEventListener('change', resize);
    return () => {
      document.removeEventListener('focusin', rememberFocus);
      mobile.removeEventListener('change', resize);
    };
  }, []);

  return (
    <div
      className={styles.navigation}
      data-expanded={expanded}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded) {
          event.preventDefault();
          close();
        }
      }}
    >
      <div className={styles.mobileNavigation}>
        <strong>{title}</strong>
        <button
          ref={toggle}
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          aria-label={expanded ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
          onClick={() => {
            // The new layout can be interactive before its breakpoint event is delivered.
            mobileBreakpoint.current = window.matchMedia('(max-width: 760px)').matches;
            setExpanded((open) => !open);
          }}
        >
          <span aria-hidden="true">{expanded ? '×' : '☰'}</span>
          {expanded ? 'Đóng menu' : 'Menu'}
        </button>
      </div>
      <nav
        id={id}
        ref={navigation}
        aria-label={label}
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('a') &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            !event.altKey &&
            window.matchMedia('(max-width: 760px)').matches
          )
            close();
        }}
      >
        {children}
      </nav>
    </div>
  );
}
