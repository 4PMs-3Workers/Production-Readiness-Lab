import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { apiWrite, futureFixtureDate, harness, login, root } from './admin-configuration-helpers';
import type { StaffRoutingProfile } from '../../../src/frontend/services/routing-contracts';

const fixture = () =>
  JSON.parse(readFileSync(resolve(root, 'build/frontend-api/fixture.json'), 'utf8')) as {
    student: string;
    staff: string;
    purpose: string;
    faculty: string;
    major: string;
    date: string;
  };
const inspect = (id: string) =>
  JSON.parse(harness('inspect-routing', '--id', id)) as {
    status: string;
    starts_at: string;
    snapshot: { scope_id: string; purpose_id: string; faculty_id: string; major_id: string };
    proposals: { id: string; status: string }[];
    audits: number;
    notifications: number;
  };
async function image(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`routing-${name}.png`);
  if (name.endsWith('-revoked')) {
    // Capture the complete error/original-slot/pending/history region. The shell
    // is covered separately by the desktop and compact navigation screenshots.
    await page
      .getByRole('region')
      .filter({ has: page.getByRole('heading', { name: 'Đề xuất đổi lịch', exact: true }) })
      .screenshot({ path, scale: 'css', animations: 'disabled' });
  } else {
    await page.screenshot({ path, fullPage: true, scale: 'css', animations: 'disabled' });
  }
  await info.attach(`routing-${name}`, { path, contentType: 'image/png' });
}
async function saved(page: Page) {
  await expect(
    page.getByText('Đã lưu. Các lịch hiện có được giữ nguyên.', { exact: true }),
  ).toBeVisible();
}
async function profile(page: Page) {
  const response = await page.request.get(`/api/v1/admin/routing/staff/${fixture().staff}`);
  expect(response.status()).toBe(200);
  return (await response.json()) as StaffRoutingProfile;
}
async function proposal(page: Page, id: string, time: string) {
  await page.goto(`/staff/appointments/${id}`);
  await page.getByRole('button', { name: /^(Đề xuất đổi lịch|Thay thế đề xuất)$/ }).click();
  await page.getByLabel('Ngày đề xuất', { exact: true }).fill(futureFixtureDate());
  await page.getByLabel('Giờ đề xuất', { exact: true }).fill(time);
  await page.getByRole('button', { name: 'Xem lại đề xuất', exact: true }).click();
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' && r.url().endsWith(`/appointments/${id}/change-proposals`),
  );
  await page.getByRole('button', { name: 'Xác nhận gửi đề xuất', exact: true }).click();
  expect((await response).status()).toBe(201);
  await expect(page.getByRole('button', { name: 'Xác nhận gửi đề xuất', exact: true })).toHaveCount(
    0,
  );
}
test.beforeEach(() => harness('reset'));

