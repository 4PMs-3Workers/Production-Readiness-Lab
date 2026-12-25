import { confirmLogout } from '../logout';
import { expect, test, type Page, type Response } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { apiWrite, readConfiguration } from './admin-configuration-helpers';

const root = resolve(__dirname, '../../..');
const python = process.env.FRONTEND_E2E_PYTHON ?? 'python';
const password = process.env.FRONTEND_E2E_PASSWORD ?? 'Fictional-e2e-password!42';
const harness = (action: string, ...args: string[]) =>
  execFileSync(python, ['tools/scripts/frontend_e2e_backend.py', action, ...args], {
    cwd: root,
    env: { ...process.env, PYTHONPATH: 'src/backend' },
    encoding: 'utf8',
  });

async function login(page: Page, account: 'student' | 'staff' | 'other' | 'otherstaff' | 'admin') {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(`${account}@frontend.example.invalid`);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  if (account === 'student' || account === 'other')
    await expect(page.getByRole('heading', { name: /Chào mừng,/ })).toBeVisible();
  else if (account === 'staff' || account === 'otherstaff')
    await expect(page.getByRole('heading', { name: 'Lịch được giao' })).toBeVisible();
  else await expect(page.getByRole('heading', { name: 'Quản lý tài khoản' })).toBeVisible();
}

async function logout(page: Page) {
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
}

async function createBooking(page: Page, slotLabel: RegExp = /08:00 – 08:30/) {
  await page.goto('/booking');
  await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
  await page
    .getByLabel('Bạn muốn trao đổi về điều gì? *')
    .fill('Nội dung riêng tư không xuất hiện trong thông báo.');
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('radio', { name: /Cố vấn kiểm thử/ }).check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page
    .getByRole('radio', { name: /^\d{2}\/\d{2}\/\d{4}$/ })
    .first()
    .check();
  await page.getByRole('radio', { name: slotLabel }).check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
  await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
  const id = new URL(page.url()).searchParams.get('id');
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  return id!;
}

test.beforeEach(() => harness('reset'));

for (const role of ['student', 'staff'] as const) {
  test(`${role} receives one durable reminder and only the participants can follow it`, async ({
    page,
  }) => {
    const staff = role === 'staff';
    const bell = page.getByRole('banner').getByRole('link', { name: /^Thông báo,/ });
    await login(page, 'student');
    const id = await createBooking(page);
    harness('make-reminder-due', '--id', id);
    harness('worker-once');
    harness('worker-once');
    if (staff) {
      await logout(page);
      await login(page, 'staff');
    } else {
      await page.reload();
    }
    await expect(bell).toHaveAccessibleName('Thông báo, 2 chưa đọc');
    await bell.click();
    const summary = 'Nhắc lịch hẹn trước 15 phút';
    const reminder = page.getByRole('listitem').filter({ hasText: summary });
    await expect(reminder).toHaveCount(1);
    await expect(reminder).toContainText('Địa điểm: Phòng nhắc lịch 169');
    await expect(reminder).toContainText('Giờ hẹn hiện tại');
    const inbox = await page.request.get('/api/v1/notifications');
    expect(inbox.status()).toBe(200);
    const body = await inbox.json();
    expect(JSON.stringify(body)).not.toContain('Nội dung riêng tư');
    const notices = body.items.filter(
      (item: { event_type: string }) => item.event_type === 'APPOINTMENT_REMINDER_15M',
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ appointment_id: id, read_at: null });
    const readPath = `/notifications/${notices[0].id}/read`;
    await page.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' }).check();
    await reminder.getByRole('button', { name: 'Đánh dấu đã đọc' }).click();
    await expect(reminder).toHaveCount(0);
    await expect(bell).toHaveAccessibleName('Thông báo, 1 chưa đọc');
    await page.reload();
    await expect(reminder).toContainText('Đã đọc');
    await expect(bell).toHaveAccessibleName('Thông báo, 1 chưa đọc');
    const persisted = await (await page.request.get('/api/v1/notifications')).json();
    const marked = persisted.items.find((item: { id: string }) => item.id === notices[0].id);
    expect(marked.read_at).toBeTruthy();
    const again = await apiWrite(page, 'POST', readPath, {});
    expect(again.status()).toBe(200);
    expect((await again.json()).read_at).toBe(marked.read_at);
    const link = reminder.getByRole('link', { name: 'Xem lịch hẹn' });
    const href = `${staff ? '/staff' : ''}/appointments/${id}`;
    await expect(link).toHaveAttribute('href', href);
    await link.click();
    await expect(page.getByText('Phòng nhắc lịch 169', { exact: true }).first()).toBeVisible();
    await logout(page);
    await expect(bell).toHaveCount(0);
    await login(page, staff ? 'otherstaff' : 'other');
    await expect(bell).toHaveAccessibleName('Thông báo, 0 chưa đọc');
    expect((await apiWrite(page, 'POST', readPath, {})).status()).toBe(404);
    const detail = `/api/v1${staff ? '/staff/me' : ''}/appointments/${id}`;
    expect((await page.request.get(detail)).status()).toBe(404);
    await page.goto(href);
    await expect(page.getByText(/Phòng nhắc lịch 169|Nội dung riêng tư/)).toHaveCount(0);
    if (staff) {
      await logout(page);
      await login(page, 'admin');
      const admin = await page.request.get('/api/v1/notifications');
      expect(await admin.json()).toMatchObject({ items: [], total: 0 });
      expect((await page.request.get(detail)).status()).toBe(403);
    }
  });
}

