// B23 (roadmap §10): in classic, if IndexedDB fails (or is slow) to open, loadLocal() awaits openDB() before it reads
// hw.tasks, so the task list stays empty in memory, and the next render, tab switch, unload or 20-minute tick saved the
// empty list over the stored tasks. Fixed in v1.1.2 (hw.tasks is read before IndexedDB is opened, and nothing writes on
// render, focus, visibility change, unload or the tick).
//
// The five tests below are about the writers, and the store part of v1.1.2 removed them (js/store.js is the only writer, and
// only a mutation commits, and a mutation is refused until the load has finished), so they are plain tests now. The sync part
// reads hw.tasks before IndexedDB is opened, so the list shows while the open fails or hangs (the first test below and
// sync-load.spec.js), handles the failed open (the cached promise settles, the notice says why) and times the open out after
// about 5 s; the guard allowance that this spec once had is gone with it (a failed open no longer rejects the start-up chain).
//
// An init script makes indexedDB.open fail. It is added after seed() (which needs IndexedDB itself), so only the app's
// own load is affected. Each test then triggers one of the writers and asserts that hw.tasks is byte-identical.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';
import { noWebGL } from './store-support.js';

guard();

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b23.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open
const SEEDED = JSON.stringify(fixture.tasks); // what seed() writes: JSON.stringify of the array

/** Seed, make indexedDB.open fail from now on, and load classic. Returns the stored hw.tasks. */
async function loadWithBrokenIndexedDB(page, { clock = false } = {}) {
  await seed(page, { local: { 'hw.tasks': fixture.tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED } });
  await page.addInitScript(() => {
    // A request that fails at once, the way a blocked or corrupt database does.
    IDBFactory.prototype.open = function () {
      const request = { error: new DOMException('Simulated IndexedDB failure', 'UnknownError') };
      setTimeout(() => request.onerror && request.onerror({ target: request }), 0);
      return request;
    };
  });
  if (clock) await page.clock.install(); // the 20-minute setInterval runs on a fake clock
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#newItemBtn')).toBeVisible();
  // Preconditions: the list shows although IndexedDB failed (hw.tasks is read before it is opened), and nothing has written yet.
  // What the tests assert is the byte-identical hw.tasks after each writer.
  await waitForLoaded(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
  await expect(page.locator('#completedList .todo-item')).toHaveCount(1);
  expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe(SEEDED);
}

const stored = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];

test('B23: with IndexedDB failing, hiding the tab does not overwrite hw.tasks', async ({ page }) => {
  await loadWithBrokenIndexedDB(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange')); // classic saves here
  });
  expect(await stored(page)).toBe(SEEDED);
});

test('B23: with IndexedDB failing, showing the tab again does not overwrite hw.tasks', async ({ page }) => {
  await loadWithBrokenIndexedDB(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange')); // classic calls render(), which saves
  });
  expect(await stored(page)).toBe(SEEDED);
});

test('B23: with IndexedDB failing, the 20-minute tick does not overwrite hw.tasks', async ({ page }) => {
  await loadWithBrokenIndexedDB(page, { clock: true });
  await page.clock.fastForward('20:30'); // periodicTasks() calls render(), which saves
  expect(await stored(page)).toBe(SEEDED);
});

test('B23: with IndexedDB failing, typing in the title filter (a render) does not overwrite hw.tasks', async ({ page }) => {
  await loadWithBrokenIndexedDB(page);
  await page.locator('#searchInput').fill('x');
  expect(await stored(page)).toBe(SEEDED);
});

test('B23: with IndexedDB failing, closing the page (unload) does not overwrite hw.tasks', async ({ page, context }) => {
  await loadWithBrokenIndexedDB(page);
  await page.close({ runBeforeUnload: true });
  // Read in a fresh page of the same origin after the close (no wait that swallows its timeout, then a read in another tab).
  const reader = await context.newPage();
  await noWebGL(reader);
  await reader.goto(CLASSIC_URL);
  expect(await stored(reader)).toBe(SEEDED);
});
