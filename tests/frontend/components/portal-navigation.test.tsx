import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PortalNavigation } from '@/components/portal-navigation';

vi.mock('next/navigation', () => ({ usePathname: () => '/staff/profile' }));

function setup() {
  let matches = false;
  const media = new EventTarget();
  Object.defineProperty(media, 'matches', { get: () => matches });
  vi.spyOn(window, 'matchMedia').mockReturnValue(media as MediaQueryList);
  render(
    <PortalNavigation title="Staff profile" label="Staff navigation">
      <a href="/staff/profile" aria-current="page">
        Profile
      </a>
    </PortalNavigation>,
  );
  return {
    toggle: screen.getByRole('button'),
    link: screen.getByRole('link', { name: 'Profile' }),
    resize(mobile: boolean, notify = true) {
      matches = mobile;
      if (notify) act(() => media.dispatchEvent(new Event('change')));
    },
    notify() {
      act(() => media.dispatchEvent(new Event('change')));
    },
  };
}

it('keeps a keyboard-opened menu when the breakpoint notification arrives late', async () => {
  const { toggle, link, resize, notify } = setup();
  resize(true, false);
  toggle.focus();
  await userEvent.keyboard('{Enter}');
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  link.focus();
  notify();
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(link).toHaveFocus();
});

it('still closes on breakpoint changes and transfers focus out of hidden controls', () => {
  const { toggle, link, resize } = setup();
  link.focus();
  resize(true);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(toggle).toHaveFocus();
  resize(false);
  expect(link).toHaveFocus();
});
