import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  apiWrite,
  harness,
  login,
  readConfiguration,
  selectStudentSlot,
} from './admin-configuration-helpers';

async function screenshot(page: Page, info: TestInfo, name: string) {
  const directory = process.env.TIME_PRECISION_SCREENSHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({
    path: resolve(directory, `${info.project.name}-${name}.png`),
    fullPage: true,
  });
}

test.beforeEach(() => harness('reset'));

for (const timezone of ['UTC', 'Asia/Ho_Chi_Minh']) {
  test(`keeps meaningful seconds through real booking and direct room updates in ${timezone}`, async ({
    page,
    browser,
  }, info) => {
    await login(page);
    const configuration = await readConfiguration(page);
    const configured = await apiWrite(page, 'PUT', '/admin/booking-configuration', {
      ...configuration,
      expected_updated_at: configuration.updated_at,
      updated_at: undefined,
      timezone,
      windows: configuration.windows.map((window) => ({
        ...window,
        opens_at: '08:00:30',
        closes_at: '17:00:30',
      })),
    });
    expect(configured.status()).toBe(200);
    const student = await browser.newContext({
      baseURL: new URL(page.url()).origin,
      viewport: page.viewportSize(),
      timezoneId: 'America/Los_Angeles',
      isMobile: info.project.use.isMobile,
      hasTouch: info.project.use.hasTouch,
    });
    const staff = await browser.newContext({
      baseURL: new URL(page.url()).origin,
      viewport: page.viewportSize(),
      timezoneId: 'America/Los_Angeles',
      isMobile: info.project.use.isMobile,
      hasTouch: info.project.use.hasTouch,
    });
    try {
      const tab = await student.newPage();
      await login(tab, 'student');
      const availabilityResponse = tab.waitForResponse(
        (response) => response.url().includes('/api/v1/availability?') && response.status() === 200,
      );
      await selectStudentSlot(tab);
      const availability = await (await availabilityResponse).json();
      const firstSlot = availability.slots[0] as { starts_at: string; ends_at: string };
      expect(new Date(firstSlot.starts_at).getUTCSeconds()).toBe(30);
      await tab.getByRole('radio', { name: /08:00:30 – 08:30:30/ }).check();
      await tab.getByRole('button', { name: 'Tiếp tục →', exact: true }).click();
      await expect(
        tab
          .getByRole('region', { name: 'Kiểm tra và xác nhận', exact: true })
          .getByText('08:00:30 – 08:30:30', { exact: true }),
      ).toBeVisible();
      const bookingResponse = tab.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && response.url().endsWith('/api/v1/appointments'),
      );
      await tab.getByRole('button', { name: 'Xác nhận đặt lịch ✓', exact: true }).click();
      const booking = await bookingResponse;
      expect(booking.status()).toBe(201);
      expect(booking.request().postDataJSON().starts_at).toBe(firstSlot.starts_at);
      await expect(
        tab.getByRole('heading', { name: 'Chi tiết lịch hẹn', exact: true }),
      ).toBeVisible();
      await expect(tab.getByText('08:00:30 – 08:30:30', { exact: true })).toBeVisible();
      const id = new URL(tab.url()).searchParams.get('id')!;
      const savedResponse = await tab.request.get(`/api/v1/appointments/${id}`);
      expect(savedResponse.status()).toBe(200);
      const saved = await savedResponse.json();
      expect(saved.starts_at).toBe(firstSlot.starts_at);
      expect(saved.ends_at).toBe(firstSlot.ends_at);
      if (timezone === 'UTC') await screenshot(tab, info, 'booking-result');

      await tab.goto(`/appointments/${id}`);
      await expect(tab.getByText('08:00:30 – 08:30:30', { exact: true })).toBeVisible();
      await tab.goto('/notifications');
      await expect(tab.getByText(/Lịch hẹn: 08:00:30/)).toBeVisible();
      const inbox = await (await tab.request.get('/api/v1/notifications')).json();
      const notification = inbox.items.find(
        (item: { appointment_id: string }) => item.appointment_id === id,
      );
      const createdLabel = new Intl.DateTimeFormat('vi-VN', {
        timeZone: timezone,
        dateStyle: 'medium',
        timeStyle: new Date(notification.created_at).getUTCSeconds() === 0 ? 'short' : 'medium',
      }).format(new Date(notification.created_at));
      await expect(tab.locator('time').filter({ hasText: createdLabel })).toHaveAttribute(
        'datetime',
        notification.created_at,
      );
      if (timezone === 'UTC') await screenshot(tab, info, 'notification-inbox');

      const staffTab = await staff.newPage();
      await login(staffTab, 'staff');
      await expect(staffTab.getByText(/08:00:30–08:30:30/)).toBeVisible();
      await staffTab.goto(`/staff/appointments/${id}`);
      await expect(staffTab.getByText(/08:00:30–08:30:30/)).toBeVisible();
      await staffTab.getByRole('button', { name: 'Cập nhật phòng', exact: true }).click();
      await staffTab.getByLabel('Phòng tư vấn', { exact: true }).fill('Fictional room 116');
      const savedRoom = staffTab.waitForResponse(
        (response) => response.request().method() === 'PUT' && response.url().endsWith('/location'),
      );
      await staffTab.getByRole('button', { name: 'Lưu phòng và thông báo', exact: true }).click();
      expect((await savedRoom).status()).toBe(200);
      await expect(staffTab.getByText('Đã lưu phòng và thông báo cho sinh viên.')).toBeVisible();
      if (timezone === 'UTC') await screenshot(staffTab, info, 'room-updated');
      await tab.goto(`/appointments/${id}`);
      await expect(tab.getByText('Fictional room 116', { exact: true })).toBeVisible();
      await expect(tab.getByRole('button', { name: 'Chấp nhận đề xuất', exact: true })).toHaveCount(
        0,
      );
      await expect(tab.getByText(/08:00:30/).first()).toBeVisible();
      const historyResponse = await tab.request.get(`/api/v1/appointments/${id}/change-proposals`);
      expect(historyResponse.status()).toBe(200);
      expect((await historyResponse.json()).items).toHaveLength(0);
      const persistedResponse = await tab.request.get(`/api/v1/appointments/${id}`);
      expect(persistedResponse.status()).toBe(200);
      const persisted = await persistedResponse.json();
      expect(persisted.starts_at).toBe(saved.starts_at);
      expect(persisted.ends_at).toBe(saved.ends_at);
      expect(persisted.location).toBe('Fictional room 116');
      expect(persisted.status).toBe('UPCOMING');
      await staffTab.goto('/staff/notifications');
      await expect(staffTab.getByText(/Lịch hẹn: 08:00:30/).first()).toBeVisible();
      expect(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(
        await staffTab.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ).toBe(true);
    } finally {
      await student.close();
      await staff.close();
    }
  });
}