test('admin manages stable catalogs and multi-unit scopes with compact keyboard layouts', async ({
  page,
  context,
}, info) => {
  await login(page);
  await page.goto('/admin/routing');
  await page.getByRole('button', { name: 'Tạo khoa', exact: true }).click();
  const stableCode = page.getByLabel('Mã ổn định');
  await stableCode.fill('INVALID SPACE');
  expect(await stableCode.evaluate((input) => (input as HTMLInputElement).checkValidity())).toBe(
    false,
  );
  await stableCode.fill('BIZ-TEST');
  expect(await stableCode.evaluate((input) => (input as HTMLInputElement).checkValidity())).toBe(
    true,
  );
  await page.getByLabel('Tên hiển thị').fill('Khoa Kinh tế kiểm thử');
  await page.getByRole('button', { name: 'Lưu danh mục' }).click();
  await expect(page.getByRole('button', { name: 'Sửa Khoa Kinh tế kiểm thử' })).toBeVisible();
  await page.getByLabel('Loại danh mục').selectOption('majors');
  await page.getByRole('button', { name: 'Tạo ngành', exact: true }).click();
  await page.getByLabel('Mã ổn định').fill('BIZ_MAJOR');
  await page.getByLabel('Tên hiển thị').fill('Ngành Kinh tế kiểm thử');
  await page.getByLabel('Khoa chủ quản').selectOption({ label: 'Khoa Kinh tế kiểm thử' });
  await page.getByRole('button', { name: 'Lưu danh mục' }).click();
  await expect(page.getByRole('button', { name: 'Sửa Ngành Kinh tế kiểm thử' })).toBeVisible();
  await page.getByRole('button', { name: 'Phân công tài khoản', exact: true }).click();
  await page.getByRole('button', { name: 'Phân công Sinh viên kiểm thử A', exact: true }).click();
  await page.getByLabel('Khoa của sinh viên').selectOption({ label: 'Khoa Kinh tế kiểm thử' });
  await page.getByLabel('Ngành của sinh viên').selectOption({ label: 'Ngành Kinh tế kiểm thử' });
  await page.getByRole('button', { name: 'Lưu hồ sơ học vụ' }).click();
  await saved(page);
  await page.getByLabel('Vai trò phân công').selectOption('STAFF');
  await page.getByRole('button', { name: 'Phân công Cố vấn kiểm thử', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Khoa Kinh tế kiểm thử', exact: true }).check();
  await page.getByLabel('Khoa chuyên môn').selectOption({ label: 'Khoa Kinh tế kiểm thử' });
  await page
    .getByRole('combobox', { name: 'Ngành/chuyên môn', exact: true })
    .selectOption({ label: 'Ngành Kinh tế kiểm thử' });
  await page
    .getByLabel('Nhu cầu được phân công')
    .selectOption({ label: 'Tư vấn học tập kiểm thử' });
  await page.getByRole('button', { name: 'Thêm phạm vi', exact: true }).click();
  await page.getByRole('button', { name: 'Lưu phân công nhân viên', exact: true }).click();
  await saved(page);
  const stored = await profile(page);
  expect(stored.memberships.filter((m) => m.is_active)).toHaveLength(2);
  expect(stored.scopes.filter((s) => s.is_active)).toHaveLength(2);
  await expect(
    page.getByRole('button', { name: 'Lưu phân công nhân viên', exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole('checkbox', { name: 'Phạm vi hoạt động', exact: true })).toHaveCount(
    2,
  );
  const assignedScope = stored.scopes.find((s) => s.faculty_name === 'Khoa Kinh tế kiểm thử')!;
  await page.getByRole('checkbox', { name: 'Khoa Kinh tế kiểm thử', exact: true }).uncheck();
  const replacement = page.waitForRequest(
    (request) =>
      request.method() === 'PUT' &&
      request.url().endsWith(`/admin/routing/staff/${fixture().staff}`),
  );
  await page.getByRole('button', { name: 'Lưu phân công nhân viên', exact: true }).click();
  const activeBody = (await replacement).postDataJSON() as {
    memberships: { is_active: boolean }[];
    scopes: { is_active: boolean }[];
  };
  expect(activeBody.memberships).toHaveLength(1);
  expect(activeBody.scopes).toHaveLength(1);
  expect([...activeBody.memberships, ...activeBody.scopes].every((r) => r.is_active)).toBe(true);
  await saved(page);
  const withdrawn = await profile(page);
  expect(withdrawn.memberships).toHaveLength(2);
  expect(withdrawn.scopes).toHaveLength(2);
  expect(withdrawn.scopes.find((s) => s.id === assignedScope.id)?.is_active).toBe(false);
  // The inactive row stays visible and can be reactivated without a new scope ID.
  await expect(page.getByRole('checkbox', { name: 'Phạm vi hoạt động', exact: true })).toHaveCount(
    2,
  );
  await page.getByRole('checkbox', { name: 'Khoa Kinh tế kiểm thử', exact: true }).check();
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Ngành Kinh tế kiểm thử' })
    .getByRole('checkbox', { name: 'Phạm vi hoạt động', exact: true })
    .check();
  await page.getByRole('button', { name: 'Lưu phân công nhân viên', exact: true }).click();
  await saved(page);
  const reactivated = await profile(page);
  expect(reactivated.scopes).toHaveLength(2);
  expect(reactivated.scopes.find((s) => s.id === assignedScope.id)?.is_active).toBe(true);
  for (const width of [1280, 320, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const toggle = page.getByRole('button', { name: 'Mở menu điều hướng' });
    if (width < 760) {
      await toggle.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('navigation', { name: 'Điều hướng quản trị' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(toggle).toBeFocused();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await image(page, info, `admin-${width}`);
  }
  await context.clearCookies();
  const staff = await context.newPage();
  await login(staff, 'staff');
  await staff.goto('/staff/profile');
  const managed = staff.getByRole('region', { name: 'Thông tin tài khoản nhân viên' });
  await expect(managed.getByText(/Khoa Kinh tế kiểm thử/).first()).toBeVisible();
  await expect(managed.getByText('Khoa', { exact: true })).toBeVisible();
  await expect(managed).toContainText('Khoa kiểm thử');
  await expect(managed).not.toContainText(/Ngành|Đang phân công|Được phân công|tiếp nhận/);
  await expect(managed.locator('input,select,textarea')).toHaveCount(0);
  await image(staff, info, 'staff-profile');
});

for (const purpose of [
  { code: 'CAREER_INTERNSHIP', name: 'Nghề nghiệp và thực tập' },
  { code: 'THESIS_RESEARCH', name: 'Khóa luận và nghiên cứu' },
]) {
  test(`routing ${purpose.code} saves evidence and rejects revoked pending acceptance`, async ({
    page,
    browser,
  }, info) => {
    harness('manual-catalog');
    await login(page, 'student');
    await page.goto('/booking');
    await page.getByRole('radio', { name: new RegExp(purpose.name) }).check();
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    const staffChoice = page.getByRole('radio', { name: /Cố vấn kiểm thử/ }).first();
    await expect(staffChoice).toHaveAccessibleName(/Khoa kiểm thử.*Ngành kiểm thử/);
    await expect(page.getByText('staff@frontend.example.invalid', { exact: true })).toHaveCount(0);
    await image(page, info, `${purpose.code}-choices`);
    await staffChoice.check();
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page
      .getByRole('radio', { name: /^\d{2}\/\d{2}\/\d{4}$/ })
      .first()
      .check();
    await page
      .getByRole('radio', { name: /^08:00/ })
      .first()
      .check();
    await page.getByRole('button', { name: 'Tiếp tục' }).click();
    await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
    await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
    const id = new URL(page.url()).searchParams.get('id')!;
    const original = inspect(id);
    expect(original.snapshot).toMatchObject({
      faculty_id: fixture().faculty,
      major_id: fixture().major,
    });
    expect(original.audits).toBe(1);
    expect(original.notifications).toBe(2);
    const staffContext = await browser.newContext({
      baseURL: new URL(page.url()).origin,
      viewport: page.viewportSize(),
    });
    const adminContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const staff = await staffContext.newPage();
      await login(staff, 'staff');
      await proposal(staff, id, '11:00');
      await page.reload();
      await page.getByRole('button', { name: 'Chấp nhận đề xuất', exact: true }).click();
      const accepted = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/accept'),
      );
      await page.getByRole('button', { name: 'Xác nhận chấp nhận', exact: true }).click();
      expect((await accepted).status()).toBe(200);
      expect(inspect(id).proposals[0].status).toBe('ACCEPTED');
      await proposal(staff, id, '13:00');
      const admin = await adminContext.newPage();
      await login(admin);
      const current = await profile(admin);
      const revoked = await apiWrite(admin, 'PUT', `/admin/routing/staff/${fixture().staff}`, {
        expected_revision: current.revision,
        memberships: current.memberships.map((m) => ({
          faculty_id: m.faculty_id,
          is_active: m.is_active,
        })),
        scopes: current.scopes.map((s) => ({
          faculty_id: s.faculty_id,
          major_id: s.major_id,
          purpose_id: s.purpose_id,
          is_active: s.purpose_id === original.snapshot.purpose_id ? false : s.is_active,
        })),
      });
      expect(revoked.status()).toBe(200);
      const before = inspect(id);
      await page.reload();
      await page.getByRole('button', { name: 'Chấp nhận đề xuất', exact: true }).click();
      const denied = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/accept'),
      );
      await page.getByRole('button', { name: 'Xác nhận chấp nhận', exact: true }).click();
      expect((await denied).status()).toBe(409);
      await expect(page.getByText(/Phân công tư vấn đã thay đổi/).first()).toBeVisible();
      expect(inspect(id)).toEqual(before);
      expect(before.status).toBe('CHANGE_PENDING');
      expect(before.proposals.map((p) => p.status)).toEqual(['ACCEPTED', 'PENDING']);
      expect(before.snapshot).toEqual(original.snapshot);
      await image(page, info, `${purpose.code}-revoked`);
      const listing = await page.request.get(
        `/api/v1/staff?purpose_id=${original.snapshot.purpose_id}`,
      );
      expect(listing.status()).toBe(200);
      expect((await listing.json()).items).toEqual([]);
      const csrf = (await (await page.request.get('/api/v1/auth/csrf')).json()).csrf_token;
      const bypass = await page.request.post('/api/v1/appointments', {
        headers: {
          Origin: new URL(page.url()).origin,
          'X-CSRF-Token': csrf,
          'Idempotency-Key': 'revoked-direct',
        },
        data: {
          purpose_id: original.snapshot.purpose_id,
          staff_id: fixture().staff,
          starts_at: `${fixture().date}T15:00:00+07:00`,
        },
      });
      expect(bypass.status()).toBe(409);
      expect((await bypass.json()).error.code).toBe('STAFF_NOT_ELIGIBLE');
      expect(inspect(id)).toEqual(before);
    } finally {
      await Promise.all([staffContext.close(), adminContext.close()]);
    }
  });
}
