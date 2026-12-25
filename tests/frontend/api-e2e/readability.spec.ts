import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expectReadableText } from '../readability';

const root = resolve(__dirname, '../../..');
const password = process.env.FRONTEND_E2E_PASSWORD ?? 'Fictional-e2e-password!42';
function harness(action: string, ...args: string[]) {
  return execFileSync(
    process.env.FRONTEND_E2E_PYTHON ?? 'python',
    ['tools/scripts/frontend_e2e_backend.py', action, ...args],
    { cwd: root, env: { ...process.env, PYTHONPATH: 'src/backend' }, encoding: 'utf8' },
  );
}

test('booking helper text stays readable across selected states and narrow layouts', async ({
  page,
}) => {
  harness('reset');
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('student@frontend.example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('/home');
  await page.goto('/booking');
  await expect(page.getByRole('radio').first()).toBeVisible();
  const menu = page.getByRole('button', { name: 'Mở menu điều hướng', exact: true });
  if (await menu.isVisible()) await menu.click();
  const activeLink = page
    .getByRole('navigation', { name: 'Điều hướng chính' })
    .getByRole('link', { name: 'Đặt lịch tư vấn' });
  await activeLink.hover();
  await expectReadableText(page);
  await page.getByRole('heading', { name: 'Đặt lịch tư vấn', exact: true }).hover();
  const closeMenu = page.getByRole('button', { name: 'Đóng menu điều hướng', exact: true });
  if (await closeMenu.isVisible()) await closeMenu.click();
  await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
  const description = page.getByLabel('Bạn muốn trao đổi về điều gì? *');
  await expect(description).toBeVisible();
  await expect(description).toHaveValue('');
  await expectReadableText(page);
  await description.fill('Readability verification.');
  await expectReadableText(page);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('radio', { name: /Cố vấn kiểm thử/ }).check();
  await expectReadableText(page);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page
    .getByRole('radio', { name: /^\d{2}\/\d{2}\/\d{4}$/ })
    .first()
    .check();
  await page.getByRole('radio', { name: /08:00 – 08:30/ }).check();
  for (const width of [1536, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await expectReadableText(page);
  }
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expectReadableText(page);
});

test('notification heading uses consistent Vietnamese glyphs and readable metadata', async ({
  page,
  browserName,
}) => {
  harness('reset');
  const { cancelId } = JSON.parse(harness('seed-staff-appointments')) as { cancelId: string };
  harness('seed-notification-history', '--id', cancelId);
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('student@frontend.example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('/home');
  await page.goto('/notifications');
  const heading = page.getByRole('heading', { name: 'Thông báo', exact: true });
  await expect(heading).toBeVisible();
  await expect(page.getByText('Lịch hẹn đã được tạo').first()).toBeVisible();
  await expect(page.getByText('HỘP THƯ CÁ NHÂN', { exact: true })).toHaveCount(0);
  await expect(heading).toHaveCSS('font-weight', '700');
  for (const width of [1536, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await expectReadableText(page);
  }
  await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).first().click();
  await expect(page.getByText('Đã đọc', { exact: true }).first()).toBeVisible();
  await expectReadableText(page);
  // CDP is Chromium-only. Exact platform font names are a Windows evidence claim.
  expect(browserName).toBe('chromium');
  const session = await page.context().newCDPSession(page);
  await session.send('DOM.enable');
  await session.send('CSS.enable');
  const { root: doc } = await session.send('DOM.getDocument');
  const { nodeId } = await session.send('DOM.querySelector', {
    nodeId: doc.nodeId,
    selector: '#notification-title',
  });
  const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
  expect(fonts).toHaveLength(1);
  expect(fonts[0].glyphCount).toBe('Thông báo'.length);
  if (process.platform === 'win32') expect(fonts[0].postScriptName).toBe('Arial-BoldMT');
  await session.detach();
});
