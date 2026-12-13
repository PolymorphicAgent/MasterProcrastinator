// v1.1.2: the two actions that used to end in silence when hw.tasks is unreadable.
//  - R11 (LOOK-1): Export of a tab that loaded unreadable data holds no list, so it writes no file (an empty todo-list.json would
//    look like a backup) and alerts, pointing to "Export raw data". A tab that became unreadable while open still has the list it
//    shows (brief item 2) and exports it.
//  - R12 (LOOK-5): Save in the item dialog of a tab that became unreadable while it was open alerts once and keeps the dialog open
//    with its input; nothing is written.
// The notice itself, "Export raw data" and the blocked actions are in sync-notices.spec.js.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { exportJson } from './files-support.js';
import { settle } from './bugs1-support.js'; // time for something that must NOT happen (a download, a second alert) to show up
import { LOADED, answer, plainOriginPage, seedSealed, storedRaw, task, waitForLoaded, writeKey } from './store-support.js';

guard();

const EXPORT_ALERT = "Your saved tasks couldn't be read, so there is nothing to export here. Use Export raw data instead.";
const SAVE_ALERT = "Your saved tasks couldn't be read, so this change wasn't saved. Use Export raw data instead.";
const L2 = () => [task('t_ua1', 'Alpha'), task('t_ua2', 'Beta', { completed: true })];

test.describe('Export (R11)', () => {
  test('a tab that loaded unreadable data: Export alerts, writes no file, and the stored text is untouched', async ({ page }) => {
    await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': '[{"id":"t_x","tit' } });
    const seen = answer(page, true);
    const downloads = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    expect(await page.evaluate(() => state.unreadable)).toBe(true);

    await page.locator('#exportBtn').click();
    await expect.poll(() => seen.length).toBe(1);
    expect(seen[0]).toEqual({ type: 'alert', message: EXPORT_ALERT });
    await settle(page, 400);
    expect(downloads).toEqual([]);
    expect(seen).toHaveLength(1);
    expect(await storedRaw(page, 'hw.tasks')).toBe('[{"id":"t_x","tit');
  });

  test('a tab that became unreadable while open still exports the list it shows, with no alert', async ({ page, context }) => {
    await seedSealed(page, L2());
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await expect(page.locator('.todo-item')).toHaveCount(2);
    const seen = answer(page, true);
    const other = await plainOriginPage(context);
    await writeKey(other, 'hw.tasks', '[oops');
    await page.waitForFunction(() => state.unreadable === true);

    const { name, json } = await exportJson(page);
    expect(name).toBe('todo-list.json');
    expect(json.tasks.map((t) => t.title)).toEqual(['Alpha', 'Beta']);
    expect(seen).toEqual([]);
    expect(await storedRaw(page, 'hw.tasks')).toBe('[oops');
  });
});

test('Save in an open item dialog when the tab becomes unreadable: one alert, the dialog stays open with its input, nothing is written (R12)', async ({ page, context }) => {
  await seedSealed(page, L2());
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await page.locator('#newItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.fill('#titleInput', 'Typed while it broke');
  const seen = answer(page, true);

  const other = await plainOriginPage(context);
  await writeKey(other, 'hw.tasks', '[oops'); // an old tab's write that is not even a list
  await page.waitForFunction(() => state.unreadable === true);

  await page.locator('#saveItemBtn').click();
  await expect.poll(() => seen.length).toBe(1);
  expect(seen[0]).toEqual({ type: 'alert', message: SAVE_ALERT });
  await settle(page, 400);
  expect(seen).toHaveLength(1);
  await expect(page.locator('#itemDialog')).toBeVisible();
  await expect(page.locator('#titleInput')).toHaveValue('Typed while it broke');
  await expect(page.locator('#saveItemBtn')).toBeEnabled();
  expect(await storedRaw(page, 'hw.tasks')).toBe('[oops');
});