test('booking notification is private to its participants and read state survives reload', async ({
  page,
}, testInfo) => {
  const bell = page.getByRole('banner').getByRole('link', { name: /^Thông báo,/ });
  async function openUnreadInbox(role: 'student' | 'staff') {
    const href = role === 'student' ? '/notifications' : '/staff/notifications';
    await expect(bell).toHaveAccessibleName('Thông báo, 1 chưa đọc');
    await expect(bell).toHaveAttribute('href', href);
    await expect(bell).toHaveText('1');
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const box = (await bell.boundingBox())!;
      const badge = (await bell.getByText('1', { exact: true }).boundingBox())!;
      expect(badge.x + badge.width).toBeLessThanOrEqual(box.x + box.width);
      await page.getByRole('banner').screenshot({
        path: testInfo.outputPath(`${role}-header-${width}.png`),
      });
    }
    await bell.click();
    await expect(page).toHaveURL(href);
    await expect(bell).toHaveAttribute('aria-current', 'page');
    await expect(bell).toHaveAccessibleName('Thông báo, 1 chưa đọc');
    await expect(page.getByRole('button', { name: 'Đánh dấu đã đọc' })).toBeVisible();
  }

  await login(page, 'student');
  await expect(bell).toHaveAccessibleName('Thông báo, 0 chưa đọc');
  await expect(bell).toHaveText('');
  await createBooking(page);
  await openUnreadInbox('student');
  await expect(page.getByText('Lịch hẹn đã được tạo').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Xem lịch hẹn' }).first()).toHaveAttribute(
    'href',
    /\/appointments\/[a-f0-9-]+/,
  );
  await expect(page.getByText('Nội dung riêng tư không xuất hiện trong thông báo.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).click();
  await expect(page.getByText('Đã đọc', { exact: true })).toBeVisible();
  await expect(bell).toHaveAccessibleName('Thông báo, 0 chưa đọc');
  await page.reload();
  await expect(page.getByText('Đã đọc', { exact: true })).toBeVisible();
  await expect(bell).toHaveAccessibleName('Thông báo, 0 chưa đọc');

  await logout(page);
  await expect(bell).toHaveCount(0);
  await login(page, 'staff');
  await openUnreadInbox('staff');
  await expect(page.getByText('Lịch hẹn đã được tạo').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Xem lịch hẹn' }).first()).toHaveAttribute(
    'href',
    /\/staff\/appointments\/[a-f0-9-]+/,
  );
  await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).click();
  await expect(page.getByText('Đã đọc', { exact: true })).toBeVisible();
  await expect(bell).toHaveAccessibleName('Thông báo, 0 chưa đọc');

  await logout(page);
  await login(page, 'other');
  await expect(bell).toHaveAccessibleName('Thông báo, 0 chưa đọc');
  await bell.click();
  await expect(page.getByText('Bạn chưa có thông báo nào.')).toBeVisible();
});

