// The locale pin (v1.1.6, item 10): playwright.config.js sets `locale: 'en-US'` in its top-level `use`, so every project, the
// Firefox and WebKit ones included, runs with that language whatever the machine's own is. tests/unit/launch-json.test.js
// pins the config line; this is the one assertion that the engines honour it.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

guard();

test('the browser runs in en-US: navigator.language and the default Intl locale', { tag: '@smoke' }, async ({ page }) => {
  await page.goto(CLASSIC_URL);
  const seen = await page.evaluate(() => ({
    language: navigator.language,
    languages: navigator.languages[0],
    intl: new Intl.DateTimeFormat().resolvedOptions().locale,
  }));
  expect(seen).toEqual({ language: 'en-US', languages: 'en-US', intl: 'en-US' });
});
