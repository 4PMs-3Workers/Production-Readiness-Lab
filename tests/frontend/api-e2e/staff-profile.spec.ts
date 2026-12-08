import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { openPortalNavigation } from '../portal-navigation';

const root = resolve(__dirname, '../../..');
const password = process.env.FRONTEND_E2E_PASSWORD ?? 'Fictional-e2e-password!42';
function harness(action: string, ...args: string[]) {
  return execFileSync(
    process.env.FRONTEND_E2E_PYTHON ?? 'python',
    ['tools/scripts/frontend_e2e_backend.py', action, ...args],
    { cwd: root, env: { ...process.env, PYTHONPATH: 'src/backend' }, encoding: 'utf8' },
  );
}
async function login(page: Page, account = 'staff') {
  await page.getByLabel('Email', { exact: true }).fill(`${account}@frontend.example.invalid`);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
}
const card = (page: Page) => page.getByRole('region', { name: 'Thông tin tài khoản nhân viên' });
test.beforeEach(() => {
  harness('reset');
});

test('current staff profile supports direct login, reload, keyboard menu and responsive layouts', async ({
  page,
}, testInfo) => {
  const studentRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/students/')) studentRequests.push(request.url());
  });
  await page.goto('/staff/profile');
  await expect(page).toHaveURL('/login?returnTo=%2Fstaff%2Fprofile');
  await login(page);
  await expect(page).toHaveURL('/staff/profile');
  await expect(card(page).getByText('Cố vấn kiểm thử', { exact: true })).toBeVisible();
  await expect(
    card(page).getByText('staff@frontend.example.invalid', { exact: true }),
  ).toBeVisible();
  await expect(card(page).getByText('Nhân viên', { exact: true })).toBeVisible();
  await expect(card(page).locator('input,select,textarea,button,a')).toHaveCount(0);
  await expect(card(page).locator('dt')).toHaveText(['Họ và tên', 'Email', 'Vai trò']);
  const me = await page.request.get('/api/v1/auth/me?user_id=another-account');
  expect(me.status()).toBe(200);
  const identity = await me.json();
  expect(identity.email).toBe('staff@frontend.example.invalid');
  expect(Object.keys(identity).sort()).toEqual([
    'email',
    'id',
    'name',
    'role',
    'session_generation',
  ]);
  await page.reload();
  await expect(card(page).getByText(identity.email, { exact: true })).toBeVisible();

  for (const width of [1280, 320, 390]) {
    const expectedMobile = width <= 760;
    const breakpointChanged = page.evaluate((matches) => {
      const query = window.matchMedia('(max-width: 760px)');
      if (query.matches === matches) return Promise.resolve(query.matches);
      return new Promise<boolean>((resolve) => {
        query.addEventListener('change', (event) => resolve(event.matches), { once: true });
      });
    }, expectedMobile);
    await page.setViewportSize({ width, height: width === 320 ? 700 : 900 });
    expect(await breakpointChanged).toBe(expectedMobile);
    await expect(page.getByRole('heading', { name: 'Hồ sơ cá nhân' })).toBeVisible();
    const toggle = page.getByRole('button', { name: 'Mở menu điều hướng' });
    const navigation = page.getByRole('navigation', { name: 'Điều hướng nhân viên' });
    if (width <= 760) {
      await expect(navigation).toBeHidden();
      await toggle.focus();
      await page.keyboard.press('Enter');
      await expect(navigation).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(navigation.getByRole('link', { name: 'Hồ sơ cá nhân' })).toBeFocused();
    }
    await expect(navigation.getByRole('link', { name: 'Hồ sơ cá nhân' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(navigation.getByRole('link')).toHaveCount(5);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const menuPath = testInfo.outputPath(`profile-menu-${width}.png`);
    await page.screenshot({ path: menuPath, fullPage: true });
    await testInfo.attach(`profile-menu-${width}`, { path: menuPath, contentType: 'image/png' });
    if (width <= 760) {
      await page.keyboard.press('Escape');
      await expect(toggle).toBeFocused();
      await expect(navigation).toBeHidden();
    }
    await expect(
      page.getByRole('link', { name: 'Không gian nhân viên' }).locator('..'),
    ).toContainText('Hồ sơ cá nhân');
    const path = testInfo.outputPath(`profile-${width}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(`profile-${width}`, { path, contentType: 'image/png' });
  }
  await openPortalNavigation(page);
  await page
    .getByRole('navigation', { name: 'Điều hướng nhân viên' })
    .getByRole('link', { name: 'Lịch được giao' })
    .click();
  await expect(page).toHaveURL('/staff/appointments');
  await openPortalNavigation(page);
  await page
    .getByRole('navigation', { name: 'Điều hướng nhân viên' })
    .getByRole('link', { name: 'Hồ sơ cá nhân' })
    .click();
  await expect(page).toHaveURL('/staff/profile');
  await expect(card(page).getByText(identity.email, { exact: true })).toBeVisible();
  expect(studentRequests).toEqual([]);
});

test('expiry returns to profile and a different staff account sees only its own identity', async ({
  page,
}) => {
  await page.goto('/staff/profile');
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await login(page);
  await expect(card(page).getByText('staff@frontend.example.invalid')).toBeVisible();
  harness('expire', '--user', 'staff');
  await page.reload();
  await expect(page).toHaveURL('/login?returnTo=%2Fstaff%2Fprofile');
  await expect(page.getByText('staff@frontend.example.invalid', { exact: true })).toHaveCount(0);
  await login(page, 'otherstaff');
  await expect(page).toHaveURL('/staff/profile');
  await expect(card(page).getByText('otherstaff@frontend.example.invalid')).toBeVisible();
  await expect(card(page).getByText('Cố vấn kiểm thử B')).toBeVisible();
  await expect(page.getByText('staff@frontend.example.invalid', { exact: true })).toHaveCount(0);
});

test('a cross-tab cookie switch revalidates the current staff identity on focus', async ({
  page,
}) => {
  await page.goto('/staff/profile');
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await login(page);
  await expect(card(page).getByText('staff@frontend.example.invalid')).toBeVisible();
  const response = await page.request.post('/api/v1/auth/login', {
    headers: { Origin: 'http://127.0.0.1:3101' },
    data: { email: 'otherstaff@frontend.example.invalid', password },
  });
  expect(response.status()).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(card(page).getByText('otherstaff@frontend.example.invalid')).toBeVisible();
  await expect(page.getByText('staff@frontend.example.invalid', { exact: true })).toHaveCount(0);
});

for (const account of ['student', 'admin']) {
  test(`${account} cannot view the staff profile`, async ({ page }) => {
    await page.goto('/login');
    await login(page, account);
    await expect(page).toHaveURL(account === 'admin' ? '/admin/accounts' : '/home');
    await page.goto('/staff/profile');
    await expect(page.getByRole('heading', { name: 'Tài khoản chưa được hỗ trợ' })).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Hồ sơ cá nhân' })).toHaveCount(0);
  });
}

for (const change of ['expired', 'switched'] as const) {
  test(`client navigation revalidates a ${change} session without reload or focus`, async ({
    page,
  }) => {
    await page.goto('/login');
    await login(page);
    await expect(page).toHaveURL('/staff/appointments');
    await expect(page.getByRole('heading', { name: 'Lịch được giao' })).toBeVisible();
    if (change === 'expired') harness('expire', '--user', 'staff');
    else {
      const response = await page.request.post('/api/v1/auth/login', {
        headers: { Origin: 'http://127.0.0.1:3101' },
        data: { email: 'otherstaff@frontend.example.invalid', password },
      });
      expect(response.status()).toBe(200);
    }
    await openPortalNavigation(page);
    await page
      .getByRole('navigation', { name: 'Điều hướng nhân viên' })
      .getByRole('link', { name: 'Hồ sơ cá nhân' })
      .click();
    if (change === 'expired') await expect(page).toHaveURL('/login?returnTo=%2Fstaff%2Fprofile');
    else await expect(card(page).getByText('otherstaff@frontend.example.invalid')).toBeVisible();
    await expect(page.getByText('staff@frontend.example.invalid', { exact: true })).toHaveCount(0);
  });
}
