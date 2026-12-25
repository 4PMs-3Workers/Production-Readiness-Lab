const path = require('node:path');
const os = require('node:os');
const root = path.resolve(__dirname, '../../..');
const { chromium, expect } = require(path.join(root, 'node_modules/@playwright/test'));
const fs = require('node:fs');
const assert = require('node:assert/strict');
const phase = process.argv[2];
const mode = process.argv[3];
const baseURL = 'http://127.0.0.1:3101';
const out = path.join(root, 'docs/evidence/issue-133');
fs.mkdirSync(out, { recursive: true });
const extensionDir = path.join(os.tmpdir(), 'issue-133-zoom-extension');
fs.mkdirSync(extensionDir, { recursive: true });
fs.writeFileSync(
  path.join(extensionDir, 'manifest.json'),
  JSON.stringify({
    manifest_version: 3,
    name: 'Local verification zoom',
    version: '1.0',
    permissions: ['tabs'],
    background: { service_worker: 'worker.js' },
  }),
);
fs.writeFileSync(
  path.join(extensionDir, 'worker.js'),
  'chrome.runtime.onInstalled.addListener(() => {});',
);
const removed = [
  'Các cập nhật về lịch hẹn và đề xuất thay đổi của bạn.',
  'Quản lý tài khoản nội bộ và quyền truy cập.',
  'Chủ động sắp xếp cuộc hẹn và tìm sự hỗ trợ phù hợp.',
  'Một nơi để tìm sự hỗ trợ và chủ động sắp xếp cuộc hẹn của bạn.',
  'Chọn một cuộc hẹn, cùng tìm hướng đi phù hợp với bạn.',
  'Thông tin cá nhân và học tập gắn với tài khoản của bạn.',
  'Một cuộc hẹn hữu ích bắt đầu từ sự chuẩn bị.',
  'Ghi lại những điều bạn muốn hỏi để thời gian trao đổi cùng cố vấn trọn vẹn hơn.',
  'Chọn đúng nhu cầu cần hỗ trợ',
  'Kiểm tra ngày và giờ trước khi đặt',
];
async function login(page, role) {
  await page.goto(baseURL + '/login');
  await page.getByLabel('Email', { exact: true }).fill(`${role}@frontend.example.invalid`);
  await page.getByLabel('Mật khẩu', { exact: true }).fill('Fictional-e2e-password!42');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}
