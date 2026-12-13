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
import { sealOf } from '../../helpers/seal.js';
import { answerQuestion, bootA, cardOf, countQuestions, expectQuestion, heardKey, hold, holdLater, listenStorage, memoryTitles, openClassic, plainOriginPage, putBackDialog, questionsAsked, raw, recordLater, recordedKeys, renameIn, replayRecorded, spiedWrites, spyWrites, startRecording, storedRaw, storedTitles, task, watchDialogs, writeKey } from './store-support.js';

guard(); // every page is in the test's context

const SMOKE = { tag: '@smoke' };
const THREE = () => [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta'), task('t_pb3', 'Gamma')];
const OLD = () => [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta'), task('t_pb9', 'Only the old tab has this')];
const OLD_AGAIN = () => [task('t_pb1', 'Alpha'), task('t_pb2', 'Beta'), task('t_pb9', 'The old tab wrote again')];
const todoTitles = (page) => page.locator('#todoList .todo-item .title');
const NOTICE = "Another tab running an older version changed your tasks. Close the site's other tabs, then reload.";
/** The tab is shown again: classic checks what the load and the events may have missed (js/triggers.js). */
const shownAgain = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
/** Take one browser dialog of `page` (a confirm or alert through storeDialog): resolves to the dialog, which the test accepts later. */
const nextDialog = (page) => page.waitForEvent('dialog');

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
    await cardOf(page, 'Gamma').locator('.edit-btn').click();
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
    await page.locator('#cancelItemBtn').click();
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
    await cardOf(page, 'Gamma').locator('.edit-btn').click();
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

    await page.locator('#cancelItemBtn').click();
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

  test('C5, a gap: A drops its events, C loads, B answers Put back and renames; A is shown again: its question closes after about 250 ms, A writes nothing and shows B\'s edit', SMOKE, async ({ page, context }) => {
    await holdLater(page);
    await bootA(page, THREE());
    const b = await openClassic(context);
    await countQuestions(page);
    const dialogs = watchDialogs(page);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(page);
    await expectQuestion(b);
    await hold(page); // from here A hears nothing
    const c = await openClassic(context); // marker, then the seal of the old tab's string
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await answerQuestion(b, true);
    await renameIn(b, 'Alpha', 'Alpha from B');
    await expect(putBackDialog(page)).toBeVisible(); // A has heard none of it
    await spyWrites(page);
    await shownAgain(page); // storeResync: the question check waits 250 ms, then g2 resolves it (B's edit is stamped)
    await expect(putBackDialog(page)).toBeHidden();
    await expect(todoTitles(page)).toHaveText(['Alpha from B', 'Beta', 'Gamma']);
    await page.waitForTimeout(500); // a negative check: nothing else is going to happen
    expect(await spiedWrites(page)).toEqual([]);
    expect(await storedTitles(page)).toEqual(['Alpha from B', 'Beta', 'Gamma']);
    expect(await questionsAsked(page)).toBe(1);
    expect(dialogs).toEqual([]);
  });

  // The residual of a gap (accepted, §4.4): a 1.1 change that stamps nothing (a delete) can't be told from the old tab's write once the
  // events are lost, so A asks, and its Put back would undo that change (no task data is lost: the undone delete can be made again).
  test('C5\'s residual, pinned: the same with B deleting a task instead of renaming: A\'s question stays open (g3)', SMOKE, async ({ page, context }) => {
    await holdLater(page);
    await bootA(page, THREE());
    const b = await openClassic(context);
    await countQuestions(page);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(page);
    await expectQuestion(b);
    await hold(page);
    const c = await openClassic(context);
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await answerQuestion(b, true);
    await b.evaluate(() => deleteTask(state.tasks.find((x) => x.title === 'Gamma').id, false)); // stamps nothing
    await expect.poll(() => storedTitles(b)).toEqual(['Alpha', 'Beta']);
    await spyWrites(page);
    await shownAgain(page);
    await page.waitForTimeout(700); // a negative check: the question stays
    await expectQuestion(page);
    expect(await spiedWrites(page)).toEqual([]);
    expect(await questionsAsked(page)).toBe(1);
    await answerQuestion(page, true); // Put back undoes the delete: that is the residual
    await expect.poll(() => storedTitles(page)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  test('C7: as C6, with A missing the last X event and then shown again: the question stays open, and Put back stores A\'s list with its own new task', SMOKE, async ({ page, context }) => {
    await holdLater(page);
    await bootA(page, THREE());
    await countQuestions(page);
    await cardOf(page, 'Gamma').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await page.fill('#titleInput', 'Gamma typed');
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await page.waitForFunction(() => storeWaitingBlocked === true);
    await page.evaluate(() => tasksCommit({ name: 'own', apply(list) { list.push({ id: 't_own', title: 'A\'s own new task' }); return list; } }));
    const c = await openClassic(context);
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await writeKey(oldTab, 'hw.tasks', raw(OLD_AGAIN())); // Y
    await page.locator('#cancelItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expectQuestion(page); // A asks, about Y
    await hold(page); // A misses the last event
    await writeKey(oldTab, 'hw.tasks', raw(OLD())); // X again: C's reseal makes its seal match
    await shownAgain(page);
    await page.waitForTimeout(700); // a negative check: nothing is going to happen
    await expectQuestion(page);
    expect(await questionsAsked(page)).toBe(1);
    await answerQuestion(page, true);
    await expect.poll(() => storedTitles(page)).toEqual(['Alpha', 'Beta', 'Gamma', 'A\'s own new task']);
  });

  for (const mode of ['in time', 'batched and replayed', 'dropped, with a stamping edit']) {
    test(`C9: C loads and renames, A's events ${mode}: A's question closes with no answer, nothing is written, and the seal-broken notice shows`, SMOKE, async ({ page, context }) => {
      await recordLater(page);
      await holdLater(page);
      await bootA(page, THREE());
      await countQuestions(page);
      const dialogs = watchDialogs(page);
      const oldTab = await plainOriginPage(context);
      await writeKey(oldTab, 'hw.tasks', raw(OLD()));
      await expectQuestion(page);
      await spyWrites(page);
      if (mode === 'batched and replayed') await startRecording(page);
      if (mode.startsWith('dropped')) await hold(page);
      const c = await openClassic(context);
      await renameIn(c, 'Alpha', 'Alpha from C');
      if (mode === 'batched and replayed') {
        await expect.poll(() => recordedKeys(page)).toContain('hw.tasks');
        await expect(putBackDialog(page)).toBeVisible();
        await replayRecorded(page);
      }
      if (mode.startsWith('dropped')) {
        await expect(putBackDialog(page)).toBeVisible();
        await shownAgain(page);
      }
      await expect(putBackDialog(page)).toBeHidden();
      await expect(todoTitles(page)).toHaveText(['Alpha from C', 'Beta', 'Only the old tab has this']);
      await expect(page.locator('#notice')).toContainText(NOTICE);
      await page.waitForTimeout(400); // a negative check: nothing else is going to happen
      expect(await spiedWrites(page)).toEqual([]);
      expect(await storedTitles(page)).toEqual(['Alpha from C', 'Beta', 'Only the old tab has this']);
      expect(await questionsAsked(page)).toBe(1);
      expect(dialogs).toEqual([]);
    });
  }

  test('C12: A asks; the old tab writes Z and C loads while A records its events; A clicks Put back; the events are replayed within 250 ms: Put back writes A\'s list', SMOKE, async ({ page, context }) => {
    await recordLater(page);
    await bootA(page, THREE());
    await countQuestions(page);
    const dialogs = watchDialogs(page);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(page);
    await startRecording(page);
    await writeKey(oldTab, 'hw.tasks', raw(OLD_AGAIN())); // Z
    const c = await openClassic(context); // C's load reseals Z
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await expect.poll(() => recordedKeys(page)).toContain('hw.tasksSeal');
    // the click and the replay in one step: the answer is held, and the events arrive inside its 250 ms
    await page.evaluate(() => {
      document.getElementById('putBackPutBtn').click();
      window.__recording = false;
      for (const e of window.__recorded) window.dispatchEvent(new StorageEvent('storage', { key: e.key, oldValue: e.oldValue, newValue: e.newValue, storageArea: localStorage }));
    });
    await expect.poll(() => storedRaw(page)).toBe(raw(THREE()));
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(raw(THREE())));
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']);
    await expect(putBackDialog(page)).toBeHidden();
    expect(await questionsAsked(page)).toBe(1);
    expect(dialogs).toEqual([]);
  });

  test('the third case: A sees the old tab\'s X, and within its 250 ms a load\'s marker and seal land: A asks, and its Put back writes A\'s list', SMOKE, async ({ page, context }) => {
    await bootA(page, THREE());
    await countQuestions(page);
    const dialogs = watchDialogs(page);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await page.waitForFunction(() => storeDeciding === true, null, { polling: 5 }); // A's first read found the seal mismatched
    // what a load's decision writes, in its order: the marker, then the seal of the string it found
    await oldTab.evaluate(([marker, seal]) => { localStorage.setItem('hw.tasksSealBroken', marker); localStorage.setItem('hw.tasksSeal', seal); }, [String(Date.now()), sealOf(raw(OLD()))]);
    await expectQuestion(page);
    await expect(todoTitles(page)).toHaveText(['Alpha', 'Beta', 'Gamma']);
    await answerQuestion(page, true);
    await expect.poll(() => storedRaw(page)).toBe(raw(THREE()));
    expect(await questionsAsked(page)).toBe(1);
    expect(dialogs).toEqual([]);
  });

  // The batch after a browser dialog: Chromium and WebKit hand the page another tab's writes that landed while the dialog was open only
  // after the dialog's task, so the old tab's event and the load's reseal arrive together.
  test('the third case after a browser dialog: A\'s confirm is open while the old tab writes and C loads: after OK A asks, and the delete waits for the answer', SMOKE, async ({ page, context }) => {
    await bootA(page, THREE());
    await countQuestions(page);
    const oldTab = await plainOriginPage(context);
    const confirmShown = nextDialog(page);
    const deleted = page.evaluate(() => deleteTask(state.tasks.find((x) => x.title === 'Gamma').id, true));
    const dialog = await confirmShown;
    expect(dialog.message()).toBe('Delete this task?');
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    const c = await openClassic(context); // its load reseals the old tab's string
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await dialog.accept();
    await deleted;
    await expectQuestion(page); // the events came as a batch; A asks, though the stored seal matches
    expect(await storedTitles(page)).toEqual(['Alpha', 'Beta', 'Only the old tab has this']); // the delete has not run
    await answerQuestion(page, true);
    await expect.poll(() => storedTitles(page)).toEqual(['Alpha', 'Beta']); // A's list, with the delete on it
    expect(await questionsAsked(page)).toBe(1);
  });

  // PB-1 (v1.1.4 review): the same batch with TWO old-tab writes before the reseal: the first event's read already sees the last string,
  // sealed by the load, so the third case has to look at what was heard (a foreign string not yet taken in), not only at the read's own seal.
  test('the third case after a browser dialog with two old-tab writes: A\'s confirm is open while the old tab writes twice and C loads: after OK A asks', SMOKE, async ({ page, context }) => {
    await bootA(page, THREE());
    await countQuestions(page);
    const oldTab = await plainOriginPage(context);
    const confirmShown = nextDialog(page);
    const deleted = page.evaluate(() => deleteTask(state.tasks.find((x) => x.title === 'Gamma').id, true));
    const dialog = await confirmShown;
    expect(dialog.message()).toBe('Delete this task?');
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await writeKey(oldTab, 'hw.tasks', raw(OLD_AGAIN()));
    const c = await openClassic(context); // its load reseals the old tab's newer string
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await dialog.accept();
    await deleted;
    await expectQuestion(page);
    expect(await storedTitles(page)).toEqual(['Alpha', 'Beta', 'The old tab wrote again']); // the delete has not run
    await answerQuestion(page, true);
    await expect.poll(() => storedTitles(page)).toEqual(['Alpha', 'Beta']);
    expect(await questionsAsked(page)).toBe(1);
  });

  test('C4 with a real browser dialog: A\'s alert is open while C loads and B answers and edits: A\'s question closes, A writes nothing', SMOKE, async ({ page, context, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox delivers the storage events during the dialog, so there is no batch to make: the test passes on the unchanged rule there and proves nothing (listed under "Untestable here")');
    await bootA(page, THREE());
    const b = await openClassic(context);
    await countQuestions(page);
    await countQuestions(b);
    const oldTab = await plainOriginPage(context);
    await writeKey(oldTab, 'hw.tasks', raw(OLD()));
    await expectQuestion(page);
    await expectQuestion(b);
    await spyWrites(page);
    const alertShown = nextDialog(page);
    const alertDone = page.evaluate(() => storeUI.alert('A test dialog'));
    const dialog = await alertShown;
    const c = await openClassic(context);
    await expect.poll(() => storedRaw(c, 'hw.tasksSealBroken')).toBeTruthy();
    await answerQuestion(b, true);
    await renameIn(b, 'Alpha', 'Alpha from B');
    await dialog.accept();
    await alertDone;
    await expect(putBackDialog(page)).toBeHidden();
    await expect(todoTitles(page)).toHaveText(['Alpha from B', 'Beta', 'Gamma']);
    await page.waitForTimeout(500); // a negative check: nothing else is going to happen
    expect(await spiedWrites(page)).toEqual([]);
    expect(await storedTitles(page)).toEqual(['Alpha from B', 'Beta', 'Gamma']);
    expect(await questionsAsked(page)).toBe(1);
  });
});
