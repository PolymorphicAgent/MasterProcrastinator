// B24 (roadmap §10): in classic, a legacy inline icon or attachment whose move into IndexedDB fails (for example when
// storage is full) was dropped, and the load saved the loss. Fixed: v1.1.2 fixed the icon half (the inline move deletes
// iconDataURL only on an item whose icon put succeeded), and v1.1.3 the attachment half: the move is atomic per item, so a failed
// put leaves the item's inline fields byte for byte and deletes the records already written for it. The two tests that were
// test.fail() until v1.1.3 (the second put fails, every put fails) are plain tests now, next to the first-put test, which has been
// plain since v1.1.2. inline-move.spec.js has the rest of B24's cases.
//
// The legacy fixture has three items with six inline files, moved in this order: icon of "one", one.txt, two-a.txt,
// two-b.txt, icon of "three", three.txt. An init script (added after seed(), which needs IndexedDB itself) makes chosen
// puts fail. After a reload, every inline payload must still be in hw.tasks or in IndexedDB.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { gotoClassic, waitForLoaded } from './ready.js';
import { classicVersion } from '../../helpers/classic-version.js';

// A failed move only logs console.warn('inline files were not moved ...'), which is not a guard problem.
guard();

const fixture = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-bug-b24.json', import.meta.url), 'utf8'));
const LOADED = classicVersion(); // classic's VERSION, so no version notes open

const base64Of = (dataURL) => dataURL.slice(dataURL.indexOf(',') + 1);

/** Every inline file of the fixture as { name, base64 }. */
function expectedInline() {
  const out = [];
  for (const t of fixture.tasks) {
    if (t.iconDataURL) out.push({ name: `${t.title}: icon`, base64: base64Of(t.iconDataURL) });
    for (const a of t.attachments || []) out.push({ name: `${t.title}: ${a.name}`, base64: base64Of(a.dataURL) });
  }
  return out;
}

/** The payloads that are still somewhere: inline in hw.tasks, or as a record in IndexedDB. */
async function survivors(page) {
  const found = new Set((await readFiles(page)).map((f) => f.base64));
  const tasks = JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);
  for (const t of tasks) {
    if (t.iconDataURL) found.add(base64Of(t.iconDataURL));
    for (const a of t.attachments || []) if (a.dataURL) found.add(base64Of(a.dataURL));
  }
  return found;
}

/**
 * Seed the legacy fixture, make the puts numbered in `failing` (1-based; 'all' for every one) throw
 * QuotaExceededError in the app's page, and load classic twice (load, then reload).
 */
async function loadWithFailingPuts(page, failing) {
  await seed(page, { local: { 'hw.tasks': fixture.tasks, noFirstVisit: 'true', lastLoadedVersion: LOADED } });
  await page.addInitScript((failingPuts) => {
    const put = IDBObjectStore.prototype.put;
    let n = 0;
    IDBObjectStore.prototype.put = function (...args) {
      n += 1;
      if (failingPuts === 'all' || failingPuts.includes(n)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put.apply(this, args);
    };
  }, failing);
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(3);
  await page.reload();
  await waitForLoaded(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(3);
}

async function expectNothingLost(page) {
  const found = await survivors(page);
  const lost = expectedInline().filter((f) => !found.has(f.base64)).map((f) => f.name);
  expect(lost).toEqual([]);
}

test('B24: when the second file put fails, no inline icon or attachment is lost', async ({ page }) => {
  await loadWithFailingPuts(page, [2]); // one.txt cannot be moved
  await expectNothingLost(page);
});

test('B24: when the first put (an inline icon) fails, no inline icon or attachment is lost', async ({ page }) => {
  await loadWithFailingPuts(page, [1]); // iconDataURL stays on the item; no save deletes it any more (v1.1.2's patches)
  await expectNothingLost(page);
});

test('B24: when every put fails, no inline icon or attachment is lost', async ({ page }) => {
  await loadWithFailingPuts(page, 'all');
  await expectNothingLost(page);
});

// Control for the three tests above: with no failing put, the same check passes, so it measures what it claims to.
test('B24 control: with no failing put, every inline file ends up in IndexedDB', async ({ page }) => {
  await loadWithFailingPuts(page, []);
  await expectNothingLost(page);
  expect((await readFiles(page)).length).toBe(6);
});
