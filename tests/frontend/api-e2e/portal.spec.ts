import { confirmLogout } from '../logout';
import { expect, test, type Page, type Route } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { openPortalNavigation } from '../portal-navigation';

const root = resolve(__dirname, '../../..');
const python = process.env.FRONTEND_E2E_PYTHON ?? 'python';
const password = process.env.FRONTEND_E2E_PASSWORD ?? 'Fictional-e2e-password!42';
const description = 'Nội dung giả lập cho bộ kiểm thử tự động.';
const harness = (action: string, ...args: string[]) =>
  execFileSync(python, ['tools/scripts/frontend_e2e_backend.py', action, ...args], {
    cwd: root,
    env: { ...process.env, PYTHONPATH: 'src/backend' },
    encoding: 'utf8',
  });
async function login(page: Page, account = 'student') {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(`${account}@frontend.example.invalid`);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  if (account === 'student' || account === 'other')
    await expect(page.getByRole('heading', { name: /Chào mừng,/ })).toBeVisible();
}

async function selectBooking(page: Page, dateIndex = 0) {
  await page.goto('/booking');
  await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
  await page.getByLabel('Bạn muốn trao đổi về điều gì? *').fill(description);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('radio', { name: /Cố vấn kiểm thử/ }).check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  const dates = page.getByRole('radio', { name: /^\d{2}\/\d{2}\/\d{4}$/ });
  await expect(dates).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Tuần sau', exact: true })).toHaveCount(0);
  const selectedDate = dates.nth(dateIndex);
  await selectedDate.check();
  const date = await selectedDate.inputValue();
  await page.getByRole('radio', { name: /08:00 – 08:30/ }).check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  return date;
}

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

async function fulfillLegacyJson(
  route: Route,
  fields: string[],
  response?: Awaited<ReturnType<Route['fetch']>>,
) {
  const current = response ?? (await route.fetch());
  const payload = (await current.json()) as Record<string, unknown>;
  for (const field of fields) delete payload[field];
  await route.fulfill({
    status: current.status(),
    contentType: 'application/json',
    body: JSON.stringify(payload),
  });
}

async function book(page: Page) {
  await selectBooking(page);
  await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
  await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
  const id = new URL(page.url()).searchParams.get('id');
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  return id!;
}

test.beforeEach(() => {
  harness('reset');
});

test('replays an unknown booking intent while context is unavailable', async ({ page }) => {
  await login(page);
  await selectBooking(page);
  const posted: { key: string | undefined; body: string | null }[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/appointments')
      posted.push({ key: request.headers()['idempotency-key'], body: request.postData() });
  });
  await page.route('**/api/v1/appointments', (route) => route.abort('failed'), { times: 1 });
  await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
  const retry = page.getByRole('button', { name: 'Thử lại cùng yêu cầu' });
  await expect(retry).toBeVisible();

  await page.getByRole('link', { name: 'Trang chủ', exact: true }).first().click();
  harness('settings-off');
  try {
    const unavailable = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/v1/booking-context' && response.status() === 503,
    );
    await page.getByRole('link', { name: 'Bắt đầu đặt lịch' }).click();
    await unavailable;
    await expect(retry).toBeVisible();
    await expect(page.getByText(/Dịch vụ tạm thời chưa sẵn sàng/)).toBeVisible();

    harness('settings-restore');
    await retry.click();
    await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
    expect(posted).toHaveLength(2);
    expect(posted[0].key).toBeTruthy();
    expect(posted[1]).toEqual(posted[0]);
  } finally {
    harness('settings-restore');
  }
});

