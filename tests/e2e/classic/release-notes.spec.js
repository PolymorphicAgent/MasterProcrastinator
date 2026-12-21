// The release of classic 1.1 (v1.1.6, item 14): what every user's browser does at its first load of the new VERSION.
//   - A returning user whose stored version is 1.0 ({1,0,1}) sees the notes (version-readmes/1.1.md) once: the dialog's title is the
//     path, its heading is the file's, `lastLoadedVersion` becomes VERSION, and a reload shows and fetches nothing.
//   - A user with `noFirstVisit` and no `lastLoadedVersion` (from before 2026-01-14; B4) sees them once too.
//   - A first visit sees About and never requests the notes.
//   - The first 1.1 load over storage that classic 1.0 itself wrote (Chromium only: 1.0 has no path without WebGL, B5, so the 1.0
//     page keeps its WebGL): the notes show once, the only keys that changed are `hw.tasksSeal` and `lastLoadedVersion` (the seal
//     is written for a list that has none: a 1.0 list has never had one), every task and every IndexedDB record is still there, and
//     a reload writes nothing. The `Storage` spy sees `setItem`, `removeItem` and `clear`; `localStorage.lastLoadedVersion = ...` is a
//     property assignment that the spy can't see, so the whole storage is compared before and after as well.
// Classic 1.0 is driven through `page.evaluate` and `element.click()`: its header covers its buttons at narrow widths (B26).
// The notes are the real file: version-notes-support.js only watches the request.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { classicPath, REPO_ROOT } from '../../helpers/paths.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL, classicUrl } from '../../helpers/urls.js';
import path from 'node:path';
import { notesHeading, notesPath, watchVersionNotes } from './version-notes-support.js';
import { LIVE1_URL, PNG_1X1, VERSION_1_0, openLive1, plainOriginPage, storedTasks, waitForLoaded } from './store-support.js';

guard();

const dialog = (page) => page.locator('#readmeModal');
const VERSION_JSON = () => JSON.stringify(classicVersion());
// Changes on purpose at the switch-over (v1.3.9, item 20): classic is at /v1/, so the notes it fetches are /v1/version-readmes/1.1.md, read from v1/'s own copy.
const NOTES = () => fs.readFileSync(classicPath(notesPath()), 'utf8');
const ABOUT_H1 = () => /^# (.+)$/m.exec(fs.readFileSync(classicPath('ABOUT.md'), 'utf8'))[1].trim();

/** Count every request for a path under classic's /v1/version-readmes/ (the watcher of version-notes-support.js sees only this version's file). */
const notesRequests = (page) => {
  const seen = [];
  page.on('request', (r) => { const p = new URL(r.url()).pathname; if (p.startsWith(classicUrl('version-readmes/'))) seen.push(p); });
  return seen;
};

async function expectNotesOnce(page, requests) {
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#readmeDialogTitle')).toHaveText(notesPath());
  await expect(page.locator('#readmeContent h1')).toHaveText(notesHeading());
  await expect(page.locator('#readmeContent')).toContainText('reload');
  expect(requests).toHaveLength(1);
  expect(new URL(requests[0]).pathname).toBe(classicUrl(notesPath()));
}

async function closeAndReload(page, requests) {
  await page.locator('#closeReadmeBtn').click();
  await expect(dialog(page)).toBeHidden();
  const before = requests.length;
  await page.reload();
  await waitForLoaded(page);
  await page.waitForTimeout(300); // the notes, if they were going to open, do so after one fetch
  expect(await dialog(page).evaluate((d) => d.open)).toBe(false);
  expect(requests).toHaveLength(before); // a reload fetches nothing
}

test('the shipped notes are the file of VERSION, and this spec reads the version it ships', () => {
  expect(classicVersion()).toMatchObject({ major: 1, minor: 1 });
  expect(notesPath()).toBe('version-readmes/1.1.md');
  expect(NOTES().startsWith('# Version 1.1\n')).toBe(true);
});

test('a returning user with a stored 1.0 sees the notes once, and the version is recorded', async ({ page }) => {
  const requests = await watchVersionNotes(page);
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: JSON.stringify(VERSION_1_0) } });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await expectNotesOnce(page, requests);
  expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(VERSION_JSON());
  expect((await readLocal(page, ['noFirstVisit'])).noFirstVisit).toBe('true');
  await closeAndReload(page, requests);
  expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(VERSION_JSON());
});

