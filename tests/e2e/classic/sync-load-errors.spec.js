// v1.1.2 (R4 and R5): what the load misses, and an error in the load.
//
//   - R4: a `storage` event that arrives before `state.loaded` is dropped, so a write another tab made during a slow load reached no
//     listener. When the load finishes, and on pageshow with `persisted` and on visibilitychange to visible, the tab compares the stored
//     hw.tasks with the string it holds and runs the seal check when they differ (js/store.js, storeResync): it adopts what a 1.1 tab
//     wrote, or asks the Put back question for an old tab's write. Nothing is written unless that leads to the question.
//   - R5: an error in the load's render or seal decision never leaves the page inert: `loadLocal` sets `state.loaded` and removes the
//     `loading` class in a `finally`, and `renderItem` shows a `due` or a `description` that isn't a string as empty.
//
// "A slow load" is the one with inline data and an indexedDB.open that never settles (sync-load.spec.js): the list shows, `loading`
// stays on, and the load ends when the page's fake clock passes the 5 s open timeout.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { sealedLocal, sealOf } from '../../helpers/seal.js';
import {
  LOADED, PNG_1X1, answerQuestion, cardOf, expectQuestion, plainOriginPage, raw, seedSealed, spiedWrites, spyWrites, storedRaw, task, tap,
  waitForLoaded, watchDialogs, writeKey,
} from './store-support.js';

// The one console message of the "the render throws once" test is expected there, and silenced only there, and only that text.
guard({
  allow: (testInfo) => (testInfo.title.startsWith('the load\'s render throws once')
    ? [{ match: /R5 test: the load's render throws once/, reason: 'R5: the test makes the first render throw on purpose (an error in the load\'s render)', kind: ['page error', 'console.error'] }]
    : []),
});

const INLINE = () => task('t_le_inline', 'Inline icon', { iconDataURL: `data:image/png;base64,${PNG_1X1}`, iconName: 'i.png', iconType: 'image/png' });
const THREE = () => [INLINE(), task('t_le_b', 'Beta'), task('t_le_c', 'Gamma')];
const OLD = () => [INLINE(), task('t_le_b', 'Beta'), task('t_le_old', 'Only the old tab has this')];
const todoTitles = (page) => page.locator('#todoList .todo-item .title');

/** A slow load: an item holds inline data and indexedDB.open never settles, on a fake clock that keeps time flowing. */
async function slowLoad(page) {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal(THREE()) } });
  await page.addInitScript(() => {
    IDBFactory.prototype.open = function () { return {}; }; // neither onsuccess nor onerror ever fires
  });
  await page.clock.install();
  await page.goto(CLASSIC_URL);
  await expect(todoTitles(page)).toHaveCount(3);
  expect(await page.evaluate(() => state.loaded)).toBe(false);
  await expect(page.locator('body')).toHaveClass(/loading/);
}

async function write11(other, list) {
  const text = raw(list);
  await writeKey(other, 'hw.tasksSeal', sealOf(text));
  await writeKey(other, 'hw.tasks', text);
  return text;
}

