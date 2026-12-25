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
    page.getByRole('spinbutton', { name: 'Số lịch hẹn đang hoạt động tối đa mỗi sinh viên' }),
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
  const bell = page.getByRole('banner').getByRole('link', { name: /^Thông báo,/ });
  await expect(bell).toBeFocused();
  expect(await bell.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeFocused();
  expect(await toggle.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
  for (const name of ['Thông tin sinh viên', 'Đặt lịch tư vấn', 'Đề nghị hỗ trợ', 'Lịch đã đặt']) {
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

const portals = [
  {
    role: 'student',
    label: 'Điều hướng chính',
    entries: [
      ['/profile', 'Thông tin sinh viên'],
      ['/booking', 'Đặt lịch tư vấn'],
      ['/support-requests', 'Đề nghị hỗ trợ'],
      ['/appointments', 'Lịch đã đặt'],
    ],
  },
  {
    role: 'staff',
    label: 'Điều hướng nhân viên',
    entries: [
      ['/staff/profile', 'Hồ sơ cá nhân'],
      ['/staff/appointments', 'Lịch được giao'],
      ['/staff/preferences', 'Nhu cầu tiếp nhận'],
      ['/staff/unavailability', 'Thời gian không nhận'],
    ],
  },
  {
    role: 'admin',
    label: 'Điều hướng quản trị',
    entries: [
      ['/admin/support-requests', 'Tiếp nhận đề nghị'],
      ['/admin/notifications', 'Thông báo'],
      ['/admin/accounts', 'Quản lý tài khoản'],
      ['/admin/rooms', 'Phòng tư vấn'],
      ['/admin/purposes', 'Danh mục tư vấn'],
      ['/admin/service-hours', 'Giờ phục vụ'],
      ['/admin/booking-settings', 'Quy định đặt lịch'],
      ['/admin/routing', 'Khoa và phân công tư vấn'],
    ],
  },
];

for (const { role, label, entries } of portals) {
  test(`${role} navigation keeps every role-specific route and current page`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, role);
    for (const [route, title] of entries) {
      await openPortalNavigation(page);
      const navigation = page.getByRole('navigation', { name: label });
      await expect(navigation.getByRole('link')).toHaveCount(entries.length);
      for (const [href, name] of entries)
        await expect(navigation.getByRole('link', { name, exact: true })).toHaveAttribute(
          'href',
          href,
        );
      await navigation.getByRole('link', { name: title, exact: true }).click();
      await expect(page).toHaveURL(route);
      await expect(navigation).toBeHidden();
      await expect(
        page
          .getByRole('complementary')
          .getByText(route === '/support-requests' ? 'Đề nghị hỗ trợ của tôi' : title, {
            exact: true,
          })
          .first(),
      ).toBeVisible();
      await openPortalNavigation(page);
      await expect(navigation.getByRole('link', { name: title, exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      await page.getByRole('button', { name: 'Đóng menu điều hướng' }).click();
    }
  });

  test(`${role} navigation remains usable across the responsive viewport matrix`, async ({
    page,
  }) => {
    // Exercise the widest badge while retaining the authenticated inbox response.
    await page.route(
      (url) =>
        url.pathname === '/api/v1/notifications' && url.searchParams.get('page_size') === '1',
      async (route) => {
        const response = await route.fetch();
        if (!response.ok()) {
          await route.fulfill({ response });
          return;
        }
        await route.fulfill({ response, json: { ...(await response.json()), total: 120 } });
      },
    );
    await login(page, role);
    await page.goto(role === 'student' ? '/booking' : entries[0][0]);
    for (const [width, height] of [
      [320, 568],
      [360, 800],
      [390, 844],
      [414, 896],
      [760, 900],
      [761, 900],
      [768, 1024],
      [1280, 800],
      [1440, 900],
    ]) {
      await test.step(`${width} × ${height}`, async () => {
        await page.setViewportSize({ width, height });
        const banner = page.getByRole('banner');
        const bell = banner.getByRole('link', { name: /^Thông báo,/ });
        {
          await expect(bell).toHaveAccessibleName('Thông báo, 120 chưa đọc');
          const badge = bell.getByText('99+', { exact: true });
          await expect(badge).toBeVisible();
          const bellBounds = (await bell.boundingBox())!;
          const badgeBounds = (await badge.boundingBox())!;
          const iconBounds = (await bell.locator('svg').boundingBox())!;
          // The badge is attached to the upper-right corner of the bell.
          expect(badgeBounds.x).toBeLessThan(iconBounds.x + iconBounds.width);
          expect(badgeBounds.x + badgeBounds.width).toBeGreaterThan(
            iconBounds.x + iconBounds.width,
          );
          expect(badgeBounds.y).toBeLessThan(iconBounds.y);
          expect(badgeBounds.y + badgeBounds.height).toBeGreaterThan(iconBounds.y);
          expect(badgeBounds.x).toBeGreaterThanOrEqual(bellBounds.x);
          expect(badgeBounds.y).toBeGreaterThanOrEqual(bellBounds.y);
          expect(badgeBounds.x + badgeBounds.width).toBeLessThanOrEqual(
            bellBounds.x + bellBounds.width,
          );
          const logoutBounds = (await banner
            .getByRole('button', { name: 'Đăng xuất' })
            .boundingBox())!;
          expect(bellBounds.width).toBeGreaterThanOrEqual(44);
          expect(bellBounds.height).toBeGreaterThanOrEqual(44);
          expect(bellBounds.x).toBeGreaterThanOrEqual(0);
          expect(bellBounds.x + bellBounds.width).toBeLessThanOrEqual(logoutBounds.x);
          expect(logoutBounds.x + logoutBounds.width).toBeLessThanOrEqual(width);
        }
        const toggle = page.getByRole('button', { name: /^(Mở|Đóng) menu điều hướng$/ });
        const navigation = page.getByRole('navigation', { name: label });
        if (width <= 760) {
          await expect(toggle).toBeVisible();
          await expect(toggle).toHaveAttribute('aria-expanded', 'false');
          await expect(navigation).toBeHidden();
          const bounds = await toggle.boundingBox();
          expect(bounds!.height).toBeGreaterThanOrEqual(44);
          expect(bounds!.width).toBeGreaterThanOrEqual(44);
          if (role === 'student' && width === 390) {
            expect((await page.locator('#main-content').boundingBox())!.y).toBeLessThan(436);
            expect((await page.getByRole('radio').first().boundingBox())!.y).toBeLessThan(height);
          }
          await toggle.click();
        } else {
          await expect(toggle).toBeHidden();
        }
        await expect(navigation).toBeVisible();
        for (const [, name] of entries) {
          const link = navigation.getByRole('link', { name, exact: true });
          await expect(link).toBeVisible();
          const bounds = await link.boundingBox();
          expect(bounds!.x).toBeGreaterThanOrEqual(0);
          expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
          expect(bounds!.height).toBeGreaterThanOrEqual(44);
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
        ).toBe(true);
        if (width <= 760) await toggle.click();
      });
    }
  });
}

test('admin configuration draft survives disclosure and navigation between configuration pages', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto('/admin/booking-settings');
  const quota = page.getByRole('spinbutton', {
    name: 'Số lịch hẹn đang hoạt động tối đa mỗi sinh viên',
  });
  await quota.fill('5');
  await openPortalNavigation(page);
  await page.getByRole('button', { name: 'Đóng menu điều hướng' }).click();
  await expect(quota).toHaveValue('5');
  await openPortalNavigation(page);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Giờ phục vụ', exact: true })
    .click();
  await expect(page.getByLabel('Mở cửa Thứ Hai, khoảng 1')).toBeVisible();
  await openPortalNavigation(page);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: 'Quy định đặt lịch', exact: true })
    .click();
  await expect(quota).toHaveValue('5');
});