for (const refreshedContext of ['same', 'changed'] as const) {
  test(`preserves the booking draft after a 422 context refresh (${refreshedContext})`, async ({
    page,
    context,
  }) => {
    await login(page);
    await selectBooking(page);
    const response = await context.request.get('/api/v1/booking-context');
    expect(response.status()).toBe(200);
    const bookingContext = (await response.json()) as Record<string, string>;
    const dateField = 'min_booking_date' in bookingContext ? 'min_booking_date' : 'minBookingDate';
    const timezoneField = 'timezone';
    let contextRefreshes = 0;
    await page.route('**/api/v1/appointments', async (route) => {
      if (route.request().method() === 'POST')
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'VALIDATION_ERROR' } }),
        });
      else await route.continue();
    });
    await page.route('**/api/v1/booking-context', async (route) => {
      contextRefreshes += 1;
      if (refreshedContext === 'same') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(bookingContext),
        });
        return;
      }
      const changed = {
        ...bookingContext,
        [timezoneField]: 'America/Los_Angeles',
        [dateField]: shiftDate(bookingContext[dateField], 1),
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(changed),
      });
    });
    const refreshed = page.waitForResponse(
      (item) => new URL(item.url()).pathname === '/api/v1/booking-context',
    );
    await page.getByRole('button', { name: /Xác nhận đặt lịch/ }).click();
    await refreshed;
    expect(contextRefreshes).toBe(1);

    if (refreshedContext === 'same') {
      await expect(page.getByText('BƯỚC 04')).toBeVisible();
      await page.getByRole('button', { name: '← Quay lại' }).click();
      await page.getByRole('button', { name: '← Quay lại' }).click();
      await page.getByRole('button', { name: '← Quay lại' }).click();
    } else {
      await expect(page.getByText('BƯỚC 03')).toBeVisible();
      await expect(page.locator('input[name="date"]:checked')).toHaveCount(0);
      await page.getByRole('button', { name: '← Quay lại' }).click();
      await page.getByRole('button', { name: '← Quay lại' }).click();
    }
    await expect(page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ })).toBeChecked();
    await expect(page.getByLabel('Bạn muốn trao đổi về điều gì? *')).toHaveValue(description);
  });
}

test('repeated availability failures retry slots only and keep the date-step draft', async ({
  page,
}) => {
  await login(page);
  let contextReads = 0;
  let unavailableSlots = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/booking-context') contextReads += 1;
  });
  await page.route('**/api/v1/availability**', async (route) => {
    unavailableSlots += 1;
    if (unavailableSlots <= 2)
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE' } }),
      });
    else await route.continue();
  });
  await page.goto('/booking');
  await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
  await page.getByLabel('Bạn muốn trao đổi về điều gì? *').fill(description);
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('radio', { name: /Cố vấn kiểm thử/ }).check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  const dates = page.getByRole('radio', { name: /^\d{2}\/\d{2}\/\d{4}$/ });
  await dates.first().check();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await expect(page.getByText(/Dịch vụ tạm thời chưa sẵn sàng/)).toBeVisible();
    await page.getByRole('button', { name: 'Thử lại' }).click();
  }
  await expect(page.getByRole('radio', { name: /08:00 – 08:30/ })).toBeVisible();
  expect(unavailableSlots).toBe(3);
  expect(contextReads).toBe(1);
  await expect(page.getByText('BƯỚC 03')).toBeVisible();
  await expect(dates.first()).toBeChecked();
  await page.getByRole('button', { name: '← Quay lại' }).click();
  await page.getByRole('button', { name: '← Quay lại' }).click();
  await expect(page.getByLabel('Bạn muốn trao đổi về điều gì? *')).toHaveValue(description);
});

