// Local Windows Chromium evidence using the repository's real API/MySQL fixture.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const { reserveEvidenceDirectory } = require('./capture-output.cjs');
const phase = process.argv[2];
const out = reserveEvidenceDirectory(root, phase, process.env.READABILITY_EVIDENCE_DIR);
console.log(JSON.stringify({ evidenceDirectory: out, phase }));
const { chromium, expect } = require(path.join(root, 'node_modules/@playwright/test'));
const { measureReadability } = require(
  path.join(root, 'tests/frontend/readability-measurement.ts'),
);
const baseURL = process.env.READABILITY_BASE_URL ?? 'http://127.0.0.1:3101';
const password = process.env.FRONTEND_E2E_PASSWORD ?? 'Fictional-e2e-password!42';
const extension = fs.mkdtempSync(path.join(os.tmpdir(), 'issue118-zoom-'));
fs.writeFileSync(
  path.join(extension, 'manifest.json'),
  JSON.stringify({
    manifest_version: 3,
    name: 'Verification zoom',
    version: '1.0',
    permissions: ['tabs'],
    background: { service_worker: 'worker.js' },
  }),
);
fs.writeFileSync(
  path.join(extension, 'worker.js'),
  'chrome.runtime.onInstalled.addListener(() => {});',
);
async function measure(page) {
  const measurements = await page.evaluate(measureReadability);
  const geometry = await page.evaluate(() => {
    const card = document.querySelector('main section:has(> dl)');
    if (!card) return null;
    const rect = card.getBoundingClientRect();
    const details = card.querySelector('dl');
    return {
      width: rect.width,
      parent: card.parentElement.getBoundingClientRect().width,
      inset: details.getBoundingClientRect().left - rect.left,
      columns: getComputedStyle(details).gridTemplateColumns.split(' ').length,
    };
  });
  return { ...measurements, geometry };
}
(async () => {
  const browser = await chromium.launchPersistentContext(
    fs.mkdtempSync(path.join(os.tmpdir(), 'issue118-browser-')),
    {
      headless: true,
      channel: 'chromium',
      viewport: { width: 1536, height: 1000 },
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    },
  );
  const results = [];
  try {
    execFileSync(
      process.env.FRONTEND_E2E_PYTHON,
      ['tools/scripts/frontend_e2e_backend.py', 'reset'],
      { cwd: root, env: { ...process.env, PYTHONPATH: 'src/backend' } },
    );
    const seeded = JSON.parse(
      execFileSync(
        process.env.FRONTEND_E2E_PYTHON,
        ['tools/scripts/frontend_e2e_backend.py', 'seed-staff-appointments'],
        { cwd: root, env: { ...process.env, PYTHONPATH: 'src/backend' }, encoding: 'utf8' },
      ),
    );
    for (const [name, role, route, heading] of [
      [
        'staff-detail',
        'staff',
        `/staff/appointments/${seeded.cancelId}`,
        'Tư vấn học tập kiểm thử',
      ],
      ['staff-inbox', 'staff', '/staff/notifications', 'Thông báo'],
      ['booking', 'student', '/booking', 'Đặt lịch tư vấn'],
    ]) {
      const page = await browser.newPage();
      await page.goto(baseURL + '/login');
      await page.getByLabel('Email', { exact: true }).fill(`${role}@frontend.example.invalid`);
      await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
      await expect(page).not.toHaveURL(/\/login/);
      await page.goto(baseURL + route);
      await expect(
        page.getByRole('heading', { name: heading, exact: true, level: 1 }),
      ).toBeVisible();
      if (name === 'booking') {
        await page.getByRole('radio', { name: /Tư vấn học tập kiểm thử/ }).check();
        await expect(page.getByLabel('Bạn muốn trao đổi về điều gì? *')).toBeVisible();
      }
      if (name === 'staff-detail')
        await expect(
          page.getByText('Hiện không có đề xuất đang chờ phản hồi.', { exact: true }),
        ).toBeVisible();
      if (name === 'staff-inbox')
        await expect(page.getByText(/Múi giờ dịch vụ đã xác nhận/)).toBeVisible();
      for (const width of [1536, 1024, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.screenshot({
          path: path.join(out, `${phase}-${name}-${width}.png`),
          fullPage: true,
        });
        const data = await measure(page);
        if (name === 'staff-inbox') {
          const session = await page.context().newCDPSession(page);
          const { root: doc } = await session.send('DOM.getDocument');
          const { nodeId } = await session.send('DOM.querySelector', {
            nodeId: doc.nodeId,
            selector: 'p[class*="eyebrow"]',
          });
          data.fonts = (await session.send('CSS.enable'),
          await session.send('CSS.getPlatformFontsForNode', { nodeId })).fonts;
          data.eyebrow = await page.locator('p[class*="eyebrow"]').evaluate((el) => ({
            text: el.textContent,
            weight: getComputedStyle(el).fontWeight,
            lineHeight: getComputedStyle(el).lineHeight,
            height: el.getBoundingClientRect().height,
          }));
          await session.detach();
        }
        results.push({ name, viewport: width, ...data });
      }
      await page.setViewportSize({ width: 1536, height: 1000 });
      let worker = browser.serviceWorkers()[0];
      if (!worker) worker = await browser.waitForEvent('serviceworker');
      const actualZoom = await worker.evaluate(
        (url) =>
          new Promise((resolve) => {
            chrome.tabs.query({ url: url + '/*' }, (tabs) => {
              const tab = tabs.find((tab) => tab.active) || tabs.at(-1);
              chrome.tabs.setZoom(tab.id, 2, () => chrome.tabs.getZoom(tab.id, resolve));
            });
          }),
        baseURL,
      );
      await page.screenshot({
        path: path.join(out, `${phase}-${name}-zoom200.png`),
        fullPage: false,
      });
      const zoomed = { name, zoom: actualZoom, ...(await measure(page)) };
      if (name === 'staff-inbox') {
        const session = await page.context().newCDPSession(page);
        await session.send('DOM.enable');
        await session.send('CSS.enable');
        const { root: doc } = await session.send('DOM.getDocument');
        const { nodeId } = await session.send('DOM.querySelector', {
          nodeId: doc.nodeId,
          selector: 'p[class*="eyebrow"]',
        });
        zoomed.fonts = (await session.send('CSS.getPlatformFontsForNode', { nodeId })).fonts;
        await session.detach();
      }
      results.push(zoomed);
      await worker.evaluate(
        (url) =>
          new Promise((resolve) => {
            chrome.tabs.query({ url: url + '/*' }, (tabs) => {
              chrome.tabs.setZoom(tabs.at(-1).id, 1, resolve);
            });
          }),
        baseURL,
      );
      await page.close();
      await browser.clearCookies();
    }
    fs.writeFileSync(
      path.join(out, `${phase}-browser.json`),
      JSON.stringify(
        {
          platform: process.platform,
          chromium: browser.browser().version(),
          results,
        },
        null,
        2,
      ),
    );
    if (phase === 'after') {
      for (const row of results) {
        assert.equal(row.overflow, 0, `${row.name}: overflow`);
        assert.deepEqual(
          row.rows.filter((text) => text.ratio < 4.5 || text.size < 13 || text.clipped),
          [],
          `${row.name}: readability`,
        );
        if (row.zoom) {
          assert.equal(row.zoom, 2);
          assert.equal(row.width, 768);
        }
        if (row.name === 'staff-detail') {
          assert.equal(row.geometry.width, row.geometry.parent);
          assert.equal(row.geometry.inset, row.width <= 600 ? 21 : 25);
          assert.equal(row.geometry.columns, row.width <= 600 ? 1 : 2);
        }
        if (row.fonts)
          assert.deepEqual(
            row.fonts.map((font) => [font.postScriptName, font.glyphCount]),
            [['Arial-BoldMT', 15]],
          );
      }
    }
    console.log(
      JSON.stringify(
        results.map(({ name, viewport, zoom, width, overflow, geometry, fonts, rows }) => ({
          name,
          viewport,
          zoom,
          width,
          overflow,
          geometry,
          fonts,
          lowContrast: rows.filter((row) => row.ratio < 4.5),
          smallText: rows.filter((row) => row.size < 13),
        })),
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
