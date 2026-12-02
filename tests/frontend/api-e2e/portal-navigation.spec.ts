import { expect, test } from '../e2e/fixtures';
import { harness, login } from './admin-configuration-helpers';
import { openPortalNavigation } from '../portal-navigation';

test.beforeEach(() => harness('reset'));

test('admin route selection retains focus on its menu control after navigation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/admin/booking-settings');
  await expect(
    page.getByRole('spinbutton', { name: 'Số lịch hẹn đang hoạt động tối đa' }),
  ).toBeVisible();
  await openPortalNavigation(page);
  await page
    .getByRole('navigation', { name: 'Điều hướng quản trị' })
    .getByRole('link', { name: 'Giờ phục vụ', exact: true })
    .click();
  await expect(page).toHaveURL('/admin/service-hours');
  await expect(page.getByLabel('Mở cửa Thứ Hai, khoảng 1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mở menu điều hướng' })).toBeFocused();
  await openPortalNavigation(page);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Giờ phục vụ', exact: true })
    .focus();
  await page.goBack();
  await expect(page).toHaveURL('/admin/booking-settings');
  await expect(page.getByRole('button', { name: 'Mở menu điều hướng' })).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Điều hướng quản trị' })).toBeHidden();
  await page.goForward();
  await expect(page).toHaveURL('/admin/service-hours');
  await expect(page.getByRole('button', { name: 'Mở menu điều hướng' })).toBeFocused();
});

test('student mobile navigation starts compact and exposes every destination on request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'student');
  await page.goto('/booking');
  await expect(page.getByRole('radio').first()).toBeVisible();
  const toggle = page.getByRole('button', { name: /^(Mở|Đóng) menu điều hướng$/ });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('type', 'button');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const navigation = page.getByRole('navigation', {
    name: 'Điều hướng chính',
    includeHidden: true,
  });
  await expect(navigation).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Điều hướng chính' })).toHaveCount(0);
  await expect(page.getByText('Đặt lịch tư vấn', { exact: true }).first()).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAccessibleName('Đóng menu điều hướng');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(navigation).toBeVisible();
  await expect(navigation).toHaveAttribute('id', (await toggle.getAttribute('aria-controls'))!);
  await expect(navigation.getByRole('link')).toHaveCount(4);
  await expect(navigation.getByRole('link', { name: 'Đặt lịch tư vấn' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await toggle.click();
  await expect(navigation).toBeHidden();
});

test('mobile disclosure supports keyboard focus, Escape and the skip link', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'student');
  await page.goto('/booking');
  await expect(page.getByRole('radio').first()).toBeVisible();
  const toggle = page.getByRole('button', { name: /^(Mở|Đóng) menu điều hướng$/ });
  const navigation = page.getByRole('navigation', { name: 'Điều hướng chính' });
  await page.getByRole('banner').getByRole('link', { name: 'Trang chủ', exact: true }).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeFocused();
  expect(await toggle.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  for (const name of ['Thông tin sinh viên', 'Đặt lịch tư vấn', 'Lịch đã đặt', 'Thông báo']) {
    await page.keyboard.press('Tab');
    await expect(navigation.getByRole('link', { name })).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(navigation).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Trang chủ', exact: true }).last()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('banner').getByRole('link', { name: /^HUS/ }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('link', { name: 'Đến nội dung chính' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
});

test('mobile navigation closes on selection and browser history without losing a booking draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'student');
  await page.goto('/booking');
  const choice = page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ });
  const description = page.getByLabel('Bạn muốn trao đổi về điều gì? *');
  await choice.check();
  await description.fill('Bản nháp kiểm thử điều hướng.');
  await openPortalNavigation(page);
  const navigation = page.getByRole('navigation', { name: 'Điều hướng chính' });
  await navigation.getByRole('link', { name: 'Đặt lịch tư vấn' }).click();
  await expect(navigation).toBeHidden();
  await expect(choice).toBeChecked();
  await expect(description).toHaveValue('Bản nháp kiểm thử điều hướng.');
  await expect(page.getByRole('button', { name: 'Mở menu điều hướng' })).toBeFocused();
  await openPortalNavigation(page);
  await navigation.getByRole('link', { name: 'Thông tin sinh viên' }).click();
  await expect(page).toHaveURL('/profile');
  await expect(navigation).toBeHidden();
  await expect(
    page.getByRole('complementary').getByText('Thông tin sinh viên', { exact: true }),
  ).toBeVisible();
  await openPortalNavigation(page);
  await page.goBack();
  await expect(page).toHaveURL('/booking');
  await expect(navigation).toBeHidden();
  await openPortalNavigation(page);
  await page.goForward();
  await expect(page).toHaveURL('/profile');
  await expect(navigation).toBeHidden();
});

test('resizing transfers focus out of hidden controls and preserves the booking draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'student');
  await page.goto('/booking');
  await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
  const description = page.getByLabel('Bạn muốn trao đổi về điều gì? *');
  await description.fill('Bản nháp khi đổi kích thước.');
  await openPortalNavigation(page);
  const toggle = page.getByRole('button', { name: /^(Mở|Đóng) menu điều hướng$/ });
  const navigation = page.getByRole('navigation', { name: 'Điều hướng chính' });
  await toggle.focus();
  await page.setViewportSize({ width: 761, height: 900 });
  await expect(toggle).toBeHidden();
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole('link', { name: 'Đặt lịch tư vấn' })).toBeFocused();
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(navigation).toBeHidden();
  await expect(description).toHaveValue('Bản nháp khi đổi kích thước.');
});
