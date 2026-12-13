// v1.1.2, brief item 12 (B22, roadmap §5): drag is disabled while the title filter is non-empty and in the active list while the
// sort isn't manual (the completed list is never sorted). The li (the template gives it draggable) and the drag handle lose
// `draggable`, and the handlers check as well, so events that a test dispatches (the mobile project's path) can't move anything.
// A filter or sort change during a drag cancels it, and a cancelled drag puts the DOM back. A drop moves exactly one task.
// (The by-id move itself, and that a drop with a filter on loses no task, is bugs-b22.spec.js; a drop against another tab's
// write is sync-storage-events.spec.js.)
//
// Project choice: desktop, tablet and mobile run everything. The drags are dispatched events (a real drag only where it is the
// point: the one test that moves a task with the mouse is skipped on mobile, where Playwright's dragTo does nothing under the
// touch emulation, and where tasks-order's helper dispatches instead).
// Not @forcedark / @nowebgl: nothing here depends on painting or on WebGL.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { boot, card, dragCard, expectLists, storedTasks, task } from './tasks-support.js';
import { answerQuestion, bootA, expectQuestion, openLive1, putBackDialog, renameIn, startDrag, storedRaw, watchDialogs } from './store-support.js';

guard();

// manual order A, B, C (active) and X, Y (completed); due dates make "Due date up" C, A, B
const list = () => [
  task('t_dr0001', 'A', { due: '2030-02-02' }),
  task('t_dr0002', 'B', { due: '2030-03-03' }),
  task('t_dr0003', 'C', { due: '2030-01-01' }),
  task('t_dr0004', 'X', { completed: true }),
  task('t_dr0005', 'Y', { completed: true }),
];

const raw = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];

const draggableOf = (page, title) => card(page, title).evaluate((li) => ({
  li: li.getAttribute('draggable'),
  handle: li.querySelector('.drag-handle').getAttribute('draggable'),
}));

/** What a browser sends for a drag, dispatched on the elements: dragstart on a handle, dragover and drop on a list, optionally dragend. */
async function dispatchDrag(page, fromTitle, listSelector, { end = true, drop = true, y = 4 } = {}) {
  const handle = card(page, fromTitle).locator('.drag-handle');
  const dest = page.locator(listSelector);
  const box = await dest.boundingBox();
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await handle.dispatchEvent('dragstart', { dataTransfer });
  await dest.dispatchEvent('dragover', { dataTransfer, clientY: box.y + y });
  if (drop) await dest.dispatchEvent('drop', { dataTransfer, clientY: box.y + y });
  if (end) await handle.dispatchEvent('dragend', { dataTransfer });
  return dataTransfer;
}

const dragging = (page) => page.locator('.todo-item.dragging');

test.describe('the draggable attributes', () => {
  test('with the filter empty and the sort manual every card and handle is draggable', async ({ page }) => {
    await boot(page, { tasks: list() });
    for (const title of ['A', 'B', 'C', 'X', 'Y']) expect(await draggableOf(page, title)).toEqual({ li: 'true', handle: 'true' });
  });

  test('a non-empty filter turns drag off on the li and the handle of every card, in both lists; clearing it turns it on; spaces alone are no filter', async ({ page }) => {
    await boot(page, { tasks: list() });
    await page.fill('#searchInput', 'a');
    await expectLists(page, ['A'], []);
    expect(await draggableOf(page, 'A')).toEqual({ li: null, handle: null });
    await page.fill('#searchInput', 'x');
    await expectLists(page, [], ['X']);
    expect(await draggableOf(page, 'X')).toEqual({ li: null, handle: null }); // the completed list too

    await page.fill('#searchInput', '   ');
    await expectLists(page, ['A', 'B', 'C'], ['X', 'Y']); // the filter is trimmed: all shown, so drag stays on
    expect(await draggableOf(page, 'B')).toEqual({ li: 'true', handle: 'true' });
    await page.fill('#searchInput', '');
    expect(await draggableOf(page, 'X')).toEqual({ li: 'true', handle: 'true' });
  });

  test('a sort that is not manual turns drag off in the active list only; Manual turns it on again', async ({ page }) => {
    await boot(page, { tasks: list() });
    for (const sort of ['dueAsc', 'dueDesc', 'title']) {
      await page.selectOption('#sortSelect', sort);
      for (const title of ['A', 'B', 'C']) expect(await draggableOf(page, title), `${sort} ${title}`).toEqual({ li: null, handle: null });
      for (const title of ['X', 'Y']) expect(await draggableOf(page, title), `${sort} ${title}`).toEqual({ li: 'true', handle: 'true' }); // never sorted
    }
    await page.selectOption('#sortSelect', 'manual');
    expect(await draggableOf(page, 'A')).toEqual({ li: 'true', handle: 'true' });
  });

  test('the stored sort is what counts after a reload: a stored "title" sort loads with the active cards not draggable, and the menu showing it (B27)', async ({ page }) => {
    await boot(page, { tasks: list(), local: { 'hw.sort': 'title' } });
    await expect(page.locator('#sortSelect')).toHaveValue('title');
    expect(await draggableOf(page, 'A')).toEqual({ li: null, handle: null });
    expect(await draggableOf(page, 'X')).toEqual({ li: 'true', handle: 'true' });
  });
});

