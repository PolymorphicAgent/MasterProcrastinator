// The preview copy's life in real mode (v1.3.8, item 19; roadmap section 4.10 "After the switch-over"; owner decision 8 of the told fills): a person who tried the new app at
// /next.html left a copy of their tasks in the preview's database, `mpPreview`. The first real-mode load that finds it gives it 30 days (`preview.deleteAfter` in its `kv`), a
// load at or after that date deletes it unless a preview tab is still open (it holds the Web Lock `mp.preview`), Settings › Data lists it last with Export and Delete now, and
// Welcome offers "Export it" and "Delete it now". Deleting always asks first; looking for a copy never creates one. Real mode at `/` with fixture data, no WebGL, the
// console guard with no allowance, the clock fixed at NOW (so `deleteAfter` is NOW plus 30 days to the millisecond).
//
// The copy is seeded with `seedPreviewDb` (through `SEED_URL` as `seed` does; no spec here names the preview page). The second page of C5 holds the lock the way an open
// preview tab does, at SEED_URL too. Playwright's WebKit cannot store a Blob (no `files` in the copy and a read-only real store): only C1 runs there; the rest skip (`NO_BLOB`).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   C1  `exists` falling back to `open(..., { create: true })` (the database is created by looking);
//   C2  the 30 days counted from `copiedAt`; the row without its date; Export leaving out the copy's own files or the real store's
//   C3  Delete now without its question; the copy removed on Cancel; the row kept after the delete
//   C4  a due copy kept (the deletion not run at load)
//   C5  `removeIn` without the `mp.preview` lock (the delete goes through while a preview tab is open); a due copy deleted although held
//   C6  Welcome's "Delete it now" without the question; closing Welcome deleting the copy; the offer drawn for no copy; "Get started" not marking `mp.welcomed`

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL, SEED_URL } from '../../helpers/urls.js';
import { sealedLocal } from '../../helpers/seal.js';
import { readLocal } from '../../helpers/seed.js';
import { task } from '../classic/store-support.js';
import { copyRow, welcomeCopyText } from '../../../src/ui/data-model.js';
import { PREVIEW_COPY_KEEP_MS } from '../../../src/core/previewcopy.js';
import {
  databaseNames, downloadOf, firstLoadOf, noWebGL, openData, seedApp, seedPreviewDb, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the copy's files can't be seeded and the real store is read-only (first-load)";
const NOW = new Date(2026, 11, 20, 12, 0, 0);
const DAY = 86400000;
const TODAY = '2026-12-20';
const FIXTURE = 'v1-classic-shared-files';
const ICON = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/** The copy's list: a task with an icon and an attachment only the copy holds, and a task that uses a file of the real store (`f_sharedatt`). */
const copyTasks = () => [
  task('t_copy_a', 'Only in the preview', { iconId: 'f_copyicon1', attachments: [{ id: 'f_copyatt01', name: 'copy.txt', type: 'text/plain' }] }),
  task('t_copy_b', 'Shares a file with the real list', { attachments: [{ id: 'f_sharedatt', name: 'shared.txt', type: 'text/plain' }] }),
];
const copyFiles = () => [
  { id: 'f_copyicon1', name: 'copy-dot.png', type: 'image/png', base64: ICON },
  { id: 'f_copyatt01', name: 'copy.txt', type: 'text/plain', text: 'bytes only the copy holds' },
];
const copyKv = (extra = {}) => ({ ...sealedLocal(copyTasks()), 'preview.copiedAt': String(NOW.getTime() - 3 * DAY), ...extra });

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const hasCopy = async (page) => (await databaseNames(page)).includes('mpPreview');
const ask = (page) => page.getByRole('dialog', { name: 'Delete the preview copy?', exact: true });
/** `preview.deleteAfter` as the copy stores it (null when absent), read straight from `mpPreview`'s `kv`. */
const deleteAfterOf = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open('mpPreview');
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const get = db.transaction('kv').objectStore('kv').get('preview.deleteAfter');
    get.onsuccess = () => { db.close(); resolve(get.result === undefined ? null : get.result.value); };
    get.onerror = () => { db.close(); reject(get.error); };
  };
}));

