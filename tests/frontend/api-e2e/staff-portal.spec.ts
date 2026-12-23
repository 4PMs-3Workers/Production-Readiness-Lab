import { confirmLogout } from '../logout';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../..');
const python = process.env.FRONTEND_E2E_PYTHON ?? 'python';
const password = process.env.FRONTEND_E2E_PASSWORD ?? 'Fictional-e2e-password!42';
const harness = (action: string, ...args: string[]) =>
  execFileSync(python, ['tools/scripts/frontend_e2e_backend.py', action, ...args], {
    cwd: root,
    env: { ...process.env, PYTHONPATH: 'src/backend' },
    encoding: 'utf8',
  });

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

async function login(page: Page, account = 'staff') {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(`${account}@frontend.example.invalid`);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('/staff/appointments');
  await expect(page.getByRole('heading', { name: 'Lịch được giao' })).toBeVisible();
}

async function screenshot(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`staff-${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(`staff-${name}`, { path, contentType: 'image/png' });
}

async function studentAvailability(page: Page, purposeId: string, staffId: string, date: string) {
  const response = await page.request.get('/api/v1/availability', {
    params: { purpose_id: purposeId, staff_id: staffId, date },
  });
  expect(response.status()).toBe(200);
  return (await response.json()) as { slots: { starts_at: string }[] };
}

test.beforeEach(() => {
  harness('reset');
});

test('staff can cancel an assigned appointment and record a past appointment outcome', async ({
  page,
}, testInfo) => {
  const seeded = JSON.parse(harness('seed-staff-appointments')) as {
    cancelId: string;
    outcomeId: string;
  };
  await login(page);
  await expect(page).toHaveURL('/staff/appointments');
  await expect(page.getByRole('heading', { name: 'Lịch được giao' })).toBeVisible();
  await expect(page.getByText(seeded.cancelId, { exact: true })).toBeVisible();
  await expect(page.getByText(seeded.outcomeId, { exact: true })).toBeVisible();
  await screenshot(page, testInfo, 'appointments-list');
  await page
    .getByRole('link', { name: new RegExp(`Xem chi tiết lịch ${seeded.cancelId}`) })
    .click();
  await expect(page).toHaveURL(`/staff/appointments/${seeded.cancelId}`);
  await expect(
    page.getByRole('heading', { name: 'Tư vấn học tập kiểm thử', level: 1 }),
  ).toBeVisible();
  await screenshot(page, testInfo, 'appointment-detail');
  await page.getByRole('button', { name: 'Hủy lịch', exact: true }).click();
  await page.getByLabel('Lý do hủy (không bắt buộc)').fill('Lý do giả lập');
  await page.getByRole('button', { name: 'Xác nhận hủy', exact: true }).click();
  await expect(page.getByText('Đã hủy lịch', { exact: true })).toBeVisible();
  await expect(page.getByText('Đã hủy', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Đã hủy', { exact: true })).toBeVisible();

  await page.goto(`/staff/appointments/${seeded.outcomeId}`);
  await page.getByRole('button', { name: 'Đánh dấu hoàn thành', exact: true }).click();
  await page.getByRole('button', { name: 'Xác nhận hoàn thành', exact: true }).click();
  await expect(page.getByText('Đã cập nhật kết quả', { exact: true })).toBeVisible();
  await expect(page.getByText('Đã hoàn thành', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Đã hoàn thành', { exact: true })).toBeVisible();
});

test('staff cannot read another staff member appointment and unsupported roles see no staff data', async ({
  page,
}) => {
  const seeded = JSON.parse(harness('seed-staff-appointments')) as { cancelId: string };
  await login(page, 'otherstaff');
  await page.goto(`/staff/appointments/${seeded.cancelId}`);
  await expect(page.getByText(/Không tìm thấy dữ liệu/)).toBeVisible();
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);

  for (const [index, account] of ['student', 'admin'].entries()) {
    if (index > 0) {
      await confirmLogout(page);
      await expect(page).toHaveURL(/\/login/);
    }
    await page.getByLabel('Email', { exact: true }).fill(`${account}@frontend.example.invalid`);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await expect(page).toHaveURL(account === 'admin' ? '/admin/accounts' : '/home');
    await expect(
      page.getByRole('heading', {
        name: account === 'admin' ? 'Quản lý tài khoản' : /Chào mừng/,
      }),
    ).toBeVisible();
    await page.goto('/staff/appointments');
    await expect(page.getByRole('heading', { name: 'Tài khoản chưa được hỗ trợ' })).toBeVisible();
    await expect(page.getByText(seeded.cancelId, { exact: true })).toHaveCount(0);
  }
});

test('an expired staff session hides private detail and a new account cannot reuse it', async ({
  page,
}) => {
  const seeded = JSON.parse(harness('seed-staff-appointments')) as { cancelId: string };
  await login(page);
  await page.goto(`/staff/appointments/${seeded.cancelId}`);
  await expect(page.getByRole('heading', { name: 'Tư vấn học tập kiểm thử' })).toBeVisible();
  harness('expire', '--user', 'staff');
  await page.reload();
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await expect(page.getByRole('heading', { name: 'Tư vấn học tập kiểm thử' })).toHaveCount(0);

  await page.getByLabel('Email', { exact: true }).fill('otherstaff@frontend.example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL(`/staff/appointments/${seeded.cancelId}`);
  await expect(page.getByText(/Không tìm thấy dữ liệu/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tư vấn học tập kiểm thử' })).toHaveCount(0);
});

test('purpose preferences are saved and unavailability uses business time and exact replay', async ({
  page,
}, testInfo) => {
  const seeded = JSON.parse(harness('seed-staff-appointments')) as {
    cancelId: string;
    futureDate: string;
    nextDate: string;
  };
  await login(page);
  await page.goto('/staff/preferences');
  const accepting = page.getByRole('switch', { name: 'Ngừng nhận Tư vấn học tập kiểm thử' });
  await expect(accepting).toBeChecked();
  await screenshot(page, testInfo, 'preferences');
  await accepting.click();
  await expect(
    page.getByRole('switch', { name: 'Bật nhận Tư vấn học tập kiểm thử' }),
  ).toHaveAttribute('aria-checked', 'false');
  await page.reload();
  await expect(
    page.getByRole('switch', { name: 'Bật nhận Tư vấn học tập kiểm thử' }),
  ).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText(/không hủy hoặc thay đổi các lịch hẹn hiện có/)).toBeVisible();

  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('Email', { exact: true }).fill('student@frontend.example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('/home');
  await expect(page.getByRole('heading', { name: /Chào mừng/ })).toBeVisible();
  await page.goto('/booking');
  await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
  await page.getByLabel('Bạn muốn trao đổi về điều gì? *').fill('Nội dung giả lập.');
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await expect(
    page.getByText(
      'Chưa có nhân viên được phân công phù hợp với khoa, chuyên môn và nhu cầu của bạn. Hãy liên hệ quản trị viên hoặc chọn nhu cầu khác.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);

  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await login(page);

  await page.goto('/staff/unavailability');
  await expect(page.getByRole('heading', { name: 'Thời gian không nhận lịch' })).toBeVisible();
  await screenshot(page, testInfo, 'unavailability');
  await page.getByLabel('Bắt đầu').fill(`${seeded.futureDate}T09:30`);
  await page.getByLabel('Kết thúc').fill(`${seeded.futureDate}T10:30`);
  await page.getByRole('button', { name: 'Thêm khoảng thời gian', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'đang có lịch hẹn' })).toBeVisible();
  await expect(page.getByLabel('Bắt đầu')).toHaveValue(`${seeded.futureDate}T09:30`);
  expect(JSON.parse(harness('inspect-staff-portal', '--id', seeded.cancelId))).toMatchObject({
    appointmentStatus: 'UPCOMING',
    unavailability: 0,
    STAFF_UNAVAILABILITY_CREATED: 0,
  });

  await page.getByLabel('Bắt đầu').fill(`${seeded.nextDate}T23:00`);
  await page.getByLabel('Kết thúc').fill(`${shiftDate(seeded.nextDate, 1)}T02:00`);
  harness('arm-loss');
  await page.getByRole('button', { name: 'Thêm khoảng thời gian', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Thử lại khoảng này', exact: true })).toBeVisible();
  const committed = JSON.parse(harness('inspect-staff-portal', '--id', seeded.cancelId)) as {
    periodIds: string[];
    STAFF_UNAVAILABILITY_CREATED: number;
  };
  expect(committed.periodIds).toHaveLength(1);
  expect(committed.STAFF_UNAVAILABILITY_CREATED).toBe(1);
  await page.route(
    '**/api/v1/staff/me/unavailability',
    async (route) => {
      expect(route.request().method()).toBe('POST');
      await route.continue({
        headers: { ...route.request().headers(), 'x-csrf-token': 'invalid-test-token' },
      });
    },
    { times: 1 },
  );
  const csrfRejection = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/v1/staff/me/unavailability' &&
      response.status() === 403,
  );
  await page.getByRole('button', { name: 'Thử lại khoảng này', exact: true }).click();
  expect((await (await csrfRejection).json()).error.code).toBe('INVALID_CSRF');
  await expect(page.getByRole('alert').filter({ hasText: 'Phiên bảo vệ yêu cầu' })).toBeVisible();
  await expect(page.getByLabel('Bắt đầu')).toBeDisabled();
  await expect(page.getByLabel('Kết thúc')).toBeDisabled();
  await page.getByRole('button', { name: 'Thử lại khoảng này', exact: true }).click();
  await expect(page.getByText('Đã thêm khoảng thời gian không nhận lịch.')).toBeVisible();
  expect(JSON.parse(harness('inspect-staff-portal', '--id', seeded.cancelId))).toMatchObject({
    appointmentStatus: 'UPCOMING',
    unavailability: 1,
    periodIds: committed.periodIds,
    STAFF_UNAVAILABILITY_CREATED: 1,
  });
  await expect(page.getByRole('list', { name: 'Các khoảng không nhận lịch' })).toContainText(
    'Asia/Ho_Chi_Minh',
  );
  await page.reload();
  await expect(page.getByRole('list', { name: 'Các khoảng không nhận lịch' })).toContainText(
    'Asia/Ho_Chi_Minh',
  );
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await login(page, 'otherstaff');
  await page.goto('/staff/unavailability');
  await expect(page.getByText('Chưa có khoảng thời gian nào.')).toBeVisible();
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await login(page);
  await page.goto('/staff/unavailability');
  await page.getByRole('button', { name: 'Xóa khoảng thời gian' }).click();
  await expect(page.getByText('Đã xóa khoảng thời gian không nhận lịch.')).toBeVisible();
  expect(JSON.parse(harness('inspect-staff-portal', '--id', seeded.cancelId))).toMatchObject({
    appointmentStatus: 'UPCOMING',
    unavailability: 0,
    STAFF_UNAVAILABILITY_CREATED: 1,
    STAFF_UNAVAILABILITY_DELETED: 1,
  });
});

test('unavailability deletion returns to page 1 when the total drops from 21 to 20', async ({
  page,
}, testInfo) => {
  const seeded = JSON.parse(harness('seed-staff-appointments')) as { nextDate: string };
  await login(page);
  const csrf = await page.request.get('/api/v1/auth/csrf');
  expect(csrf.status()).toBe(200);
  const token = (await csrf.json()).csrf_token as string;
  for (let index = 0; index < 21; index += 1) {
    const date = shiftDate(seeded.nextDate, index + 2);
    const created = await page.request.post('/api/v1/staff/me/unavailability', {
      headers: { Origin: 'http://127.0.0.1:3101', 'X-CSRF-Token': token },
      data: { starts_at: `${date}T08:00:00+07:00`, ends_at: `${date}T09:00:00+07:00` },
    });
    expect(created.status()).toBe(201);
  }

  await page.goto('/staff/unavailability');
  await expect(page.getByText('Trang 1 · 21 kết quả', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Xóa khoảng thời gian' })).toHaveCount(20);
  await page.getByRole('button', { name: 'Trang sau', exact: true }).click();
  await expect(page.getByText('Trang 2 · 21 kết quả', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Xóa khoảng thời gian' }).click();

  await expect(page.getByText('Đã xóa khoảng thời gian không nhận lịch.')).toBeVisible();
  await expect(page.getByText('Trang 1 · 20 kết quả', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Xóa khoảng thời gian' })).toHaveCount(20);
  await expect(page.getByText('Chưa có khoảng thời gian nào.', { exact: true })).toHaveCount(0);
  await screenshot(page, testInfo, 'unavailability-page-recovery');
});

test('staff absence changes student slots and deletion restores them without changing existing appointments', async ({
  page,
}) => {
  const seeded = JSON.parse(harness('seed-staff-appointments')) as {
    cancelId: string;
    nextDate: string;
    staffId: string;
    purposeId: string;
  };
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('student@frontend.example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('/home');
  await expect(page.getByRole('heading', { name: /Chào mừng/ })).toBeVisible();

  const slotStart = new Date(`${seeded.nextDate}T08:00:00+07:00`).getTime();
  const availableBefore = await studentAvailability(
    page,
    seeded.purposeId,
    seeded.staffId,
    seeded.nextDate,
  );
  expect(availableBefore.slots.map((slot) => Date.parse(slot.starts_at))).toContain(slotStart);

  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await login(page);
  await page.goto('/staff/unavailability');
  await page.getByLabel('Bắt đầu').fill(`${seeded.nextDate}T08:00`);
  await page.getByLabel('Kết thúc').fill(`${seeded.nextDate}T09:00`);
  await page.getByRole('button', { name: 'Thêm khoảng thời gian', exact: true }).click();
  await expect(page.getByText('Đã thêm khoảng thời gian không nhận lịch.')).toBeVisible();
  expect(JSON.parse(harness('inspect-staff-portal', '--id', seeded.cancelId))).toMatchObject({
    appointmentStatus: 'UPCOMING',
    unavailability: 1,
    STAFF_UNAVAILABILITY_CREATED: 1,
  });

  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill('student@frontend.example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('/home');
  await expect(page.getByRole('heading', { name: /Chào mừng/ })).toBeVisible();
  const unavailable = await studentAvailability(
    page,
    seeded.purposeId,
    seeded.staffId,
    seeded.nextDate,
  );
  expect(unavailable.slots.map((slot) => Date.parse(slot.starts_at))).not.toContain(slotStart);

  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await login(page);
  await page.goto('/staff/unavailability');
  await page.getByRole('button', { name: 'Xóa khoảng thời gian' }).click();
  await expect(page.getByText('Đã xóa khoảng thời gian không nhận lịch.')).toBeVisible();
  expect(JSON.parse(harness('inspect-staff-portal', '--id', seeded.cancelId))).toMatchObject({
    appointmentStatus: 'UPCOMING',
    unavailability: 0,
    STAFF_UNAVAILABILITY_CREATED: 1,
    STAFF_UNAVAILABILITY_DELETED: 1,
  });

  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill('student@frontend.example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).toHaveURL('/home');
  await expect(page.getByRole('heading', { name: /Chào mừng/ })).toBeVisible();
  const restored = await studentAvailability(
    page,
    seeded.purposeId,
    seeded.staffId,
    seeded.nextDate,
  );
  expect(restored.slots.map((slot) => Date.parse(slot.starts_at))).toContain(slotStart);
});
