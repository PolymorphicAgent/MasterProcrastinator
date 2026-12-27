// The bulk bar beside classic 1.1 and 1.0 (v1.4.3, the brief's BT1 to BT11; roadmap sections 4.3, 4.4 and 4.8): each bulk action is ONE write on the list read in the lock (the seal
// first), so another tab's edit is kept, a deleted item is counted and never an error, an Undo puts back what the action removed as it was read in the lock (never what the
// card drew) and changes only what the action changed, classic asks nothing about it, and the files a Delete frees stay 24 hours (and an Undo keeps them). Two pages of one
// context: tab A is the app at `REAL_URL` (the bar), tab B is classic 1.1 at `CLASSIC_URL` (`openClassic`, without WebGL); BT8 uses classic 1.0 (`openLive1`). Real mode; the
// three Chromium projects (the specs of the rig are not `@smoke`; WebKit stores open read-only here and never settles a click on many cards, so it does not run them).
//
// A toast lasts 6 s and `mouseenter` pauses it: a test that works in B while A's Undo is open holds A's toast first (`holdToast`).
//
// The list of BT1 to BT7 is `Xena` (`t_x`), `Wade` (`t_w`), `Yuri` (`t_y`), `Zoe` (`t_z`): X, Y and Z are what A selects, W is the one it leaves between them.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   BT1 and BT2  the removed item's `json` not the one read in the lock (a drawn title, a changed id): the Undo puts back what A drew
//   BT4          an unchanged id pushed into the results (the Undo undoes B's completion); BT4b the Undo's compare-and-swap dropped
//   BT5          `missing` dropped from the extras (no `1 deleted in another tab`); A not stale (the question and the clause change)
//   BT5b         the ids not read again after the question (`3 deleted in another tab` and a call to the store instead of `bulkNoneLeft`)
//   BT6          no pruning notice and no redraw on the store's changes (the count stays 2)
//   BT7          the title A drew written over B's rename
//   BT8          `bulkReasons` ignoring the store's reason
//   BT9, BT10    `DELETE_DELAY_MS` 0; an Undo that does not re-insert (the records are deleted); the tick without `maintain()`
//   BT11         `reinsertItems`' exact path without the length check (BT11b) and off (BT11)
//
// A stale tab: `openBoth(..., { stale: true })` keeps A from hearing `storage` events (`holdStale`); `HEARD` counts them first, so a test waits until A was told (and ignored it)
// before it asks A to act, instead of racing the event.
//
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { REAL_URL, CLASSIC_URL } from '../../helpers/urls.js';
import { sealOf } from '../../helpers/seal.js';
import { STORAGE_SPY, countQuestions, openLive1, questionsAsked, spyLog, waitForLoaded } from '../classic/store-support.js';
import { fakes, setFake } from '../classic/inline-support.js';
import { answerDialogs, setChecked } from '../classic/tasks-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { DATA_WORDS } from '../../../src/ui/data-model.js';
import {
  bar, bulk, bulkToast, cardTitles, confirmBulkDelete, holdToast, noWebGL, plainItem, realRecordIds, seedBackup, seedList, selectCard, selectMode, selectedTitles, stampOf,
  storedList, storeIdle, waitBooted,
} from './support.js';
import {
  addClassicTask, classicCard, classicDelete, classicEdit, classicTitles, fillClassicDialog, openA, openClassic, openClassicEdit, storedItem,
} from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name === 'webkit' || testInfo.project.name === 'firefox', 'these specs are not @smoke: they run in the three Chromium projects');
});

guard();

const LIST = () => [plainItem('t_x', 'Xena'), plainItem('t_w', 'Wade'), plainItem('t_y', 'Yuri'), plainItem('t_z', 'Zoe')];
const SEEDED_IDS = ['t_x', 't_w', 't_y', 't_z'];
/** BT3's pinned order: B's new task (classic adds at the top), then the put-back items in their old order. */
const PIN_BT3 = (made) => [made, 't_x', 't_w', 't_y', 't_z'];

const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const idsOf = async (page) => (await storedList(page)).map((t) => (t !== null && typeof t === 'object' ? (t.id ?? null) : null));
const storedIdsAre = (page, expected) => expect.poll(() => idsOf(page), { message: 'the stored order' }).toEqual(expected);
const classicTitlesAre = (page, expected) => expect.poll(() => classicTitles(page), { message: "classic's cards" }).toEqual(expected);
const markerOf = (page) => readLocal(page, ['hw.tasksSealBroken']).then((m) => m['hw.tasksSealBroken'] ?? null);
/** An item without the stamps (`updatedAt`, `completedAt`): two items that are otherwise the same are equal. */
const bare = (t) => {
  const { updatedAt, completedAt, ...rest } = t;
  return rest;
};

