import { confirmLogout } from '../logout';
import { expect, test, type Page } from '@playwright/test';
import {
  fixture,
  futureFixtureDate,
  harness,
  login,
  secondAdmin,
  apiWrite,
  readPurpose,
  purposeReplace,
} from './admin-configuration-helpers';

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('h1').last()).toBeVisible();
}
test.use({ actionTimeout: 6500 });
test.beforeEach(() => {
  harness('reset');
  harness('seed-admin');
});

async function resubmitAndConfirm(page: Page, path: string) {
  // A history entry can match an earlier state. Wait for the write and the current detail.
  const resubmission = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/v1' + path + '/resubmit',
  );
  await page.getByRole('button', { name: 'Bổ sung và gửi lại' }).click();
  const receipt = await resubmission;
  expect(receipt.status()).toBe(200);
  expect((await receipt.json()).version).toBe(3);
  await expect(page.locator('article > strong')).toHaveText('Chờ phân loại');
}

async function submitIntake(page: Page) {
  await page.locator('summary').filter({ hasText: 'Gửi đề nghị hỗ trợ' }).click();
  await page.getByLabel('Tiêu đề').fill('Hướng học chuyên ngành');
  await page.getByLabel('Mô tả ngắn').fill('Nội dung riêng của sinh viên');
  await page.getByRole('button', { name: 'Gửi đề nghị', exact: true }).click();
}

function hasPending(page: Page) {
  return page.evaluate(() =>
    Object.keys(sessionStorage).some((name) => name.startsWith('prl:support-submit:')),
  );
}

for (const account of ['student', 'other']) {
  test(`logout after lost support receipt then sign in as ${account}`, async ({ page }) => {
    await login(page, 'student');
    await page.goto('/support-requests');
    await page.route('**/api/v1/support-requests', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      await route.abort('failed');
    });
    await submitIntake(page);
    await expect(page.getByRole('button', { name: 'Thử lại' })).toBeVisible();
    await page.goto('/home');
    await expect(page.getByRole('button', { name: 'Đăng xuất', exact: true })).toBeVisible();
    expect(await hasPending(page)).toBe(true);
    await confirmLogout(page);
    await expect(page).toHaveURL(/\/login/);
    expect(await hasPending(page)).toBe(false);
    await login(page, account);
    await page.goto('/support-requests');
    await page.locator('summary').filter({ hasText: 'Gửi đề nghị hỗ trợ' }).click();
    await expect(page.getByLabel('Tiêu đề')).toHaveValue('');
    await expect(page.getByLabel('Mô tả ngắn')).toHaveValue('');
    expect(await hasPending(page)).toBe(false);
    expect(JSON.parse(harness('inspect-intake'))).toEqual({
      requests: 1,
      audits: 1,
      admins: 2,
      exactly_once: true,
    });
  });
}

