// v1.1.2 (R2 and R3): the Put back question. A tab running classic 1.1 that finds its list replaced by a tab running an older version
// asks "Put back the tasks shown here?" in a dialog of the page (#putBackDialog), never in a browser confirm(): Chrome answers a
// confirm() in a background tab with `false` at once, unseen, and the 1.0 tab that triggers the question is the one the user works in.
//
//   - While the question is open nothing is written but the answer. Esc doesn't answer it.
//   - The answer acts on a fresh read taken in the button's click handler. A list that another 1.1 tab wrote after answering (a
//     different string, a matching seal, an unchanged hw.tasksSealBroken) is adopted and nothing is written, whatever the answer; a
//     storage event for it closes the question with no answer. So an answer given in one tab is never overridden by another tab's.
//   - A question that waited for the item dialog or a drag is asked again when the old tab's string was resealed meanwhile (a third
//     tab's load): only a list that a 1.1 tab wrote ends it.
//
// The old tab is a page with no app (plainOriginPage) that writes a list with no seal update, as classic 1.0 does; the other 1.1 tab
// is a page with no app that writes a seal and then a list (what a 1.1 commit writes), or a second classic 1.1 page.
// To keep a tab from hearing a write while its question is open (the answer's own fresh read is what these tests are about), the
// tab ignores `storage` events from the moment a test sets `window.__holdStorage`.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { sealOf } from '../../helpers/seal.js';
import {
  answerQuestion, bootA, cardOf, countQuestions, expectQuestion, openClassic, plainOriginPage, putBackDialog, questionsAsked, raw, renameIn,
  spiedWrites, spyWrites, storedRaw, storedTitles, tap, task, watchDialogs, writeKey,
} from './store-support.js';

guard(); // every page is in the test's context

const THREE = () => [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta'), task('t_pb3', 'Gamma')];
const OLD = () => [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta'), task('t_pb9', 'Only the old tab has this')];
const todoTitles = (page) => page.locator('#todoList .todo-item .title');

/** The tab ignores storage events once `window.__holdStorage` is true, so its question stays open while the stored list changes. */
const holdLater = (page) => page.addInitScript(() => window.addEventListener('storage', (e) => { if (window.__holdStorage) e.stopImmediatePropagation(); }, true));
const hold = (page) => page.evaluate(() => { window.__holdStorage = true; });

/** A 1.1 tab's write: the seal first, then the list (from a page with no app). Returns the list's string. */
async function write11(other, list) {
  const text = raw(list);
  await writeKey(other, 'hw.tasksSeal', sealOf(text));
  await writeKey(other, 'hw.tasks', text);
  return text;
}

/** Tab A on THREE (its last sealed list), the old tab writes OLD without a seal update, and A's question is open. */
async function questionOpen(page, context, { hold: holdA = false } = {}) {
  if (holdA) await holdLater(page);
  await bootA(page, THREE());
  await countQuestions(page);
  const dialogs = watchDialogs(page);
  const sealed = await storedRaw(page);
  const oldTab = await plainOriginPage(context);
  await writeKey(oldTab, 'hw.tasks', raw(OLD()));
  await expectQuestion(page);
  await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']); // the last sealed list is on screen
  return { dialogs, sealed, oldTab };
}

test.describe('the question is a dialog of the page, and nothing is written until a button is clicked', () => {
  test('it opens as a dialog (no browser dialog), shows the exact words and both buttons, and 2 s later still nothing has been written', async ({ page, context }) => {
    const { dialogs } = await questionOpen(page, context);
    await spyWrites(page);
    await page.waitForTimeout(2000); // nothing is going to happen: a negative check has to let time pass
    expect(await storedRaw(page)).toBe(raw(OLD())); // the old tab's string, still unsealed
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(raw(THREE())));
    expect(await spiedWrites(page)).toEqual([]);
    await expect(putBackDialog(page)).toBeVisible();
    expect(await questionsAsked(page)).toBe(1);
    expect(dialogs).toEqual([]);
  });

  test('Esc doesn\'t answer it: it stays open, however many times Esc is pressed, and nothing is written', async ({ page, context }) => {
    const { dialogs } = await questionOpen(page, context);
    await spyWrites(page);
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape');
      await expect(putBackDialog(page)).toBeVisible(); // (a dialog that closed anyway opens again in a later task)
    }
    expect(await spiedWrites(page)).toEqual([]);
    expect(await storedRaw(page)).toBe(raw(OLD()));
    await answerQuestion(page, false); // the buttons still work
    expect(dialogs).toEqual([]);
  });

  test('"Put back" writes the last sealed list, seal first, byte for byte; the notice tells the user to close the other tab', async ({ page, context }) => {
    const { dialogs, sealed } = await questionOpen(page, context);
    await spyWrites(page);
    await answerQuestion(page, true);
    await expect.poll(() => storedRaw(page)).toBe(sealed);
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(sealed));
    expect(await spiedWrites(page)).toEqual(['hw.tasksSeal', 'hw.tasks']);
    await expect(page.locator('#notice')).toContainText("Another tab running an older version changed your tasks. Close the site's other tabs, then reload.");
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toBeUndefined(); // the live path writes no marker
    expect(dialogs).toEqual([]);
  });

  test('"Keep the other tab\'s list" writes only the seal of the stored list (no hw.tasks write), and the tab shows that list', async ({ page, context }) => {
    const { dialogs } = await questionOpen(page, context);
    await spyWrites(page);
    await answerQuestion(page, false);
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Only the old tab has this']);
    expect(await spiedWrites(page)).toEqual(['hw.tasksSeal']);
    expect(await storedRaw(page)).toBe(raw(OLD()));
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(raw(OLD())));
    expect(dialogs).toEqual([]);
  });
});