/**
 * Count the `storage` events of `hw.tasks` a page receives (an init script that runs before `holdStale`'s listener, so it also counts the ones a stale page then drops):
 * `heardCount(page)` is the number so far and `untilHeard(page, before)` waits until one more has arrived, so a test that needs A to have been told (or to have ignored
 * the news) does not race the event's delivery.
 */
const HEARD = () => {
  window.__heard = 0;
  window.addEventListener('storage', (e) => { if (e.key === 'hw.tasks') window.__heard += 1; }, true);
};
const heardCount = (page) => page.evaluate(() => window.__heard);
const untilHeard = async (page, before) => {
  await page.waitForFunction((n) => window.__heard > n, before);
  await storeIdle(page); // whatever the page does with the news is done, and drawn
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
};

/** Seed `list` (sealed, the seen keys) and open tab A (the Storage spy on) and classic (tab B, its question counter on). Resolves `{ b }`. */
async function openBoth(page, context, list, { stale = false, local = {}, files = [] } = {}) {
  await seedList(page, list, { local, files });
  await page.addInitScript(STORAGE_SPY);
  await page.addInitScript(HEARD);
  await openA(page, { stale });
  await storeIdle(page);
  const b = await openClassic(context);
  await countQuestions(b);
  await expect(b.locator('.todo-item')).toHaveCount(list.length);
  return { b };
}

/** In A: select mode on and the cards `titles` selected. */
async function selectInA(page, titles) {
  await selectMode(page, true);
  for (const title of titles) await selectCard(page, title);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(titles.length));
}

/** In A: Delete the selection of `n` cards, answer the question, and hold the toast (the pointer rests on it while B works). */
async function deleteSelected(page, n) {
  await bulk(page, 'delete');
  await confirmBulkDelete(page, n);
  await expect(bulkToast(page)).toHaveText(`${WORDS.bulkDeleted(n)}Undo`);
  await holdToast(page);
}

test('BT1. B has X\'s edit dialog open; A deletes X, Y and Z and undoes; B saves: X is back with B\'s edit, by its id, and classic asked nothing', async ({ page, context }) => {
  const { b } = await openBoth(page, context, LIST());
  const seeded = await rawList(page);
  const dialogs = answerDialogs(b, false);
  await openClassicEdit(b, 'Xena'); // the dialog stays open
  await selectInA(page, ['Xena', 'Yuri', 'Zoe']);
  await deleteSelected(page, 3);
  await storedIdsAre(page, ['t_w']);
  await classicTitlesAre(b, ['Wade']); // B drew the delete; its dialog is still open

  await undoButton(page).click();
  await storedIdsAre(page, SEEDED_IDS);
  expect(await rawList(page), 'the Undo puts the list back byte for byte').toBe(seeded);
  await classicTitlesAre(b, ['Xena', 'Wade', 'Yuri', 'Zoe']);
  await expect(b.locator('#itemDialog'), 'B\'s dialog is still open').toBeVisible();

  // B saves its edit: classic finds X by its id and patches it (no "save as a new task?")
  await fillClassicDialog(b, { title: 'Xena by B' });
  await b.locator('#saveItemBtn').click();
  await expect(b.locator('#itemDialog')).toBeHidden();
  const list = await storedList(page);
  expect(list.map((t) => t.id), 'the stored order is the seed\'s').toEqual(SEEDED_IDS);
  expect(list[0], 'X is back with B\'s edit').toMatchObject({ id: 't_x', title: 'Xena by B' });
  expect(bare(list[0]), 'and nothing else of it changed').toEqual({ ...bare(plainItem('t_x', 'Xena')), title: 'Xena by B' });
  expect(list.slice(1), 'Y, Z and W are as seeded').toEqual(JSON.parse(seeded).slice(1));
  expect(dialogs.map((d) => d.message), 'no browser dialog: the item was found by its id').toEqual([]);
  expect(await questionsAsked(b), 'classic asked nothing').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();
  expect(await markerOf(page), 'no broken seal').toBeNull();
  expect((await readLocal(page, ['hw.tasksSeal']))['hw.tasksSeal'], 'the seal is the list\'s').toBe(sealOf(await rawList(page)));
  await titlesAre(page, 'active', ['Xena by B', 'Wade', 'Yuri', 'Zoe']);
});