async function booking(page) {
  await page.goto(baseURL + '/booking');
  await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
  await page
    .getByLabel('Bạn muốn trao đổi về điều gì? *')
    .fill('Issue 133 presentation verification.');
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('radio', { name: /Cố vấn kiểm thử/ }).check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page
    .getByRole('radio', { name: /^\d{2}\/\d{2}\/\d{4}$/ })
    .first()
    .check();
  await page.getByRole('radio', { name: /08:00 – 08:30/ }).check();
  await page.getByRole('button', { name: 'Tiếp tục' }).click();
  await page.getByRole('button', { name: 'Xác nhận đặt lịch' }).click();
  await expect(page.getByRole('heading', { name: 'Chi tiết lịch hẹn' })).toBeVisible();
}
async function visit(page, route) {
  if (mode === 'api') return page.goto(baseURL + route);
  await page.goto(baseURL + '/login');
  await page.getByLabel('Email', { exact: true }).fill('student@example.test');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('demo-password');
  await page.getByRole('button', { name: 'Đăng nhập demo', exact: true }).click();
  await expect(page).toHaveURL(/\/home/);
  if (route !== '/home') {
    const toggle = page.getByRole('button', { name: 'Mở menu điều hướng', exact: true });
    if (await toggle.isVisible()) await toggle.click();
    await page.locator(`a[href="${route}"]`).first().click();
  }
}
async function layout(page) {
  const data = await page.evaluate(() => ({
    width: innerWidth,
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
    dangling: [...document.querySelectorAll('[aria-describedby],[aria-labelledby]')].flatMap((el) =>
      ['aria-describedby', 'aria-labelledby'].flatMap((attr) =>
        (el.getAttribute(attr) || '')
          .split(/\s+/)
          .filter((id) => id && !document.getElementById(id)),
      ),
    ),
    emptyHeadings: [...document.querySelectorAll('h1,h2,h3')].filter((el) => !el.textContent.trim())
      .length,
    heading: (() => {
      const h = document.querySelector('main h1');
      if (!h) return null;
      const r = h.getBoundingClientRect();
      return { left: r.left, right: r.right, height: r.height };
    })(),
  }));
  assert.equal(data.overflow, 0, JSON.stringify(data));
  assert.deepEqual(data.dangling, []);
  assert.equal(data.emptyHeadings, 0);
  assert.ok(data.heading && data.heading.left >= 0 && data.heading.right <= data.width + 1);
  return data;
}
(async () => {
  const browser = await chromium.launchPersistentContext(
    path.join(os.tmpdir(), 'issue-133-browser-profile'),
    {
      headless: false,
      channel: 'chromium',
      viewport: { width: 1440, height: 1000 },
      timezoneId: 'America/Los_Angeles',
      args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
    },
  );
  let worker = browser.serviceWorkers()[0];
  if (!worker) worker = await browser.waitForEvent('serviceworker');
  const zoom = (factor) =>
    worker.evaluate(
      (factor) =>
        new Promise((resolve) =>
          chrome.tabs.query({ url: 'http://127.0.0.1:3101/*' }, (tabs) =>
            chrome.tabs.setZoom(tabs[0].id, factor, () => chrome.tabs.getZoom(tabs[0].id, resolve)),
          ),
        ),
      factor,
    );
  const results = [];
  const errors = [];
  try {
    const cases =
      mode === 'api'
        ? [
            ['api-home', 'student', '/home', /Chào mừng,/],
            ['api-booking', 'student', '/booking', 'Đặt lịch tư vấn'],
            ['api-profile', 'student', '/profile', 'Thông tin sinh viên'],
            ['student-inbox', 'student', '/notifications', 'Thông báo'],
            ['staff-inbox', 'staff', '/staff/notifications', 'Thông báo'],
            ['admin-accounts', 'admin', '/admin/accounts', 'Quản lý tài khoản'],
          ]
        : [
            ['mock-home', 'student', '/home', /Chào mừng,/],
            ['mock-booking', 'student', '/booking', 'Đặt lịch tư vấn'],
            ['mock-profile', 'student', '/profile', 'Thông tin sinh viên'],
          ];
    for (const [name, role, route, heading] of cases) {
      const context = browser;
      await context.clearCookies();
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
      if (mode === 'api') {
        await login(page, role);
        if (name === 'api-home') await booking(page);
      }
      for (const width of [1440, 320, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        await visit(page, route);
        assert.equal(await zoom(1), 1);
        await expect(
          page.getByRole('heading', { name: heading, exact: typeof heading === 'string' }),
        ).toBeVisible();
        if (/inbox/.test(name)) {
          await expect(page.getByText('Lịch hẹn đã được tạo', { exact: true })).toBeVisible();
          await expect(page.getByText('HỘP THƯ CÁ NHÂN', { exact: true })).toBeVisible();
          await expect(
            page.getByRole('checkbox', { name: 'Chỉ xem thông báo chưa đọc' }),
          ).toBeVisible();
        }
        if (name === 'admin-accounts')
          await expect(page.getByText(/Phải còn ít nhất một ADMIN/)).toBeVisible();
        if (/booking/.test(name)) await expect(page.getByRole('radio').first()).toBeVisible();
        if (/profile/.test(name))
          await expect(
            page.getByRole('region', { name: 'Thông tin cá nhân và học tập' }),
          ).toBeVisible();
        if (phase === 'after')
          for (const text of removed)
            await expect(page.getByText(text, { exact: true })).toHaveCount(0);
        const metrics = await layout(page);
        await page.screenshot({
          path: path.join(out, `${phase}-${name}-${width}.png`),
          fullPage: true,
        });
        results.push({ name, route, width, ...metrics });
      }
      if (phase === 'after') {
        await page.setViewportSize({ width: 1440, height: 1000 });
        await visit(page, route);
        await expect(
          page.getByRole('heading', { name: heading, exact: typeof heading === 'string' }),
        ).toBeVisible();
        assert.equal(await zoom(2), 2);
        const zoomMethod = 'Chromium chrome.tabs.setZoom(2); chrome.tabs.getZoom() === 2';
        const zoomWidth = await page.evaluate(() => innerWidth);
        assert.equal(zoomWidth, 720);
        await layout(page);
        const focusTarget = /inbox/.test(name)
          ? page.getByRole('button', { name: 'Làm mới', exact: true })
          : name === 'admin-accounts'
            ? page.getByRole('button', { name: 'Tạo tài khoản', exact: true })
            : /booking/.test(name)
              ? page.getByRole('radio').first()
              : page.getByRole('link').first();
        await expect(focusTarget).toBeEnabled();
        await page.bringToFront();
        await focusTarget.focus();
        await expect(focusTarget).toBeFocused();
        await page.keyboard.press('Tab');
        assert.ok(await page.evaluate(() => document.activeElement !== document.body));
        const focusRect = await page.evaluate(() => {
          const r = document.activeElement.getBoundingClientRect();
          return {
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            viewportHeight: innerHeight,
          };
        });
        assert.ok(
          focusRect.left >= 0 &&
            focusRect.right <= zoomWidth + 1 &&
            focusRect.top >= 0 &&
            focusRect.top < focusRect.viewportHeight,
          JSON.stringify(focusRect),
        );
        await page.evaluate(() => scrollTo(0, 0));
        await expect(
          page.getByRole('heading', { name: heading, exact: typeof heading === 'string' }),
        ).toBeInViewport();
        await page.screenshot({
          path: path.join(out, `after-${name}-zoom200.png`),
          fullPage: false,
        });
        results.push({
          name,
          zoomMethod,
          zoomWidth,
          keyboard: 'PASS',
          focusRect,
          ...(await layout(page)),
        });
        await zoom(1);
      }
      await page.close();
    }
    assert.deepEqual(errors, []);
    const result = { phase, mode, status: 'PASS', results, pageErrors: errors };
    fs.writeFileSync(
      path.join(out, `${phase}-${mode}-browser.json`),
      JSON.stringify(result, null, 2) + '\n',
    );
    console.log(
      JSON.stringify({ phase, mode, status: 'PASS', cases: results.length, pageErrors: errors }),
    );
  } finally {
    await browser.close().catch(() => {});
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