test('blocks stale legacy availability through refresh failure before creating a booking', async ({
  page,
  context,
}) => {
  await login(page);
  const availabilityStarted = Promise.withResolvers<void>();
  const releaseAvailabilityFailure = Promise.withResolvers<void>();
  let availabilityReads = 0;
  const posted: { key: string | undefined; body: string | null }[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/appointments')
      posted.push({ key: request.headers()['idempotency-key'], body: request.postData() });
  });

  await page.route('**/api/v1/booking-context', (route) =>
    fulfillLegacyJson(route, ['service_weekdays', 'configuration_revision']),
  );
  await page.route('**/api/v1/availability**', async (route) => {
    availabilityReads += 1;
    const response = await route.fetch();
    if (availabilityReads === 2) {
      availabilityStarted.resolve();
      await releaseAvailabilityFailure.promise;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE' } }),
      });
      return;
    }
    await fulfillLegacyJson(route, ['configuration_revision'], response);
  });

  try {
    await page.goto('/booking');
    await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
    await page.getByLabel('Bạn muốn trao đổi về điều gì? *').fill(description);
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByRole('radio', { name: /Cố vấn kiểm thử/ }).check();
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    const dates = page.getByRole('radio', { name: /^\d{2}\/\d{2}\/\d{4}$/ });
    await expect(dates).toHaveCount(7);
    await dates.first().check();
    await page.getByRole('radio', { name: /08:00 – 08:30/ }).check();
    await expect(page.getByRole('button', { name: 'Tiếp tục' })).toBeEnabled();

    await page.getByRole('button', { name: 'Cập nhật cấu hình lịch' }).click();
    await availabilityStarted.promise;
    await expect(page.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
    await expect(page.getByText('BƯỚC 03')).toBeVisible();
    expect(posted).toHaveLength(0);

    releaseAvailabilityFailure.resolve();
    await expect(page.getByText(/Dịch vụ tạm thời chưa sẵn sàng/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tiếp tục' })).toBeDisabled();
    await page.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('radio', { name: /08:00 – 08:30/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tiếp tục' })).toBeEnabled();
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();

    const id = new URL(page.url()).searchParams.get('id');
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(posted).toHaveLength(1);
    expect(posted[0].key).toBeTruthy();
    expect(JSON.parse(posted[0].body!)).toMatchObject({
      purpose_id: expect.any(String),
      staff_id: expect.any(String),
      starts_at: expect.any(String),
      description,
    });
    const history = await context.request.get('/api/v1/appointments');
    expect(history.status()).toBe(200);
    expect((await history.json()).items.map((item: { id: string }) => item.id)).toEqual([id]);
    expect(JSON.parse(harness('inspect', '--id', id!))).toMatchObject({
      appointments: 1,
      APPOINTMENT_CREATED: 1,
      APPOINTMENT_CREATED_notifications: 2,
    });
  } finally {
    releaseAvailabilityFailure.resolve();
  }
});

test('session loss while the first committed receipt is pending preserves its original intent', async ({
  page,
  context,
}) => {
  await login(page);
  await selectBooking(page);
  const posted: { key: string | undefined; body: string | null }[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/appointments')
      posted.push({ key: request.headers()['idempotency-key'], body: request.postData() });
  });
  harness('arm-hold');
  try {
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    await expect
      .poll(() => existsSync(resolve(root, 'build/frontend-api/held-response')))
      .toBe(true);
    const history = await context.request.get('/api/v1/appointments');
    expect(history.status()).toBe(200);
    const committed = (await history.json()).items;
    expect(committed).toHaveLength(1);
    const id = committed[0].id as string;
    expect(JSON.parse(harness('inspect', '--id', id))).toMatchObject({
      appointments: 1,
      APPOINTMENT_CREATED: 1,
      APPOINTMENT_CREATED_notifications: 2,
    });
    harness('expire', '--user', 'student');
    // The first response is still pending; no earlier unknown outcome is required.
    await expect(page.getByText('Đang xác nhận…', { exact: true })).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fbooking/);
    harness('release-response');
    await expect(page.getByText(description, { exact: true })).toHaveCount(0);
    await page.getByLabel('Email', { exact: true }).fill('student@frontend.example.invalid');
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await expect(page).toHaveURL('/booking');
    await page.getByRole('button', { name: 'Thử lại cùng yêu cầu' }).click();
    await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('id')).toBe(id);
    expect(posted).toHaveLength(2);
    expect(posted[0].key).toBeTruthy();
    expect(posted[1]).toEqual(posted[0]);
    expect(JSON.parse(harness('inspect', '--id', id))).toMatchObject({
      appointments: 1,
      APPOINTMENT_CREATED: 1,
      APPOINTMENT_CREATED_notifications: 2,
    });
  } finally {
    harness('release-response');
  }
});