test('BT2. A (stale) selects X, Y and Z, B renames X, A deletes and undoes: X comes back with B\'s rename, never with the title A drew', async ({ page, context }) => {
  const { b } = await openBoth(page, context, LIST(), { stale: true });
  await selectInA(page, ['Xena', 'Yuri', 'Zoe']);
  const heard = await heardCount(page);
  await classicEdit(b, 'Xena', { title: 'Xena renamed' });
  const renamed = await storedItem(page, 't_x');
  expect(renamed.title).toBe('Xena renamed');
  expect(renamed.updatedAt, 'classic stamped its edit').toBeGreaterThan(0);
  await untilHeard(page, heard);
  await titlesAre(page, 'active', ['Xena', 'Wade', 'Yuri', 'Zoe']); // A was told and ignored it: it still draws and has selected the old title
  const before = await rawList(page);

  await deleteSelected(page, 3);
  await storedIdsAre(page, ['t_w']);
  await undoButton(page).click();
  await storedIdsAre(page, SEEDED_IDS);
  expect(await rawList(page), 'the Undo brings back the item as it was read in the lock: B\'s rename, stamp and all').toBe(before);
  expect(await storedItem(page, 't_x')).toEqual(renamed);
  await titlesAre(page, 'active', ['Xena renamed', 'Wade', 'Yuri', 'Zoe']);
  await classicTitlesAre(b, ['Xena renamed', 'Wade', 'Yuri', 'Zoe']);
  expect(await questionsAsked(b)).toBe(0);
});

test('BT3. B saves an edit of X while A has deleted it: classic offers a new task and OK writes it with a new id; A\'s Undo then brings the original X back (two X\'s, as pinned)', async ({ page, context }) => {
  const { b } = await openBoth(page, context, LIST());
  const dialogs = answerDialogs(b, true);
  await openClassicEdit(b, 'Xena');
  await selectInA(page, ['Xena', 'Yuri', 'Zoe']);
  await deleteSelected(page, 3);
  await storedIdsAre(page, ['t_w']);
  await classicTitlesAre(b, ['Wade']);

  await fillClassicDialog(b, { title: 'Xena by B' });
  await b.locator('#saveItemBtn').click();
  await expect(b.locator('#itemDialog')).toBeHidden();
  expect(dialogs.map((d) => d.message)).toEqual(['This task was deleted in another tab. Save your changes as a new task?']);
  await expect.poll(async () => (await storedList(page)).map((t) => t.title).sort(), { message: 'classic stored the new task' }).toEqual(['Wade', 'Xena by B']);
  const made = (await storedList(page)).find((t) => t.title === 'Xena by B');
  expect(SEEDED_IDS, 'a new id').not.toContain(made.id);
  await expect(bulkToast(page), 'A\'s toast and its Undo are still there').toHaveText(`${WORDS.bulkDeleted(3)}Undo`);

  await undoButton(page).click();
  // pinned: the original X, Y and Z are back once each beside B's new task, which is not touched
  await expect.poll(async () => (await storedList(page)).length).toBe(5);
  const list = await storedList(page);
  expect(list.map((t) => t.title).sort()).toEqual(['Wade', 'Xena', 'Xena by B', 'Yuri', 'Zoe']);
  expect(list.filter((t) => t.id === 't_x'), 'the original X once').toHaveLength(1);
  expect(list.filter((t) => t.id === made.id), 'B\'s task once, as B wrote it').toEqual([made]);
  expect(list.find((t) => t.id === 't_x')).toEqual(plainItem('t_x', 'Xena'));
  expect(list.map((t) => t.id), 'the order of the put-back items, pinned (the list had changed length: the neighbour rule)').toEqual(PIN_BT3(made.id));
  expect(await questionsAsked(b), 'classic asked no Put back question').toBe(0);
  expect((await readLocal(page, ['hw.tasksSeal']))['hw.tasksSeal']).toBe(sealOf(await rawList(page)));
  expect(await markerOf(page)).toBeNull();
});

