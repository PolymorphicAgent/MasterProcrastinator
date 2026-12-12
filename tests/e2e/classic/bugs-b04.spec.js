// B4: a returning user from before 2026-01-14 has `noFirstVisit` but no `lastLoadedVersion`, and onPageLoad() does
// JSON.parse(undefined) on load: an uncaught SyntaxError, and the version check never saves anything.
// Fixed in v1.1.4 (a missing value no longer throws; those users see the notes once). The notes are stubbed: VERSION is 1.0 and no
// version-readmes/1.0.md exists until v1.1.6 (version-notes-support.js); the rest of B4's and B17's tests are in version-notes.spec.js.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture, settle } from './bugs1-support.js';
import { stubVersionNotes } from './version-notes-support.js';

guard(); // the crash was the bug itself: nothing is allowed any more

test('B4: loading with noFirstVisit and no lastLoadedVersion throws nothing and records the version', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
  await stubVersionNotes(page);
  await seed(page, fixture('v1-bug-b04-no-version.json')); // { noFirstVisit: 'true' } and nothing else
  await gotoClassic(page);
  await expect(page.locator('#newItemBtn')).toBeVisible();
  await settle(page, 300); // let the load handler's error arrive

  expect(errors).toEqual([]);
  // So that the notes are shown once: afterwards the version is recorded.
  expect(Object.keys(await readLocal(page, ['lastLoadedVersion']))).toContain('lastLoadedVersion');
});
