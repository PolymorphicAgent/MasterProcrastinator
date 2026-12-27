// The toolbar's 🔍 Search button (v1.4.3, the brief's items 7 to 9 and tests TS1 to TS3): off by default, shown by the General switch "Search in the toolbar"
// (`mp.settings.toolbarSearch`, the field exists since v1.2), written only on a person's change, followed across tabs, and a change that cannot be stored stays on
// the page and says so. The button opens the search bar with the field focused, and Close gives the focus back to it (⋯ › Search tasks… still closes to ⋯).
//
// Real mode at `REAL_URL`, lists built with `seedList` (no fixture of its own) or the `v2-future` fixture (hw.schema 3: a read-only store whose own `mp.settings` this spec
// overrides), the Storage spy on, no WebGL. Playwright's WebKit cannot store a Blob in IndexedDB, so its store is read-only (first-load): TS1, the only `@smoke` test that
// writes, runs reduced there (an `untestable` annotation gated on `canStoreBlob`): the switch changes the page and the toast says it was not saved.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   TS1  the button's `hidden` kept after the switch (setSearchShown never called); the control writing at load; Close focusing ⋯ whatever opened the bar
//   TS2  the `mp.settings` `change` hook not refreshing the Search control (another tab's change never shows); the stored value ignored at ready
//   TS3  a failed write put back on the page (the switch returns) or toasting the other sentence

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY } from '../classic/store-support.js';
import { SEARCH_NOT_SAVED } from '../../../src/ui/sort.js';
import {
  canStoreBlob, noWebGL, openSettingsDialog, searchSwitch, seedFixtureLocal, seedList, settingsWriteLog, storedList, storedSettings, storeIdle, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";

/** An item as v2 and classic store it. */
const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const LIST = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie')];

const searchButton = (page) => page.getByRole('button', { name: 'Search tasks and events', exact: true });
const searchField = (page) => page.getByRole('searchbox', { name: 'Search tasks', exact: true });
const closeButton = (page) => page.getByRole('button', { name: 'Close', exact: true });
const moreButton = (page) => page.getByRole('button', { name: 'More options', exact: true });
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const rawSettings = async (page) => (await readLocal(page, ['mp.settings']))['mp.settings'] ?? null;

/** Open `/` with the Storage spy on and wait for the ready boot. */
async function openList(page) {
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

test('TS1. off by default; the General switch shows the button (one write), the button opens the search bar and Close returns to it, off hides it (one more write) @smoke', async ({ page }, testInfo) => {
  const { blobs } = await seedList(page, LIST());
  await openList(page);
  await storeIdle(page);
  const search = searchButton(page);
  await expect(search, 'off by default').toBeHidden();
  await expect(page.locator('#search-button')).toBeHidden();
  expect(await rawSettings(page), 'showing the page wrote nothing').toBeNull();
  expect(await settingsWriteLog(page)).toEqual([]);

  // the switch on: the button shows left of ☑ Select
  let dialog = await openSettingsDialog(page);
  const sw = searchSwitch(dialog);
  await expect(sw).not.toBeChecked();
  await sw.click();
  await expect(sw).toBeChecked();
  await expect(search).toBeVisible();
  await expect(search).toHaveText('🔍 Search');
  expect(await page.evaluate(() => document.querySelector('#search-button').compareDocumentPosition(document.querySelector('#select-button')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();

  if (!blobs) {
    // reduced: the store is read-only here (first-load), so the change stays on this page and the toast says it was not saved
    untestable(testInfo, NO_BLOB);
    await expect(toastOf(page).locator('.toast-text')).toHaveText(SEARCH_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
    await page.keyboard.press('Escape');
    await expect(search).toBeVisible();
    expect(await settingsWriteLog(page)).toEqual([]);
    return;
  }

  await expect.poll(() => storedSettings(page)).toEqual({ toolbarSearch: true });
  await storeIdle(page);
  expect(await settingsWriteLog(page), 'one write, by the change').toHaveLength(1);
  await expect(toastOf(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // the button opens the search bar with the field focused; Close gives the focus back to the button
  await search.click();
  await expect(page.locator('#search-bar')).toBeVisible();
  await expect(searchField(page)).toBeFocused();
  await closeButton(page).click();
  await expect(page.locator('#search-bar')).toBeHidden();
  await expect(search, 'Close returns the focus to the button that opened the bar').toBeFocused();
  // the keyboard does the same: Enter on the focused button opens, Close by Enter returns
  await page.keyboard.press('Enter');
  await expect(searchField(page)).toBeFocused();
  await closeButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(search).toBeFocused();

  // ⋯ › Search tasks… is still there and still closes to ⋯ (the bar was not opened from the button)
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /^Search tasks…/ }).click();
  await expect(searchField(page)).toBeFocused();
  await closeButton(page).click();
  await expect(moreButton(page)).toBeFocused();

  // the switch off: hidden again and one more write (never at load, never twice)
  dialog = await openSettingsDialog(page);
  await expect(searchSwitch(dialog)).toBeChecked();
  await searchSwitch(dialog).click();
  await expect(searchSwitch(dialog)).not.toBeChecked();
  await expect(search).toBeHidden();
  await expect.poll(() => storedSettings(page)).toEqual({ toolbarSearch: false });
  await storeIdle(page);
  expect(await settingsWriteLog(page), 'one more write').toHaveLength(2);
  await page.keyboard.press('Escape');
  expect(await storedList(page), 'the list is untouched').toEqual(LIST());
});

test('TS2. a stored true shows the button at ready and writes nothing at load; another tab\'s change shows without a reload', async ({ page, context }) => {
  const { blobs } = await seedList(page, LIST(), { local: { 'mp.settings': { toolbarSearch: true } } });
  test.skip(!blobs, NO_BLOB);
  await openList(page);
  await storeIdle(page);
  const seeded = await rawSettings(page);
  await expect(searchButton(page), 'a stored true shows at ready').toBeVisible();
  expect(await settingsWriteLog(page), 'the load wrote no mp.settings').toEqual([]);
  expect(seeded).toBe(JSON.stringify({ toolbarSearch: true }));

  // another tab turns it off from its General switch: this page hears the storage event
  const other = await context.newPage();
  await other.goto(REAL_URL);
  expect(await waitBooted(other)).toBe('ready');
  await expect(searchButton(other)).toBeVisible();
  const dialog = await openSettingsDialog(other);
  await searchSwitch(dialog).click();
  await expect.poll(() => storedSettings(other)).toEqual({ toolbarSearch: false });
  await expect(searchButton(page), 'the first page follows').toBeHidden();
  // and on again
  await searchSwitch(dialog).click();
  await expect.poll(() => storedSettings(other)).toEqual({ toolbarSearch: true });
  await expect(searchButton(page)).toBeVisible();
  await other.close();
  // this page's own settings dialog follows too
  const mine = await openSettingsDialog(page);
  await expect(searchSwitch(mine)).toBeChecked();
  await page.keyboard.press('Escape');
  // a change made in this tab that raises no `storage` event (an import, a restore, a Reset): the store's `change` reaches the control through the page's own hook,
  // with no visibility change to cover for it
  await page.evaluate(async () => {
    localStorage.setItem('mp.settings', JSON.stringify({ toolbarSearch: false }));
    const { boot } = await import('/src/main.js');
    (await boot).store.resync();
  });
  await expect(searchButton(page), 'a same-tab change of mp.settings shows without an event').toBeHidden();
});

test('TS3. a read-only store shows the stored value; a change stays on this page, says it was not saved and writes nothing', async ({ page }) => {
  // v2-future (hw.schema 3) is a store this version only reads; its own mp.settings are replaced by `toolbarSearch: true`
  await seedFixtureLocal(page, 'v2-future', { local: { 'mp.settings': { toolbarSearch: true } } });
  await openList(page);
  await storeIdle(page);
  const seeded = await rawSettings(page);
  expect(JSON.parse(seeded)).toEqual({ toolbarSearch: true });
  await expect(searchButton(page), 'the stored value shows').toBeVisible();

  const dialog = await openSettingsDialog(page);
  const sw = searchSwitch(dialog);
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(SEARCH_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  await expect(sw, 'the page shows what the person chose').not.toBeChecked();
  await expect(searchButton(page)).toBeHidden();
  await storeIdle(page);
  expect(await settingsWriteLog(page), 'nothing was written').toEqual([]);
  expect(await rawSettings(page), 'byte for byte').toBe(seeded);
});
