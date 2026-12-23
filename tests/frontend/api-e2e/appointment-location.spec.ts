import { expect, test, type Page } from '@playwright/test';
import { apiWrite, harness, login } from './admin-configuration-helpers';

interface Fixture {
  id: string;
  nextDate: string;
  location: string;
}
interface State {
  appointmentStatus: string;
  startsAt: string;
  endsAt: string;
  location: string;
  durationMinutes: number;
  proposalVersion: number;
  proposals: { status: string; location: string }[];
  audits: Record<string, number>;
  notifications: Record<string, number>;
}
const inspect = (id: string) => JSON.parse(harness('inspect-proposals', '--id', id)) as State;
const event = 'APPOINTMENT_LOCATION_UPDATED';
async function openRoom(page: Page, room: string) {
  await page.getByRole('button', { name: /^(Cập nhật phòng|Kiểm tra lại phòng)$/ }).click();
  await page.getByLabel('Phòng tư vấn', { exact: true }).fill(room);
}
async function saveRoom(page: Page, status = 200) {
  const response = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().endsWith('/location'),
  );
  await page.getByRole('button', { name: 'Lưu phòng và thông báo', exact: true }).click();
  expect((await response).status()).toBe(status);
}
test.beforeEach(() => harness('reset'));

test('legacy demo room placeholders show as unassigned and the lecturer can replace them', async ({
  page,
}) => {
  const fixture = JSON.parse(harness('seed-proposal-appointment')) as Fixture;
  await login(page, 'staff');
  const response = await apiWrite(page, 'PUT', `/staff/me/appointments/${fixture.id}/location`, {
    location: 'Phòng tư vấn mô phỏng',
    expected_location: fixture.location,
    expected_proposal_version: 0,
  });
  expect(response.status()).toBe(200);
  await page.goto('/staff/appointments');
  await expect(page.getByText('Phòng tư vấn mô phỏng', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Chưa cập nhật phòng', { exact: true })).toBeVisible();
  await page.goto(`/staff/appointments/${fixture.id}`);
  await expect(page.getByText('Phòng tư vấn mô phỏng', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cập nhật phòng', exact: true }).click();
  await expect(page.getByLabel('Phòng tư vấn', { exact: true })).toHaveValue('');
  await page.getByLabel('Phòng tư vấn', { exact: true }).fill('Phòng B205');
  await saveRoom(page);
  await expect(page.getByText('Đã lưu phòng và thông báo cho sinh viên.')).toBeVisible();
  await expect(page.getByText('Phòng B205', { exact: true })).toBeVisible();
  expect(inspect(fixture.id)).toMatchObject({
    location: 'Phòng B205',
    appointmentStatus: 'UPCOMING',
    proposals: [],
  });
});

test('lecturer saves a room and student receives a notice without reconfirming the schedule', async ({
  page,
  browser,
}) => {
  const fixture = JSON.parse(harness('seed-proposal-appointment')) as Fixture;
  const before = inspect(fixture.id);
  await login(page, 'staff');
  await page.goto(`/staff/appointments/${fixture.id}`);
  await openRoom(page, 'Phòng B204');
  await saveRoom(page);
  await expect(page.getByText('Đã lưu phòng và thông báo cho sinh viên.')).toBeVisible();
  const saved = inspect(fixture.id);
  expect(saved).toMatchObject({
    startsAt: before.startsAt,
    endsAt: before.endsAt,
    durationMinutes: before.durationMinutes,
    appointmentStatus: 'UPCOMING',
    location: 'Phòng B204',
    proposals: [],
  });
  expect(saved.audits[event]).toBe(1);
  expect(saved.notifications[event]).toBe(1);
  await openRoom(page, 'Phòng B204');
  await saveRoom(page);
  await expect(page.getByText('Phòng tư vấn không thay đổi.')).toBeVisible();
  expect(inspect(fixture.id)).toEqual(saved);
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: page.viewportSize(),
  });
  try {
    const student = await context.newPage();
    await login(student, 'student');
    await student.goto(`/appointments/${fixture.id}`);
    await expect(student.getByText('Phòng B204', { exact: true })).toBeVisible();
    await expect(
      student.getByRole('button', { name: 'Chấp nhận đề xuất', exact: true }),
    ).toHaveCount(0);
    await student.goto('/notifications');
    await expect(student.getByText('Phòng tư vấn đã được cập nhật', { exact: true })).toBeVisible();
    await expect(student.getByText(/Phòng B204/)).toBeVisible();
    expect(await student.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await context.close();
  }
});

test('a committed room update with a lost response requires readback and never duplicates its notice', async ({
  page,
}) => {
  const fixture = JSON.parse(harness('seed-proposal-appointment')) as Fixture;
  await login(page, 'staff');
  await page.goto(`/staff/appointments/${fixture.id}`);
  await openRoom(page, 'Phòng C305');
  harness('arm-loss');
  await saveRoom(page);
  await expect(page.getByRole('button', { name: 'Kiểm tra lại phòng', exact: true })).toBeVisible();
  const committed = inspect(fixture.id);
  expect(committed.location).toBe('Phòng C305');
  await page.getByRole('button', { name: 'Kiểm tra lại phòng', exact: true }).click();
  await expect(page.getByLabel('Phòng tư vấn', { exact: true })).toHaveValue('Phòng C305');
  await saveRoom(page);
  await expect(page.getByText('Phòng tư vấn không thay đổi.')).toBeVisible();
  expect(inspect(fixture.id)).toEqual(committed);
  expect(committed.audits[event]).toBe(1);
  expect(committed.notifications[event]).toBe(1);
});

test('accepting a pending time change keeps the room most recently saved by the lecturer', async ({
  page,
  browser,
}) => {
  const fixture = JSON.parse(harness('seed-proposal-appointment')) as Fixture;
  await login(page, 'staff');
  await page.goto(`/staff/appointments/${fixture.id}`);
  await page.getByRole('button', { name: 'Đề xuất đổi lịch', exact: true }).click();
  await expect(page.getByLabel('Địa điểm đề xuất', { exact: true })).toHaveCount(0);
  await page.getByLabel('Ngày đề xuất', { exact: true }).fill(fixture.nextDate);
  await page.getByLabel('Giờ đề xuất', { exact: true }).fill('11:00');
  await page.getByRole('button', { name: 'Xem lại đề xuất', exact: true }).click();
  await page.getByRole('button', { name: 'Xác nhận gửi đề xuất', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Xác nhận gửi đề xuất', exact: true })).toHaveCount(
    0,
  );
  await openRoom(page, 'Phòng D406');
  await saveRoom(page);
  await expect(page.getByText('Đã lưu phòng và thông báo cho sinh viên.')).toBeVisible();
  const pending = inspect(fixture.id);
  expect(pending.appointmentStatus).toBe('CHANGE_PENDING');
  expect(pending.proposals).toHaveLength(1);
  const context = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    viewport: page.viewportSize(),
  });
  try {
    const student = await context.newPage();
    await login(student, 'student');
    await student.goto(`/appointments/${fixture.id}`);
    await student.getByRole('button', { name: 'Chấp nhận đề xuất', exact: true }).click();
    const confirmation = student.getByRole('dialog');
    await expect(confirmation.getByText('Phòng D406', { exact: true })).toBeVisible();
    await student.getByRole('button', { name: 'Xác nhận chấp nhận', exact: true }).click();
    await expect(
      student.getByRole('button', { name: 'Xác nhận chấp nhận', exact: true }),
    ).toHaveCount(0);
    const accepted = inspect(fixture.id);
    expect(accepted).toMatchObject({
      location: 'Phòng D406',
      appointmentStatus: 'UPCOMING',
      proposalVersion: 2,
    });
    expect(accepted.startsAt).not.toBe(pending.startsAt);
    expect(accepted.proposals[0].status).toBe('ACCEPTED');
    expect(accepted.notifications[event]).toBe(1);
  } finally {
    await context.close();
  }
});