test('BT4. A (stale) selects X, Y and Z, B completes Y, A completes: Y is "already completed" and untouched; A\'s Undo keeps B\'s completion', async ({ page, context }) => {
  const { b } = await openBoth(page, context, LIST(), { stale: true });
  await selectInA(page, ['Xena', 'Yuri', 'Zoe']);
  const heard = await heardCount(page);
  await setChecked(classicCard(b, 'Yuri').locator('.check'), true);
  await expect.poll(async () => (await storedItem(page, 't_y'))?.completed, { message: 'classic stored the completion' }).toBe(true);
  await untilHeard(page, heard);
  const completedByB = await storedItem(page, 't_y');
  expect(completedByB.completedAt, 'classic stamped completedAt').toEqual(expect.any(Number));
  await titlesAre(page, 'active', ['Xena', 'Wade', 'Yuri', 'Zoe']); // A was told and ignored it: Yuri is still drawn active and selected
  const beforeA = await rawList(page);

  await bulk(page, 'complete');
  await expect(bulkToast(page)).toHaveText(`${WORDS.bulkCompleted(2)}, ${WORDS.bulkAlreadyCompleted(1)}Undo`);
  await holdToast(page);
  expect(await storedItem(page, 't_y'), 'Yuri is as B wrote it').toEqual(completedByB);
  for (const id of ['t_x', 't_z']) expect(await storedItem(page, id), id).toMatchObject({ completed: true, completedAt: expect.any(Number), updatedAt: expect.any(Number) });
  expect(await storedItem(page, 't_w'), 'Wade is untouched').toEqual(plainItem('t_w', 'Wade'));

  await undoButton(page).click();
  await expect(bulkToast(page), 'everything A wrote is back: no toast').toHaveCount(0);
  await expect.poll(async () => (await storedItem(page, 't_x')).completed, { message: 'the Undo\'s write' }).toBe(false);
  expect(await storedItem(page, 't_y'), 'B\'s completion is kept').toEqual(completedByB);
  for (const id of ['t_x', 't_z']) expect((await storedItem(page, id)).completed, id).toBe(false);
  expect(JSON.parse(await rawList(page)).map(bare)).toEqual(JSON.parse(beforeA).map(bare));
  expect(await questionsAsked(b)).toBe(0);
});

test('BT4b. A completes X and Z, B un-completes X, A\'s Undo puts Z back and keeps B\'s change to X, and says changes made elsewhere were kept', async ({ page, context }) => {
  const { b } = await openBoth(page, context, LIST());
  await selectInA(page, ['Xena', 'Zoe']);
  await bulk(page, 'complete');
  await expect(bulkToast(page)).toHaveText(`${WORDS.bulkCompleted(2)}Undo`);
  await holdToast(page);
  await titlesAre(page, 'completed', ['Xena', 'Zoe']);
  await expect(classicCard(b, 'Xena').locator('.check')).toBeChecked(); // B heard A's write
  await setChecked(classicCard(b, 'Xena').locator('.check'), false);
  await expect.poll(async () => (await storedItem(page, 't_x'))?.completed, { message: 'classic stored the un-completion' }).toBe(false);
  const byB = await storedItem(page, 't_x');

  await undoButton(page).click();
  await expect(bulkToast(page)).toHaveText(WORDS.undoSome);
  await expect.poll(async () => (await storedItem(page, 't_z')).completed, { message: 'the Undo\'s write' }).toBe(false);
  expect(await storedItem(page, 't_x'), 'X is as B left it').toEqual(byB);
  expect(await questionsAsked(b)).toBe(0);
});

/** BT5's three actions: what A's stale selection does after B deleted Z, and the stored list that results (ids in order, and what became of X and Y). */
const ACTIONS = [
  { name: 'Complete', run: (page) => bulk(page, 'complete'), done: WORDS.bulkCompleted(2), ids: SEEDED_IDS.slice(0, 3), completed: ['t_x', 't_y'] },
  { name: 'Move To top', run: (page) => bulk(page, 'move', 'top'), done: WORDS.bulkMovedTop(2), ids: ['t_x', 't_y', 't_w'], completed: [] },
  {
    name: 'Delete',
    run: async (page) => {
      await bulk(page, 'delete');
      await confirmBulkDelete(page, 3);
    },
    done: WORDS.bulkDeleted(2),
    ids: ['t_w'],
    completed: [],
  },
];
for (const action of ACTIONS) {
  test(`BT5. ${action.name}: A (stale) selects X, Y and Z, B deletes Z, A's action does the rest and says "1 deleted in another tab" (one write, the seal first)`, async ({ page, context }) => {
    const { b } = await openBoth(page, context, LIST(), { stale: true });
    await selectInA(page, ['Xena', 'Yuri', 'Zoe']);
    const heard = await heardCount(page);
    await classicDelete(b, 'Zoe');
    await storedIdsAre(page, ['t_x', 't_w', 't_y']);
    await untilHeard(page, heard);
    await titlesAre(page, 'active', ['Xena', 'Wade', 'Yuri', 'Zoe']); // A was told and ignored it: Zoe is still drawn and selected
    expect(await taskWrites(page), 'A has written nothing yet').toEqual([]);

    await action.run(page);
    await expect(bulkToast(page)).toHaveText(`${action.done}, ${WORDS.bulkGone(1)}Undo`);
    await expect(bulkToast(page)).not.toHaveClass(/toast-error/);
    expect((await taskWrites(page)).map((w) => w.key), 'one write: the seal, then the list').toEqual(['hw.tasksSeal', 'hw.tasks']);
    await storedIdsAre(page, action.ids);
    expect((await storedList(page)).filter((t) => t.completed).map((t) => t.id)).toEqual(action.completed);
    expect((await readLocal(page, ['hw.tasksSeal']))['hw.tasksSeal'], 'the seal is the list\'s').toBe(sealOf(await rawList(page)));
    expect(await questionsAsked(b)).toBe(0);
  });
}