async function openReal(page) {
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

test('C1. no copy: no row, and looking for one never creates the database, with or without indexedDB.databases', async ({ page, context, browserName }, testInfo) => {
  await seedApp(page, FIXTURE);
  if (browserName === 'webkit') untestable(testInfo, NO_BLOB); // the page boots read-only here; the check does not need a writable store
  expect(await hasCopy(page)).toBe(false);
  await openReal(page);
  const dialog = await openData(page);
  await expect(dialog.locator('h3#data-backups')).toBeVisible();
  await expect(dialog.locator('h3#data-copy')).toBeHidden();
  await expect(dialog.locator('.copy-text')).toBeHidden();
  expect(await hasCopy(page), 'the load made no mpPreview').toBe(false);
  await page.keyboard.press('Escape');

  // a browser with no indexedDB.databases() (Firefox before 126 had none): the check opens without creating, and still finds none
  const second = await context.newPage();
  await noWebGL(second);
  await second.addInitScript(() => { Object.defineProperty(IDBFactory.prototype, 'databases', { value: undefined, configurable: true }); });
  await openReal(second);
  expect(await second.evaluate(() => typeof indexedDB.databases), 'the fallback path is the one taken').toBe('undefined');
  const again = await openData(second);
  await expect(again.locator('h3#data-copy')).toBeHidden();
  expect(await hasCopy(page), 'the fallback made no mpPreview either').toBe(false);
});

test('C2. a copy: its 30 days start at the first real load, the row shows the date, and Export downloads the copy with its own files and the real store\'s', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, FIXTURE);
  await seedPreviewDb(page, { kv: copyKv(), files: copyFiles() });
  expect(await deleteAfterOf(page), 'the copy has no date until a real load finds it').toBeNull();
  await openReal(page);
  const due = NOW.getTime() + PREVIEW_COPY_KEEP_MS;
  await expect.poll(() => deleteAfterOf(page)).toBe(String(due));
  const dialog = await openData(page, 'copy');
  await expect(dialog.locator('.copy-text')).toHaveText(copyRow(due));
  await expect(dialog.locator('.copy-text')).toContainText('Your copy from trying the new version at /next.html. It is deleted automatically on Jan 19, 2027.');
  await expect(dialog.getByRole('button', { name: 'Export', exact: true }).last()).toBeVisible();

  // a second load does not move the date
  await page.keyboard.press('Escape');
  await page.clock.setFixedTime(new Date(NOW.getTime() + 2 * DAY));
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect(await deleteAfterOf(page), 'the 30 days never restart').toBe(String(due));

  const again = await openData(page, 'copy');
  const got = await downloadOf(page, () => again.locator('.kv').filter({ has: page.locator('.copy-text') }).getByRole('button', { name: 'Export', exact: true }).click());
  expect(got.name).toMatch(/^todo-preview-copy-\d{4}-\d{2}-\d{2}\.json$/);
  const file = JSON.parse(got.text);
  expect(file.format).toBe('master-procrastinator');
  expect(file.version).toBe(2);
  expect(file.tasks.map((t) => t.id)).toEqual(['t_copy_a', 't_copy_b']);
  // files are inlined: the copy's own (the icon and the attachment) and the real store's `f_sharedatt`
  const a = file.tasks[0];
  expect(JSON.stringify(a)).toContain(ICON);
  expect(JSON.stringify(a)).toContain(Buffer.from('bytes only the copy holds').toString('base64'));
  expect(JSON.stringify(file.tasks[1])).toContain(Buffer.from('shared bytes').toString('base64'));
  await expect(toastOf(page)).toContainText('Exported todo-preview-copy-');
  expect(await hasCopy(page), 'an export leaves the copy').toBe(true);
});

