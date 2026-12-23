import { expect, test } from '../e2e/fixtures';
import { harness, login, password } from './admin-configuration-helpers';
import { confirmLogout } from '../logout';

test.beforeEach(() => harness('reset'));

const accounts = [
  ['student', '/home', '/notifications', 'STUDENT'],
  ['staff', '/staff/appointments', '/staff/profile', 'STAFF'],
  ['admin', '/admin/accounts', '/admin/booking-settings', 'ADMIN'],
] as const;

for (const [previous, , previousPath] of accounts) {
  for (const [next, home, , role] of accounts) {
    if (previous === next) continue;
    test(`${previous} logout clears destination before ${next} login`, async ({ page }) => {
      await login(page, previous);
      await page.goto(previousPath);
      await confirmLogout(page);
      await expect(page).toHaveURL(new URL('/login', page.url()).href);
      await page.getByLabel('Email', { exact: true }).fill(`${next}@frontend.example.invalid`);
      await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
      await expect(page).toHaveURL(new URL(home, page.url()).href);
      const identity = await page.request.get('/api/v1/auth/me');
      expect(identity.status()).toBe(200);
      expect((await identity.json()).role).toBe(role);
      await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeVisible();
    });
  }
}

for (const [account, home, ownPath] of accounts) {
  for (const [targetAccount, , returnTo] of accounts) {
    test(`${account} login accepts only its own portal returnTo (${targetAccount})`, async ({
      page,
    }) => {
      await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
      await page.getByLabel('Email', { exact: true }).fill(`${account}@frontend.example.invalid`);
      await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
      const expected = account === targetAccount ? ownPath : home;
      await expect(page).toHaveURL(new URL(expected, page.url()).href);
      await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeVisible();
    });
  }
}
