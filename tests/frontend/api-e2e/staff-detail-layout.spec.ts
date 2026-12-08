import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../..');
const password = process.env.FRONTEND_E2E_PASSWORD ?? 'Fictional-e2e-password!42';
function harness(action: string) {
  return execFileSync(
    process.env.FRONTEND_E2E_PYTHON ?? 'python',
    ['tools/scripts/frontend_e2e_backend.py', action],
    { cwd: root, env: { ...process.env, PYTHONPATH: 'src/backend' }, encoding: 'utf8' },
  );
}

test('staff appointment detail fills its parent with responsive inset and columns', async ({
  page,
}) => {
  harness('reset');
  const { cancelId } = JSON.parse(harness('seed-staff-appointments')) as { cancelId: string };
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('staff@frontend.example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('/staff/appointments');
  await page.goto(`/staff/appointments/${cancelId}`);
  await expect(page.getByText('Sinh viên kiểm thử A', { exact: true }).first()).toBeVisible();
  for (const width of [1536, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    const geometry = await page
      .locator('main section')
      .first()
      .evaluate((card) => {
        const rect = card.getBoundingClientRect();
        const parent = card.parentElement!.getBoundingClientRect();
        const details = card.querySelector('dl')!;
        return {
          width: rect.width,
          parent: parent.width,
          inset: details.getBoundingClientRect().left - rect.left,
          columns: getComputedStyle(details).gridTemplateColumns.split(' ').length,
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
    expect(geometry.width).toBeCloseTo(geometry.parent, 0);
    expect(geometry.inset).toBe(width <= 600 ? 21 : 25);
    expect(geometry.columns).toBe(width <= 600 ? 1 : 2);
    expect(geometry.overflow).toBe(0);
  }
});
