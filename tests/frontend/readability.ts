import { expect, type Page } from '@playwright/test';
import { measureReadability } from './readability-measurement';

/** Normal visible text, including empty-control placeholders, must stay readable. */
export async function expectReadableText(page: Page) {
  const measurements = await page.evaluate(measureReadability);
  const failures = measurements.rows.filter(
    (row) => row.size < 13 || row.ratio < 4.5 || row.clipped,
  );
  expect(failures).toEqual([]);
  expect(measurements.overflow).toBe(0);
  return measurements;
}
