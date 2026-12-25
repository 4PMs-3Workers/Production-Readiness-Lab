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

for (const scenario of [
  { name: 'opaque positive control', content: '<div><span>Nested text</span></div>', ratio: 21 },
  {
    name: 'direct opacity control',
    content: '<div><span style="opacity:0.3">Nested text</span></div>',
    ratio: 2.1084827955159264,
  },
  {
    name: 'parent group opacity',
    content: '<div style="opacity:0.3"><span>Nested text</span></div>',
    ratio: 2.1084827955159264,
  },
  {
    name: 'two ancestor groups',
    content:
      '<div style="opacity:0.5"><div style="opacity:0.6"><span>Nested text</span></div></div>',
    ratio: 2.1084827955159264,
  },
  {
    name: 'element and ancestor opacity counted once each',
    content: '<div style="opacity:0.5"><span style="opacity:0.6">Nested text</span></div>',
    ratio: 2.1084827955159264,
  },
  {
    name: 'alpha text color within an ancestor group',
    content:
      '<div style="opacity:0.6"><span style="color:rgba(0,0,0,0.5)">Nested text</span></div>',
    ratio: 2.1084827955159264,
  },
  {
    name: 'alpha background within an ancestor group',
    content:
      '<div style="opacity:0.6;background:rgba(0,0,0,0.5);color:white"><span>Nested text</span></div>',
    ratio: 2.1084827955159264,
    foreground: 255,
    background: 178.5,
  },
  {
    name: 'readable translucent white background on black',
    content: '<div style="opacity:0.9;background:white"><span>Nested text</span></div>',
    css: 'body { background:black; }',
    ratio: 16.748245787912346,
    foreground: 0,
    background: 229.5,
  },
  {
    name: 'faded white background on black',
    content: '<div style="opacity:0.3;background:white"><span>Nested text</span></div>',
    css: 'body { background:black; }',
    ratio: 2.4647791175681086,
    foreground: 0,
    background: 76.5,
  },
  {
    name: 'faded black background on white',
    content: '<div style="opacity:0.3;background:black;color:white"><span>Nested text</span></div>',
    ratio: 2.1084827955159264,
    foreground: 255,
    background: 178.5,
  },
  {
    name: 'nested groups with different backgrounds',
    content:
      '<div style="opacity:0.5;background:black"><span style="opacity:0.6;background:white">Nested text</span></div>',
    ratio: 2.4762328236471705,
    foreground: 127.5,
    background: 204,
  },
]) {
  test(`composites ${scenario.name}`, async ({ page }) => {
    await page.setContent(
      documentWith(scenario.content, `body { color:black;font-size:16px; } ${scenario.css ?? ''}`),
    );
    const measurements = await page.evaluate(measureReadability);
    const rows = measurements.rows.filter((row) => row.text === 'Nested text');
    expect(rows).toHaveLength(1);
    expect(rows[0].ratio).toBeCloseTo(scenario.ratio, 4);
    if (scenario.foreground !== undefined)
      for (const channel of rows[0].foreground) expect(channel).toBeCloseTo(scenario.foreground, 6);
    if (scenario.background !== undefined)
      for (const channel of rows[0].background) expect(channel).toBeCloseTo(scenario.background, 6);
    if (scenario.ratio < 4.5) await expect(expectReadableText(page)).rejects.toThrow();
    else await expectReadableText(page);
  });
}

for (const scenario of [
  { name: 'ancestor opacity', parent: 0.3, control: 1, placeholder: 1 },
  { name: 'pseudo-element and ancestor opacity', parent: 0.6, control: 1, placeholder: 0.5 },
  { name: 'control and ancestor opacity', parent: 0.6, control: 0.5, placeholder: 1 },
]) {
  test(`composites placeholder ${scenario.name}`, async ({ page }) => {
    await page.setContent(
      documentWith(
        `<div style="opacity:${scenario.parent}"><input style="opacity:${scenario.control}" placeholder="Nested placeholder"></div>`,
        `input::placeholder { color:black;opacity:${scenario.placeholder}; }`,
      ),
    );
    const measurements = await page.evaluate(measureReadability);
    const rows = measurements.rows.filter((row) => row.kind === 'placeholder');
    expect(rows).toHaveLength(1);
    expect(rows[0].ratio).toBeCloseTo(2.1084827955159264, 4);
    await expect(expectReadableText(page)).rejects.toThrow();
  });
}

test('matches contrast for explicit and propagated black canvas backgrounds', async ({ page }) => {
  for (const root of ['transparent', 'black']) {
    await page.setContent(
      documentWith(
        '<span>Canvas text</span>',
        `html { background: ${root}; }
         body { margin: 0; font-size: 16px; background: black; color: white; opacity: 0.5; }`,
      ),
    );
    const { rows } = await expectReadableText(page);
    const row = rows.find((item) => item.text === 'Canvas text');
    expect(row?.foreground).toEqual([127.5, 127.5, 127.5]);
    expect(row?.background).toEqual([0, 0, 0]);
    expect(row?.ratio).toBeCloseTo(5.28082, 4);
  }
});
