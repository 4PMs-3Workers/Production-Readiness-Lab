import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from './fixtures';
import { fillLogin } from './helpers';
import { confirmLogout, logoutTitle } from '../logout';
import { openPortalNavigation } from '../portal-navigation';

for (const width of [320, 390, 1280]) {
  test(`explicit mock logout requires confirmation at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/login');
    await fillLogin(page);
    await page.getByRole('button', { name: 'Đăng nhập demo' }).click();
    await expect(page).toHaveURL('/home');
    let apiRequests = 0;
    page.on('request', (request) => {
      if (request.url().includes('/api/')) apiRequests++;
    });
    const trigger = page.getByRole('button', { name: 'Đăng xuất', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: logoutTitle });
    const stay = dialog.getByRole('button', { name: 'Ở lại' });
    const confirm = dialog.getByRole('button', { name: 'Đăng xuất', exact: true });
    await expect(stay).toBeFocused();
    if (process.env.LOGOUT_SCREENSHOTS === '1' && testInfo.project.name === 'desktop-chromium') {
      const output = resolve(__dirname, '../../../build/issue-119/screenshots');
      await mkdir(output, { recursive: true });
      await page.screenshot({ path: resolve(output, `mock-${width}.png`) });
    }
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Shift+Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(stay).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(page).toHaveURL('/home');
    await trigger.press('Enter');
    await stay.click();
    await expect(trigger).toBeFocused();
    await expect(page.getByRole('heading', { name: /Chào mừng,/ })).toBeVisible();
    await openPortalNavigation(page);
    await page.getByRole('navigation').getByRole('link', { name: 'Lịch đã đặt' }).click();
    await confirmLogout(page);
    await expect(page).toHaveURL('/login');
    await page.goBack();
    await expect(page).toHaveURL('/home');
    await expect(
      page.getByRole('heading', { name: 'Bạn chưa có phiên đăng nhập demo.' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: /Chào mừng,/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toHaveCount(0);
    expect(apiRequests).toBe(0);
  });
}

test('explicit mock does not invent STAFF or ADMIN sessions', async ({ page }) => {
  for (const [path, heading] of [
    ['/staff/appointments', 'Cổng nhân viên chưa được bật'],
    ['/admin/accounts', 'Cổng quản trị chưa được bật'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toHaveCount(0);
  }
});
