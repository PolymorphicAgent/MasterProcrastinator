// v1.1.2 (R8, FIL-3): an item whose iconId is set holds no inline icon, whatever iconDataURL it still has.
//  - Save with a chosen icon removes iconDataURL, iconName and iconType in the patch that sets iconId (§4.4 allows it once iconId
//    is set).
//  - The inline move skips an item that has an iconId: no put, no patch.
// Each half has its own test, and each fails when only that half is taken out (see the commit message of R8): the first test
// (a new icon chosen on an item that kept its inline icon) fails without the removal in Save, the second (a seeded item with both
// fields) fails without the move's skip. v1.1.3's "holds inline data" uses the same rule.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { PNG_1X1, cardOf, seedSealed, storedRaw, storedTasks, tap, task, waitForLoaded } from './store-support.js';
import { png, storedFiles } from './files-support.js';

guard();

const OLD_ICON = `data:image/png;base64,${PNG_1X1}`;
// an item as classic wrote it before it kept files in IndexedDB: no iconId, the icon inline
const inlineTask = () => {
  const { iconId, ...legacy } = task('t_ic1', 'Inline icon', { iconDataURL: OLD_ICON, iconName: 'old.png', iconType: 'image/png' });
  return legacy;
};

test('FIL-3: an inline icon whose first put failed, then a new icon chosen and saved: the chosen icon is stored and shown after a reload, nothing inline remains and no file is orphaned', async ({ page }) => {
  await seedSealed(page, [inlineTask()]);
  // the first put of the page fails (the load's move of the inline icon), every later one works
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    let n = 0;
    IDBObjectStore.prototype.put = function (...args) {
      n += 1;
      if (n === 1) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  let [t] = await storedTasks(page);
  expect(t.iconDataURL).toBe(OLD_ICON); // the move failed: the icon stays inline
  expect(t.iconId ?? null).toBeNull();
  expect(await storedFiles(page)).toEqual([]);

  // choose a new icon for it and save
  await tap(cardOf(page, 'Inline icon').locator('.edit-btn'));
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.setInputFiles('#iconInput', { name: 'new.png', mimeType: 'image/png', buffer: png(2, 2, [200, 30, 30]) });
  await tap(page.locator('#saveItemBtn'));
  await expect(page.locator('#itemDialog')).toBeHidden();
  await expect.poll(async () => (await storedTasks(page))[0].iconId).toMatch(/^f_/);
  [t] = await storedTasks(page);
  const chosenId = t.iconId;
  expect(t).not.toHaveProperty('iconDataURL'); // removed in the patch that set iconId
  expect(t).not.toHaveProperty('iconName');
  expect(t).not.toHaveProperty('iconType');

  // a reload: the load has nothing to move, and the chosen icon stays
  await page.reload();
  await waitForLoaded(page);
  [t] = await storedTasks(page);
  expect(t.iconId).toBe(chosenId);
  expect(t).not.toHaveProperty('iconDataURL');
  expect((await storedFiles(page)).map((f) => [f.id, f.name])).toEqual([[chosenId, 'new.png']]); // no orphan, nothing replaced
  await expect(cardOf(page, 'Inline icon').locator('.icon')).toHaveAttribute('alt', 'new.png');
});

test('R8: a seeded item with both an iconId and an iconDataURL: the load writes nothing for it and shows the iconId icon', async ({ page }) => {
  const list = [task('t_ic2', 'Both', { iconId: 'f_have', iconDataURL: OLD_ICON, iconName: 'old.png', iconType: 'image/png' })];
  await seedSealed(page, list, { files: [{ id: 'f_have', name: 'have.png', type: 'image/png', base64: png(2, 2, [30, 30, 200]).toString('base64') }] });
  // every write of the page to localStorage, from its first script on
  await page.addInitScript(() => {
    window.__writes = [];
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      window.__writes.push(String(key));
      return setItem.call(this, key, value);
    };
  });
  const before = await storedRaw(page, 'hw.tasks');
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);

  expect(await page.evaluate(() => window.__writes.filter((k) => k.startsWith('hw.tasks')))).toEqual([]); // neither the list nor its seal
  expect(await storedRaw(page, 'hw.tasks')).toBe(before);
  expect((await storedFiles(page)).map((f) => f.id)).toEqual(['f_have']); // no put: no new record
  await expect(cardOf(page, 'Both').locator('.icon')).toHaveAttribute('alt', 'have.png');
});