test.describe('dispatched drag events move nothing while drag is off', () => {
  test('with a non-empty filter: no card gets the dragging mark, and neither list nor storage changes', async ({ page }) => {
    await boot(page, { tasks: list() });
    await page.fill('#searchInput', 'a');
    await expectLists(page, ['A'], []);
    const before = await raw(page);
    await dispatchDrag(page, 'A', '#completedList', { end: false });
    await expect(dragging(page)).toHaveCount(0);
    await expectLists(page, ['A'], []);
    await page.fill('#searchInput', '');
    await expectLists(page, ['A', 'B', 'C'], ['X', 'Y']);
    expect(await raw(page)).toBe(before);
  });

  test('in a sorted active list: an active card can\'t be dragged to Completed or within Active', async ({ page }) => {
    await boot(page, { tasks: list() });
    await page.selectOption('#sortSelect', 'dueAsc');
    await expect(page.locator('#todoList .title')).toHaveText(['C', 'A', 'B']);
    const before = await raw(page);
    await dispatchDrag(page, 'B', '#completedList', { end: false });
    await dispatchDrag(page, 'B', '#todoList', { end: false });
    await expect(dragging(page)).toHaveCount(0);
    await expect(page.locator('#todoList .title')).toHaveText(['C', 'A', 'B']);
    await expect(page.locator('#completedList .title')).toHaveText(['X', 'Y']);
    expect(await raw(page)).toBe(before);
  });

  test('in a sorted view a completed card can be dragged within Completed, but a drop on the sorted Active list does nothing and the card goes back', async ({ page }) => {
    await boot(page, { tasks: list() });
    await page.selectOption('#sortSelect', 'title');
    const before = await raw(page);

    // onto the sorted Active list: nothing is committed, and the dragend puts the card back in Completed
    await dispatchDrag(page, 'Y', '#todoList');
    await expect(page.locator('#completedList .title')).toHaveText(['X', 'Y']);
    await expect(page.locator('#todoList .title')).toHaveText(['A', 'B', 'C']);
    expect(await raw(page)).toBe(before);

    // within Completed it works (the completed list is never sorted): Y goes above X
    await dispatchDrag(page, 'Y', '#completedList', { y: 2 });
    await expect(page.locator('#completedList .title')).toHaveText(['Y', 'X']);
    expect((await storedTasks(page)).map((t) => t.title)).toEqual(['A', 'B', 'C', 'Y', 'X']);
  });
});

