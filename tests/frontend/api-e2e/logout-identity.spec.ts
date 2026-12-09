import { expect, test } from '../e2e/fixtures';
import { harness, login } from './admin-configuration-helpers';
import { confirmLogout, logoutTitle } from '../logout';

test.beforeEach(() => harness('reset'));

for (const nextAccount of ['other', 'student']) {
  test(`stale confirmation preserves the ${nextAccount} session and requires a new confirmation`, async ({
    page,
    context,
    browser,
    request,
  }) => {
    await login(page, 'student');
    const originalCookie = (await context.cookies())
      .map((value) => `${value.name}=${value.value}`)
      .join('; ');
    const original = await (await page.request.get('/api/v1/auth/me')).json();
    await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: logoutTitle });
    await expect(dialog).toBeVisible();
    const otherContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const otherTab = await otherContext.newPage();
      await login(otherTab, nextAccount);
      const next = await (await otherTab.request.get('/api/v1/auth/me')).json();
      expect(next.session_generation).not.toBe(original.session_generation);
      await context.addCookies(await otherContext.cookies());
      let writes = 0;
      page.on('request', (request) => {
        if (request.url().endsWith('/auth/logout')) writes++;
      });
      // Dispatch without a focus event to exercise the CSRF identity guard itself.
      await dialog
        .getByRole('button', { name: 'Đăng xuất', exact: true })
        .evaluate((button: HTMLButtonElement) => button.click());
      await expect(
        page.getByRole('alert').filter({
          has: page.getByRole('button', { name: 'Kiểm tra lại phiên' }),
        }),
      ).toContainText('Tài khoản đã thay đổi');
      await expect(dialog).toHaveCount(0);
      expect(writes).toBe(0);
      const current = await page.request.get('/api/v1/auth/me');
      expect(current.status()).toBe(200);
      expect((await current.json()).session_generation).toBe(next.session_generation);
      expect(
        (await request.get('/api/v1/auth/me', { headers: { Cookie: originalCookie } })).status(),
      ).toBe(200);
      await page.getByRole('button', { name: 'Kiểm tra lại phiên' }).click();
      await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeVisible();
      await confirmLogout(page);
      await expect(page).toHaveURL(/\/login/);
      expect(writes).toBe(1);
      expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
      expect(
        (await request.get('/api/v1/auth/me', { headers: { Cookie: originalCookie } })).status(),
      ).toBe(200);
    } finally {
      await otherContext.close();
    }
  });
}

test('202 cannot claim server revocation and session recovery retains the authenticated account', async ({
  page,
}) => {
  await login(page, 'student');
  await page.route('**/auth/logout', (route) => route.fulfill({ status: 202, json: {} }));
  await confirmLogout(page);
  const dialog = page.getByRole('dialog', { name: logoutTitle });
  await expect(dialog.getByRole('alert')).toContainText('Chưa xác định được kết quả đăng xuất');
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(200);
  await dialog.getByRole('button', { name: 'Đóng' }).click();
  await page.getByRole('button', { name: 'Kiểm tra lại phiên' }).click();
  await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeVisible();
  await page.unroute('**/auth/logout');
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
});

test('login confirmation restores the new trigger after returning from another tab', async ({
  page,
}) => {
  await login(page, 'student');
  await page.goto('/login');
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: logoutTitle });
  await expect(dialog).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(dialog.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeFocused();
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(200);
});