for (const role of ['student', 'staff'] as const) {
  test(`${role} bell reconciles a confirmed read after navigation loads the earlier unread count`, async ({
    page,
  }) => {
    const staff = role === 'staff';
    const inboxPath = staff ? '/staff/notifications' : '/notifications';
    const destinationPath = staff ? '/staff/appointments' : '/appointments';
    const destination = staff ? 'Lịch được giao' : 'Lịch đã đặt';
    const isUnreadCount = (response: Response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/v1/notifications' &&
        url.searchParams.get('page_size') === '1' &&
        url.searchParams.get('unread_only') === 'true'
      );
    };
    await login(page, 'student');
    await createBooking(page);
    if (staff) {
      await logout(page);
      await login(page, 'staff');
    }
    const bell = page.getByRole('banner').getByRole('link', { name: /^Thông báo,/ });
    await expect(bell).toHaveAccessibleName('Thông báo, 1 chưa đọc');
    const [inboxCount] = await Promise.all([page.waitForResponse(isUnreadCount), bell.click()]);
    await expect(page).toHaveURL(inboxPath);
    expect(await inboxCount.json()).toMatchObject({ total: 1 });
    const documentTimeOrigin = await page.evaluate(() => performance.timeOrigin);

    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => (releaseRead = resolve));
    let readAttempts = 0;
    await page.route('**/api/v1/notifications/*/read', async (route) => {
      readAttempts += 1;
      await readGate;
      await route.continue();
    });
    try {
      await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).click();
      await expect.poll(() => readAttempts).toBe(1);
      const menu = page.getByRole('button', { name: 'Mở menu điều hướng' });
      if (await menu.isVisible()) await menu.click();
      const [navigationCount] = await Promise.all([
        page.waitForResponse(isUnreadCount),
        page.getByRole('link', { name: destination, exact: true }).click(),
      ]);
      await expect(page).toHaveURL(destinationPath);
      await expect(page.getByRole('heading', { name: destination })).toBeVisible();
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentTimeOrigin);
      expect(await navigationCount.json()).toMatchObject({ total: 1 });
      await expect(bell).toHaveAccessibleName('Thông báo, 1 chưa đọc');

      // Hold dispatch so the destination count finishes before the real API writes the read state.
      const confirmedRead = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          /\/api\/v1\/notifications\/[^/]+\/read$/.test(new URL(response.url()).pathname),
      );
      releaseRead();
      const response = await confirmedRead;
      expect(response.status()).toBe(200);
      expect(await response.json()).toMatchObject({ read_at: expect.stringMatching(/^\d{4}-/) });
      await expect(bell).toHaveAccessibleName('Thông báo, 0 chưa đọc');
      await expect(bell).toHaveText('');
      await bell.click();
      await expect(page.getByText('Đã đọc', { exact: true })).toBeVisible();
      expect(readAttempts).toBe(1);
    } finally {
      releaseRead();
    }
  });
}

test('cancellation appears in unread inbox and expired session clears private state', async ({
  page,
}) => {
  await login(page, 'student');
  await createBooking(page);
  await page.goto('/appointments');
  await page.getByRole('link', { name: /Xem chi tiết/ }).click();
  await page.getByRole('button', { name: 'Hủy lịch hẹn', exact: true }).click();
  await page.getByRole('button', { name: 'Xác nhận hủy lịch', exact: true }).click();
  await expect(page.getByText('Đã hủy', { exact: true })).toBeVisible();

  await page.goto('/notifications');
  await expect(page.getByText('Lịch hẹn đã bị hủy')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' }).check();
  await expect(page.getByText('2 thông báo')).toBeVisible();
  await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).first().click();
  await expect(page.getByText('1 thông báo')).toBeVisible();
  await expect(page.getByText('Lịch hẹn đã bị hủy')).toHaveCount(0);

  harness('expire', '--user', 'student');
  await page.reload();
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await login(page, 'other');
  await page.goto('/notifications');
  await expect(page.getByText('Bạn chưa có thông báo nào.')).toBeVisible();
});