test('BT5b. A selects X, Y and Z and opens the Delete question, B deletes all three, A confirms: nothing is sent to the store, the toast says nothing is left, no error', async ({ page, context }) => {
  const { b } = await openBoth(page, context, LIST());
  await selectInA(page, ['Xena', 'Yuri', 'Zoe']);
  await bulk(page, 'delete');
  const ask = page.getByRole('dialog', { name: WORDS.bulkDeleteTitle(3), exact: true });
  await expect(ask).toBeVisible();
  for (const title of ['Xena', 'Yuri', 'Zoe']) await classicDelete(b, title);
  await storedIdsAre(page, ['t_w']);
  await expect.poll(() => cardTitles(page, 'active'), { message: 'A drew the deletes and pruned its selection' }).toEqual(['Wade']);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(0));
  const after = await rawList(page);

  await ask.getByRole('button', { name: WORDS.bulkDeleteConfirm, exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect(bulkToast(page)).toHaveText(WORDS.bulkNoneLeft); // no Undo: nothing happened
  await storeIdle(page);
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
  expect(await rawList(page)).toBe(after);
  expect(await questionsAsked(b)).toBe(0);
});

test('BT6. B deletes a selected card: A hears it, the count drops and the selection keeps only what is still there; A writes nothing', async ({ page, context }) => {
  const { b } = await openBoth(page, context, LIST());
  await selectInA(page, ['Xena', 'Yuri']);
  await classicDelete(b, 'Yuri');
  await titlesAre(page, 'active', ['Xena', 'Wade', 'Zoe']);
  await expect(bar(page).count).toHaveText(WORDS.selectedCount(1));
  await expect.poll(() => selectedTitles(page)).toEqual(['Xena']);
  expect(await taskWrites(page)).toEqual([]);
  // the action that follows is about what is left
  await bulk(page, 'complete');
  await expect(bulkToast(page)).toHaveText(`${WORDS.bulkCompleted(1)}Undo`);
  await storedIdsAre(page, ['t_x', 't_w', 't_z']);
});

test('BT7. A (stale) selects X and Y, B renames X, A sets a color: X keeps its new title and gets the color; A\'s Undo restores only the color', async ({ page, context }) => {
  const { b } = await openBoth(page, context, LIST(), { stale: true });
  await selectInA(page, ['Xena', 'Yuri']);
  const heard = await heardCount(page);
  await classicEdit(b, 'Xena', { title: 'Xena renamed' });
  const renamed = await storedItem(page, 't_x');
  expect(renamed.title).toBe('Xena renamed');
  await untilHeard(page, heard);
  await titlesAre(page, 'active', ['Xena', 'Wade', 'Yuri', 'Zoe']); // A was told and still draws the old title

  await bulk(page, 'color', 'Blue');
  await expect(bulkToast(page)).toHaveText(`${WORDS.bulkColored(2)}Undo`);
  await holdToast(page);
  const colored = await storedItem(page, 't_x');
  expect(colored, 'X keeps B\'s rename and gets the swatch').toMatchObject({ title: 'Xena renamed', color: '#60a5fa' });
  expect((await storedItem(page, 't_y')).color).toBe('#60a5fa');

  await undoButton(page).click();
  await expect(bulkToast(page)).toHaveCount(0);
  await expect.poll(async () => (await storedItem(page, 't_x')).color, { message: 'the Undo\'s write' }).toBe('#6d28d9');
  const undone = await storedItem(page, 't_x');
  expect(undone.title, 'the Undo leaves B\'s rename').toBe('Xena renamed');
  expect(bare(undone), 'and puts back only the color').toEqual(bare(renamed));
  expect((await storedItem(page, 't_y')).color).toBe('#6d28d9');
  await classicTitlesAre(b, ['Xena renamed', 'Wade', 'Yuri', 'Zoe']);
  expect(await questionsAsked(b)).toBe(0);
});

test('BT8. classic 1.0 writes the list: A\'s bar blocks every action with the "older version" reason and a click on each writes nothing', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'classic 1.0 runs in Chromium only, in the desktop project (compat-live1.spec.js and store.spec.js say why)');
  await seedList(page, LIST());
  await fakes(page, {});
  await page.addInitScript(STORAGE_SPY);
  await openA(page);
  await storeIdle(page);
  await selectInA(page, ['Xena']);
  const b = bar(page);
  for (const button of [b.complete, b.move, b.color, b.remove]) await expect(button).not.toHaveAttribute('aria-disabled', 'true');

  // the backup of v2's own list can't be stored from now on, so a foreign write cannot be adopted: classic 1.0 edits a task
  await setFake(page, { putFail: 'all' });
  const old = await openLive1(context);
  await old.evaluate(() => document.querySelector('.todo-item .edit-btn').click());
  await expect(old.locator('#itemDialog')).toBeVisible();
  await old.locator('#titleInput').fill('edited by classic 1.0');
  await old.evaluate(() => document.getElementById('saveItemBtn').click());
  await expect(old.locator('#itemDialog')).toBeHidden();
  const pending = () => page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    return (await boot).store.state().pendingForeign !== null;
  });
  const heard = await expect.poll(pending, { timeout: 3000 }).toBe(true).then(() => true, () => false);
  if (!heard) await page.evaluate(async () => (await (await import('/src/main.js')).boot).store.resync()); // no `storage` event in 3 s: the page-shown check
  await expect.poll(pending).toBe(true);
  const writes = (await taskWrites(page)).length;
  const stored = await rawList(page);

  // select mode is still on, Xena still selected; every action is blocked with the store's reason
  await expect(b.count).toHaveText(WORDS.selectedCount(1));
  for (const button of [b.complete, b.move, b.color, b.remove]) {
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('title', WORDS.foreign);
    await expect(button).toHaveAccessibleDescription(WORDS.foreign);
  }
  // the old-tab question (a modal dialog nobody can dismiss without answering) covers the page, so the click is sent to each button itself
  await expect(page.getByRole('dialog', { name: DATA_WORDS.foreignTitle })).toBeVisible();
  for (const [name, button] of [['complete', b.complete], ['move', b.move], ['color', b.color], ['delete', b.remove]]) {
    await button.dispatchEvent('click');
    await expect(bulkToast(page).locator('.toast-text'), `${name}'s reason`).toHaveText(WORDS.foreign); // Changes on purpose in v1.9.0: Report this
    await expect(bulkToast(page)).toHaveClass(/toast-error/);
    await expect(page.locator('dialog.mp-foreign ~ dialog[open], dialog[open]:not(.mp-foreign)'), 'no menu and no bulk question').toHaveCount(0);
  }
  await storeIdle(page);
  expect((await taskWrites(page)).length, 'A wrote nothing').toBe(writes);
  expect(await rawList(page), 'the stored list is what classic 1.0 left').toBe(stored);
});

