// B20 (roadmap §10): a failed save (browser storage full) was silently ignored: saveLocal() caught the exception and only
// logged it, so the user kept working on a list that was not being stored. Fixed in v1.1.2 (brief item 10): a failed hw.tasks
// write (any setItem exception) puts the old seal back and shows alert("Couldn't save: browser storage is full. Export your
// tasks now.") once for the action, and logs nothing to the console (the guard below has no allowance: a console error
// would fail the test). The change stays on screen and in memory, so Export includes it; the next mutation re-reads storage.
// No file record is deleted when the write failed. A failed theme write alerts too (themes: rest-themes.spec.js).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { sealedLocal } from '../../helpers/seal.js';
import { waitForLoaded } from './ready.js';
import { answerDialogs, card, expectLists, fillDialog, storedTasks } from './tasks-support.js';
import { exportJson, storedFiles } from './files-support.js';
import { PNG_1X1, storedRaw } from './store-support.js';

guard();

const LOADED = classicVersion(); // classic's VERSION, so no version notes open
const task = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1700000000000, ...extra });
const FULL = /couldn.?t save: browser storage is full\. export your tasks now\./i;

async function open(page, list, files = []) {
  await seed(page, { local: { ...sealedLocal(list), noFirstVisit: 'true', lastLoadedVersion: LOADED }, files });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await expect(page.locator('.todo-item')).toHaveCount(list.length);
}

/** From now on, every localStorage write whose key is in `keys` (all keys when empty) throws QuotaExceededError, as a full origin does. */
const fillStorage = (page, keys = []) => page.evaluate((only) => {
  const real = Storage.prototype.setItem;
  window.__realSetItem = real;
  Storage.prototype.setItem = function (key, value) {
    if (!only.length || only.includes(key)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    return real.call(this, key, value);
  };
}, keys);

/** Storage has room again. */
const emptyStorage = (page) => page.evaluate(() => { Storage.prototype.setItem = window.__realSetItem; });

test('B20: when storage is full the user is told that the change was not saved, once for the action, and the page carries on', async ({ page }) => {
  const list = [task('t_b20one', 'Save me'), task('t_b20two', 'Other')];
  await open(page, list);
  const dialogs = answerDialogs(page, true);
  expect(dialogs.length).toBe(0); // nothing was wrong while storage worked

  await fillStorage(page);
  await card(page, 'Save me').locator('.check').click(); // a normal change
  await expectLists(page, ['Other'], ['Save me']); // the page itself carries on
  await expect.poll(() => dialogs.length).toBe(1);
  expect(dialogs[0]).toEqual({ type: 'alert', message: "Couldn't save: browser storage is full. Export your tasks now." });

  // one more action, one more alert (once for the action, not once per write)
  await card(page, 'Other').locator('.check').click();
  // (the second mutation re-read storage, which never got the first change, so the screen shows storage plus this change)
  await expectLists(page, ['Save me'], ['Other']);
  await expect.poll(() => dialogs.length).toBe(2);
  expect(dialogs.map((d) => d.type)).toEqual(['alert', 'alert']);
});

test('B20: a failed list write puts the old seal back, so a reload finds the old list and a matching seal', async ({ page }) => {
  await open(page, [task('t_b20one', 'Save me')]);
  const sealBefore = await storedRaw(page, 'hw.tasksSeal');
  const listBefore = await storedRaw(page);
  const dialogs = answerDialogs(page, true);

  await fillStorage(page, ['hw.tasks']); // the seal write goes through, the list write throws
  await card(page, 'Save me').locator('.check').click();
  await expect.poll(() => dialogs.map((d) => d.message).filter((m) => FULL.test(m)).length).toBe(1);
  expect(await storedRaw(page)).toBe(listBefore);
  expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealBefore); // the old seal is back

  await emptyStorage(page);
  await page.reload();
  await waitForLoaded(page);
  await expect(page.locator('#todoList .todo-item .title')).toHaveText(['Save me']); // as stored: not completed
  await expect(page.locator('#notice')).toBeHidden(); // no broken-seal notice
  expect((await storedRaw(page, 'hw.tasksSealBroken')) ?? null).toBeNull();
});

test('B20: the change stays on screen and in the export; the next mutation re-reads storage and writes only its own change', async ({ page }) => {
  const list = [task('t_b20one', 'First'), task('t_b20two', 'Second')];
  await open(page, list);
  const dialogs = answerDialogs(page, true);

  await fillStorage(page);
  await page.locator('#newItemBtn').click();
  await fillDialog(page, { title: 'Made while full' });
  await page.locator('#saveItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden(); // a failed save closes the dialog; the task is on screen
  await expect.poll(() => dialogs.filter((d) => FULL.test(d.message)).length).toBe(1);
  await expectLists(page, ['Made while full', 'First', 'Second'], []);
  expect((await storedTasks(page)).map((t) => t.title)).toEqual(['First', 'Second']); // not stored
  const exported = await exportJson(page);
  expect(exported.json.tasks.map((t) => t.title)).toEqual(['Made while full', 'First', 'Second']); // Export includes it

  // storage has room again: the next mutation re-reads storage and writes only its own change
  await emptyStorage(page);
  await card(page, 'Second').locator('.check').click();
  await expect.poll(async () => (await storedTasks(page)).find((t) => t.id === 't_b20two')?.completed).toBe(true);
  expect((await storedTasks(page)).map((t) => t.title)).toEqual(['First', 'Second']);
  await expectLists(page, ['First'], ['Second']); // memory is the written list
  expect(dialogs.filter((d) => FULL.test(d.message))).toHaveLength(1); // and no second alert
});

test('B20: a delete whose write failed deletes no file record', async ({ page }) => {
  const list = [task('t_b20files', 'Has files', { iconId: 'f_b20icon', attachments: [{ id: 'f_b20att', name: 'a.txt', type: 'text/plain' }] })];
  await open(page, list, [
    { id: 'f_b20icon', name: 'i.png', type: 'image/png', base64: PNG_1X1 },
    { id: 'f_b20att', name: 'a.txt', type: 'text/plain', text: 'attachment' },
  ]);
  const dialogs = answerDialogs(page, true);

  await fillStorage(page);
  await card(page, 'Has files').locator('.delete-btn').click();
  await expect.poll(() => dialogs.some((d) => FULL.test(d.message))).toBe(true);
  await page.waitForTimeout(300); // a deletion would have been started by now
  expect((await storedFiles(page)).map((f) => f.id)).toEqual(['f_b20att', 'f_b20icon']);
  expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Has files']);
});
