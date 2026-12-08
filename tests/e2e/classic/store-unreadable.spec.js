// v1.1.2 (brief item 2, "if the stored list is unreadable, the unreadable rule wins"; item 6's rule that an unreadable list is
// never written): unreadable data and the seal. Unreadable = present, not '', and not JSON.parse-able to an array. The
// notice and "Export raw data" are in sync-notices.spec.js; here only what is stored and what the tab does is checked.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { sealOf } from '../../helpers/seal.js';
import {
  LOADED, answer, answerQuestion, cardOf, expectQuestion, openLive1, plainOriginPage, raw, renameIn, seedSealed, storedRaw, task, tap,
  untilKey, waitForLoaded, watchDialogs, writeKey,
} from './store-support.js';

guard();

const L1 = () => [task('t_un1', 'Alpha'), task('t_un2', 'Beta')];

test('a corrupt hw.tasks with a stale seal on load: no marker, no reseal, no write, only the unreadable state', async ({ page }) => {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': '[{"id":"t_x","tit', 'hw.tasksSeal': '9:12345678' } });
  const dialogs = answer(page, true);
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page); // state.loaded is true on this path too
  expect(await page.evaluate(() => state.unreadable)).toBe(true);
  await page.waitForTimeout(400); // longer than the 250 ms re-read a mismatch would have waited: nothing is going to happen
  expect(await storedRaw(page)).toBe('[{"id":"t_x","tit');
  expect(await storedRaw(page, 'hw.tasksSeal')).toBe('9:12345678');
  expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined();
  expect(dialogs).toEqual([]);
});

test('a corrupt list arriving live: no Put back, the tab enters the unreadable state, keeps showing the last readable list, and refuses mutations', async ({ page, context }) => {
  await seedSealed(page, L1());
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const dialogs = answer(page, true);
  const other = await plainOriginPage(context);
  await writeKey(other, 'hw.tasks', '[oops'); // an old tab's write that is not even a list
  await page.waitForFunction(() => state.unreadable === true);
  await page.waitForTimeout(400); // past the 250 ms of a mismatch: still no prompt
  expect(dialogs).toEqual([]);
  expect(await storedRaw(page)).toBe('[oops'); // never written over
  expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined();
  await expect(page.locator('#todoList .todo-item .title')).toHaveText(['Alpha', 'Beta']); // the last readable list stays on screen

  // every mutation is refused: the checkbox puts itself back, New Task does not open, Delete changes nothing
  await tap(cardOf(page, 'Alpha').locator('.check'));
  await expect(cardOf(page, 'Alpha').locator('.check')).not.toBeChecked();
  await tap(page.locator('#newItemBtn'));
  await expect(page.locator('#itemDialog')).toBeHidden();
  expect(await storedRaw(page)).toBe('[oops');
  expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(raw(L1())));
});

for (const staleSeal of [false, true]) {
  test(`a valid list without a matching seal arriving at a tab that loaded unreadable data is adopted without a question, and resealed (${staleSeal ? 'a stale seal' : 'no seal'})`, async ({ page, context }) => {
    await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': 'garbage', ...(staleSeal ? { 'hw.tasksSeal': '9:12345678' } : {}) } });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    expect(await page.evaluate(() => state.unreadable)).toBe(true);
    const dialogs = answer(page, true);
    const other = await plainOriginPage(context);
    const fixed = raw(L1());
    await writeKey(other, 'hw.tasks', fixed);
    await untilKey(page, 'hw.tasksSeal', sealOf(fixed)); // resealed after the 250 ms re-read
    await expect(page.locator('#todoList .todo-item .title')).toHaveText(['Alpha', 'Beta']);
    expect(await page.evaluate(() => state.unreadable)).toBe(false);
    expect(dialogs).toEqual([]);
    expect(await storedRaw(page)).toBe(fixed);
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined();
    // and the tab can mutate again
    await tap(cardOf(page, 'Alpha').locator('.check'));
    await expect(page.locator('#completedList .todo-item')).toHaveCount(1);
  });
}

test('a tab that entered the unreadable state live, then a classic 1.0 write of a readable list: the Put back question (a dialog of the page), and "Put back" restores the last sealed list', async ({ page, context }) => {
  await seedSealed(page, L1());
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const old = await openLive1(context); // 1.0 holds L1
  const dialogs = watchDialogs(page);
  await renameIn(page, 'Alpha', 'Alpha edited'); // A's last sealed list is now L2
  const sealed = await storedRaw(page);
  expect(dialogs).toEqual([]);

  const other = await plainOriginPage(context);
  await writeKey(other, 'hw.tasks', '[oops');
  await page.waitForFunction(() => state.unreadable === true);
  expect(dialogs).toEqual([]);

  await old.locator('#searchInput').fill('a'); // 1.0's render saves its stale list over the corrupt string: readable, but not sealed
  await expectQuestion(page);
  await answerQuestion(page, true);
  await expect.poll(() => storedRaw(page)).toBe(sealed); // Put back: the last sealed list is back, byte for byte
  expect(dialogs).toEqual([]); // no browser dialog
  expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(sealed));
  expect(await page.evaluate(() => state.unreadable)).toBe(false);
  await expect(page.locator('#todoList .todo-item .title').first()).toHaveText('Alpha edited');
});