// ---------- BT9 and BT10: the files a bulk Delete frees (roadmap section 4.8) ----------
//
// A migrated profile (`hw.schema` '2' and this build's keys, so the first load makes no `pre2`) with a daily backup dated today that holds no file (so no new daily is due and no
// backup holds one: only the page's own `shadow` copy of the first load does, until its debounced rewrite, 5 s after the write). Files: `f_solo` (Xena), `f_shared` (Wade and Yuri) and
// `f_icon` (Zoe's icon). A deletes Xena, Yuri and Zoe at `T0` (the page's clock is installed there, so it runs in real time from it and the test moves it): the queue gets
// `f_solo` and `f_icon` (Yuri's `f_shared` is still Wade's) for 24 hours. Probed first (the Log names them): the backups hold the files until the shadow is rewritten, after which
// `mp.protectedFiles` is `["f_shared"]`; classic reads that key, and a page of the context whose time is set to T0 + 25 hours (`clock.install` on a new page of the context only sets the
// time) runs the queue in its load and sees the same time (its `Date.now()` is T0 + 25 h and a few ms).

const T0 = new Date(2026, 11, 19, 10, 0, 0).getTime();
const HOUR = 3_600_000;
const MIN = 60_000;
const migrated = () => ({ 'hw.schema': '2', 'mp.lastBackupBuild': stampOf().build, 'mp.lastBackupVersion': stampOf().version });
const FILES = () => [
  { id: 'f_solo', name: 'solo.txt', type: 'text/plain', text: 'solo bytes' },
  { id: 'f_shared', name: 'shared.txt', type: 'text/plain', text: 'shared bytes' },
  { id: 'f_icon', name: 'dot.png', type: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' },
];
const FILE_LIST = () => [
  plainItem('t_x', 'Xena', { attachments: [{ id: 'f_solo', name: 'solo.txt', type: 'text/plain' }] }),
  plainItem('t_w', 'Wade', { attachments: [{ id: 'f_shared', name: 'shared.txt', type: 'text/plain' }] }),
  plainItem('t_y', 'Yuri', { attachments: [{ id: 'f_shared', name: 'shared.txt', type: 'text/plain' }] }),
  plainItem('t_z', 'Zoe', { iconId: 'f_icon' }),
];

/** Seed the files profile and open tab A at T0 on an installed clock. */
async function openFiles(page) {
  await seedList(page, FILE_LIST(), { local: migrated(), files: FILES() });
  const { blobs } = await seedBackup(page, [{ kind: 'daily', createdAt: new Date(2026, 11, 19, 8, 0, 0).getTime(), app: stampOf().version, tasks: [plainItem('t_old', 'Old')] }]);
  expect(blobs, 'Chromium stores a Blob').toBe(true);
  await page.addInitScript(STORAGE_SPY);
  await page.clock.install({ time: T0 });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  expect(await fileRecords(page)).toEqual(['f_icon', 'f_shared', 'f_solo']);
}

const fileRecords = async (page) => (await realRecordIds(page)).filter((id) => id.startsWith('f_'));
const localOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const queueOf = async (page) => JSON.parse((await localOf(page, 'mp.pendingDeletes')) ?? '[]');
const queuedIds = async (page) => [...new Set((await queueOf(page)).map((q) => q.id))].sort();
const protectedIs = (page, ids) => expect.poll(async () => JSON.parse((await localOf(page, 'mp.protectedFiles')) ?? '[]'), { message: 'mp.protectedFiles' }).toEqual(ids);
/** Move the page's clock to `target` (ms): the timers that are due fire once (the 20-minute tick runs once). */
const advanceTo = async (page, target) => page.clock.fastForward(target - (await page.evaluate(() => Date.now())));

/** A deletes Xena, Yuri and Zoe (and, with `undo`, clicks Undo); the shadow rewrite passes (6 s of the page's clock: no 20-minute tick); the page is idle. */
async function deleteAtT0(page, { undo = false } = {}) {
  await selectInA(page, ['Xena', 'Yuri', 'Zoe']);
  await deleteSelected(page, 3);
  await titlesAre(page, 'active', ['Wade']);
  await storeIdle(page);
  expect(await queuedIds(page), 'the freed files are queued (Yuri\'s is still Wade\'s)').toEqual(['f_icon', 'f_solo']);
  for (const q of await queueOf(page)) expect(q.notBefore, 'for 24 hours').toBeGreaterThanOrEqual(T0 + 24 * HOUR);
  if (undo) {
    await undoButton(page).click();
    await titlesAre(page, 'active', ['Xena', 'Wade', 'Yuri', 'Zoe']);
  }
  await page.clock.runFor(6000); // the shadow copy is rewritten (5 s after the write)
  await storeIdle(page);
  await protectedIs(page, undo ? ['f_icon', 'f_shared', 'f_solo'] : ['f_shared']);
}

for (const undo of [false, true]) {
  test(`${undo ? 'BT10' : 'BT9'}. ${undo ? 'Delete then Undo: after 25 hours every file record is still there and the queue is empty' : 'Delete: every file record is there at 23:59 and the freed ones (not the shared one) are deleted after 24:21, by the 20-minute tick'}`, async ({ page }) => {
    await openFiles(page);
    const seeded = await rawList(page);
    await deleteAtT0(page, { undo });
    if (undo) expect(await rawList(page), 'the Undo put the list back byte for byte').toBe(seeded);
    await advanceTo(page, T0 + 23 * HOUR + 59 * MIN);
    await storeIdle(page);
    expect(await fileRecords(page), 'nothing is deleted before the 24 hours are over').toEqual(['f_icon', 'f_shared', 'f_solo']);
    if (!undo) expect(await queuedIds(page), 'and the queue still holds them').toEqual(['f_icon', 'f_solo']);
    await advanceTo(page, undo ? T0 + 25 * HOUR : T0 + 24 * HOUR + 21 * MIN);
    await expect.poll(() => queueOf(page), { message: 'the tick ran the queue' }).toEqual([]);
    expect(await fileRecords(page)).toEqual(undo ? ['f_icon', 'f_shared', 'f_solo'] : ['f_shared']);
    if (undo) expect(await rawList(page)).toBe(seeded);
  });
}

for (const undo of [false, true]) {
  test(`${undo ? 'BT10c' : 'BT9c'}. classic 1.1 25 hours later (a new page of the context, no tick of A first): ${undo ? 'every record kept' : 'the freed records deleted, the shared one kept'}, the queue drained`, async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
    await openFiles(page);
    await deleteAtT0(page, { undo });
    const c = await context.newPage();
    await c.clock.install({ time: T0 + 25 * HOUR });
    await c.goto(CLASSIC_URL);
    await waitForLoaded(c);
    expect(await c.evaluate(() => Date.now()) - (T0 + 25 * HOUR), 'the new page sees the time it was given').toBeLessThan(MIN);
    await expect.poll(() => queueOf(c), { message: 'classic ran the due queue in its load' }).toEqual([]);
    expect(await fileRecords(c)).toEqual(undo ? ['f_icon', 'f_shared', 'f_solo'] : ['f_shared']);
  });
}

