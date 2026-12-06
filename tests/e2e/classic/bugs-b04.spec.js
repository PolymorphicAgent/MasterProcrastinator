// B4: a returning user from before 2026-01-14 has `noFirstVisit` but no `lastLoadedVersion`, and onPageLoad() does
// JSON.parse(undefined) on load: an uncaught SyntaxError, and the version check never saves anything.
// Fixed in v1.1.4 (a missing value no longer throws; those users see the 1.1 notes once); a test.fail() until then.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture, settle } from './bugs1-support.js';

// The crash is the bug itself; the assertions below are what make this test fail, not the guard.
guard({
  allow: [{ match: /not valid JSON|Unexpected token|Unexpected end of JSON/, reason: 'B4: onPageLoad parses a lastLoadedVersion that pre-2026 data does not have' }],
});

test.fail('B4: loading with noFirstVisit and no lastLoadedVersion throws nothing and records the version', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
  await seed(page, fixture('v1-bug-b04-no-version.json')); // { noFirstVisit: 'true' } and nothing else
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#newItemBtn')).toBeVisible();
  await settle(page, 300); // let the load handler's error arrive

  expect(errors).toEqual([]);
  // So that the notes are shown once: afterwards the version is recorded.
  expect(Object.keys(await readLocal(page, ['lastLoadedVersion']))).toContain('lastLoadedVersion');
});