test.describe('cancelling', () => {
  test('a filter change during a drag cancels it: the mark goes, the events still to come move nothing', async ({ page }) => {
    await boot(page, { tasks: list() });
    const before = await raw(page);
    const handle = card(page, 'A').locator('.drag-handle');
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await handle.dispatchEvent('dragstart', { dataTransfer });
    await expect(dragging(page)).toHaveCount(1); // the drag is on (the control for the rest)

    await page.fill('#searchInput', 'b'); // typing in the filter during the drag
    await expect(dragging(page)).toHaveCount(0);
    const box = await page.locator('#completedList').boundingBox();
    await page.locator('#completedList').dispatchEvent('dragover', { dataTransfer, clientY: box.y + 4 });
    await page.locator('#completedList').dispatchEvent('drop', { dataTransfer, clientY: box.y + 4 });
    await page.fill('#searchInput', '');
    await expectLists(page, ['A', 'B', 'C'], ['X', 'Y']);
    expect(await raw(page)).toBe(before);
  });

  test('a sort change during a drag cancels it the same way', async ({ page }) => {
    await boot(page, { tasks: list() });
    const before = await raw(page);
    const handle = card(page, 'A').locator('.drag-handle');
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await handle.dispatchEvent('dragstart', { dataTransfer });
    await expect(dragging(page)).toHaveCount(1);

    await page.selectOption('#sortSelect', 'dueDesc');
    await expect(dragging(page)).toHaveCount(0);
    const box = await page.locator('#completedList').boundingBox();
    await page.locator('#completedList').dispatchEvent('dragover', { dataTransfer, clientY: box.y + 4 });
    await page.locator('#completedList').dispatchEvent('drop', { dataTransfer, clientY: box.y + 4 });
    await expect(page.locator('#completedList .title')).toHaveText(['X', 'Y']);
    expect(await raw(page)).toBe(before);
    expect((await storedTasks(page)).map((t) => t.title)).toEqual(['A', 'B', 'C', 'X', 'Y']);
  });

  test('a filter change during a drag also ends what waited for the drag: the Put back question is asked then (no dragend will come)', async ({ page, context }) => {
    await bootA(page, list());
    const old = await openLive1(context); // classic 1.0 holds the list as it is now
    const dialogs = watchDialogs(page);
    await renameIn(page, 'A', 'A edited'); // this tab's last sealed list has the edit
    const sealed = await storedRaw(page);
    await startDrag(page, 'B');
    await old.locator('#searchInput').fill('a'); // 1.0 writes its stale list, unsealed
    await expect.poll(async () => (await storedRaw(page)) !== sealed).toBe(true);
    await page.waitForTimeout(600); // longer than the 250 ms re-read: the question waits for the drag
    await expect(putBackDialog(page)).toBeHidden();

    await page.fill('#searchInput', 'zz'); // the drag is cancelled, so the question is asked now
    await expectQuestion(page);
    await answerQuestion(page, true);
    await expect.poll(() => storedRaw(page)).toBe(sealed); // Put back: the last sealed list, with this tab's edit, is back
    expect(dialogs).toEqual([]); // no browser dialog
  });

  test('a cancelled drag (no drop) puts the DOM back: the card moved by dragover returns to its place, and nothing is written', async ({ page }) => {
    await boot(page, { tasks: list() });
    const before = await raw(page);
    await dispatchDrag(page, 'A', '#completedList', { drop: false, end: false });
    await expect(page.locator('#completedList .title')).toHaveText(['A', 'X', 'Y']); // dragover moved it (the control)
    await card(page, 'A').locator('.drag-handle').dispatchEvent('dragend');
    await expectLists(page, ['A', 'B', 'C'], ['X', 'Y']);
    await expect(dragging(page)).toHaveCount(0);
    expect(await raw(page)).toBe(before);
  });
});

test.describe('a drop moves exactly one task', () => {
  test('a reorder inside Active changes the position of the dragged task only, and every other item is written as it was', async ({ page }) => {
    await boot(page, { tasks: list() });
    const before = await storedTasks(page);
    await dispatchDrag(page, 'C', '#todoList', { y: 2 }); // above A
    await expectLists(page, ['C', 'A', 'B'], ['X', 'Y']);
    const after = await storedTasks(page);
    expect(after.map((t) => t.title)).toEqual(['C', 'A', 'B', 'X', 'Y']);
    for (const t of before) expect(after.find((u) => u.id === t.id)).toEqual(t); // no field of any task changed, none got a stamp
  });

  test('a real mouse drag moves one task too (desktop and tablet)', async ({ page }) => {
    test.skip(test.info().project.name === 'mobile', "Chromium's mobile emulation doesn't turn mouse movements into an HTML5 drag (a dragTo does nothing there); the dispatched path is covered above");
    await boot(page, { tasks: list() });
    const before = await storedTasks(page);
    await dragCard(page, 'B', 'A', { where: 'above' });
    await expectLists(page, ['B', 'A', 'C'], ['X', 'Y']);
    const after = await storedTasks(page);
    expect(after.map((t) => t.title)).toEqual(['B', 'A', 'C', 'X', 'Y']);
    for (const t of before) expect(after.find((u) => u.id === t.id)).toEqual(t);
  });

  test('a drag between the lists changes the one task\'s completed flag and nothing else of the others', async ({ page }) => {
    await boot(page, { tasks: list() });
    const before = await storedTasks(page);
    await dispatchDrag(page, 'B', '#completedList', { y: 5000 }); // below the last card
    await expectLists(page, ['A', 'C'], ['X', 'Y', 'B']);
    const after = await storedTasks(page);
    expect(after.map((t) => t.title)).toEqual(['A', 'C', 'X', 'Y', 'B']);
    for (const t of before.filter((u) => u.title !== 'B')) expect(after.find((u) => u.id === t.id)).toEqual(t);
    expect(after.find((t) => t.title === 'B').completed).toBe(true);
  });
});