// ---------- BT11: B38 in a real browser ----------
//
// A list whose second entry has no id (probe 2's `[a, anon]` shape: the Undo of a delete used to put an item next to an id-less entry back at the end). Classic loads it and
// writes nothing (probed). A selects Alpha, Bravo and Charlie (Anon can't be selected) and deletes them; while its toast is held, classic (tab B) adds one task (at the top) and,
// in the first run, deletes one unselected task (Delta): the list is as long as A left it, so A's Undo puts each item back at the index it was removed from. In the second run B only
// adds: the length changed and today's neighbour rule decides (pinned).

/** BT11: each item at the index it was removed from (Alpha 0, Bravo 1, Charlie 1, in reverse), among the list classic left: `Added by B, Anon, Echo`. */
const PIN_B38_SAME = ['Alpha', 'Added by B', 'Bravo', 'Charlie', 'Anon', 'Echo'];
/** BT11b: the neighbour rule of every delete's Undo (the list is longer than A left it, so the indexes are not trusted). */
const PIN_B38_LONGER = ['Added by B', 'Anon', 'Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];

const anon = () => {
  const { id, ...rest } = plainItem('t_anon', 'Anon');
  return rest;
};
const B38_LIST = () => [plainItem('t_a', 'Alpha'), anon(), plainItem('t_b', 'Bravo'), plainItem('t_c', 'Charlie'), plainItem('t_d', 'Delta'), plainItem('t_e', 'Echo')];
const titlesOfStored = async (page) => (await storedList(page)).map((t) => t.title);

async function b38(page, context, { deleteDelta }) {
  const { b } = await openBoth(page, context, B38_LIST());
  expect(await rawList(page), 'classic loaded the list without writing it').toBe(JSON.stringify(B38_LIST()));
  await selectInA(page, ['Alpha', 'Bravo', 'Charlie']);
  await deleteSelected(page, 3);
  await expect.poll(() => titlesOfStored(page)).toEqual(['Anon', 'Delta', 'Echo']);
  await addClassicTask(b, { title: 'Added by B' });
  if (deleteDelta) await classicDelete(b, 'Delta');
  await expect.poll(() => titlesOfStored(page), { message: 'classic stored its changes' }).toEqual(deleteDelta ? ['Added by B', 'Anon', 'Echo'] : ['Added by B', 'Anon', 'Delta', 'Echo']);
  await expect(bulkToast(page), 'A\'s toast and its Undo are still there').toHaveText(`${WORDS.bulkDeleted(3)}Undo`);
  await undoButton(page).click();
  await expect.poll(async () => (await storedList(page)).length, { message: 'the Undo\'s write' }).toBe(deleteDelta ? 6 : 7);
  const list = await storedList(page);
  const titles = list.map((t) => t.title);
  for (const title of ['Alpha', 'Bravo', 'Charlie', 'Anon', 'Echo', 'Added by B']) expect(titles.filter((t) => t === title), `${title} once`).toHaveLength(1);
  expect(titles.includes('Delta'), 'Delta is present only when B did not delete it').toBe(!deleteDelta);
  expect(list.find((t) => t.title === 'Anon'), 'the id-less entry is as it was').toEqual(anon());
  for (const id of ['t_a', 't_b', 't_c']) expect((await storedItem(page, id)), id).toEqual(plainItem(id, { t_a: 'Alpha', t_b: 'Bravo', t_c: 'Charlie' }[id]));
  expect((await readLocal(page, ['hw.tasksSeal']))['hw.tasksSeal'], 'the seal is the list\'s').toBe(sealOf(await rawList(page)));
  expect(await markerOf(page), 'no broken seal').toBeNull();
  expect(await questionsAsked(b), 'classic asked nothing').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();
  return titles;
}

test('BT11. an id-less neighbour: A deletes three, classic adds one and deletes one unselected (the same length): the Undo puts each item back at its index, nothing lost or doubled', async ({ page, context }) => {
  const titles = await b38(page, context, { deleteDelta: true });
  expect(titles, 'at the old indexes among the changed list (pinned)').toEqual(PIN_B38_SAME);
});

test('BT11b. an id-less neighbour: A deletes three, classic only adds one (the length changed): the Undo uses the neighbour rule (pinned)', async ({ page, context }) => {
  const titles = await b38(page, context, { deleteDelta: false });
  expect(titles, 'by the neighbours (pinned)').toEqual(PIN_B38_LONGER);
});
