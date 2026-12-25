import { confirmLogout } from '../logout';
import { expect, test, type Page } from '@playwright/test';
import { apiWrite, fixture, harness, login, secondAdmin } from './admin-configuration-helpers';
import type { StaffRoutingProfile } from '../../../src/frontend/services/routing-contracts';
import type { Choice, Slice } from '../../../src/frontend/services/support-contracts';

test.use({ actionTimeout: 6500 });
test.beforeEach(() => {
  harness('reset');
  harness('seed-admin');
});

async function revokeLastAdvisor(admin: Page, candidates: string, purpose: string) {
  // Read independently so the triaging ADMIN's signed cursor is never shared.
  const all = await admin.request.get(candidates, { params: { purpose_id: purpose, limit: 50 } });
  expect(all.status()).toBe(200);
  const { items }: Slice<Choice> = await all.json();
  expect(items.length).toBe(21);
  const path = '/admin/routing/staff/' + items[20].id;
  const profile = await admin.request.get('/api/v1' + path);
  expect(profile.status()).toBe(200);
  const { revision, memberships, scopes }: StaffRoutingProfile = await profile.json();
  expect(scopes.length).toBe(1);
  expect(scopes[0].purpose_id === purpose && scopes[0].is_active).toBe(true);
  const revoked = await apiWrite(admin, 'PUT', path, {
    expected_revision: revision,
    memberships: memberships.map(({ faculty_id, is_active }) => ({ faculty_id, is_active })),
    scopes: [],
  });
  expect(revoked.status()).toBe(200);
}

test('advisor cursor recovers when the last eligible advisor loses their scope', async ({
  page,
  context,
}, info) => {
  harness('seed-advisor-page');
  const mobile = info.project.name === 'api-mobile';
  if (mobile) await page.setViewportSize({ width: 320, height: 800 });
  await login(page, 'student');
  await page.goto('/support-requests');
  await page.locator('summary').filter({ hasText: 'Gửi đề nghị hỗ trợ' }).click();
  await page.getByLabel('Tiêu đề').fill('Hướng học chuyên ngành');
  await page.getByLabel('Mô tả ngắn').fill('Nội dung riêng của sinh viên');
  await page.getByRole('button', { name: 'Gửi đề nghị', exact: true }).click();
  await expect(page).toHaveURL(/support-requests\/[\da-f-]+$/);
  const path = '/admin' + new URL(page.url()).pathname;
  await confirmLogout(page);
  await expect(page).toHaveURL(/\/login/);
  await login(page);
  await page.goto(path);
  const detail = '/api/v1' + path;
  const candidates = detail + '/candidates';
  const { purpose } = fixture();
  const purposeSelect = page.getByRole('combobox', { name: 'Nhu cầu', exact: true });
  const advisor = page.getByRole('combobox', { name: 'Người tư vấn', exact: true });
  const picker = page.getByRole('heading', { name: 'Phân loại đề nghị' }).locator('..');
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith(detail + '/'))
      writes.push(new URL(request.url()).pathname.slice(detail.length));
  });
  async function readPage(cursor: string | null) {
    const response = await page.waitForResponse((r) => new URL(r.url()).pathname === candidates);
    expect(response.status()).toBe(200);
    const params = new URL(response.url()).searchParams;
    expect(params.get('purpose_id') === purpose && params.get('cursor') === cursor).toBe(true);
    return (await response.json()) as Slice<Choice>;
  }
  const [first] = await Promise.all([readPage(null), purposeSelect.selectOption(purpose)]);
  expect(first.items.length).toBe(20);
  expect(Boolean(first.next_cursor)).toBe(true);
  await advisor.selectOption(first.items[0].id);
  const second = await secondAdmin(page, context);
  try {
    await revokeLastAdvisor(second.tab, candidates, purpose);
  } finally {
    await second.browser.close();
  }
  const next = page.getByRole('button', { name: 'Xem thêm người tư vấn' });
  await advisor.focus();
  await page.keyboard.press('Tab');
  await expect(next).toBeFocused();
  const [continuation] = await Promise.all([
    readPage(first.next_cursor),
    page.keyboard.press('Enter'),
  ]);
  expect(continuation.items.length).toBe(0);
  expect(continuation.next_cursor).toBeNull();
  await expect(picker.getByRole('status')).toContainText('người tư vấn');
  await picker.screenshot({ path: info.outputPath('empty-continuation.png') });
  const back = page.getByRole('button', { name: 'Về đầu danh sách' });
  await expect(back).toBeVisible();
  await expect(picker.getByRole('status')).toContainText('trang này');
  await expect(advisor).toHaveCount(0);
  await expect(picker.getByRole('button', { name: 'Lưu phân loại' })).toHaveCount(0);
  if (mobile) {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await back.scrollIntoViewIfNeeded();
      await expect(back).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  } else {
    await page.keyboard.press('Tab');
    await expect(back).toBeFocused();
  }
  const [current] = await Promise.all([
    readPage(null),
    mobile ? back.tap() : page.keyboard.press('Enter'),
  ]);
  expect(current.items.length).toBe(20);
  expect(current.items.every((item, index) => item.id === first.items[index].id)).toBe(true);
  expect(current.next_cursor).toBeNull();
  await expect(purposeSelect).toHaveValue(purpose);
  await expect(advisor).toHaveValue('');
  await expect(back).toHaveCount(0);
  if (!mobile) {
    await page.keyboard.press('Tab');
    await expect(advisor).toBeFocused();
  }
  await picker.screenshot({ path: info.outputPath('first-page.png') });
  expect(writes).toEqual([]);
  const chosen = current.items[1];
  await advisor.selectOption(chosen.id);
  await page.getByLabel('Lý do và hướng dẫn').fill('Chọn giờ phù hợp');
  await page.getByRole('button', { name: 'Lưu phân loại' }).click();
  await expect(page.locator('article > strong')).toHaveText('Đã phân loại');
  expect(writes).toEqual(['/classify']);
  const saved = await page.request.get(detail);
  expect(saved.status()).toBe(200);
  const row = await saved.json();
  expect(row.state === 'CLASSIFIED' && row.version === 2).toBe(true);
  expect(row.staff_id === chosen.id && row.purpose_id === purpose).toBe(true);
});