test('staff proposal notification is visible to the assigned staff and student', async ({
  page,
  context,
}) => {
  await login(page, 'student');
  const appointmentId = await createBooking(page);
  await logout(page);
  await login(page, 'staff');

  const proposalPath = `/api/v1/staff/me/appointments/${appointmentId}/change-proposals`;
  const [detail, history, csrf] = await Promise.all([
    context.request.get(`/api/v1/staff/me/appointments/${appointmentId}`),
    context.request.get(proposalPath),
    context.request.get('/api/v1/auth/csrf'),
  ]);
  expect(detail.status()).toBe(200);
  expect(history.status()).toBe(200);
  expect(csrf.status()).toBe(200);
  const { starts_at: startsAt } = (await detail.json()) as { starts_at: string };
  const { context: proposalContext } = (await history.json()) as {
    context: { proposal_version: number; pending_proposal_id: string | null };
  };
  const { csrf_token: csrfToken } = (await csrf.json()) as { csrf_token: string };
  const created = await context.request.post(proposalPath, {
    headers: {
      Origin: new URL(page.url()).origin,
      'X-CSRF-Token': csrfToken,
      'Idempotency-Key': `notification-proposal-${appointmentId}`,
    },
    data: {
      expected_proposal_version: proposalContext.proposal_version,
      expected_pending_proposal_id: proposalContext.pending_proposal_id,
      proposed_starts_at: new Date(new Date(startsAt).getTime() + 30 * 60_000).toISOString(),
      proposed_location: 'Phòng tư vấn kiểm thử',
    },
  });
  expect(created.status()).toBe(201);

  await page.goto('/staff/notifications');
  await expect(page.getByText('Có đề xuất thay đổi lịch hẹn')).toBeVisible();
  await logout(page);
  await login(page, 'student');
  await page.goto('/notifications');
  await expect(page.getByText('Có đề xuất thay đổi lịch hẹn')).toBeVisible();

  const { id: proposalId } = (await created.json()) as { id: string };
  harness('expire-proposal', '--id', proposalId);
  await page.getByRole('button', { name: 'Làm mới' }).click();
  await expect(page.getByText('Đề xuất thay đổi lịch hẹn đã hết hạn')).toBeVisible();
  await logout(page);
  await login(page, 'staff');
  await page.goto('/staff/notifications');
  await expect(page.getByText('Đề xuất thay đổi lịch hẹn đã hết hạn')).toBeVisible();

  await logout(page);
  await login(page, 'otherstaff');
  await page.goto('/staff/notifications');
  await expect(page.getByText('Bạn chưa có thông báo nào.')).toBeVisible();

  await logout(page);
  await login(page, 'admin');
  const adminInbox = await context.request.get('/api/v1/notifications');
  expect(adminInbox.status()).toBe(200);
  expect(await adminInbox.json()).toMatchObject({ items: [], total: 0 });
});

test('inbox paginates real records and recovers from a failed list request', async ({ page }) => {
  await login(page, 'student');
  const appointmentId = await createBooking(page);
  harness('seed-notification-history', '--id', appointmentId);
  await page.route(
    (url) => url.pathname === '/api/v1/notifications' && url.searchParams.get('page_size') === '20',
    (route) => route.abort('failed'),
    { times: 1 },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/notifications' && url.searchParams.get('page_size') === '1',
    (route) => route.abort('failed'),
    { times: 1 },
  );
  await page.goto('/notifications');
  const bell = page.getByRole('banner').getByRole('link', { name: /^Thông báo,/ });
  await expect(bell).toHaveAccessibleName('Thông báo, không tải được số chưa đọc');
  await expect(bell).toHaveText('?');
  await expect(page.getByRole('button', { name: 'Thử tải lại' })).toBeVisible();
  await page.getByRole('button', { name: 'Thử tải lại' }).click();
  const list = page.getByRole('list', { name: 'Danh sách thông báo' });
  await expect(list.locator('li')).toHaveCount(20);
  await expect(page.getByText('22 thông báo')).toBeVisible();
  await expect(
    page.getByRole('banner').getByRole('link', { name: 'Thông báo, 22 chưa đọc' }),
  ).toHaveText('22');
  await page.getByRole('button', { name: 'Trang sau' }).click();
  await expect(list.locator('li')).toHaveCount(2);
  await expect(page.getByText('Trang 2 / 2')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' }).check();
  await expect(page.getByText('Trang 1 / 2')).toBeVisible();
  await expect(list.locator('li')).toHaveCount(20);
});

test('uncertain mark-read result is resolved from the persisted inbox state', async ({ page }) => {
  await login(page, 'student');
  await createBooking(page);
  await page.goto('/notifications');
  await expect(page.getByRole('button', { name: 'Đánh dấu đã đọc' })).toBeVisible();
  harness('arm-loss');
  await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).click();
  await expect(page.getByText('Chưa thể xác nhận trạng thái đã đọc.')).toBeVisible();
  await page.getByRole('button', { name: 'Tải lại trạng thái' }).click();
  await expect(page.getByText('Đã đọc', { exact: true })).toBeVisible();
  await expect(page.getByText('Chưa thể xác nhận trạng thái đã đọc.')).toHaveCount(0);
  await expect(
    page.getByRole('banner').getByRole('link', { name: 'Thông báo, 0 chưa đọc' }),
  ).toBeVisible();
});

