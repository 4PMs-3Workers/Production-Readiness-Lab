import { expect, type Page } from '@playwright/test';

export async function openPortalNavigation(page: Page) {
  if (page.viewportSize()!.width <= 760) {
    const toggle = page.getByRole('button', { name: /^(Mở|Đóng) menu điều hướng$/ });
    await expect(toggle).toBeVisible();
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  }
}