test('C3. Delete now asks first; Cancel keeps the copy, Delete removes the database and the row', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, FIXTURE);
  await seedPreviewDb(page, { kv: copyKv(), files: copyFiles() });
  await openReal(page);
  const dialog = await openData(page, 'copy');
  await button(dialog, 'Delete now').click();
  const question = ask(page);
  await expect(question).toBeVisible();
  await expect(question).toContainText("It holds the tasks, files and settings you had in the preview. Tasks you added only there are lost unless you export them first. Your real tasks aren't touched.");
  await button(question, 'Cancel').click();
  await expect(question).toHaveCount(0);
  expect(await hasCopy(page), 'Cancel keeps it').toBe(true);
  await expect(dialog.locator('h3#data-copy')).toBeVisible();

  await button(dialog, 'Delete now').click();
  await button(question, 'Delete').click();
  await expect(toastOf(page)).toHaveText('The preview copy is deleted.');
  await expect(dialog.locator('h3#data-copy')).toBeHidden();
  await expect(dialog.locator('h3#data-backups')).toBeFocused();
  await expect.poll(() => hasCopy(page)).toBe(false);
  // the real data is untouched
  expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toContain('t_shared001');
});

test('C4. a copy whose date has come is deleted at the load: no row, no database', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, FIXTURE);
  await seedPreviewDb(page, { kv: copyKv({ 'preview.deleteAfter': String(NOW.getTime() - 1000) }), files: copyFiles() });
  expect(await hasCopy(page)).toBe(true);
  await openReal(page);
  await expect.poll(() => hasCopy(page), 'the load deleted the copy').toBe(false);
  const dialog = await openData(page);
  await expect(dialog.locator('h3#data-backups')).toBeVisible();
  await expect(dialog.locator('h3#data-copy')).toBeHidden();
  await expect(toastOf(page), 'the automatic deletion is silent').toHaveCount(0);
});

test('C5. a preview tab that is open holds the copy: Delete now says to close it first and a due copy stays', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, FIXTURE);
  await seedPreviewDb(page, { kv: copyKv({ 'preview.deleteAfter': String(NOW.getTime() + 5 * DAY) }), files: copyFiles() });
  // a page that holds `mp.preview` for its whole life, as an open preview tab does
  const holder = await context.newPage();
  const seedPattern = `**${SEED_URL}`;
  await holder.route(seedPattern, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>holder</title>' }));
  await holder.goto(SEED_URL);
  await holder.evaluate(() => new Promise((resolve) => {
    navigator.locks.request('mp.preview', () => {
      resolve();
      return new Promise(() => {});
    });
  }));

  await openReal(page);
  const dialog = await openData(page, 'copy');
  await button(dialog, 'Delete now').click();
  await button(ask(page), 'Delete').click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText('Close the preview tab first: it is open in another tab.'); // Changes on purpose in v1.9.0: Report this
  await expect(dialog.locator('h3#data-copy')).toBeVisible();
  expect(await hasCopy(page), 'the copy is still there').toBe(true);
  await page.keyboard.press('Escape');

  // a due copy is not deleted while a preview tab holds it either: it stays, with its row
  const seeder = await context.newPage(); // (not `holder`: seeding navigates, and a navigation would release the lock)
  await seedPreviewDb(seeder, { kv: copyKv({ 'preview.deleteAfter': String(NOW.getTime() - 1000) }) });
  await seeder.close();
  const third = await context.newPage();
  await noWebGL(third);
  await openReal(third);
  const dueDialog = await openData(third, 'copy');
  await expect(dueDialog.locator('h3#data-copy')).toBeVisible();
  expect(await hasCopy(third), 'a due copy is kept while a preview tab is open').toBe(true);

  // the preview tab closes: the delete goes through
  await holder.close();
  await button(dueDialog, 'Delete now').click();
  await button(ask(third), 'Delete').click();
  await expect(toastOf(third)).toHaveText('The preview copy is deleted.');
  await expect.poll(() => hasCopy(third)).toBe(false);
});

