// v1.1.2 (brief items 1 and 2): classic 1.0 (/__dev/ref/live1.0/, the code the live site serves until CP-1, fully booted) is the
// old writer the seal exists for. It keeps its list in memory and writes it, unsealed, on render, on visibilitychange, on unload
// and on its 20-minute tick. Classic 1.1 (tab A) sees a list whose seal does not match, waits 250 ms, shows the tasks it held,
// and asks "Put back the tasks shown here?" in a dialog of the page (v1.1.2, R2): "Put back" writes the last sealed list again, "Keep
// the other tab's list" keeps what 1.0 wrote and reseals it. A browser confirm() never appears.
// 1.0 has no `state.loaded`: its own boot signs are the first render and the particle scene (store-support.js openLive1).
//
// The 20-minute tick runs on a fake clock: the clock is installed on the context before any page opens, so it is the
// context's clock (time keeps flowing, and fastForward jumps it).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { sealOf } from '../../helpers/seal.js';
import {
  answerQuestion, countQuestions, expectQuestion, openLive1, plainOriginPage, putBackDialog, questionsAsked, raw, renameIn,
  seedSealed, storedRaw, storedTasks, storedTitles, task, waitForLoaded, watchDialogs, writeKey,
} from './store-support.js';

guard(); // both pages are in the test's context; classic 1.0 logs console lines but no errors

const LIST = () => [task('t_l1a', 'Alpha'), task('t_l1b', 'Beta'), task('t_l1c', 'Gamma', { completed: true })];
const EDIT = 'Alpha edited in 1.1';

/** Classic 1.1 (tab A, `page`) and classic 1.0 (P) both load the sealed list; then A edits "Alpha": P is stale. */
async function staleOldTab({ page, context }) {
  await page.clock.install();
  await seedSealed(page, LIST());
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const old = await openLive1(context);
  // 1.0's own load wrote the same text, so the seal still matches and A has nothing to say
  expect(await storedRaw(page)).toBe(raw(LIST()));
  const dialogs = watchDialogs(page);
  await renameIn(page, 'Alpha', EDIT);
  const edited = await storedRaw(page);
  expect(edited).toContain(EDIT);
  expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(edited));
  expect(dialogs).toEqual([]);
  await countQuestions(page);
  return { a: page, old, dialogs, edited };
}

/** Every writer of classic 1.0 that stores its in-memory list. */
const WRITERS = {
  'a render (typing in the title filter)': (old) => old.locator('#searchInput').fill('a'),
  'the visibilitychange save when the tab is hidden': (old) => old.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  }),
  'closing the tab (unload)': (old) => old.close({ runBeforeUnload: true }),
  'the 20-minute tick (fake clock)': (old) => old.clock.fastForward('20:30'),
};

test.describe('classic 1.0 writes its stale list, and "Put back" restores the edits of this tab', () => {
  for (const [name, write] of Object.entries(WRITERS)) {
    test(name, async ({ page, context }) => {
      const { a, old, dialogs, edited } = await staleOldTab({ page, context });
      await write(old);

      // A: the stored list is now 1.0's old one with A's seal; after 250 ms A shows what it held and asks once, in its own dialog;
      // "Put back" puts it back
      await expectQuestion(a);
      expect(await storedRaw(a)).not.toBe(edited); // nothing is written until a button is clicked
      await answerQuestion(a, true);
      await expect.poll(() => storedRaw(a)).toBe(edited); // the exact string of the last sealed list, written again
      expect(await storedRaw(a, 'hw.tasksSeal')).toBe(sealOf(edited));
      await expect(a.locator('#todoList .todo-item .title').first()).toHaveText(EDIT);
      expect(await storedRaw(a, 'hw.tasksSealBroken')).toBeUndefined(); // the marker is for a mismatch on load
      expect(await questionsAsked(a)).toBe(1); // no second question
      await expect(putBackDialog(a)).toBeHidden();
      expect(dialogs).toEqual([]); // and no browser dialog
    });
  }
});

