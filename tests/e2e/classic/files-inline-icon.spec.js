// v1.1.2 (R8, FIL-3): an item whose iconId is set holds no inline icon, whatever iconDataURL it still has.
//  - Save with a chosen icon removes iconDataURL, iconName and iconType in the patch that sets iconId (§4.4 allows it once iconId
//    is set).
//  - The inline move skips an item that has an iconId: no put, no patch.
// Each half has its own test, and each fails when only that half is taken out (see the commit message of R8): the first test
// (a new icon chosen on an item that has both an iconId and a leftover iconDataURL) fails without the removal in Save, the second
// (a seeded item with both fields) fails without the move's skip. v1.1.3's "holds inline data" uses the same rule.
//
// Changes on purpose in v1.1.3 (B24's read-only gate): v1.1.2's FIL-3 test chose a new icon for an item whose move had failed (its
// icon still inline, no iconId) and saved it. Such an item is read-only now: openEditor shows the alert and no dialog opens, and the
// inline icon stays byte for byte. R8's first half keeps its own test, on a seeded item with both fields (which isn't read-only).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { PNG_1X1, cardOf, seedSealed, storedRaw, storedTasks, task, waitForLoaded } from './store-support.js';
import { png, storedFiles } from './files-support.js';
import { queuedIds } from './queue-support.js';

guard();

const OLD_ICON = `data:image/png;base64,${PNG_1X1}`;
// an item as classic wrote it before it kept files in IndexedDB: no iconId, the icon inline
const inlineTask = () => {
  const { iconId, ...legacy } = task('t_ic1', 'Inline icon', { iconDataURL: OLD_ICON, iconName: 'old.png', iconType: 'image/png' });
  return legacy;
};

characterize((base) => {
  test('FIL-3: an inline icon whose first put failed: the item is read-only (openEditor says why, no dialog opens) and the icon stays inline byte for byte', async ({ page }) => {
    await seedSealed(page, [inlineTask()]);
    // the first put of the first load fails (the move of the inline icon); a reload (the same session) works
    await page.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (!sessionStorage.getItem('__failed')) {
          sessionStorage.setItem('__failed', '1');
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        }
        return put.apply(this, args);
      };
    });
    const before = await storedRaw(page, 'hw.tasks');
    const alerts = [];
    page.on('dialog', async (dialog) => { alerts.push({ type: dialog.type(), message: dialog.message() }); await dialog.accept(); });
    await page.goto(base);
    await waitForLoaded(page);
    const [t] = await storedTasks(page);
    expect(t.iconDataURL).toBe(OLD_ICON); // the move failed: the icon stays inline
    expect(t.iconId ?? null).toBeNull();
    expect(await storedFiles(page)).toEqual([]);

    // editing it is refused: the alert, and no dialog
    await cardOf(page, 'Inline icon').locator('.edit-btn').click();
    await expect.poll(() => alerts.length).toBe(1);
    expect(alerts[0].type).toBe('alert');
    expect(alerts[0].message).toBe("This task still holds files that couldn't be moved into storage (browser storage is full), so it can't be changed until a reload moves them. You can still export it, or delete it.");
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect(await storedRaw(page, 'hw.tasks')).toBe(before);
    expect(await storedFiles(page)).toEqual([]);

    // a reload with storage working moves it: nothing was lost
    await page.reload();
    await waitForLoaded(page);
    const [moved] = await storedTasks(page);
    expect(moved.iconId).toMatch(/^f_[a-z0-9]+$/);
    expect(moved).not.toHaveProperty('iconDataURL');
    expect((await storedFiles(page)).map((f) => [f.id, f.name])).toEqual([[moved.iconId, 'old.png']]);
  });

  test('R8: a new icon chosen on an item with both an iconId and a leftover iconDataURL (not read-only): it is stored, and iconDataURL, iconName and iconType are gone', async ({ page }) => {
    const list = [task('t_ic3', 'Both, to edit', { iconId: 'f_have', iconDataURL: OLD_ICON, iconName: 'old.png', iconType: 'image/png' })];
    await seedSealed(page, list, { files: [{ id: 'f_have', name: 'have.png', type: 'image/png', base64: png(2, 2, [30, 30, 200]).toString('base64') }] });
    await page.goto(base);
    await waitForLoaded(page);

    await cardOf(page, 'Both, to edit').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible(); // it holds no inline icon, so it isn't read-only
    await page.setInputFiles('#iconInput', { name: 'new.png', mimeType: 'image/png', buffer: png(2, 2, [200, 30, 30]) });
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expect.poll(async () => (await storedTasks(page))[0].iconId).toMatch(/^f_[a-z0-9]+$/);
    let [t] = await storedTasks(page);
    const chosenId = t.iconId;
    expect(chosenId).not.toBe('f_have');
    expect(t).not.toHaveProperty('iconDataURL'); // removed in the patch that set iconId
    expect(t).not.toHaveProperty('iconName');
    expect(t).not.toHaveProperty('iconType');
    expect(await queuedIds(page)).toEqual(['f_have']); // the replaced icon is queued, not deleted at once (§4.8)

    // a reload: the load has nothing to move, and the chosen icon stays
    await page.reload();
    await waitForLoaded(page);
    [t] = await storedTasks(page);
    expect(t.iconId).toBe(chosenId);
    expect(t).not.toHaveProperty('iconDataURL');
    await expect(cardOf(page, 'Both, to edit').locator('.icon')).toHaveAttribute('alt', 'new.png');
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
    await page.goto(base);
    await waitForLoaded(page);

    expect(await page.evaluate(() => window.__writes.filter((k) => k.startsWith('hw.tasks')))).toEqual([]); // neither the list nor its seal
    expect(await storedRaw(page, 'hw.tasks')).toBe(before);
    expect((await storedFiles(page)).map((f) => f.id)).toEqual(['f_have']); // no put: no new record
    await expect(cardOf(page, 'Both').locator('.icon')).toHaveAttribute('alt', 'have.png');
  });
});
