// B2: a Markdown link `[text](url)` in a description is garbled. renderItem() first wraps every bare URL (including
// the one inside the parentheses, and the closing ")" with it) in an <a>, then simpleMarkdown() turns [..](..) into a
// second <a> around that markup. Fixed in v1.1.3 (links and escaping); a test.fail() until then.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture } from './bugs1-support.js';

guard();

test.fail('B2: [text](url) in a description is one link labelled with the text', async ({ page }) => {
  await seed(page, fixture('v1-bug-b02-links.json')); // description: "See [Example site](https://example.com/docs) for details"
  await page.goto(CLASSIC_URL);

  const desc = page.locator('.todo-item .desc');
  await expect(desc).toHaveCount(1);
  const links = desc.locator('a');
  await expect(links).toHaveCount(1);
  await expect(links.first()).toHaveText('Example site');
  await expect(links.first()).toHaveAttribute('href', 'https://example.com/docs');
  await expect(desc).toHaveText('See Example site for details');
});
