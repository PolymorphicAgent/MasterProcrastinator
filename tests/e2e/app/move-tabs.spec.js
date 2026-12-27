// The keyboard reorder of the new app beside classic 1.1 (v1.4.2, the brief's MT1 to MT7; roadmap sections 4.2, 4.3 and 4.4): the new app's Move to top, Swap with… and the insert line
// write the fresh list as a pure permutation (the seal intact, nothing stamped), so classic shows the new order and asks nothing; they act on the FRESH list at the click, so another
// tab's rename, delete, completion or add is kept; and an Undo exchanges the current positions of the two items, never the recorded indexes. Two pages of one context: tab A is the app at
// `REAL_URL`, tab B is classic 1.1 at `CLASSIC_URL` (`openClassic`, without WebGL). Real mode; the three Chromium projects (the specs of the rig are not `@smoke`).
//
// A's moves go through `support.js`' `moveTopOf`, `swapOf` and `pickSwap`: the bar's ↑ and ⇄ where they are shown, ⋯ where they are not (the `mobile` project, 390 px).
//
// The interleaved list is `Alpha, Xray ✓, Bravo, Yankee ✓, Charlie` (✓ completed): ids `t_a`, `t_x`, `t_b`, `t_y`, `t_c`. Classic draws the active ones first, then the completed ones.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   MT2   `swapItems` writing the views A drew (the stale title `Bravo` comes back over classic's rename)
//   MT3   `swapItems` without the missing check after the exchange (`missing` for a deleted target is not told)
//   MT3b  the target's `canMove` check dropped in `swap` (a completed Charlie is swapped)
//   MT4   `undoSwap` writing nothing (the order stays `t_b, t_c, t_x, t_y, t_a`)
//   MT4 and MT7  `undoSwap` exchanging the recorded indexes `at` (MT4 gives `t_a, t_c, t_x, t_y, t_b`)
//   MT5   the insert line's place with `after` only (a deleted Alpha leaves the new task with no place)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { STORAGE_SPY, countQuestions, questionsAsked, spyLog } from '../classic/store-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  cardOfApp, cardTitles, insertOf, moveTopOf, noWebGL, pickSwap, seedList, storedList, swapEntry, swapOf, taskDialog,
} from './support.js';
import {
  addClassicTask, classicCard, classicDelete, classicDrag, classicEdit, classicTitles, openA, openClassic, setChecked, storedItem,
} from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const done = (id, title) => item(id, title, { completed: true, completedAt: 1757450100000 });
/** The interleaved list of the brief: `Alpha, Xray ✓, Bravo, Yankee ✓, Charlie`. */
const INTERLEAVED = () => [item('t_a', 'Alpha'), done('t_x', 'Xray'), item('t_b', 'Bravo'), done('t_y', 'Yankee'), item('t_c', 'Charlie')];
const SEEDED_IDS = ['t_a', 't_x', 't_b', 't_y', 't_c'];

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const idsOfStored = async (page) => (await storedList(page)).map((t) => (t !== null && typeof t === 'object' ? (t.id ?? null) : null));
const storedIdsAre = (page, expected) => expect.poll(() => idsOfStored(page), { message: 'the stored order' }).toEqual(expected);
const classicTitlesAre = (page, expected) => expect.poll(() => classicTitles(page), { message: "classic's cards" }).toEqual(expected);
/** The JSON of every entry of a stored list, sorted: two lists with the same entries in another order are equal (nothing stamped, nothing lost or added). */
const entriesOf = (raw) => JSON.parse(raw).map((t) => JSON.stringify(t)).sort();

/** Seed `list` (sealed, the seen keys) and open tab A (the Storage spy on) and classic (tab B, its question counter on). Resolves `{ b }`. */
async function openBoth(page, context, list, { stale = false } = {}) {
  await seedList(page, list);
  await page.addInitScript(STORAGE_SPY);
  await openA(page, { stale });
  const b = await openClassic(context);
  await countQuestions(b);
  await expect(b.locator('.todo-item')).toHaveCount(list.length);
  return { b };
}

test('MT1. A moves a card to the top and swaps two: classic shows the new order, asks nothing, and nothing is stamped', async ({ page, context }) => {
  const { b } = await openBoth(page, context, INTERLEAVED());
  const seeded = await rawList(page);
  await classicTitlesAre(b, ['Alpha', 'Bravo', 'Charlie', 'Xray', 'Yankee']);

  // ↑ on Charlie: the stored list is `t_c, t_a, t_x, t_b, t_y`, and classic redraws in that order
  await moveTopOf(page, 'Charlie');
  await expect(toastOf(page)).toHaveText(`${WORDS.movedTop('Charlie')}Undo`);
  await storedIdsAre(page, ['t_c', 't_a', 't_x', 't_b', 't_y']);
  await classicTitlesAre(b, ['Charlie', 'Alpha', 'Bravo', 'Xray', 'Yankee']);

  // a swap of Alpha and Bravo: the completed Xray keeps its place between them
  await pickSwap(page, 'Alpha', 'Bravo');
  await expect(toastOf(page)).toHaveText(`${WORDS.swapped('Alpha', 'Bravo')}Undo`);
  await storedIdsAre(page, ['t_c', 't_b', 't_x', 't_a', 't_y']);
  await classicTitlesAre(b, ['Charlie', 'Bravo', 'Alpha', 'Xray', 'Yankee']);

  // classic asked nothing: A's writes carry their seal (no Put back, no dialog)
  expect(await questionsAsked(b), 'classic asked no question').toBe(0);
  await expect(b.locator('#putBackDialog')).toBeHidden();
  const after = await rawList(page);
  expect(await readLocal(page, ['hw.tasksSeal']), 'the seal is the list\'s').toEqual({ 'hw.tasksSeal': sealOf(after) });
  // nothing stamped: every entry's JSON is as seeded, only the order differs
  expect(entriesOf(after)).toEqual(entriesOf(seeded));
});