for (const account of ['student', 'staff'] as const) {
  test(`${account} inbox labels a context-only 503 and retries confirmed UTC without changing notifications`, async ({
    page,
  }) => {
    await login(page, 'admin');
    const configuration = await readConfiguration(page);
    const configured = await apiWrite(page, 'PUT', '/admin/booking-configuration', {
      timezone: 'UTC',
      start_step_minutes: configuration.start_step_minutes,
      booking_horizon_days: configuration.booking_horizon_days,
      max_active_appointments: configuration.max_active_appointments,
      windows: configuration.windows.map((window) => ({
        ...window,
        opens_at: '08:00:30',
        closes_at: '17:00:30',
      })),
      expected_updated_at: configuration.updated_at,
    });
    expect(configured.status()).toBe(200);
    expect((await configured.json()).timezone).toBe('UTC');
    await logout(page);
    await login(page, 'student');
    await createBooking(page, /08:00:30 – 08:30:30/);
    if (account === 'staff') {
      await logout(page);
      await login(page, 'staff');
    }
    const inboxPath = account === 'staff' ? '/staff/notifications' : '/notifications';
    const contextPath = account === 'staff' ? '/staff/me/context' : '/booking-context';
    await page.goto(inboxPath);
    await expect(page.getByText('Múi giờ dịch vụ đã xác nhận: UTC.')).toBeVisible();
    const beforeResponse = await page.request.get('/api/v1/notifications');
    expect(beforeResponse.status()).toBe(200);
    const before = await beforeResponse.json();
    const item = before.items[0];
    expect(item.appointment_starts_at).toMatch(/T08:00:30(?:\.0+)?(?:Z|\+00:00)$/);
    const format = (instant: string) =>
      new Intl.DateTimeFormat('vi-VN', {
        dateStyle: 'medium',
        timeStyle: new Date(instant).getUTCSeconds() === 0 ? 'short' : 'medium',
        timeZone: 'UTC',
      }).format(new Date(instant));
    const inbox = page.getByRole('region', { name: 'Thông báo', exact: true });
    const timezoneAlert = inbox.getByRole('alert');
    const list = inbox.getByRole('list', { name: 'Danh sách thông báo' });
    await expect(list.locator('time')).toHaveText(format(item.created_at));
    await expect(list.getByText(`Lịch hẹn: ${format(item.appointment_starts_at)}`)).toBeVisible();

    // Only this GET is simulated; appointments and notifications use the real API/database.
    await page.route(`**/api/v1${contextPath}`, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE' } }),
      }),
    );
    await page.reload();
    await expect(timezoneAlert).toContainText('Không tải được múi giờ dịch vụ.');
    await expect(timezoneAlert).toContainText('Đang hiển thị giờ UTC');
    await expect(list.locator('time')).toHaveText(format(item.created_at));
    await expect(list.getByText(`Lịch hẹn: ${format(item.appointment_starts_at)}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đánh dấu đã đọc' })).toBeEnabled();
    await expect(page.getByRole('link', { name: 'Xem lịch hẹn' })).toHaveAttribute(
      'href',
      `${account === 'staff' ? '/staff' : ''}/appointments/${item.appointment_id}`,
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole('button', { name: 'Thử lại múi giờ' }).click();
    await expect(timezoneAlert).toContainText('Không tải được múi giờ dịch vụ.');

    let inboxRequests = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/v1/notifications') inboxRequests++;
    });
    await page.unroute(`**/api/v1${contextPath}`);
    await page.getByRole('button', { name: 'Thử lại múi giờ' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Múi giờ dịch vụ đã xác nhận: UTC.')).toBeVisible();
    await expect(timezoneAlert).toHaveCount(0);
    await expect(list.locator('time')).toHaveText(format(item.created_at));
    await expect(list.locator('time')).toHaveAttribute('datetime', item.created_at);
    await expect(list.getByText(`Lịch hẹn: ${format(item.appointment_starts_at)}`)).toBeVisible();
    expect(inboxRequests).toBe(0);
    const afterResponse = await page.request.get('/api/v1/notifications');
    expect(afterResponse.status()).toBe(200);
    expect(await afterResponse.json()).toEqual(before);
    await page.getByRole('button', { name: 'Đánh dấu đã đọc' }).click();
    await expect(page.getByText('Đã đọc', { exact: true })).toBeVisible();
  });
}
