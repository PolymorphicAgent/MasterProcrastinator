// B6: raw HTML in a description is rendered as markup. renderItem() puts the description through simpleMarkdown() and
// assigns the result to innerHTML without escaping it, so tags (and their event handlers) in task text, in an import,
// or in a seeded list come alive. Fixed in v1.1.3 (descriptions are escaped before the mini-Markdown runs); a test.fail()
// until then. The fixture's markup is harmless: a <b>, and an <img> with a data: URL whose onload would set a window flag.
//
// Since v1.1.1 the CSP (`script-src 'self'`, no 'unsafe-inline') blocks inline event handlers, so that onload never runs
// whatever classic does with the description: the flag stays unset on today's classic and on a fixed one alike, and the
// "handler never ran" step below proves nothing. The test is carried by the injected-element count and the text assertions,
// which come first for that reason. (The guard also hears a script-src-attr violation from this fixture while the bug is
// there; once the fix leaves no element, there is none.)

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture, settle } from './bugs1-support.js';

guard();

test.fail('B6: HTML tags in a description are shown as text, not rendered', async ({ page }) => {
  await seed(page, fixture('v1-bug-b06-html.json'));
  await page.goto(CLASSIC_URL);

  const desc = page.locator('.todo-item .desc');
  await expect(desc).toHaveCount(1);
  // No element came out of the description's text, and the user sees what they typed. These two discriminate (see the header).
  await expect(desc.locator('#b06-injected, #b06-img')).toHaveCount(0);
  await expect(desc).toContainText('<b id="b06-injected">bold</b>');
  // The handler never ran. Under the CSP (v1.1.1) this holds whatever classic does, so it is no evidence: it only says the CSP works.
  await settle(page, 300);
  expect(await page.evaluate(() => window.__b06)).toBeUndefined();
});