test('a user with noFirstVisit and no lastLoadedVersion sees the notes once', async ({ page }) => {
  const requests = await watchVersionNotes(page);
  await seed(page, { local: { noFirstVisit: 'true' } });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await expectNotesOnce(page, requests);
  expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(VERSION_JSON());
  await closeAndReload(page, requests);
});

test('a first visit sees About and never requests the notes', async ({ page }) => {
  const requests = notesRequests(page);
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
  await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1());
  expect(requests).toEqual([]);
  await page.locator('#closeReadmeBtn').click();
  await page.reload();
  await waitForLoaded(page);
  await page.waitForTimeout(300);
  expect(requests).toEqual([]); // not after the reload either
  expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(VERSION_JSON());
});

/** Count the writes a page makes to localStorage (setItem, removeItem, clear), from its first script on, by key. */
const spyFromStart = (page) => page.addInitScript(() => {
  window.__writes = [];
  const proto = Storage.prototype;
  for (const name of ['setItem', 'removeItem', 'clear']) {
    const original = proto[name];
    proto[name] = function (...args) {
      window.__writes.push(name === 'clear' ? '(clear)' : `${name} ${String(args[0])}`);
      return original.apply(this, args);
    };
  }
});

/** The keys whose value differs between two storages (a key in only one counts). */
const changedKeys = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => before[k] !== after[k]).sort();

/** Classic 1.0 adds a task with an icon and an attachment (the dialog is its own: evaluate and element.click(), B26). */
async function liveAddsTask(old, title) {
  await old.evaluate(() => document.getElementById('newItemBtn').click());
  await expect(old.locator('#itemDialog')).toBeVisible();
  await old.locator('#titleInput').fill(title);
  await old.setInputFiles('#iconInput', { name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1X1, 'base64') });
  await old.setInputFiles('#filesInput', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('a note written by 1.0') });
  await old.evaluate(() => document.getElementById('saveItemBtn').click());
  await expect(old.locator('#itemDialog')).toBeHidden();
  await expect.poll(async () => (await storedTasks(old))?.some((t) => t.title === title && t.iconId && t.attachments.length === 1)).toBe(true);
}

test('the first 1.1 load over storage that classic 1.0 wrote: the notes once, only the seal and lastLoadedVersion written, nothing lost, and a reload writes nothing', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'classic 1.0 has no path without WebGL (B5), which only Chromium gives here');
  // 1.0 is a known user at its own version, so it fetches no notes (B17), and the list has no seal: 1.0 never writes one
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: JSON.stringify(VERSION_1_0) } });
  const old = await openLive1(context);
  expect(new URL(old.url()).pathname).toBe(LIVE1_URL);
  await liveAddsTask(old, 'Written by 1.0');
  await old.close({ runBeforeUnload: true });

  const plain = await plainOriginPage(context);
  const localBefore = await readLocal(plain);
  const filesBefore = await readFiles(plain);
  expect(localBefore['hw.tasksSeal']).toBeUndefined();
  expect(JSON.parse(localBefore.lastLoadedVersion)).toEqual(VERSION_1_0);
  expect(filesBefore).toHaveLength(2);
  const tasksBefore = localBefore['hw.tasks'];
  expect(JSON.parse(tasksBefore).map((t) => t.title)).toEqual(['Written by 1.0']);

  const requests = await watchVersionNotes(page);
  await spyFromStart(page);
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await expectNotesOnce(page, requests);
  await expect(page.locator('#todoList .todo-item .title')).toHaveText(['Written by 1.0']);
  await page.waitForTimeout(500); // anything the load was going to write has been written

  const localAfter = await readLocal(plain);
  expect(changedKeys(localBefore, localAfter)).toEqual(['hw.tasksSeal', 'lastLoadedVersion']);
  expect(localAfter['hw.tasks']).toBe(tasksBefore); // the list is the string 1.0 wrote
  expect(localAfter.lastLoadedVersion).toBe(VERSION_JSON());
  expect(await page.evaluate(() => window.__writes)).toEqual(['setItem hw.tasksSeal']); // the one write a spy can see
  expect(await readFiles(plain)).toEqual(filesBefore); // every record, byte for byte

  // a reload writes nothing: no write at all, no key changed
  await closeAndReload(page, requests);
  expect(await page.evaluate(() => window.__writes)).toEqual([]);
  expect(await readLocal(plain)).toEqual(localAfter);
  expect(await readFiles(plain)).toEqual(filesBefore);
});