for (const changeAccount of [false, true]) {
  test(`lost support response after commit and ${changeAccount ? 'account switch' : 'reload'}`, async ({
    page,
    context,
  }) => {
    await login(page, 'student');
    await page.goto('/support-requests');
    const keys: string[] = [];
    let saved = '';
    await page.route('**/api/v1/support-requests', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      keys.push(route.request().headers()['idempotency-key']);
      if (keys.length > 1) return route.continue();
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      saved = (await committed.json()).id;
      await route.abort('failed');
    });
    await submitIntake(page);
    await expect(page.getByRole('button', { name: 'Thử lại' })).toBeVisible();
    expect(Boolean(saved)).toBe(true);
    const inspect = () => JSON.parse(harness('inspect-intake'));
    const once = { requests: 1, audits: 1, admins: 2, exactly_once: true };
    expect(inspect()).toEqual(once);
    expect(await hasPending(page)).toBe(true);
    expect(
      await page.evaluate(() => {
        const storage = JSON.stringify([sessionStorage, localStorage]);
        return (
          storage.includes('Hướng học chuyên ngành') ||
          storage.includes('Nội dung riêng của sinh viên')
        );
      }),
    ).toBe(false);
    if (changeAccount) {
      await context.clearCookies();
      await login(page, 'other');
      await page.goto('/support-requests');
    } else await page.reload();
    await submitIntake(page);
    await expect(page).toHaveURL(/support-requests\/[\da-f-]+$/);
    expect(await hasPending(page)).toBe(false);
    expect(keys.length).toBe(2);
    expect(keys.every(Boolean)).toBe(true);
    if (changeAccount) {
      expect(keys[1] === keys[0]).toBe(false);
      expect(page.url().endsWith(saved)).toBe(false);
    } else {
      expect(inspect()).toEqual(once);
      expect(keys[1] === keys[0]).toBe(true);
      expect(page.url().endsWith(saved)).toBe(true);
    }
  });
}
test('support intake, information, independent inboxes and one booking', async ({
  page,
  context,
}, info) => {
  if (info.project.name === 'api-mobile') await page.setViewportSize({ width: 320, height: 800 });
  const bookingDate = futureFixtureDate();
  await login(page, 'student');
  await page.goto('/support-requests');
  const summary = page.locator('summary').filter({ hasText: 'Gửi đề nghị hỗ trợ' });
  await summary.focus();
  await page.keyboard.press('Enter');
  await page.getByLabel('Tiêu đề').fill('Tư vấn chọn hướng học');
  await page.getByLabel('Mô tả ngắn').fill('Tìm hiểu ngành học');
  const verification = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/v1/auth/me',
  );
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await verification;
  await expect(page.getByLabel('Tiêu đề')).toHaveValue('Tư vấn chọn hướng học');
  await expect(page.getByLabel('Mô tả ngắn')).toHaveValue('Tìm hiểu ngành học');
  await page.getByRole('button', { name: 'Gửi đề nghị', exact: true }).click();
  await expect(page).toHaveURL(/support-requests\/[\da-f-]+$/);
  const path = new URL(page.url()).pathname;
  const admin = await context
    .browser()!
    .newContext({ baseURL: new URL(page.url()).origin, viewport: page.viewportSize() });
  try {
    const a = await admin.newPage();
    await login(a);
    const bell = a.getByRole('link', { name: 'Thông báo, 1 chưa đọc' });
    await expect(bell).toHaveAttribute('href', '/admin/notifications');
    await bell.focus();
    await a.keyboard.press('Enter');
    await a.getByRole('button', { name: 'Đánh dấu đã đọc' }).first().click();
    await expect(a.getByRole('link', { name: 'Thông báo, 0 chưa đọc' })).toBeVisible();
    await a.getByRole('link', { name: 'Xem đề nghị' }).first().click();
    await a.locator('summary').filter({ hasText: 'Yêu cầu bổ sung' }).click();
    await a.getByLabel('Thông tin cần bổ sung').fill('Em muốn tìm hiểu ngành nào?');
    await a.getByRole('button', { name: 'Yêu cầu bổ sung' }).click();
    await expect(a.locator('article > strong')).toHaveText('Chờ bổ sung');
    await open(page, path);
    await page.locator('summary').filter({ hasText: 'Bổ sung và gửi lại' }).click();
    await page.getByLabel('Thông tin bổ sung').fill('Ngành kiểm thử');
    await resubmitAndConfirm(page, path);
    await expect(page.locator('summary').filter({ hasText: 'Bổ sung và gửi lại' })).toHaveCount(0);
    const second = await secondAdmin(a, admin);
    try {
      const b = second.tab;
      if (info.project.name === 'api-mobile') await b.setViewportSize({ width: 390, height: 844 });
      await b.goto('/admin/support-requests');
      await b.getByRole('link', { name: /Tư vấn chọn hướng học/ }).click();
      await b
        .getByRole('combobox', { name: 'Nhu cầu', exact: true })
        .selectOption(fixture().purpose);
      await b
        .getByRole('combobox', { name: 'Người tư vấn', exact: true })
        .selectOption(fixture().staff);
      await b.getByLabel('Lý do và hướng dẫn').fill('Chọn giờ phù hợp');
      await expect
        .poll(() => b.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await b.screenshot({ path: info.outputPath('triage.png'), fullPage: true });
      await b.getByRole('button', { name: 'Lưu phân loại' }).click();
      await expect(b.getByText('Đã phân loại').first()).toBeVisible();
    } finally {
      await second.browser.close();
    }
    await open(page, path);
    await page.locator('summary').filter({ hasText: 'Chọn giờ tư vấn' }).click();
    await page.getByLabel('Ngày tư vấn').fill(bookingDate);
    await page.getByLabel(/Giờ trống/).selectOption({ index: 1 });
    await page.getByLabel('Nội dung gửi người tư vấn').fill('Tư vấn học tập');
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    await expect(page.getByRole('link', { name: 'Xem lịch hẹn' })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await page.screenshot({ path: info.outputPath('booked.png'), fullPage: true });
    for (const account of ['staff', 'otherstaff']) {
      const ctx = await context
        .browser()!
        .newContext({ baseURL: new URL(page.url()).origin, viewport: page.viewportSize() });
      try {
        const tab = await ctx.newPage();
        await login(tab, account);
        const target = '/staff/me' + path;
        const res = await tab.request.get('/api/v1' + target);
        expect(res.status()).toBe(account === 'staff' ? 200 : 404);
        if (account === 'staff') {
          expect(await res.json()).not.toHaveProperty('description');
          await tab.goto('/staff' + path);
          await expect(tab.getByText(/Mã nhu cầu/)).toBeVisible();
          await expect(tab.getByText('Tìm hiểu ngành học')).toHaveCount(0);
        }
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await admin.close();
  }
});

test('second faculty, owner isolation, withdrawal and admin closure', async ({ page, browser }) => {
  harness('intake-faculty');
  await login(page, 'other');
  const peer = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: page.viewportSize(),
  });
  try {
    const student = await peer.newPage();
    await login(student, 'student');
    for (const withdraw of [true, false]) {
      await page.goto('/support-requests');
      await page.locator('summary').filter({ hasText: 'Gửi đề nghị hỗ trợ' }).click();
      await page.getByLabel('Tiêu đề').fill('Hỗ trợ khoa thứ hai');
      await page.getByLabel('Mô tả ngắn').fill('Tìm hiểu ngành B');
      await page.getByRole('button', { name: 'Gửi đề nghị', exact: true }).click();
      await expect(page).toHaveURL(/support-requests\/[\da-f-]+$/);
      await expect(page.getByText(/Khoa thứ hai.*lúc gửi/)).toBeVisible();
      const path = new URL(page.url()).pathname;
      expect((await student.request.get('/api/v1' + path)).status()).toBe(404);
      const actor = withdraw ? page : await peer.newPage();
      if (!withdraw) {
        await peer.clearCookies();
        await login(actor);
        await actor.goto('/admin' + path);
      }
      const label = withdraw ? 'Rút đề nghị' : 'Đóng đề nghị';
      await actor.locator('summary').filter({ hasText: label }).click();
      await actor.getByLabel('Lý do', { exact: true }).fill('Không cần tư vấn thêm');
      await actor.getByRole('button', { name: label }).click();
      await expect(actor.getByText('Đã đóng').first()).toBeVisible();
      await page.reload();
      await expect(page.getByText(/Lý do đóng.*Không cần tư vấn thêm/)).toBeVisible();
    }
  } finally {
    await peer.close();
  }
});

test('refreshes stale intake slots before retrying with the current advisor', async ({
  page,
  browser,
}, info) => {
  if (info.project.name === 'api-mobile') await page.setViewportSize({ width: 390, height: 844 });
  const bookingDate = futureFixtureDate();
  harness('intake-enable-second-staff');
  await login(page, 'student');
  await page.goto('/support-requests');
  await submitIntake(page);
  await expect(page).toHaveURL(/support-requests\/[\da-f-]+$/);
  const path = new URL(page.url()).pathname;
  const id = path.split('/').at(-1)!;
  const adminContext = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: page.viewportSize(),
  });
  const admin = await adminContext.newPage();
  try {
    await login(admin);
    await admin.goto('/admin/support-requests');
    await admin.getByRole('link', { name: /Hướng học chuyên ngành/ }).click();
    await admin.locator('summary').filter({ hasText: 'Yêu cầu bổ sung' }).click();
    await admin.getByLabel('Thông tin cần bổ sung').fill('Em muốn tìm hiểu ngành nào?');
    await admin.getByRole('button', { name: 'Yêu cầu bổ sung' }).click();
    const currentStatus = admin.locator('article > strong');
    await expect(currentStatus).toHaveText('Chờ bổ sung');
    await expect(currentStatus).toBeVisible();
    const informationRequest = await admin.request.get(`/api/v1/admin${path}`);
    expect(informationRequest.status()).toBe(200);
    expect(await informationRequest.json()).toMatchObject({
      state: 'AWAITING_INFORMATION',
      question: 'Em muốn tìm hiểu ngành nào?',
    });

    await open(page, path);
    await page.locator('summary').filter({ hasText: 'Bổ sung và gửi lại' }).click();
    await page.getByLabel('Thông tin bổ sung').fill('Em quan tâm định hướng ngành học.');
    await resubmitAndConfirm(page, path);
    await expect(page.locator('summary').filter({ hasText: 'Bổ sung và gửi lại' })).toHaveCount(0);
    const resubmission = await admin.request.get(`/api/v1/admin${path}`);
    expect(resubmission.status()).toBe(200);
    expect(await resubmission.json()).toMatchObject({ state: 'AWAITING_CLASSIFICATION' });

    await admin.goto('/admin' + path);
    await admin
      .getByRole('combobox', { name: 'Nhu cầu', exact: true })
      .selectOption(fixture().purpose);
    await admin
      .getByRole('combobox', { name: 'Người tư vấn', exact: true })
      .selectOption(fixture().staff);
    await admin.getByLabel('Lý do và hướng dẫn').fill('Phân công ban đầu');
    await admin.getByRole('button', { name: 'Lưu phân loại' }).click();
    await expect(admin.getByText('Đã phân loại').first()).toBeVisible();

    const detailReads: string[] = [];
    const slotReads: string[] = [];
    let bookingPosts = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname === `/api/v1${path}`)
        detailReads.push(url.search);
      if (request.method() === 'GET' && url.pathname === `/api/v1${path}/slots`)
        slotReads.push(url.pathname + url.search);
      if (request.method() === 'POST' && url.pathname === `/api/v1${path}/book`) bookingPosts++;
    });
    await open(page, path);
    expect(detailReads).toHaveLength(1);

    await admin.goto('/admin' + path);
    await admin
      .getByRole('combobox', { name: 'Nhu cầu', exact: true })
      .selectOption(fixture().purpose);
    await admin
      .getByRole('combobox', { name: 'Người tư vấn', exact: true })
      .selectOption(fixture().otherstaff);
    await admin.getByLabel('Lý do và hướng dẫn').fill('Phân công hiện tại');
    await admin.getByRole('button', { name: 'Lưu phân loại' }).click();
    await expect(admin.getByText(/Cố vấn kiểm thử B/)).toBeVisible();
    const updated = await admin.request.get(`/api/v1/admin${path}`);
    expect(updated.status()).toBe(200);
    expect((await updated.json()).version).toBe(5);

    const inspect = () => JSON.parse(harness('inspect-support-booking', '--id', id));
    const noBooking = {
      linked_appointments: 0,
      support_book_audits: 0,
      appointment_created_audits: 0,
      booking_notifications: 0,
      notification_recipients: [],
      appointment_staff: null,
    };
    expect(inspect()).toEqual(noBooking);
    await page.locator('summary').filter({ hasText: 'Chọn giờ tư vấn' }).click();
    const staleRead = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === `/api/v1${path}/slots` && url.searchParams.get('expected_version') === '4'
      );
    });
    await page.getByLabel('Ngày tư vấn').fill(bookingDate);
    expect((await staleRead).status()).toBe(409);
    await expect(page.getByRole('button', { name: 'Đã xem, chọn lại giờ' })).toBeVisible();
    await expect(page.getByText(/Cố vấn kiểm thử B/)).toBeVisible();
    expect(detailReads).toHaveLength(2);
    expect(slotReads).toHaveLength(1);
    expect(slotReads[0]).toContain('expected_version=4');
    expect(bookingPosts).toBe(0);
    expect(inspect()).toEqual(noBooking);

    await page.getByRole('button', { name: 'Đã xem, chọn lại giờ' }).click();
    await page.locator('summary').filter({ hasText: 'Chọn giờ tư vấn' }).click();
    const currentRead = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === `/api/v1${path}/slots` && url.searchParams.get('expected_version') === '5'
      );
    });
    await page.getByLabel('Ngày tư vấn').fill(bookingDate);
    expect((await currentRead).status()).toBe(200);
    expect(slotReads).toHaveLength(2);
    expect(slotReads[1]).toContain('expected_version=5');
    await page.getByLabel(/Giờ trống/).selectOption({ index: 1 });
    await page.getByLabel('Nội dung gửi người tư vấn').fill('Tư vấn học tập');
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    await expect(page.getByRole('link', { name: 'Xem lịch hẹn' })).toBeVisible();
    expect(bookingPosts).toBe(1);
    expect(inspect()).toEqual({
      linked_appointments: 1,
      support_book_audits: 1,
      appointment_created_audits: 1,
      booking_notifications: 2,
      notification_recipients: [fixture().otherstaff, fixture().student].sort(),
      appointment_staff: fixture().otherstaff,
    });
  } finally {
    await adminContext.close();
  }
});
for (const required of [true, false]) {
  test('booking uses changed purpose metadata: required=' + required, async ({ page, browser }) => {
    await login(page, 'student');
    await page.goto('/support-requests');
    await submitIntake(page);
    await expect(page).toHaveURL(/support-requests\/[\da-f-]+$/);
    const path = new URL(page.url()).pathname;
    const admin = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const a = await admin.newPage();
      await login(a);
      const before = await readPurpose(a);
      const first = await apiWrite(a, 'PUT', '/admin/purposes/' + fixture().purpose, {
        ...purposeReplace(before),
        duration_minutes: 30,
        requires_free_text: !required,
      });
      expect(first.status()).toBe(200);
      await a.goto('/admin' + path);
      await a
        .getByRole('combobox', { name: 'Nhu cầu', exact: true })
        .selectOption(fixture().purpose);
      await a
        .getByRole('combobox', { name: 'Người tư vấn', exact: true })
        .selectOption(fixture().staff);
      await a.getByLabel('Lý do và hướng dẫn').fill('Choose a time');
      await a.getByRole('button', { name: 'Lưu phân loại' }).click();
      await expect(a.getByText('Đã phân loại').first()).toBeVisible();
      await page.reload();
      await expect(page.getByText('Đã phân loại').first()).toBeVisible();
      const changed = await apiWrite(a, 'PUT', '/admin/purposes/' + fixture().purpose, {
        ...purposeReplace(await readPurpose(a)),
        duration_minutes: 45,
        requires_free_text: required,
      });
      expect(changed.status()).toBe(200);
      await page.locator('summary').filter({ hasText: 'Chọn giờ tư vấn' }).click();
      await page.getByLabel('Ngày tư vấn').fill(futureFixtureDate());
      await expect(page.getByText('Thời lượng tư vấn: 45 phút')).toBeVisible();
      const description = page.getByLabel('Nội dung gửi người tư vấn');
      if (required) await description.fill('Academic guidance');
      else await expect(description).toHaveCount(0);
      await page.getByLabel(/Giờ trống/).selectOption({ index: 1 });
      await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
      const link = page.getByRole('link', { name: 'Xem lịch hẹn' });
      await expect(link).toBeVisible();
      const appointment = await page.request.get('/api/v1' + (await link.getAttribute('href')));
      expect(appointment.status()).toBe(200);
      const stored = await appointment.json();
      expect(stored.duration_minutes).toBe(45);
      expect(Date.parse(stored.ends_at) - Date.parse(stored.starts_at)).toBe(45 * 60000);
    } finally {
      await admin.close();
    }
  });
}
