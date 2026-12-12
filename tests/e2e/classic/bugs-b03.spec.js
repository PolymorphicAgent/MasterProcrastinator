// B3: a long URL in a description widened the page (no wrapping, the grid column grew with it). Fixed in v1.1.4
// (`overflow-wrap: anywhere`, `min-width: 0`); the absolute widths at 390, 360, 320, 768 and 979/981 px are
// layout-widths.spec.js (B26).
//
// The measurement is relative: the same page with a short URL in the same description is the baseline. (On the mobile
// project classic's layout is already about 879 px wide on the 390 px screen, so "fits the viewport" is not the test;
// "is no wider than it is with a short URL" is.)

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture } from './bugs1-support.js';

guard();

/** Boot classic on a fixture with one task, and measure how far the page and the card reach. */
async function measure(page, name) {
  await seed(page, fixture(name));
  await gotoClassic(page);
  await expect(page.locator('.todo-item .desc a')).toHaveCount(1);
  return page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    cardRight: Math.round(document.querySelector('.todo-item').getBoundingClientRect().right),
  }));
}

test('B3: a long URL in a description does not widen the page', async ({ page }) => {
  const base = await measure(page, 'v1-bug-b03-short.json'); // "Read https://example.com/short"
  expect(base.scrollWidth).toBeLessThan(1500); // sanity: the baseline is an ordinary page (879 px on mobile)

  const long = await measure(page, 'v1-bug-b03-long-url.json'); // one 600-character URL with no break opportunity
  expect(long.scrollWidth).toBeLessThanOrEqual(base.scrollWidth);
  expect(long.cardRight).toBeLessThanOrEqual(base.cardRight);
});