for (const remount of [false, true]) {
  test(`an authoritative conflict after an unknown POST unlocks another slot and a fresh intent (remount: ${remount})`, async ({
    page,
    context,
  }) => {
    await login(page);
    // The remount must inspect the booked calendar day even if the window advances.
    const selectedDate = await selectBooking(page, 1);
    const posted: { key: string | undefined; body: string | null }[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/appointments')
        posted.push({ key: request.headers()['idempotency-key'], body: request.postData() });
    });
    // Abort before the backend sees the first POST; retain its actual key/body.
    await page.route('**/api/v1/appointments', (route) => route.abort('failed'), { times: 1 });
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    const retry = page.getByRole('button', { name: 'Thử lại cùng yêu cầu' });
    await expect(retry).toBeVisible();
    expect(posted).toHaveLength(1);
    expect((await (await context.request.get('/api/v1/appointments')).json()).items).toEqual([]);
    const csrf = await context.request.get('/api/v1/auth/csrf');
    const independent = await context.request.post('/api/v1/appointments', {
      headers: {
        Origin: 'http://127.0.0.1:3101',
        'X-CSRF-Token': (await csrf.json()).csrf_token as string,
        'Idempotency-Key': 'independent-winner',
      },
      data: JSON.parse(posted[0].body!),
    });
    expect(independent.status()).toBe(201);
    const id = (await independent.json()).id as string;
    if (remount) {
      const documents: string[] = [];
      page.on('request', (request) => {
        if (request.resourceType() === 'document') documents.push(request.url());
      });
      await page.getByRole('link', { name: 'Trang chủ', exact: true }).first().click();
      await page.getByRole('link', { name: 'Bắt đầu đặt lịch' }).click();
      await expect(retry).toBeVisible();
      expect(documents).toEqual([]);
    }
    const rejection = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/v1/appointments' &&
        response.status() === 409,
    );
    await retry.click();
    expect((await (await rejection).json()).error.code).toBe('BOOKING_CONFLICT');
    if (remount) {
      await expect(
        page.getByRole('heading', { name: 'Chọn nhu cầu tư vấn', exact: true }),
      ).toBeVisible();
      await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
      await page.getByLabel('Bạn muốn trao đổi về điều gì? *').fill(description);
      await page.getByRole('button', { name: 'Tiếp tục' }).click();
      await page.getByRole('radio', { name: /Cố vấn kiểm thử/ }).check();
      await page.getByRole('button', { name: 'Quay lại' }).click();
      await expect(page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ })).toBeChecked();
      await page.getByRole('button', { name: 'Tiếp tục' }).click();
      const availability = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/api/v1/availability' && response.ok(),
      );
      await page.getByRole('button', { name: 'Tiếp tục' }).click();
      await page.locator(`input[type="radio"][value="${selectedDate}"]`).check();
      await availability;
    }
    const alternative = page.getByRole('radio', { name: /08:30 – 09:00/ });
    await expect(alternative).toBeVisible();
    await expect(alternative).not.toBeChecked();
    await expect(page.getByRole('radio', { name: /08:00 – 08:30/ })).toHaveCount(0);
    await expect(retry).toHaveCount(0);
    expect(posted[1]).toEqual(posted[0]);
    await alternative.check();
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
    const replacementId = new URL(page.url()).searchParams.get('id');
    expect(replacementId).not.toBe(id);
    expect(posted).toHaveLength(3);
    expect(posted[2].key).not.toBe(posted[0].key);
    expect(JSON.parse(posted[2].body!).starts_at).not.toBe(JSON.parse(posted[0].body!).starts_at);
    const finalHistory = (await (await context.request.get('/api/v1/appointments')).json()).items;
    expect(finalHistory).toHaveLength(2);
    for (const appointment of finalHistory)
      expect(JSON.parse(harness('inspect', '--id', appointment.id))).toMatchObject({
        appointments: 1,
        APPOINTMENT_CREATED: 1,
        APPOINTMENT_CREATED_notifications: 2,
      });
  });
}

for (const heldPath of ['/auth/csrf', '/auth/me']) {
  test(`an account switch while awaiting ${heldPath} never posts the previous student's booking`, async ({
    page,
    context,
  }) => {
    await login(page);
    await selectBooking(page);
    let release!: () => void;
    let intercepted!: () => void;
    const held = new Promise<void>((resolve) => {
      intercepted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Hold timing only. All responses still come from the real FastAPI/MySQL backend.
    await page.route(`**/api/v1${heldPath}`, async (route) => {
      intercepted();
      await gate;
      await route.continue();
    });
    const posts: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/appointments')
        posts.push(request.url());
    });
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    await held;
    const switched = await context.request.post('/api/v1/auth/login', {
      headers: { Origin: 'http://127.0.0.1:3101' },
      data: { email: 'other@frontend.example.invalid', password },
    });
    expect(switched.status()).toBe(200);
    release();
    await expect(page).toHaveURL(/\/login\?returnTo=/);
    expect(posts).toHaveLength(0);
    const otherHistory = await context.request.get('/api/v1/appointments');
    expect(otherHistory.status()).toBe(200);
    expect((await otherHistory.json()).items).toEqual([]);
    const restored = await context.request.post('/api/v1/auth/login', {
      headers: { Origin: 'http://127.0.0.1:3101' },
      data: { email: 'student@frontend.example.invalid', password },
    });
    expect(restored.status()).toBe(200);
    const originalHistory = await context.request.get('/api/v1/appointments');
    expect((await originalHistory.json()).items).toEqual([]);
  });
}

