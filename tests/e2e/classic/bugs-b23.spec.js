// B23 (roadmap §10): in classic, if IndexedDB fails (or is slow) to open, loadLocal() awaits openDB() before it reads
// hw.tasks, so the task list stays empty in memory, and the next render, tab switch, unload or 20-minute tick saves the
// empty list over the stored tasks. Fixed in v1.1.2 (hw.tasks is read before IndexedDB is opened).
//
// An init script makes indexedDB.open fail. It is added after seed() (which needs IndexedDB itself), so only the app's
// own load is affected. Each test then triggers one of the writers and asserts that hw.tasks is byte-identical.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';

// The failed open rejects loadLocal(), which makes the start-up async function reject: an unhandled rejection that is
// part of the bug (the load never reaches render() or the particles).
guard({ allow: [{ match: /Simulated IndexedDB failure/, reason: 'B23: openDB() rejects, and nothing in the start-up chain handles it' }] });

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
  // Precondition: nothing has written yet. What the tests assert is the byte-identical hw.tasks after each writer, whether
  // or not the list shows (it stays empty today and is drawn once v1.1.2 reads hw.tasks first).
  expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe(SEEDED);
}

const stored = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];

test.fail('B23: with IndexedDB failing, hiding the tab does not overwrite hw.tasks', async ({ page }) => {
  await loadWithBrokenIndexedDB(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange')); // classic saves here
  });
  expect(await stored(page)).toBe(SEEDED);
});

test.fail('B23: with IndexedDB failing, showing the tab again does not overwrite hw.tasks', async ({ page }) => {
  await loadWithBrokenIndexedDB(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange')); // classic calls render(), which saves
  });
  expect(await stored(page)).toBe(SEEDED);
});

test.fail('B23: with IndexedDB failing, the 20-minute tick does not overwrite hw.tasks', async ({ page }) => {
  await loadWithBrokenIndexedDB(page, { clock: true });
  await page.clock.fastForward('20:30'); // periodicTasks() calls render(), which saves
  expect(await stored(page)).toBe(SEEDED);
});

test.fail('B23: with IndexedDB failing, typing in the title filter (a render) does not overwrite hw.tasks', async ({ page }) => {
  await loadWithBrokenIndexedDB(page);
  await page.locator('#searchInput').fill('x');
  expect(await stored(page)).toBe(SEEDED);
});

test.fail('B23: with IndexedDB failing, closing the page (unload) does not overwrite hw.tasks', async ({ page, context }) => {
  await loadWithBrokenIndexedDB(page);
  const reader = await context.newPage();
  await reader.goto(CLASSIC_URL); // a second page on the origin, to read storage after the first one is gone
  // A write by the closing page reaches the reader's renderer a moment later, and a read in between would see the seeded
  // text and let this test.fail() pass by accident. So the reader listens for the storage event first (up to 3 s; a fixed
  // app writes nothing, and no event comes).
  await reader.evaluate(() => {
    window.__tasksWrites = 0;
    window.addEventListener('storage', (e) => {
      if (e.key === 'hw.tasks') window.__tasksWrites++;
    });
  });
  await page.close({ runBeforeUnload: true });
  await reader.waitForFunction(() => window.__tasksWrites > 0, null, { timeout: 3000 }).catch(() => {});
  expect(await stored(reader)).toBe(SEEDED);
});
