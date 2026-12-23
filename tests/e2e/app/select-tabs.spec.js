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
//   BT1 and BT2  the Undo of a bulk Delete putting back the item A drew (its `removed[].json` taken from A's views, not from the lock)
//   BT4          `updateItems` writing the whole item (B's completion of Y is undone)
//   BT5          a `missing` id answered with an error or dropped from the toast (the `1 deleted in another tab` clause); A not stale (no clause at all)
//   BT5b         the ids not read again after the question (a TypeError in the store call, or a write by A)
//   BT9          a Delete freeing its files at once (the records are gone at t0 + 23:59)
//   BT10         an Undo that does not re-insert (the records are deleted at t0 + 24:21)
//   BT11         `reinsertItems`' exact path without the length check (the second run)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { STORAGE_SPY, countQuestions, questionsAsked, spyLog } from '../classic/store-support.js';
import { answerDialogs } from '../classic/tasks-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  bar, bulk, bulkToast, cardOfApp, cardTitles, confirmBulkDelete, holdToast, noWebGL, plainItem, seedList, selectCard, selectMode, selectedTitles, storedList, storeIdle,
} from './support.js';
import {
  classicCard, classicDelete, classicEdit, classicTitles, fillClassicDialog, openA, openClassic, openClassicEdit, storedItem,
} from './tabs-support.js';

test.beforeEach(async ({ context }, testInfo) => {
  test.skip(testInfo.project.name === 'webkit' || testInfo.project.name === 'firefox', 'these specs are not @smoke: they run in the three Chromium projects');
  await noWebGL(context);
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

/** Seed `list` (sealed, the seen keys) and open tab A (the Storage spy on) and classic (tab B, its question counter on). Resolves `{ b }`. */
async function openBoth(page, context, list, { stale = false, local = {}, files = [] } = {}) {
  await seedList(page, list, { local, files });
  await page.addInitScript(STORAGE_SPY);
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
  await classicEdit(b, 'Xena', { title: 'Xena renamed' });
  const renamed = await storedItem(page, 't_x');
  expect(renamed.title).toBe('Xena renamed');
  expect(renamed.updatedAt, 'classic stamped its edit').toBeGreaterThan(0);
  await titlesAre(page, 'active', ['Xena', 'Wade', 'Yuri', 'Zoe']); // A heard nothing: it still draws and has selected the old title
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
