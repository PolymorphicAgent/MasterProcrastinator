// B3: a long URL in a description widened the page (no wrapping, the grid column grew with it). Fixed in v1.1.4
// (`overflow-wrap: anywhere`, `min-width: 0`); the absolute widths at 390, 360, 320, 768 and 979/981 px are
// layout-widths.spec.js (B26).
//
// The measurement is relative: the same page with a short URL in the same description is the baseline, and the long URL must not make
// the page wider than that. Since B26 the page also fits the screen at every width (it is exactly as wide as the viewport on the 390 px
// mobile project), so the first test asserts that too (layout-widths.spec.js has the absolute widths).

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
  expect(base.scrollWidth).toBeLessThanOrEqual(base.viewport); // sanity: the baseline is an ordinary page that fits the screen (B26)

  const long = await measure(page, 'v1-bug-b03-long-url.json'); // one 600-character URL with no break opportunity
  expect(long.scrollWidth).toBeLessThanOrEqual(long.viewport);
  expect(long.scrollWidth).toBeLessThanOrEqual(base.scrollWidth);
  expect(long.cardRight).toBeLessThanOrEqual(base.cardRight);
});

// LY-1 (v1.1.4 review): the tests above only watch the page's and the card's right edges, which `min-width: 0` and the list panel's clip
// satisfy by themselves (a long link is then cut off at the panel's edge). The rule of B3 is that a long word WRAPS: no title, description
// or attachment name has text wider than its own box, and a link lies inside the card's text column. Measured at one width per
// project, and at 360 and 320 px on the mobile project.
const WIDTHS = { desktop: [1440], tablet: [1024], mobile: [390, 360, 320] };
const LONG_NAME = `${'a'.repeat(80)}.txt`; // no break opportunity; the pill shows 35 characters of it (ensurePathLength), still wider than a 320 px card

for (const width of [1440, 1024, 390, 360, 320]) {
  test(`B3: at ${width} px long words wrap: no title, description or attachment name is wider than its box, and a link stays in the text column`, async ({ page }, testInfo) => {
    test.skip(!(WIDTHS[testInfo.project.name] ?? []).includes(width), `${width} px is measured in another project`);
    const longUrls = fixture('v1-classic-long-urls.json').local;
    const b03 = fixture('v1-bug-b03-long-url.json').local;
    const local = {
      ...longUrls,
      'hw.tasks': [
        ...longUrls['hw.tasks'],
        ...b03['hw.tasks'],
        { id: 't_longname', title: 'Long attachment name', due: '', description: '', color: '#6d28d9', iconId: null, completed: false, createdAt: 1,
          attachments: [{ id: 'f_longname', name: LONG_NAME, type: 'text/plain' }] },
      ],
    };
    await page.setViewportSize({ width, height: 844 });
    await seed(page, { local });
    await gotoClassic(page);
    await expect(page.locator('.todo-item')).toHaveCount(6);
    await page.evaluate(() => document.fonts.ready);
    const wide = await page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll('.todo-item .title, .todo-item .desc, .todo-item .attachment-pill span')) {
        if (el.scrollWidth > el.clientWidth + 1) bad.push(`${el.className || el.tagName} ${el.scrollWidth} > ${el.clientWidth}: ${el.textContent.slice(0, 30)}`);
      }
      const outside = [];
      for (const item of document.querySelectorAll('.todo-item')) {
        const column = item.querySelector('.content').getBoundingClientRect();
        for (const el of item.querySelectorAll('.desc a, .attachment-pill')) {
          const r = el.getBoundingClientRect();
          if (r.right > column.right + 1 || r.left < column.left - 1) outside.push(`${el.className || el.tagName} ${Math.round(r.left)}..${Math.round(r.right)} outside ${Math.round(column.left)}..${Math.round(column.right)}`);
        }
      }
      return { bad, outside, links: document.querySelectorAll('.todo-item .desc a').length, pills: document.querySelectorAll('.todo-item .attachment-pill').length };
    });
    expect(wide.links, 'the fixtures have links').toBeGreaterThan(0);
    expect(wide.pills).toBe(1);
    expect(wide.bad, 'text wider than its box (clipped)').toEqual([]);
    expect(wide.outside, 'a link or a pill outside the card\'s text column').toEqual([]);
  });
}
