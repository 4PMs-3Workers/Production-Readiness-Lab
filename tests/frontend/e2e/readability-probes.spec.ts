import { expect, test } from './fixtures';
import { expectReadableText } from '../readability';
import { measureReadability } from '../readability-measurement';
import type { Page } from '@playwright/test';

const documentWith = (content: string, css = '') => `<!doctype html><html><head><style>
  body { margin: 8px; font: 14px/1.6 Arial, sans-serif; color: #20364b; background: white; }
  input, textarea { box-sizing: border-box; font: inherit; padding: 8px; width: 240px; }
  input::placeholder, textarea::placeholder { color: #526578; opacity: 1; }
  ${css}
</style></head><body>${content}</body></html>`;

async function rejectReadability(page: Page, expected: 'contrast' | 'horizontal' | 'vertical') {
  const measurements = await page.evaluate(measureReadability);
  const violations = measurements.rows.filter((row) =>
    expected === 'contrast'
      ? row.kind === 'placeholder' && row.ratio < 4.5
      : row.clipping.some((clip) => clip.endsWith(':' + expected)),
  );
  expect(violations.length).toBeGreaterThan(0);
  await expect(expectReadableText(page)).rejects.toThrow();
}

for (const control of ['input', 'textarea']) {
  test(`rejects low-contrast ${control} placeholder text in an empty control`, async ({ page }) => {
    await page.setContent(
      documentWith(
        control === 'input'
          ? '<input placeholder="Visible helper">'
          : '<textarea placeholder="Visible helper"></textarea>',
        `${control}::placeholder { color: #ddd; }`,
      ),
    );
    await rejectReadability(page, 'contrast');
  });
}

test('rejects a translucent placeholder whose declared color alone passes', async ({ page }) => {
  await page.setContent(
    documentWith(
      '<input placeholder="Visible helper">',
      'input::placeholder { color: #20364b; opacity: 0.2; }',
    ),
  );
  await rejectReadability(page, 'contrast');
});

for (const wrapped of [false, true]) {
  test(`rejects horizontal text clipping by ${wrapped ? 'an ancestor' : 'the text element'}`, async ({
    page,
  }) => {
    await page.setContent(
      documentWith(
        `<div class="clip">${wrapped ? '<span>' : ''}A long helper that must remain readable${wrapped ? '</span>' : ''}</div>`,
        '.clip { width: 55px; white-space: nowrap; overflow: hidden; }',
      ),
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await rejectReadability(page, 'horizontal');
  });
}

test('rejects vertical clipping of a text descendant', async ({ page }) => {
  await page.setContent(
    documentWith('<div style="height:8px;overflow:hidden"><span>Readable helper</span></div>'),
  );
  await rejectReadability(page, 'vertical');
});

test('rejects placeholder clipping by a control ancestor', async ({ page }) => {
  await page.setContent(
    documentWith(
      '<div style="width:55px;overflow:hidden"><input placeholder="Readable helper text"></div>',
    ),
  );
  await rejectReadability(page, 'horizontal');
});

test('rejects a placeholder clipped by the control content box', async ({ page }) => {
  await page.setContent(
    documentWith('<input style="width:80px" placeholder="A long placeholder helper">'),
  );
  await rejectReadability(page, 'horizontal');
});

test('accepts readable wrapped placeholders and excludes hidden or inapplicable text', async ({
  page,
}) => {
  await page.setContent(
    documentWith(
      `
    <p style="width:120px;overflow:hidden;overflow-wrap:anywhere">A wrapping helper stays readable.</p>
    <input placeholder="Readable helper">
    <textarea rows="4" placeholder="A sufficiently long helper can wrap across multiple lines."></textarea>
    <input value="Already filled" placeholder="Not displayed" class="unused">
    <input disabled placeholder="Disabled exemption" class="unused">
    <span class="sr-only"><strong>Accessible label</strong></span>
  `,
      '.unused::placeholder { color:#ddd; } .sr-only { position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0); }',
    ),
  );
  const measurements = await expectReadableText(page);
  expect(
    measurements.rows.filter((row) => row.kind === 'placeholder').map((row) => row.text),
  ).toEqual(['Readable helper', 'A sufficiently long helper can wrap across multiple lines.']);
  expect(measurements.rows.some((row) => row.text === 'Accessible label')).toBe(false);
});
