// v1.1.4, B29 (roadmap §4.4): the Put back rule no longer depends on when a tab looks. A tab tells another 1.1 tab's write from the old
// tab's by the `storage` events of hw.tasks and hw.tasksSeal, in the order they arrive (a seal event followed by a list event whose
// seal it is: a pair), remembers the old tab's strings for the page's life, and has a fallback for a gap (events that were late or lost).
//
// The old tab is a page with no app (plainOriginPage) that writes a list with no seal update, as classic 1.0 does. Tab C is a third
// classic 1.1 page: its load finds the old tab's list, writes hw.tasksSealBroken and reseals that string. Where a tab must get its
// events late, in a batch (a busy or frozen tab, or one behind a browser dialog), the recorder of store-support.js stops them and
// replays them in one synchronous step. The unit tests of the same sequences are in tests/unit/store-putback.test.js.
//
// Every test here runs on pages without WebGL (noWebGL) and is @smoke: the rule has to hold in every engine.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import {
  answerQuestion, bootA, cardOf, countQuestions, expectQuestion, heardKey, listenStorage, memoryTitles, openClassic, plainOriginPage,
  putBackDialog, questionsAsked, raw, recordLater, recordedKeys, renameIn, replayRecorded, spiedWrites, spyWrites, startRecording,
  storedRaw, storedTitles, tap, task, watchDialogs, writeKey,
} from './store-support.js';

guard(); // every page is in the test's context

