import { expect, test } from './fixtures';

test('mobile navigation is compact before hydration and keeps the desktop sidebar available', async ({
  browser,
  baseURL,
  page,
}) => {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    javaScriptEnabled: false,
  });
  try {
    const initialPage = await context.newPage();
    await initialPage.goto('/booking');
    await expect(initialPage.getByRole('button', { name: 'Mở menu điều hướng' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(initialPage.getByRole('navigation', { name: 'Điều hướng chính' })).toHaveCount(0);
    await expect(
      initialPage.getByRole('complementary').getByText('Đặt lịch tư vấn', { exact: true }).first(),
    ).toBeVisible();
  } finally {
    await context.close();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/booking');
  await expect(page.getByRole('radio').first()).toBeVisible();
  const navigation = page.getByRole('navigation', { name: 'Điều hướng chính' });
  const toggle = page.getByRole('button', { name: /^(Mở|Đóng) menu điều hướng$/ });
  await expect(navigation).toBeHidden();
  await toggle.click();
  await expect(navigation.getByRole('link')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(toggle).toBeHidden();
  await expect(navigation).toBeVisible();
});