test.describe('a write that another tab made during the load (R4)', () => {
  test('the tab shows and holds it once the load has finished, and writes nothing for it', async ({ page, context }) => {
    await slowLoad(page);
    const other = await plainOriginPage(context);
    const written = await write11(other, [...THREE(), task('t_le_new', 'Added by the other tab')]);
    await spyWrites(page);
    await page.clock.fastForward(5100); // the open times out: the load finishes
    await waitForLoaded(page);
    await expect(todoTitles(page)).toHaveText(['Inline icon', 'Beta', 'Gamma', 'Added by the other tab']);
    expect(await page.evaluate(() => storeLastSealed.raw)).toBe(written);
    expect(await storedRaw(page)).toBe(written);
    expect(await spiedWrites(page)).toEqual([]);
  });

  test('an old tab\'s write, then "Put back", keeps it: the last sealed list is the other tab\'s, not the stale one', async ({ page, context }) => {
    await slowLoad(page);
    const dialogs = watchDialogs(page);
    const other = await plainOriginPage(context);
    const written = await write11(other, [...THREE(), task('t_le_new', 'Added by the other tab')]);
    await page.clock.fastForward(5100);
    await waitForLoaded(page);
    await expect(todoTitles(page)).toHaveCount(4);
    await writeKey(other, 'hw.tasks', raw(OLD())); // an old tab's list: no seal update
    await expectQuestion(page);
    await answerQuestion(page, true);
    await expect.poll(() => storedRaw(page)).toBe(written); // the other tab's task is back, not lost
    await expect(todoTitles(page)).toHaveText(['Inline icon', 'Beta', 'Gamma', 'Added by the other tab']);
    expect(dialogs).toEqual([]);
  });

  test('a load that missed nothing writes nothing and shows nothing more (no question, no notice)', async ({ page }) => {
    await seedSealed(page, [task('t_le_x', 'Alpha')]);
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await page.waitForTimeout(400);
    await expect(page.locator('#putBackDialog')).toBeHidden();
    await expect(page.locator('#notice')).toBeHidden();
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined();
  });

  for (const [name, fire] of [
    ['a tab shown again', () => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    }],
    ['a page restored from the back-forward cache', () => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    }],
  ]) {
    test(`${name} takes in a write that no storage event brought`, async ({ page, context }) => {
      await seedSealed(page, [task('t_le_x', 'Alpha')]);
      // the tab gets no storage events (a frozen background tab, a page restored from the cache): the page's listener is never attached,
      // so only the tab's own check can see the other tab's write
      await page.addInitScript(() => {
        const add = window.addEventListener;
        window.addEventListener = function (type, ...rest) { return type === 'storage' ? undefined : add.call(this, type, ...rest); };
      });
      await page.goto(CLASSIC_URL);
      await waitForLoaded(page);
      const other = await plainOriginPage(context);
      const written = await write11(other, [task('t_le_x', 'Alpha'), task('t_le_y', 'Beta')]);
      await expect.poll(() => storedRaw(page)).toBe(written);
      await expect(todoTitles(page)).toHaveCount(1);
      await page.evaluate(fire);
      await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta']);
      expect(await page.evaluate(() => storeLastSealed.raw)).toBe(written);
    });
  }
});

test.describe('an error in the load (R5)', () => {
  for (const [field, value] of [['due', 5], ['description', 5]]) {
    test(`a task whose ${field} is a number: the page loads, the card shows with no ${field === 'due' ? 'date' : 'description'}, and another task's checkbox saves`, async ({ page }) => {
      const list = [task('t_le_odd', 'Odd', { [field]: value }), task('t_le_ok', 'Fine')];
      await seedSealed(page, list);
      await page.goto(CLASSIC_URL);
      await waitForLoaded(page); // state.loaded is true
      await expect(page.locator('body')).not.toHaveClass(/loading/);
      await expect(todoTitles(page)).toHaveText(['Odd', 'Fine']);
      await expect(cardOf(page, 'Odd').locator(field === 'due' ? '.due' : '.desc')).toHaveText('');
      expect(await storedRaw(page)).toBe(raw(list)); // nothing is written back
      await tap(cardOf(page, 'Fine').locator('.check'));
      await expect(page.locator('#completedList .todo-item')).toHaveCount(1);
      const saved = JSON.parse(await storedRaw(page));
      expect(saved.map((t) => t.completed)).toEqual([false, true]);
      expect(saved[0][field]).toBe(value); // the odd value is kept as it was
    });
  }

  test('the load\'s render throws once: the page is not left inert (state.loaded is true, the loading class is gone), and the next render works', async ({ page }) => {
    const list = [task('t_le_dated', 'Dated', { due: '2030-01-02' }), task('t_le_ok', 'Fine')];
    await seedSealed(page, list);
    await page.addInitScript(() => {
      const toLocaleDateString = Date.prototype.toLocaleDateString;
      let thrown = false;
      Date.prototype.toLocaleDateString = function (...args) {
        if (!thrown) { thrown = true; throw new Error('R5 test: the load\'s render throws once'); }
        return toLocaleDateString.apply(this, args);
      };
    });
    await page.goto(CLASSIC_URL);
    // not waitForLoaded: it also waits for the first render's progress bar, and this load's first render is the one that throws
    await page.waitForFunction(() => state.loaded === true);
    await expect(page.locator('body')).not.toHaveClass(/loading/);
    await page.fill('#searchInput', 'fin'); // a render again: it works
    await expect(todoTitles(page)).toHaveText(['Fine']);
    await tap(cardOf(page, 'Fine').locator('.check'));
    await expect(page.locator('#completedList .todo-item')).toHaveCount(1);
    expect(JSON.parse(await storedRaw(page))[1].completed).toBe(true);
  });
});