const SMOKE = { tag: '@smoke' };
const THREE = () => [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta'), task('t_pb3', 'Gamma')];
const OLD = () => [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta'), task('t_pb9', 'Only the old tab has this')];
const OLD_AGAIN = () => [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta'), task('t_pb9', 'The old tab wrote again')];
const todoTitles = (page) => page.locator('#todoList .todo-item .title');

test.describe('B29: the events decide, not the moment a tab looks', () => {
  test('C4: A gets the events of C\'s load and of B\'s answer and edit late, in a batch: A\'s question closes, A writes nothing', SMOKE, async ({ page, context }) => {
    await recordLater(page);
    await bootA(page, THREE());
    const b = await openClassic(context);
    await countQuestions(page);
    await countQuestions(b);
    const dialogsA = watchDialogs(page);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(page);
    await expectQuestion(b);

    await startRecording(page); // from here A's events are kept, not delivered
    const c = await openClassic(context); // its load writes the marker and reseals the old tab's string
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await answerQuestion(b, true);
    await renameIn(b, 'Alpha', 'Alpha from B');
    await expect.poll(() => recordedKeys(page)).toContain('hw.tasks'); // the events arrived, and A has not seen them
    await expect(putBackDialog(page)).toBeVisible();

    await spyWrites(page);
    expect(await replayRecorded(page)).toBeGreaterThan(3);
    await expect(putBackDialog(page)).toBeHidden(); // closed with no answer of A's
    await expect(todoTitles(page)).toHaveText(['Alpha from B', 'Beta', 'Gamma']);
    await page.waitForTimeout(500); // a negative check: nothing else is going to happen
    expect(await spiedWrites(page)).toEqual([]);
    expect(await storedTitles(page)).toEqual(['Alpha from B', 'Beta', 'Gamma']);
    expect(await questionsAsked(page)).toBe(1);
    expect(dialogsA).toEqual([]);
  });

  test('C6: A\'s item dialog holds the question; the old tab writes X, C loads, the old tab writes Y; A asks; X again with a matching seal leaves A\'s question open, and Put back writes A\'s list with its own new task', SMOKE, async ({ page, context }) => {
    await bootA(page, THREE());
    await countQuestions(page);
    const dialogs = watchDialogs(page);
    await tap(cardOf(page, 'Gamma').locator('.edit-btn'));
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.fill('#titleInput', 'Gamma typed'); // unsaved input holds A's question back
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await page.waitForFunction(() => storeWaitingBlocked === true);
    await page.evaluate(() => tasksCommit({ name: 'own', apply(list) { list.push({ id: 't_own', title: 'A\'s own new task' }); return list; } })); // waits in the queue
    const c = await openClassic(context); // marker, then the seal of X
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await writeKey(oldTab, 'hw.tasks', raw(OLD_AGAIN())); // Y
    await listenStorage(page);
    await tap(page.locator('#cancelItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expectQuestion(page); // A asks, about Y
    await writeKey(oldTab, 'hw.tasks', raw(OLD())); // X again: C's reseal makes its seal match
    await heardKey(page, 'hw.tasks');
    await page.waitForTimeout(500); // a negative check: nothing is going to happen
    await expectQuestion(page);
    expect(await questionsAsked(page)).toBe(1);
    await answerQuestion(page, true);
    await expect.poll(() => storedTitles(page)).toEqual(['Alpha', 'Beta', 'Gamma', 'A\'s own new task']);
    expect(dialogs).toEqual([]);
  });

  test('C8: A and B ask; the old tab writes Y; B clicks Keep: A\'s question stays open, and A\'s Put back writes A\'s list', SMOKE, async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    await countQuestions(page);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(page);
    await expectQuestion(b);
    await listenStorage(page);
    await writeKey(oldTab, 'hw.tasks', raw(OLD_AGAIN())); // Y, with no seal update
    await heardKey(page, 'hw.tasks');
    await answerQuestion(b, false); // B keeps Y: its seal is written (and, from B33, the marker)
    await expect.poll(() => page.evaluate(() => localStorage.getItem('hw.tasksSeal') === sealOf(localStorage.getItem('hw.tasks')))).toBe(true); // B's reseal
    await page.waitForTimeout(500); // a negative check: nothing is going to happen
    await expectQuestion(page);
    expect(await questionsAsked(page)).toBe(1);
    await answerQuestion(page, true);
    expect(await storedRaw(page)).toBe(raw(THREE()));
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(await page.evaluate((text) => sealOf(text), raw(THREE())));
  });

  test('a 1.1 write during a decision: A asks with the list B wrote while A\'s question waited, and A\'s Put back writes it (B keeps its rename)', SMOKE, async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context);
    await countQuestions(page);
    await countQuestions(b);
    const dialogsA = watchDialogs(page);
    const dialogsB = watchDialogs(b);
    await tap(cardOf(page, 'Gamma').locator('.edit-btn'));
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.fill('#titleInput', 'Gamma typed'); // A's item dialog holds A's question back
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(b);
    await page.waitForFunction(() => storeWaitingBlocked === true);
    const c = await openClassic(context); // C loads: the old tab's string is resealed
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await answerQuestion(b, true); // B puts its list back
    await renameIn(b, 'Alpha', 'Alpha from B');
    const renamed = await storedRaw(b);
    await writeKey(oldTab, 'hw.tasks', raw(OLD_AGAIN())); // the old tab writes again, and B asks about that write
    await expectQuestion(b);
    expect(await questionsAsked(page)).toBe(0);

    await tap(page.locator('#cancelItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expectQuestion(page);
    await expect(todoTitles(page)).toHaveText(['Alpha from B', 'Beta', 'Gamma']); // the list B wrote, not A's older one
    expect(await memoryTitles(page)).toEqual(['Alpha from B', 'Beta', 'Gamma']);
    await answerQuestion(page, true);
    await expect.poll(() => storedRaw(page)).toBe(renamed);
    await expect(putBackDialog(b)).toBeHidden(); // B's question about that write closes
    await expect(todoTitles(b)).toHaveText(['Alpha from B', 'Beta', 'Gamma']);
    expect(await storedTitles(b)).toEqual(['Alpha from B', 'Beta', 'Gamma']);
    expect(await questionsAsked(page)).toBe(1);
    expect(dialogsA).toEqual([]);
    expect(dialogsB).toEqual([]);
  });
});
