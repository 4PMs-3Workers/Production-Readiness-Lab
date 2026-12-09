import { expect, type Page } from '@playwright/test';

export const logoutTitle = 'Bạn có chắc muốn đăng xuất?';

export async function confirmLogout(page: Page) {
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: logoutTitle });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
}