test('MT2. classic renames Bravo, then a stale A swaps Alpha and Bravo: the rename is kept and the two are swapped', async ({ page, context }) => {
  const { b } = await openBoth(page, context, INTERLEAVED(), { stale: true });
  await classicEdit(b, 'Bravo', { title: 'Bravo renamed' });
  await expect.poll(async () => (await storedItem(page, 't_b'))?.title).toBe('Bravo renamed');
  const renamed = await storedItem(page, 't_b');
  expect(renamed.updatedAt, 'classic stamped its edit').toBeGreaterThan(0);

  // A heard nothing: it still draws Bravo, and its swap acts on the fresh list
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']);
  await pickSwap(page, 'Alpha', 'Bravo');
  await storedIdsAre(page, ['t_b', 't_x', 't_a', 't_y', 't_c']);
  expect(await storedItem(page, 't_b'), 'Bravo is classic\'s item, as it wrote it').toEqual(renamed);
  await expect(toastOf(page), 'the toast names the item as it is stored now').toHaveText(`${WORDS.swapped('Alpha', 'Bravo renamed')}Undo`);
  await classicTitlesAre(b, ['Bravo renamed', 'Alpha', 'Charlie', 'Xray', 'Yankee']);
  await titlesAre(page, 'active', ['Bravo renamed', 'Alpha', 'Charlie']);
  expect(await questionsAsked(b)).toBe(0);
});

test('MT3. classic deletes Charlie: a stale A\'s Move to top and swap with Charlie say the item was deleted and write nothing', async ({ page, context }) => {
  const { b } = await openBoth(page, context, INTERLEAVED(), { stale: true });
  const dialogs = await classicDelete(b, 'Charlie');
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']);
  await storedIdsAre(page, ['t_a', 't_x', 't_b', 't_y']);
  const after = await rawList(page);
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']); // A heard nothing

  // ↑ on the deleted card
  await moveTopOf(page, 'Charlie');
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.missing); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
  await expect(toastOf(page)).toBeHidden(); // so the next toast is a new one

  // Alpha's picker still lists Charlie (A's drawn list): picking it swaps with an item that is gone
  const { picker } = await swapOf(page, 'Alpha');
  await expect(picker).toBeVisible();
  await swapEntry(picker, 'Charlie').click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.missing); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
  expect(await rawList(page), 'the stored list is what classic left').toBe(after);
});

test('MT3b. A opens Alpha\'s picker, classic completes Charlie, A picks Charlie: it says the item is not active any more and writes nothing', async ({ page, context }) => {
  const { b } = await openBoth(page, context, INTERLEAVED());
  const seeded = await rawList(page);
  const { picker } = await swapOf(page, 'Alpha');
  await expect(picker).toBeVisible();
  await expect(swapEntry(picker, 'Charlie')).toBeVisible();

  await setChecked(classicCard(b, 'Charlie').locator('.check'), true);
  await expect.poll(async () => (await storedItem(page, 't_c'))?.completed, { message: 'classic stored the completion' }).toBe(true);
  await expect.poll(() => cardTitles(page, 'active'), { message: 'A drew Charlie as completed' }).toEqual(['Alpha', 'Bravo']);
  const completed = await rawList(page);
  expect(completed).not.toBe(seeded);

  await expect(picker, 'the picker is still open').toBeVisible();
  await swapEntry(picker, 'Charlie').click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText(WORDS.swapNotActive); // Changes on purpose in v1.9.0: Report this
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
  expect(await rawList(page), 'the stored list is what classic left').toBe(completed);
});