test.describe('a list that another 1.1 tab wrote while the question was open', () => {
  for (const putBack of [true, false]) {
    test(`${putBack ? '"Put back"' : '"Keep"'}: the answer finds it with a fresh read: it is adopted, nothing is written, no second question`, async ({ page, context }) => {
      const { dialogs } = await questionOpen(page, context, { hold: true });
      await hold(page); // this tab hears nothing more: only the answer's own read can find what tab B wrote
      const other = await plainOriginPage(context);
      const written = await write11(other, [...THREE(), task('t_pbB', 'From tab B')]);
      expect(await storedRaw(page)).toBe(written);
      await spyWrites(page);
      await answerQuestion(page, putBack);
      expect(await spiedWrites(page)).toEqual([]);
      expect(await storedRaw(page)).toBe(written);
      expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(written));
      await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma', 'From tab B']);
      expect(await questionsAsked(page)).toBe(1);
      await expect(page.locator('#notice')).toBeHidden();
      expect(dialogs).toEqual([]);
    });
  }

  test('a storage event for it closes the question with no answer: the list is adopted and nothing is written', async ({ page, context }) => {
    const { dialogs } = await questionOpen(page, context);
    await spyWrites(page);
    const other = await plainOriginPage(context);
    const written = await write11(other, [...THREE(), task('t_pbB', 'From tab B')]);
    await expect(putBackDialog(page)).toBeHidden();
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma', 'From tab B']);
    expect(await storedRaw(page)).toBe(written);
    expect(await spiedWrites(page)).toEqual([]);
    expect(await questionsAsked(page)).toBe(1);
    expect(dialogs).toEqual([]);
  });

  test('the old tab\'s string resealed (a load, or Keep in another tab) is not that: the question stays', async ({ page, context }) => {
    await questionOpen(page, context);
    const other = await plainOriginPage(context);
    await writeKey(other, 'hw.tasksSeal', sealOf(raw(OLD()))); // the same string, now with a matching seal
    await page.waitForTimeout(500);
    await expect(putBackDialog(page)).toBeVisible();
    await answerQuestion(page, true); // not resolved: Put back writes the last sealed list
    expect(await storedRaw(page)).toBe(raw(THREE()));
  });
});