test('student profile has a sidebar route, survives reload and changes with the account', async ({
  page,
}) => {
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fprofile/);
  await login(page);
  const navigation = page.getByRole('navigation', { name: 'Điều hướng chính' });
  await openPortalNavigation(page);
  await navigation.getByRole('link', { name: 'Thông tin sinh viên' }).click();
  await expect(page).toHaveURL('/profile');
  await expect(page.getByRole('heading', { name: 'Thông tin sinh viên', level: 1 })).toBeVisible();
  await openPortalNavigation(page);
  await expect(navigation.getByRole('link', { name: 'Thông tin sinh viên' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByText('TEST-STUDENT', { exact: true }).first()).toBeVisible();
  const legacyProfile = page.getByRole('region', { name: 'Thông tin cá nhân và học tập' });
  const verifiedProfile = page.getByRole('region', { name: 'Phân công khoa và chuyên môn' });
  for (const profile of [legacyProfile, verifiedProfile]) {
    await expect(profile.getByText('Khoa kiểm thử', { exact: true })).toBeVisible();
    await expect(profile.getByText('Ngành kiểm thử', { exact: true })).toBeVisible();
  }
  await expect(page.getByText('Không cung cấp', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('TEST-STUDENT', { exact: true }).first()).toBeVisible();
  const response = await page.request.get('/api/v1/students/me');
  expect(response.headers()['cache-control']).toBe('private, no-store');
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await login(page, 'other');
  await openPortalNavigation(page);
  await page
    .getByRole('navigation', { name: 'Điều hướng chính' })
    .getByRole('link', { name: 'Thông tin sinh viên' })
    .click();
  await expect(page.getByText('TEST-OTHER', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('TEST-STUDENT', { exact: true })).toHaveCount(0);
});

test('real login → booking → reload → history/detail → cancel → reload persists in MySQL', async ({
  page,
  context,
}, testInfo) => {
  await page.goto('/appointments');
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await login(page);
  expect((await context.cookies()).find((cookie) => cookie.name === 'prl_session')?.httpOnly).toBe(
    true,
  );
  const id = await book(page);
  await expect(page.getByText('Sắp diễn ra', { exact: true })).toBeVisible();
  await expect(page.getByText('08:00 – 08:30', { exact: true })).toBeVisible();
  await expect(page.getByText('DEMO', { exact: true })).toHaveCount(0);
  const screenshot = testInfo.outputPath('real-result.png');
  await page.screenshot({
    path: screenshot,
    fullPage: true,
    mask: [page.getByText(description, { exact: true })],
  });
  await testInfo.attach('real-result-redacted', { path: screenshot, contentType: 'image/png' });
  await page.reload();
  await expect(page.getByText('Sắp diễn ra', { exact: true })).toBeVisible();
  await page.goto('/appointments');
  await page.getByRole('link', { name: /Xem chi tiết/ }).click();
  await expect(page).toHaveURL(new RegExp(`/appointments/${id}$`));
  await page.getByRole('button', { name: 'Hủy lịch hẹn', exact: true }).click();
  await page.getByLabel('Lý do hủy (không bắt buộc)').fill('Fictional test cancellation');
  await page.getByRole('button', { name: 'Xác nhận hủy lịch', exact: true }).click();
  await expect(page.getByText('Đã hủy', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Đã hủy', { exact: true })).toBeVisible();
  const csrf = await context.request.get('/api/v1/auth/csrf');
  const token = (await csrf.json()).csrf_token as string;
  const repeated = await context.request.post(`/api/v1/appointments/${id}/cancel`, {
    headers: { Origin: 'http://127.0.0.1:3101', 'X-CSRF-Token': token },
    data: {},
  });
  expect(repeated.status()).toBe(200);
  const counts = JSON.parse(harness('inspect', '--id', id));
  expect(counts).toEqual({
    appointments: 1,
    APPOINTMENT_CREATED: 1,
    APPOINTMENT_CANCELLED: 1,
    APPOINTMENT_CREATED_notifications: 2,
    APPOINTMENT_CANCELLED_notifications: 2,
  });
});

test('a lost committed response survives route remount and retries exactly once', async ({
  page,
}) => {
  await login(page);
  await selectBooking(page);
  harness('arm-loss');
  await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
  await expect(page.getByRole('button', { name: 'Thử lại cùng yêu cầu' })).toBeVisible();
  // Client navigation preserves the UI-session intent; no page reload or new POST.
  await page.getByRole('link', { name: 'Trang chủ', exact: true }).first().click();
  await page.getByRole('link', { name: 'Bắt đầu đặt lịch' }).click();
  await page.getByRole('button', { name: 'Thử lại cùng yêu cầu' }).click();
  await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
  const id = new URL(page.url()).searchParams.get('id')!;
  expect(JSON.parse(harness('inspect', '--id', id))).toMatchObject({
    appointments: 1,
    APPOINTMENT_CREATED: 1,
    APPOINTMENT_CREATED_notifications: 2,
  });
  await page.goto('/appointments');
  await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toHaveCount(1);
});

test('two independent students cannot read or cancel each other’s appointments', async ({
  page,
  browser,
}) => {
  await login(page);
  const id = await book(page);
  const second = await browser.newContext({
    baseURL: 'http://127.0.0.1:3101',
    timezoneId: 'America/Los_Angeles',
  });
  try {
    const other = await second.newPage();
    await login(other, 'other');
    await other.goto(`/appointments/${id}`);
    await expect(other.getByRole('heading', { name: 'Không tìm thấy lịch hẹn.' })).toBeVisible();
    const csrf = await second.request.get('/api/v1/auth/csrf');
    const token = (await csrf.json()).csrf_token as string;
    const response = await second.request.post(`/api/v1/appointments/${id}/cancel`, {
      headers: { Origin: 'http://127.0.0.1:3101', 'X-CSRF-Token': token },
      data: {},
    });
    expect(response.status()).toBe(404);
    expect(JSON.parse(harness('inspect', '--id', id)).APPOINTMENT_CANCELLED).toBe(0);
  } finally {
    await second.close();
  }
});

test('expiry and logout clear private history before another account signs in', async ({
  page,
}) => {
  await login(page);
  const id = await book(page);
  harness('expire');
  await page.reload();
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await login(page, 'other');
  await page.goto('/appointments');
  await expect(page.getByRole('heading', { name: 'Chưa có lịch hẹn phù hợp.' })).toBeVisible();
  await expect(page.getByText(id, { exact: true })).toHaveCount(0);
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Đăng nhập', exact: true })).toBeVisible();
});

for (const role of ['admin']) {
  test(`unsupported ${role} never receives student controls`, async ({ page }) => {
    await login(page, role);
    await expect(page.getByRole('heading', { name: 'Quản lý tài khoản' })).toBeVisible();
    await page.goto('/home');
    await expect(page.getByRole('heading', { name: 'Tài khoản chưa được hỗ trợ' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xác nhận đặt lịch' })).toHaveCount(0);
  });
}

test('appointment status filter supports touch targets and keyboard selection at narrow widths', async ({
  page,
}) => {
  harness('history');
  await login(page);
  await page.goto('/appointments');
  const filter = page.getByRole('combobox', { name: 'Trạng thái lịch hẹn' });
  for (const viewport of [
    { width: 320, height: 760 },
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    const box = await filter.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.locator('label[for="appointment-status"]').click();
    await expect(filter).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(filter).toBeFocused();
    expect(
      await filter.evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          element.matches(':focus-visible') &&
          style.outlineStyle !== 'none' &&
          parseFloat(style.outlineWidth) > 0
        );
      }),
    ).toBe(true);
    await filter.press('ArrowDown');
    await expect(filter).toHaveValue('UPCOMING');
    await expect(page.getByRole('heading', { name: 'Chưa có lịch hẹn phù hợp.' })).toBeVisible();
    await filter.selectOption('');
    await expect(page.getByText('Trang 1 · 24 kết quả')).toBeVisible();
  }
});

test('real pagination, all-state filters, empty result and deep links', async ({ page }) => {
  harness('history');
  await login(page);
  await page.goto('/appointments');
  await expect(page.getByText('Trang 1 · 24 kết quả')).toBeVisible();
  await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toHaveCount(20);
  await page.getByRole('button', { name: 'Trang sau' }).click();
  await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toHaveCount(4);
  await page.getByLabel('Trạng thái lịch hẹn').selectOption('UPCOMING');
  await expect(page.getByText('Trang 1 · 0 kết quả')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Chưa có lịch hẹn phù hợp.' })).toBeVisible();
  await page.getByLabel('Trạng thái lịch hẹn').selectOption('CANCELLED');
  await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toHaveCount(20);
  await page
    .getByRole('link', { name: /Xem chi tiết/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/appointments\/[a-f0-9-]{36}$/);
  await page.reload();
  await expect(page.getByText('Đã hủy', { exact: true })).toBeVisible();
  await page.goto('/booking/result');
  await expect(page.getByRole('heading', { name: 'Bạn chưa có kết quả đặt lịch.' })).toBeVisible();
});

test.describe('saved appointment timezone fallback', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('timestamps remain available in UTC and recover the service timezone', async ({ page }) => {
    const { id } = JSON.parse(harness('seed-timezone-appointment')) as { id: string };
    await login(page);
    let historyReads = 0;
    page.on('response', (response) => {
      if (new URL(response.url()).pathname === '/api/v1/appointments') historyReads += 1;
    });

    try {
      harness('settings-off');
      await page.goto('/appointments');
      await expect(page.getByRole('heading', { name: 'Lịch đã đặt' })).toBeVisible();
      await expect(page.getByText('Tư vấn học tập kiểm thử')).toBeVisible();
      await expect(
        page.getByText('Đang hiển thị giờ UTC vì chưa lấy được múi giờ dịch vụ.'),
      ).toBeVisible();
      await expect(page.getByText('18/10/2026')).toBeVisible();
      await expect(page.getByText('18:00 – 18:30 · 30 phút')).toBeVisible();
      expect(historyReads).toBe(1);

      harness('settings-restore');
      await page.getByRole('button', { name: 'Thử lại múi giờ' }).click();
      await expect(page.getByText('19/10/2026')).toBeVisible();
      await expect(page.getByText('01:00 – 01:30 · 30 phút')).toBeVisible();
      expect(historyReads).toBe(1);

      harness('settings-off');
      await page.getByRole('link', { name: new RegExp(`Xem chi tiết lịch ${id}`) }).click();
      await expect(page).toHaveURL(new RegExp(`/appointments/${id}$`));
      await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
      await expect(
        page.getByText('Đang hiển thị giờ UTC vì chưa lấy được múi giờ dịch vụ.'),
      ).toBeVisible();
      await expect(page.getByText('18/10/2026')).toBeVisible();
      await expect(page.getByText('18:00 – 18:30')).toBeVisible();

      harness('settings-restore');
      await page.getByRole('button', { name: 'Thử lại múi giờ' }).click();
      await expect(page.getByText('19/10/2026')).toBeVisible();
      await expect(page.getByText('01:00 – 01:30')).toBeVisible();
      expect(historyReads).toBe(1);
    } finally {
      harness('settings-restore');
    }
  });
});

for (const recovery of [
  'csrf-rejected',
  'same-student',
  'different-student',
  'same-student-new-session',
] as const) {
  test(`a lost committed receipt survives ${recovery} without a duplicate appointment`, async ({
    page,
    context,
  }) => {
    if (recovery === 'same-student-new-session') {
      // Keep A backgrounded throughout B's logout/login. Headless window
      // activation differs by OS; only the explicit focus below should verify A.
      await page.addInitScript(() => {
        window.addEventListener(
          'focus',
          (event) => {
            if (event.isTrusted && event.target === window) event.stopImmediatePropagation();
          },
          { capture: true },
        );
      });
    }
    await login(page);
    await selectBooking(page);
    const posted: { key: string | undefined; body: string | null }[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/appointments')
        posted.push({ key: request.headers()['idempotency-key'], body: request.postData() });
    });
    harness('arm-loss');
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    const retry = page.getByRole('button', { name: 'Thử lại cùng yêu cầu' });
    await expect(retry).toBeVisible();
    const committedHistory = await context.request.get('/api/v1/appointments');
    const committed = (await committedHistory.json()).items;
    expect(committed).toHaveLength(1);
    const id = committed[0].id as string;
    if (recovery === 'csrf-rejected') {
      // Corrupt one request header; let the real server return INVALID_CSRF.
      await page.route(
        '**/api/v1/appointments',
        async (route) => {
          await route.continue({
            headers: { ...route.request().headers(), 'x-csrf-token': 'invalid-test-token' },
          });
        },
        { times: 1 },
      );
      const rejection = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/v1/appointments' && response.status() === 403,
      );
      await retry.click();
      expect((await (await rejection).json()).error.code).toBe('INVALID_CSRF');
      await expect(retry).toBeVisible();
    } else if (recovery === 'same-student-new-session') {
      const originalSession = await (await context.request.get('/api/v1/auth/me')).json();
      let observed401 = 0;
      page.on('response', (response) => {
        if (response.status() === 401) observed401++;
      });
      const tab = await context.newPage();
      let releaseLogout!: () => void;
      const logoutGate = new Promise<void>((resolve) => {
        releaseLogout = resolve;
      });
      let logoutArrived!: () => void;
      const logoutStarted = new Promise<void>((resolve) => {
        logoutArrived = resolve;
      });
      try {
        await tab.goto('/login');
        await tab.route(
          '**/api/v1/auth/logout',
          async (route) => {
            logoutArrived();
            await logoutGate;
            await route.continue();
          },
          { times: 1 },
        );
        const loggedOut = tab.waitForResponse(
          (r) =>
            r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/auth/logout',
        );
        await confirmLogout(tab);
        await logoutStarted;
        // Clicking is not completion: reloading now would still see the old session.
        expect((await context.request.get('/api/v1/auth/me')).status()).toBe(200);
        releaseLogout();
        expect((await loggedOut).status()).toBe(204);
        await expect(tab.getByLabel('Email', { exact: true })).toBeVisible();
        await login(tab);
        expect(observed401).toBe(0);
        const verified = page.waitForResponse(
          (r) => new URL(r.url()).pathname === '/api/v1/auth/me',
        );
        await page.bringToFront();
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        const replacementSession = await (await verified).json();
        expect(
          replacementSession.id === originalSession.id && replacementSession.role === 'STUDENT',
        ).toBe(true);
        expect(replacementSession.session_generation !== originalSession.session_generation).toBe(
          true,
        );
        await expect(retry).toBeVisible();
        expect(observed401).toBe(0);
        expect(posted).toHaveLength(1);
      } finally {
        releaseLogout();
        await tab.close();
      }
    } else {
      harness('expire', '--user', 'student');
      await retry.click();
      await expect(page).toHaveURL(/\/login\?returnTo=%2Fbooking/);
      await expect(page.getByText(description, { exact: true })).toHaveCount(0);
      const account = recovery === 'same-student' ? 'student' : 'other';
      await page.getByLabel('Email', { exact: true }).fill(`${account}@frontend.example.invalid`);
      await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
      await expect(page).toHaveURL('/booking');
      if (recovery === 'different-student') {
        await expect(page.getByRole('heading', { name: 'Chọn nhu cầu tư vấn' })).toBeVisible();
        await expect(retry).toHaveCount(0);
        expect(posted).toHaveLength(1);
        const otherHistory = await context.request.get('/api/v1/appointments');
        expect((await otherHistory.json()).items).toEqual([]);
      }
    }
    if (recovery !== 'different-student') {
      await retry.click();
      await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
      expect(new URL(page.url()).searchParams.get('id')).toBe(id);
      expect(posted.length).toBe(recovery === 'csrf-rejected' ? 3 : 2);
      expect(posted[0].key).toBeTruthy();
      for (const replay of posted) expect(replay).toEqual(posted[0]);
    }
    expect(JSON.parse(harness('inspect', '--id', id))).toMatchObject({
      appointments: 1,
      APPOINTMENT_CREATED: 1,
      APPOINTMENT_CREATED_notifications: 2,
    });
  });
}