test('a cancelled Put back keeps what 1.0 wrote and reseals it; the next delete decides at once with no prompt, and a reload shows no notice', async ({ page, context }) => {
  await page.clock.install();
  await seedSealed(page, LIST());
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const old = await openLive1(context);
  const dialogs = watchDialogs(page);
  await renameIn(page, 'Alpha', EDIT);
  await countQuestions(page);
  await old.locator('#searchInput').fill('a'); // 1.0 writes its stale list

  await expectQuestion(page);
  await answerQuestion(page, false); // "Keep the other tab's list"
  // Keep: the stored list is 1.0's (without the edit), now sealed, and tab A shows it, with the notice that says to close the other tab
  await expect(page.locator('#notice')).toContainText('Another tab running an older version changed your tasks');
  await expect.poll(async () => (await storedTitles(page))).toEqual(['Alpha', 'Beta', 'Gamma']);
  await expect.poll(async () => storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(await storedRaw(page)));
  await expect(page.locator('#todoList .todo-item .title')).toHaveText(['Alpha', 'Beta']);

  // the next mutation is synchronous: it has decided when the evaluate returns, no timer, no queue, no second question. (The question
  // is a dialog of the page, not a browser dialog, so no settle follows it.)
  const outcome = await page.evaluate(() => {
    const id = state.tasks.find((t) => t.title === 'Beta').id;
    deleteTask(id, false);
    return { titles: JSON.parse(localStorage.getItem('hw.tasks')).map((t) => t.title), queued: storeQueue.length, deciding: storeDeciding };
  });
  expect(outcome).toEqual({ titles: ['Alpha', 'Gamma'], queued: 0, deciding: false });
  expect(await questionsAsked(page)).toBe(1);
  expect(dialogs).toEqual([]);

  // a reload: the stored list is sealed, so there is no prompt and no notice. Changes on purpose in v1.1.4 (B33): the marker is there,
  // written by Keep (which resealed 1.0's list), and the reload leaves it as it is
  await page.reload();
  await waitForLoaded(page);
  expect(Number(await storedRaw(page, 'hw.tasksSealBroken'))).toBeGreaterThan(0);
  expect(await storedTitles(page)).toEqual(['Alpha', 'Gamma']);
  await expect(page.locator('#notice')).toBeHidden();
  expect(dialogs).toEqual([]);
});

test('data written by classic 1.1 loads and saves in classic 1.0: the tasks show, and its own save keeps the 1.1 fields', async ({ page, context }) => {
  const list = [
    task('t_l2a', 'With 1.1 fields', { updatedAt: 1757450000123, completedAt: null, kind: 'task', reminders: [15, 60] }),
    task('t_l2b', 'Completed one', { completed: true, completedAt: 1757450000999, updatedAt: 1757450000999 }),
  ];
  await seedSealed(page, list);
  const old = await openLive1(context);
  await expect(old.locator('.todo-item .title')).toHaveText(['With 1.1 fields', 'Completed one']);
  await old.locator('#searchInput').fill('with'); // 1.0 renders, and its render saves
  await expect(old.locator('.todo-item')).toHaveCount(1);
  // 1.0 keeps unknown fields: the stored text still has every 1.1 field with its value
  const stored = await storedTasks(old);
  expect(stored).toEqual(list);
});

test('an old tab\'s write when this tab has nothing sealed to put back: classic 1.1 adopts a list that 1.0 wrote into an empty store', async ({ page, context }) => {
  await seedSealed(page, []);
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const other = await plainOriginPage(context);
  const dialogs = watchDialogs(page);
  await writeKey(other, 'hw.tasks', raw([task('t_l3', 'From elsewhere')]));
  // an unsealed write over a sealed empty list is a mismatch: the tab asks whether to put its (empty) list back
  await expectQuestion(page);
  await answerQuestion(page, true);
  await expect.poll(async () => storedRaw(page)).toBe('[]');
  expect(dialogs).toEqual([]);
});