test('MT4. A swaps Alpha and Charlie, classic drags Bravo to the top, A\'s Undo exchanges the current positions', async ({ page, context }) => {
  const { b } = await openBoth(page, context, INTERLEAVED());
  const seeded = await rawList(page);

  await pickSwap(page, 'Alpha', 'Charlie');
  await expect(toastOf(page)).toHaveText(`${WORDS.swapped('Alpha', 'Charlie')}Undo`);
  await storedIdsAre(page, ['t_c', 't_x', 't_b', 't_y', 't_a']);
  await classicTitlesAre(b, ['Charlie', 'Bravo', 'Alpha', 'Xray', 'Yankee']);
  await toastOf(page).hover(); // the pointer rests on the toast: its timer is paused while classic works

  await classicDrag(b, 'Bravo', 'Charlie');
  await storedIdsAre(page, ['t_b', 't_c', 't_x', 't_y', 't_a']);
  await titlesAre(page, 'active', ['Bravo', 'Charlie', 'Alpha']);
  await expect(toastOf(page), 'the toast and its Undo are still there').toHaveText(`${WORDS.swapped('Alpha', 'Charlie')}Undo`);

  // the Undo exchanges Alpha (now at index 4) and Charlie (now at index 1), not the indexes the swap recorded
  await undoButton(page).click();
  await storedIdsAre(page, ['t_b', 't_a', 't_x', 't_y', 't_c']);
  await classicTitlesAre(b, ['Bravo', 'Alpha', 'Charlie', 'Xray', 'Yankee']);
  expect(entriesOf(await rawList(page)), 'nothing stamped by the swap or its Undo').toEqual(entriesOf(seeded));
  expect(await questionsAsked(b)).toBe(0);
});

test('MT5. A opens the line under Alpha, classic deletes Alpha, A saves: the new task sits before Bravo, and classic shows it', async ({ page, context }) => {
  const { b } = await openBoth(page, context, INTERLEAVED());
  await insertOf(page, 'Alpha');
  const dialog = taskDialog(page);
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.newAtTitle(2));
  await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill('Delta');

  // while the dialog is open, classic deletes the card the line was under
  const dialogs = await classicDelete(b, 'Alpha');
  expect(dialogs.map((d) => d.message)).toEqual(['Delete this task?']);
  await storedIdsAre(page, ['t_x', 't_b', 't_y', 't_c']);

  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Delta')}Undo`);
  // the place is "before Bravo": it survives the deleted neighbour
  const stored = await storedList(page);
  expect(stored.map((t) => t.title)).toEqual(['Xray', 'Delta', 'Bravo', 'Yankee', 'Charlie']);
  await titlesAre(page, 'active', ['Delta', 'Bravo', 'Charlie']);
  await classicTitlesAre(b, ['Delta', 'Bravo', 'Charlie', 'Xray', 'Yankee']);
  expect(await questionsAsked(b)).toBe(0);
});

test('MT6. A swaps, classic completes Alpha, A\'s Undo restores the order and keeps classic\'s completion', async ({ page, context }) => {
  const { b } = await openBoth(page, context, INTERLEAVED());
  await pickSwap(page, 'Alpha', 'Charlie');
  await storedIdsAre(page, ['t_c', 't_x', 't_b', 't_y', 't_a']);
  await toastOf(page).hover();

  await setChecked(classicCard(b, 'Alpha').locator('.check'), true);
  await expect.poll(async () => (await storedItem(page, 't_a'))?.completed, { message: 'classic stored the completion' }).toBe(true);
  const completed = await storedItem(page, 't_a');
  expect(completed.completedAt, 'classic stamped completedAt').toEqual(expect.any(Number));
  await titlesAre(page, 'active', ['Charlie', 'Bravo']);
  await expect(toastOf(page), 'the toast and its Undo are still there').toHaveText(`${WORDS.swapped('Alpha', 'Charlie')}Undo`);

  await undoButton(page).click();
  await storedIdsAre(page, SEEDED_IDS);
  expect(await storedItem(page, 't_a'), 'Alpha is as classic completed it').toEqual(completed);
  await titlesAre(page, 'active', ['Bravo', 'Charlie']);
  await titlesAre(page, 'completed', ['Alpha', 'Xray', 'Yankee']);
  expect(await questionsAsked(b)).toBe(0);
});

test('MT7. A swaps Alpha and Charlie, classic adds a task, A\'s Undo: classic\'s task stays first and the two are back where they were', async ({ page, context }) => {
  const { b } = await openBoth(page, context, INTERLEAVED());
  await pickSwap(page, 'Alpha', 'Charlie');
  await storedIdsAre(page, ['t_c', 't_x', 't_b', 't_y', 't_a']);
  await toastOf(page).hover();

  await addClassicTask(b, { title: 'Added in classic' });
  await expect.poll(async () => (await storedList(page)).map((t) => t.title), { message: 'classic stored its new task first' }).toEqual(['Added in classic', 'Charlie', 'Xray', 'Bravo', 'Yankee', 'Alpha']);
  const added = (await storedList(page))[0].id;
  await expect(toastOf(page), 'the toast and its Undo are still there').toHaveText(`${WORDS.swapped('Alpha', 'Charlie')}Undo`);

  // Alpha was at 5 and Charlie at 1: exchanged, not put back at the recorded 4 and 0 (which would drop the new task into the middle)
  await undoButton(page).click();
  await storedIdsAre(page, [added, ...SEEDED_IDS]);
  await classicTitlesAre(b, ['Added in classic', 'Alpha', 'Bravo', 'Charlie', 'Xray', 'Yankee']);
  expect(await questionsAsked(b)).toBe(0);
});
