// B6: raw HTML in a description was rendered as markup. renderItem() put the description through simpleMarkdown() and
// assigned the result to innerHTML without escaping it, so tags (and their event handlers) in task text, in an import,
// or in a seeded list came alive. Fixed in v1.1.3 (js/untrusted.js: descriptions are escaped before the mini-Markdown runs):
// a plain test now. The fixture's markup is harmless: a <b>, and an <img> with a data: URL whose onload would set a window flag.
//
// Since v1.1.1 the CSP (`script-src 'self'`, no 'unsafe-inline') blocks inline event handlers, so that onload never runs
// whatever classic does with the description: the flag stays unset on today's classic and on a fixed one alike, and the
// "handler never ran" step below proves nothing. The test is carried by the injected-element count and the text assertions,
// which come first for that reason, and by the shape of the DOM under `.desc` (desc-support.js). (The guard also heard a
// script-src-attr violation from this fixture while the bug was there; with the fix there is no element and none.)

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture, settle } from './bugs1-support.js';
import { descShapeProblems } from './desc-support.js';

guard();

test('B6: HTML tags in a description are shown as text, not rendered', async ({ page }) => {
  await seed(page, fixture('v1-bug-b06-html.json'));
  await gotoClassic(page);

  const desc = page.locator('.todo-item .desc');
  await expect(desc).toHaveCount(1);
  // No element came out of the description's text, and the user sees what they typed. These two discriminate (see the header).
  await expect(desc.locator('#b06-injected, #b06-img')).toHaveCount(0);
  await expect(desc).toContainText('<b id="b06-injected">bold</b>');
  // no element but the text: the description's own markup is text, so nothing at all is under .desc
  expect(await desc.evaluate(descShapeProblems)).toEqual([]);
  expect(await desc.evaluate((el) => el.children.length)).toBe(0);
  // The handler never ran. Under the CSP (v1.1.1) this holds whatever classic does, so it is no evidence: it only says the CSP works.
  await settle(page, 300);
  expect(await page.evaluate(() => window.__b06)).toBeUndefined();
});