test('C6. Welcome offers the copy: Export it, Delete it now asks first, Get started marks it seen; without a copy Welcome is as it was', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, FIXTURE, { seen: false });
  await seedPreviewDb(page, { kv: copyKv(), files: copyFiles() });
  await openReal(page);
  const welcome = page.getByRole('dialog', { name: 'Welcome to the new look', exact: true });
  await expect(welcome).toBeVisible();
  const due = NOW.getTime() + PREVIEW_COPY_KEEP_MS;
  await expect(welcome.locator('.dlg-body p')).toHaveCount(4);
  await expect(welcome.locator('.welcome-copy-text')).toHaveText(welcomeCopyText(due));
  await expect(welcome.locator('.welcome-copy-text')).toContainText('You also have a copy from trying the preview. It may hold tasks you added only there. It is deleted automatically on Jan 19, 2027.');
  await expect(welcome.locator('.welcome-copy').getByRole('button')).toHaveText(['Export it', 'Delete it now']);

  // Export it: the copy's file, Welcome stays
  const got = await downloadOf(page, () => button(welcome, 'Export it').click());
  expect(got.name).toBe(`todo-preview-copy-${TODAY}.json`);
  expect(JSON.parse(got.text).tasks.map((t) => t.id)).toEqual(['t_copy_a', 't_copy_b']);
  await expect(welcome).toBeVisible();

  // Delete it now asks over Welcome; Cancel keeps the copy
  const question = ask(page);
  await button(welcome, 'Delete it now').click();
  await expect(question).toBeVisible();
  await button(question, 'Cancel').click();
  await expect(question).toHaveCount(0);
  expect(await hasCopy(page), 'Cancel keeps the copy').toBe(true);
  await expect(welcome).toBeVisible();
  // the confirm deletes it and the offer says so
  await button(welcome, 'Delete it now').click();
  await button(question, 'Delete').click();
  await expect(welcome.locator('.welcome-copy-text')).toHaveText('The preview copy is deleted.');
  await expect(welcome.locator('.welcome-copy').getByRole('button')).toHaveCount(0);
  await expect.poll(() => hasCopy(page)).toBe(false);

  // Get started closes Welcome and marks it seen
  expect(await readLocal(page, ['mp.welcomed'])).toEqual({});
  await button(welcome, 'Get started').click();
  await expect(welcome).toHaveCount(0);
  expect(await firstLoadOf(page)).toMatchObject({ shown: 'welcome', why: 'returning', saved: true });
  expect((await readLocal(page, ['mp.welcomed']))['mp.welcomed']).toBe('1');
  await page.close(); // the next profiles are seeded over this one's database

  // no copy (the one above is gone): Welcome is v1.3.3's, three paragraphs and no offer
  const third = await context.newPage();
  await noWebGL(third);
  await seedApp(third, FIXTURE, { seen: false });
  await openReal(third);
  const welcome3 = third.getByRole('dialog', { name: 'Welcome to the new look', exact: true });
  await expect(welcome3).toBeVisible();
  await expect(welcome3.locator('.dlg-body p')).toHaveCount(3);
  await expect(welcome3.locator('.welcome-copy')).toHaveCount(0);
  expect(await hasCopy(third)).toBe(false);
  await third.close();

  // closing Welcome never deletes a copy: a second profile with a copy closes it with Esc
  const second = await context.newPage();
  await noWebGL(second);
  await seedApp(second, FIXTURE, { seen: false });
  await seedPreviewDb(second, { kv: copyKv(), files: copyFiles() });
  await openReal(second);
  const welcome2 = second.getByRole('dialog', { name: 'Welcome to the new look', exact: true });
  await expect(welcome2.locator('.welcome-copy')).toBeVisible();
  await second.keyboard.press('Escape');
  await expect(welcome2).toHaveCount(0);
  expect(await firstLoadOf(second)).toMatchObject({ shown: 'welcome', why: 'returning' }); // the first load has finished all it does after the dialog
  expect(await hasCopy(second), 'closing Welcome keeps the copy').toBe(true);
});