test.describe('two classic 1.1 tabs asked together', () => {
  test('B answers "Put back": A\'s question closes by itself, and B\'s next task survives in both tabs', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    await countQuestions(page);
    await countQuestions(b);
    const dialogsA = watchDialogs(page);
    const dialogsB = watchDialogs(b);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(page);
    await expectQuestion(b);

    await answerQuestion(b, true);
    await expect(putBackDialog(page)).toBeHidden(); // closed by B's write, with no answer from A
    expect(await storedRaw(page)).toBe(raw(THREE()));
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']);

    await renameIn(b, 'Alpha', 'Alpha from B'); // B's next task
    await expect(todoTitles(page)).toHaveText(['Alpha from B', 'Beta', 'Gamma']);
    await expect(todoTitles(b)).toHaveText(['Alpha from B', 'Beta', 'Gamma']);
    expect(await storedTitles(page)).toEqual(['Alpha from B', 'Beta', 'Gamma']);
    expect(await questionsAsked(page)).toBe(1); // A was asked once and never again
    expect(await questionsAsked(b)).toBe(1);
    expect(dialogsA).toEqual([]);
    expect(dialogsB).toEqual([]);
  });

  test('"Keep" in B, then "Put back" in A: A\'s last sealed list is stored, and B adopts it', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(page);
    await expectQuestion(b);

    await answerQuestion(b, false); // B keeps the old tab's list: the same string, resealed
    await expect(todoTitles(b)).toHaveText(['Alpha', 'Beta', 'Only the old tab has this']);
    await expect(putBackDialog(page)).toBeVisible(); // not resolved by a 1.1 tab: the same string was only resealed
    await answerQuestion(page, true); // A puts its last sealed list back
    expect(await storedRaw(page)).toBe(raw(THREE()));
    await expect(todoTitles(b)).toHaveText(['Alpha', 'Beta', 'Gamma']); // B adopts it
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']);
    expect(await storedRaw(b, 'hw.tasksSeal')).toBe(sealOf(raw(THREE())));
  });
});

test.describe('a question that waited for the item dialog (R3)', () => {
  /** A's item dialog has unsaved input; the old tab writes OLD; optionally a third 1.1 tab loads and reseals it; then the dialog closes. */
  async function waitedQuestion(page, context, { thirdTab }) {
    await bootA(page, THREE());
    await renameIn(page, 'Alpha', 'Alpha edited'); // A's last sealed list now differs from what the old tab holds
    const sealed = await storedRaw(page);
    await countQuestions(page);
    const dialogs = watchDialogs(page);
    await tap(cardOf(page, 'Beta').locator('.edit-btn'));
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.fill('#titleInput', 'Beta typed'); // unsaved input holds the question back
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await page.waitForFunction(() => storeWaitingBlocked === true); // A has declared the mismatch and waits for the dialog
    if (thirdTab) {
      const c = await openClassic(context); // its load finds the mismatch, writes the marker and reseals the old tab's list
      await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
      expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(raw(OLD())));
    }
    expect(await questionsAsked(page)).toBe(0);
    await tap(page.locator('#cancelItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    return { dialogs, sealed };
  }

  for (const thirdTab of [false, true]) {
    test(thirdTab
      ? 'a third 1.1 tab\'s load resealed the old tab\'s list meanwhile: A still asks, and "Put back" restores what A had'
      : 'control: with no third tab A asks when the dialog closes, and "Put back" restores what A had', async ({ page, context }) => {
      const { dialogs, sealed } = await waitedQuestion(page, context, { thirdTab });
      await expectQuestion(page);
      await expect(todoTitles(page)).toHaveText(['Alpha edited', 'Beta', 'Gamma']); // the last sealed list stays the previous state
      await answerQuestion(page, true);
      await expect.poll(() => storedRaw(page)).toBe(sealed);
      expect(await questionsAsked(page)).toBe(1);
      expect(dialogs).toEqual([]);
    });
  }
});
