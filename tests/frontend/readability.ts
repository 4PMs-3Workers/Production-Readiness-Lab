import { expect, type Page } from '@playwright/test';

/** Check rendered text against its composited ancestor backgrounds. Disabled controls
 * and hidden accessibility labels are outside the normal-text contract. */
export async function expectReadableText(page: Page) {
  const failures = await page.evaluate(() => {
    const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number);
    const luminance = (color: number[]) =>
      color.slice(0, 3).reduce((sum, value, index) => {
        value /= 255;
        const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        return sum + linear * [0.2126, 0.7152, 0.0722][index];
      }, 0);
    const failures: { text: string; size: number; ratio: number; clipped: boolean }[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const text = [...el.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent?.trim())
        .join(' ')
        .trim();
      if (
        !/[\p{L}\p{N}]/u.test(text) ||
        rect.width <= 1 ||
        rect.height <= 1 ||
        style.visibility === 'hidden' ||
        ['SCRIPT', 'STYLE', 'OPTION'].includes(el.tagName) ||
        el.closest('[aria-hidden="true"],:disabled') ||
        Number(style.opacity) === 0
      )
        continue;
      let background = [255, 255, 255];
      const ancestors: Element[] = [];
      for (let node: Element | null = el; node; node = node.parentElement) ancestors.unshift(node);
      for (const node of ancestors) {
        const color = rgb(getComputedStyle(node).backgroundColor);
        const alpha = color[3] ?? 1;
        background = background.map((value, index) => value * (1 - alpha) + color[index] * alpha);
      }
      const lights = [luminance(rgb(style.color)), luminance(background)].sort((a, b) => b - a);
      const ratio = (lights[0] + 0.05) / (lights[1] + 0.05);
      const size = parseFloat(style.fontSize);
      const clipped =
        el.scrollHeight > el.clientHeight + 1 && ['hidden', 'clip'].includes(style.overflowY);
      if (size < 13 || ratio < 4.5 || clipped) failures.push({ text, size, ratio, clipped });
    }
    return failures;
  });
  expect(failures).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}
