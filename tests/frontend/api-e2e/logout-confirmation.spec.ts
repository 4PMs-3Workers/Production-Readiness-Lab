import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '../e2e/fixtures';
import { harness, login } from './admin-configuration-helpers';
import { confirmLogout, logoutTitle } from '../logout';

test.beforeEach(() => harness('reset'));

const accounts = [
  ['student', '/appointments'],
  ['staff', '/staff/appointments'],
  ['admin', '/admin/accounts'],
] as const;

for (const [account, path] of accounts) {
  for (const width of [320, 390, 1280]) {
    test(`${account} confirms logout and revokes the persisted session at ${width}px`, async ({
      page,
      context,
      request,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await login(page, account);
      const previousPath =
        account === 'staff'
          ? '/staff/preferences'
          : account === 'admin'
            ? '/admin/booking-settings'
            : '/home';
      await page.goto(previousPath);
      await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeVisible();
      await page.goto(path);
      const me = await page.request.get('/api/v1/auth/me');
      expect(me.status()).toBe(200);
      const identity = await me.json();
      const cookie = (await context.cookies())
        .map((value) => `${value.name}=${value.value}`)
        .join('; ');
      let writes = 0;
      let csrf = 0;
      page.on('request', (request) => {
        if (request.url().endsWith('/auth/logout')) writes++;
        if (request.url().endsWith('/auth/csrf')) csrf++;
      });
      const trigger = page.getByRole('button', { name: 'Đăng xuất', exact: true });
      const originalRoute = page.url();
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: logoutTitle });
      const stay = dialog.getByRole('button', { name: 'Ở lại' });
      const confirm = dialog.getByRole('button', { name: 'Đăng xuất', exact: true });
      await expect(dialog).toBeVisible();
      await expect(stay).toBeFocused();
      expect(writes).toBe(0);
      expect(csrf).toBe(0);
      expect((await page.request.get('/api/v1/auth/me')).status()).toBe(200);
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(844);
      if (process.env.LOGOUT_SCREENSHOTS === '1' && testInfo.project.name === 'api-desktop') {
        const output = resolve(__dirname, '../../../build/issue-119/screenshots');
        await mkdir(output, { recursive: true });
        await page.screenshot({ path: resolve(output, `${account}-${width}.png`) });
      }
      await stay.click();
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(page).toHaveURL(originalRoute);
      await page.keyboard.press('Enter');
      await expect(stay).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(confirm).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(stay).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(confirm).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      expect(writes).toBe(0);
      expect(csrf).toBe(0);
      const response = page.waitForResponse((value) => value.url().endsWith('/auth/logout'));
      await confirmLogout(page);
      expect((await response).status()).toBe(204);
      await expect(page).toHaveURL(new URL('/login', page.url()).href);
      expect(writes).toBe(1);
      expect(csrf).toBe(1);
      const persisted = JSON.parse(harness('inspect-admin', '--id', identity.id));
      expect(persisted.active_sessions).toBe(0);
      expect(persisted.revoked_sessions).toBe(1);
      // Replaying the original cookie proves server revocation, not just cookie deletion.
      const replay = await request.get('/api/v1/auth/me', { headers: { Cookie: cookie } });
      expect(replay.status()).toBe(401);
      expect((await replay.json()).error.code).toBe('INVALID_SESSION');
      await page.goBack();
      await expect(page.getByLabel('Mật khẩu', { exact: true })).toBeVisible();
      await page.goto(path);
      await expect(page).toHaveURL(/\/login/);
      await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toHaveCount(0);
    });
  }

  test(`${account} session revocation bypasses an open confirmation`, async ({ page }) => {
    await login(page, account);
    await page.goto(path);
    let writes = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/auth/logout')) writes++;
    });
    await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
    await expect(page.getByRole('dialog', { name: logoutTitle })).toBeVisible();
    harness('expire', '--user', account);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(writes).toBe(0);
    expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
  });
}

test('unknown server response preserves recovery and a subsequent confirmed logout succeeds', async ({
  page,
}) => {
  await login(page, 'student');
  await page.goto('/login');
  let writes = 0;
  await page.route('**/auth/logout', async (route) => {
    writes++;
    if (writes === 1)
      await route.fulfill({ status: 503, json: { error: { code: 'SERVICE_UNAVAILABLE' } } });
    else await route.continue();
  });
  await confirmLogout(page);
  const dialog = page.getByRole('dialog', { name: logoutTitle });
  await expect(dialog.getByRole('alert')).toContainText('Chưa xác định được kết quả đăng xuất');
  expect(writes).toBe(1);
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(200);
  await expect(dialog.getByRole('button', { name: 'Đóng' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Kiểm tra lại phiên' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeVisible();
  expect(writes).toBe(1);
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('Mật khẩu', { exact: true })).toBeVisible();
  expect(writes).toBe(2);
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
});

test('lost committed logout response is unknown until session recovery verifies revocation', async ({
  page,
}) => {
  await login(page, 'student');
  await page.route('**/auth/logout', async (route) => {
    expect((await route.fetch()).status()).toBe(204);
    await route.abort('failed');
  });
  await confirmLogout(page);
  const dialog = page.getByRole('dialog', { name: logoutTitle });
  await expect(dialog.getByRole('alert')).toContainText('Chưa xác định được kết quả đăng xuất');
  await dialog.getByRole('button', { name: 'Đóng' }).click();
  await page.getByRole('button', { name: 'Kiểm tra lại phiên' }).click();
  await expect(page).toHaveURL(/\/login/);
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
});
