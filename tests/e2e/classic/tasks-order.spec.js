// Characterization of classic's task list, part 2 (v1.1.0): drag between lists, reorder, sort, filter, clear completed.
// B22 (dragging while the title filter hides tasks, and dropping in a sorted view) belongs to the bugs2 spec, so every
// drag here happens in the manual view with an empty filter.
//
// Project choice: desktop, tablet and mobile run everything. No @nowebgl subset (tasks-crud.spec.js has it).
// Not @forcedark: Force Dark changes how pixels are painted, and every assertion here reads the DOM, storage, files or
// text, never anything that depends on painting.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { readLocal } from '../../helpers/seed.js';
import { addTask, answerDialogs, boot, card, dragCard, expectLists, expectStamp, storedTasks, task, setChecked, waitForApp, within } from './tasks-support.js';

guard();

const flags = async (page) => (await storedTasks(page)).map((t) => `${t.title}${t.completed ? '*' : ''}`);
const progress = (page) => page.evaluate(() => document.getElementById('progressBar').style.width);

characterize((base) => {
  test.describe('drag between lists and reorder', () => {
    const abcd = () => [task('t_drg00001', 'A'), task('t_drg00002', 'B'), task('t_drg00003', 'C'), task('t_drg00004', 'D', { completed: true }), task('t_drg00005', 'E', { completed: true })];

    // Changes on purpose in v1.1.2 (B22): a drop becomes a by-id move on the fresh list, so storage is no longer regrouped.
    test('dragging an active task onto the Completed list completes it, and storage regroups: active first, then completed', async ({ page }) => {
      await boot(page, { base, tasks: abcd() });
      await dragCard(page, 'B', 'E', { where: 'below' }); // below the last completed card
      await expectLists(page, ['A', 'C'], ['D', 'E', 'B']);
      expect(await flags(page)).toEqual(['A', 'C', 'D*', 'E*', 'B*']);
      expect(await progress(page)).toBe('60%');
    });

    test('dropping among completed cards puts it at the drop position in that list', async ({ page }) => {
      await boot(page, { base, tasks: abcd() });
      await dragCard(page, 'A', 'E', { where: 'above' });
      await expectLists(page, ['B', 'C'], ['D', 'A', 'E']);
      expect(await flags(page)).toEqual(['B', 'C', 'D*', 'A*', 'E*']);
    });

    test('dragging onto the empty Completed list works too', async ({ page }) => {
      await boot(page, { base, tasks: [task('t_drg00001', 'A'), task('t_drg00002', 'B')] });
      await dragCard(page, 'A', '#completedList');
      await expectLists(page, ['B'], ['A']);
      expect(await flags(page)).toEqual(['B', 'A*']);
    });

    test('dragging a completed task back onto Active makes it active again, at the drop position', async ({ page }) => {
      await boot(page, { base, tasks: abcd() });
      const win = await within(page, () => dragCard(page, 'D', 'B', { where: 'above' }));
      await expectLists(page, ['A', 'D', 'B', 'C'], ['E']);
      expect(await flags(page)).toEqual(['A', 'D', 'B', 'C', 'E*']);
      // the stored task changed only in its completed flag and its stamps (v1.1.2, item 8: un-completing sets completedAt to null and
      // updatedAt to now; the fixture has neither)
      const { updatedAt, ...dropped } = (await storedTasks(page))[1];
      expect(dropped).toEqual({ ...abcd()[3], completed: false, completedAt: null });
      expectStamp(updatedAt, win);
    });

    test('reordering inside Active: drop above the first card, and below the last', async ({ page }) => {
      await boot(page, { base, tasks: abcd() });
      await dragCard(page, 'C', 'A', { where: 'above' });
      await expectLists(page, ['C', 'A', 'B'], ['D', 'E']);
      await dragCard(page, 'C', 'B', { where: 'below' });
      await expectLists(page, ['A', 'B', 'C'], ['D', 'E']);
      expect(await flags(page)).toEqual(['A', 'B', 'C', 'D*', 'E*']);
    });

    test('reordering inside Completed', async ({ page }) => {
      await boot(page, { base, tasks: abcd() });
      await dragCard(page, 'E', 'D', { where: 'above' });
      await expectLists(page, ['A', 'B', 'C'], ['E', 'D']);
      expect(await flags(page)).toEqual(['A', 'B', 'C', 'E*', 'D*']);
    });

    // Changes on purpose in v1.1.2 (B22): a drop is a by-id move patch on the freshly read list, so storage is no longer
    // regrouped as active-then-completed (v1.1.0 pinned that any drop did that, even one that changed nothing). Only the
    // dragged task moves: it lands right before the next visible card, and every other task keeps its place.
    test('a drop moves only the dragged task: it lands right before the next visible card, the others keep their stored order', async ({ page }) => {
      // stored order D*, A, E*, B: the lists show A, B and D, E
      await boot(page, { base, tasks: [task('t_drg00004', 'D', { completed: true }), task('t_drg00001', 'A'), task('t_drg00005', 'E', { completed: true }), task('t_drg00002', 'B')] });
      await expectLists(page, ['A', 'B'], ['D', 'E']);
      expect(await flags(page)).toEqual(['D*', 'A', 'E*', 'B']);
      await dragCard(page, 'A', 'B', { where: 'above' }); // A is already above B in the list
      await expectLists(page, ['A', 'B'], ['D', 'E']);
      expect(await flags(page)).toEqual(['D*', 'E*', 'A', 'B']); // A moved to just before B; D and E did not regroup around it
    });

    test('a drag keeps every field of the task, and the order survives a reload', async ({ page }) => {
      await boot(page, { base, tasks: abcd() });
      await dragCard(page, 'A', 'C', { where: 'below' });
      await dragCard(page, 'B', '#completedList');
      await expectLists(page, ['C', 'A'], ['D', 'E', 'B']);
      const before = await storedTasks(page);
      expect(before.find((t) => t.id === 't_drg00001')).toEqual(abcd()[0]);
      await page.reload();
      await expectLists(page, ['C', 'A'], ['D', 'E', 'B']);
      expect(await storedTasks(page)).toEqual(before);
    });
  });

  test.describe('sort', () => {
    // titles chosen so that title order, due order and stored order all differ
    const tasks = () => [
      task('t_srt00001', 'banana', { due: '2099-03-01' }),
      task('t_srt00002', 'Apple', { due: '' }),
      task('t_srt00003', 'cherry', { due: '2099-01-15' }),
      task('t_srt00004', 'Date', { due: '2099-03-01' }),
      task('t_srt00005', 'zz done B', { due: '2099-05-05', completed: true }),
      task('t_srt00006', 'aa done A', { due: '2099-01-01', completed: true }),
    ];

    test('the select offers Manual, Due date up, Due date down and Title A-Z, and starts on Manual', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      const options = await page.locator('#sortSelect option').evaluateAll((os) => os.map((o) => [o.value, o.textContent]));
      expect(options).toEqual([['manual', 'Manual'], ['dueAsc', 'Due date ↑'], ['dueDesc', 'Due date ↓'], ['title', 'Title A-Z']]);
      await expect(page.locator('#sortSelect')).toHaveValue('manual');
      await expectLists(page, ['banana', 'Apple', 'cherry', 'Date'], ['zz done B', 'aa done A']);
    });

    test('Due date up: tasks without a date first, ties keep their stored order; Completed is never sorted', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await page.selectOption('#sortSelect', 'dueAsc');
      await expectLists(page, ['Apple', 'cherry', 'banana', 'Date'], ['zz done B', 'aa done A']);
    });

    test('Due date down: latest first, tasks without a date last', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await page.selectOption('#sortSelect', 'dueDesc');
      await expectLists(page, ['banana', 'Date', 'cherry', 'Apple'], ['zz done B', 'aa done A']);
    });

    test('Title A-Z compares with localeCompare, so case does not decide', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await page.selectOption('#sortSelect', 'title');
      await expectLists(page, ['Apple', 'banana', 'cherry', 'Date'], ['zz done B', 'aa done A']);
    });

    test('sorting never reorders storage, and Manual brings the stored order back', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await page.selectOption('#sortSelect', 'title');
      expect((await storedTasks(page)).map((t) => t.title)).toEqual(tasks().map((t) => t.title));
      await page.selectOption('#sortSelect', 'manual');
      await expectLists(page, ['banana', 'Apple', 'cherry', 'Date'], ['zz done B', 'aa done A']);
    });

    // Changes on purpose in v1.1.2: hw.sort is written only when the sort changes (the load used to write 'manual').
    test('the sort is saved as hw.sort when it changes, and a new task is placed by the sort', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      expect((await readLocal(page, ['hw.sort']))['hw.sort']).toBeUndefined();
      await page.selectOption('#sortSelect', 'title');
      expect((await readLocal(page, ['hw.sort']))['hw.sort']).toBe('title');
      await addTask(page, { title: 'Blueberry' });
      await expectLists(page, ['Apple', 'banana', 'Blueberry', 'cherry', 'Date'], ['zz done B', 'aa done A']);
      expect((await storedTasks(page))[0].title).toBe('Blueberry'); // stored: still unshifted
    });

    // Changes on purpose in v1.1.2 (B27, brief items 5 and 11): the select used to be back on "Manual" after a reload while the saved
    // sort was applied; the load now sets it from the stored sort, before IndexedDB is opened.
    test('after a reload the saved sort is applied and the select shows it', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await page.selectOption('#sortSelect', 'title');
      await page.reload();
      await waitForApp(page);
      await expectLists(page, ['Apple', 'banana', 'cherry', 'Date'], ['zz done B', 'aa done A']);
      await expect(page.locator('#sortSelect')).toHaveValue('title');
      expect(await page.evaluate(() => state.sort)).toBe('title');
      expect((await readLocal(page, ['hw.sort']))['hw.sort']).toBe('title');
    });

    test('a stored sort that is not one of the options sorts nothing (manual order)', async ({ page }) => {
      await boot(page, { base, tasks: tasks(), local: { 'hw.sort': 'sideways' } });
      await expectLists(page, ['banana', 'Apple', 'cherry', 'Date'], ['zz done B', 'aa done A']);
    });
  });

  test.describe('filter', () => {
    const tasks = () => [
      task('t_flt00001', 'Buy milk', { description: 'from the corner shop' }),
      task('t_flt00002', 'Call Mom', { description: 'about the milk' }),
      task('t_flt00003', 'Milk the cow', { completed: true }),
      task('t_flt00004', 'Write essay', { completed: true }),
      task('t_flt00005', 'Read'),
    ];

    test('the filter matches the title, case-insensitively, in both lists, and ignores the description', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await page.fill('#searchInput', 'MILK');
      await expectLists(page, ['Buy milk'], ['Milk the cow']); // 'Call Mom' only has milk in its description
      await page.fill('#searchInput', 'ea');
      await expectLists(page, ['Read'], []);
      await page.fill('#searchInput', 'zzz');
      await expectLists(page, [], []); // no "nothing found" message: the lists are just empty
    });

    test('the filter is trimmed at both ends but not inside', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await page.fill('#searchInput', '   call  ');
      await expectLists(page, ['Call Mom'], []);
      await page.fill('#searchInput', 'buy  milk'); // two spaces: not a substring of "Buy milk"
      await expectLists(page, [], []);
    });

    test('clearing the filter brings everything back; the filter changes neither storage nor the progress bar', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      const keysBefore = Object.keys(await readLocal(page)).sort();
      const storedBefore = await storedTasks(page);
      await page.fill('#searchInput', 'read');
      await expectLists(page, ['Read'], []);
      expect(await progress(page)).toBe('40%'); // 2 of 5 tasks are completed, whatever is shown
      expect(await storedTasks(page)).toEqual(storedBefore);
      await page.fill('#searchInput', '');
      await expectLists(page, ['Buy milk', 'Call Mom', 'Read'], ['Milk the cow', 'Write essay']);
      expect(Object.keys(await readLocal(page)).sort()).toEqual(keysBefore); // the filter is never stored
    });

    test('the filter and the sort work together', async ({ page }) => {
      await boot(page, { base, tasks: [task('t_flt00011', 'Zed apple'), task('t_flt00012', 'Beta pear'), task('t_flt00013', 'Alpha apple'), task('t_flt00014', 'Done apple', { completed: true })] });
      await page.selectOption('#sortSelect', 'title');
      await page.fill('#searchInput', 'apple');
      await expectLists(page, ['Alpha apple', 'Zed apple'], ['Done apple']);
    });

    test('a task added while a filter hides it is stored but not shown; completing a shown task moves it', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await page.fill('#searchInput', 'milk');
      await addTask(page, { title: 'Pay rent' });
      await expectLists(page, ['Buy milk'], ['Milk the cow']);
      expect((await storedTasks(page))[0].title).toBe('Pay rent');
      await setChecked(card(page, 'Buy milk').locator('.check'), true);
      await expectLists(page, [], ['Buy milk', 'Milk the cow']);
    });

    test('a task without a title is shown as "(Untitled)" but the filter cannot find it', async ({ page }) => {
      await boot(page, { base, tasks: [{ id: 't_flt00009', due: '', completed: false }, task('t_flt00010', 'Titled')] });
      await expectLists(page, ['(Untitled)', 'Titled'], []);
      await page.fill('#searchInput', 'untitled');
      await expectLists(page, [], []);
    });
  });

  test.describe('clear completed', () => {
    const tasks = () => [
      task('t_clr00001', 'Active one'),
      task('t_clr00002', 'Done one', { completed: true }),
      task('t_clr00003', 'Active two'),
      task('t_clr00004', 'Done two', { completed: true }),
    ];

    test('asks "Clear all completed tasks?"; Cancel keeps everything', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      const seen = answerDialogs(page, false);
      await page.locator('#clearCompletedBtn').click();
      await expect.poll(() => seen.length).toBe(1);
      expect(seen[0]).toEqual({ type: 'confirm', message: 'Clear all completed tasks?' });
      await expectLists(page, ['Active one', 'Active two'], ['Done one', 'Done two']);
      expect(await storedTasks(page)).toEqual(tasks());
    });

    test('OK removes every completed task and keeps the active ones in order', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      answerDialogs(page, true);
      await page.locator('#clearCompletedBtn').click();
      await expectLists(page, ['Active one', 'Active two'], []);
      expect((await storedTasks(page)).map((t) => t.id)).toEqual(['t_clr00001', 't_clr00003']);
      expect(await progress(page)).toBe('0%');
    });

    test('it also removes completed tasks that the filter hides', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      answerDialogs(page, true);
      await page.fill('#searchInput', 'e one'); // not "one": "Done two" contains it
      await expectLists(page, ['Active one'], ['Done one']);
      await page.locator('#clearCompletedBtn').click();
      await expectLists(page, ['Active one'], []);
      await page.fill('#searchInput', '');
      await expectLists(page, ['Active one', 'Active two'], []); // "Done two" was hidden and is gone as well
    });

    test('with nothing completed it still asks, and changes nothing', async ({ page }) => {
      await boot(page, { base, tasks: [task('t_clr00001', 'Only active')] });
      const seen = answerDialogs(page, true);
      await page.locator('#clearCompletedBtn').click();
      await expect.poll(() => seen.length).toBe(1);
      await expectLists(page, ['Only active'], []);
      expect(await storedTasks(page)).toEqual([task('t_clr00001', 'Only active')]);
    });
  });
});
