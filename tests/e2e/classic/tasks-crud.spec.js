// Characterization of classic's task list, part 1 (v1.1.0): add, edit, duplicate, delete, complete.
// Pins what classic does today (js/app.js). Bugs of roadmap §10 belong to the bugs specs; this file steers around them:
// no Enter key (B10), no `n` shortcut (O2), no markdown links or HTML in descriptions (B2, B6). (B13, the duplicate's
// createdAt, is a plain test in bugs-b13 since v1.1.2.)
//
// Project choice: desktop, tablet and mobile run everything.
// @nowebgl: two cheap tests ("Save adds the task ..." and "completed state survives a reload"): they prove the task list works
// with no WebGL renderer, and the rest of this part never touches WebGL.
// Not @forcedark: Force Dark changes how pixels are painted, and every assertion here reads the DOM, storage, files or
// text, never anything that depends on painting.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { readLocal } from '../../helpers/seed.js';
import { TODO, addTask, answerDialogs, boot, card, expectLists, expectStamp, fillDialog, openEdit, storedTasks, task, setChecked, within } from './tasks-support.js';

guard();

characterize((base) => {
  test.describe('start', () => {
    test('a known user with no tasks sees two empty lists and an empty progress bar', async ({ page }) => {
      await boot(page, { base });
      await expectLists(page, [], []);
      await expect(page.locator('#progressBar')).toHaveCSS('width', '0px');
      expect(await page.evaluate(() => document.getElementById('progressBar').style.width)).toBe('0%');
      await expect(page.locator('#itemDialog')).toBeHidden();
      await expect(page.locator('#readmeModal')).toBeHidden();
    });
  });

  test.describe('add', () => {
    test('New Task opens an empty dialog titled "New Task" with the default color', async ({ page }) => {
      await boot(page, { base });
      await page.locator('#newItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeVisible();
      await expect(page.locator('#dialogTitle')).toHaveText('New Task');
      await expect(page.locator('#titleInput')).toHaveValue('');
      await expect(page.locator('#dueInput')).toHaveValue('');
      await expect(page.locator('#descInput')).toHaveValue('');
      await expect(page.locator('#colorInput')).toHaveValue('#6d28d9');
      await expect(page.locator('#titleInput')).toBeFocused();
      await expect(page.locator('#attachmentPreview')).toBeEmpty();
    });

    // Changes on purpose in v1.1.2: the mutation stamps (§4.3) add updatedAt (equal to createdAt) and completedAt: null to the
    // stored shape of a task made in the New Task dialog (brief item 8).
    test('Save adds the task at the top of Active and stores its exact shape', { tag: '@nowebgl' }, async ({ page }) => {
      await boot(page, { base });
      const before = await page.evaluate(() => Date.now());
      await addTask(page, { title: '  First task  ', due: '2099-12-31', description: 'plain words', color: '#ff0000' });
      const after = await page.evaluate(() => Date.now());

      await expectLists(page, ['First task'], []); // the title is trimmed
      const stored = await storedTasks(page);
      expect(stored).toHaveLength(1);
      const [t] = stored;
      expect(Object.keys(t).sort()).toEqual(['attachments', 'color', 'completed', 'completedAt', 'createdAt', 'description', 'due', 'iconId', 'id', 'title', 'updatedAt']);
      expect(t).toMatchObject({ title: 'First task', due: '2099-12-31', description: 'plain words', color: '#ff0000', iconId: null, attachments: [], completed: false, completedAt: null });
      expect(t.id).toMatch(/^t_[a-z0-9]{1,8}$/);
      expectStamp(t.createdAt, { before, after });
      expect(t.updatedAt).toBe(t.createdAt); // a new task: updatedAt equals createdAt

      const li = card(page, 'First task');
      await expect(li).toHaveAttribute('data-id', t.id);
      await expect(li.locator('.desc')).toHaveText('plain words');
      await expect(li.locator('.color-strip')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
      await expect(li.locator('.check')).not.toBeChecked();
      await expect(li.locator('.icon')).toHaveAttribute('src', 'img/placeholder.png');
      await expect(li.locator('.attachments')).toBeEmpty();
    });

    test('a new task goes above the older ones, in Active only', async ({ page }) => {
      await boot(page, { base, tasks: [task('t_old00001', 'Old one'), task('t_old00002', 'Old two', { completed: true })] });
      await addTask(page, { title: 'Newest' });
      await expectLists(page, ['Newest', 'Old one'], ['Old two']);
      await addTask(page, { title: 'Even newer' });
      await expectLists(page, ['Even newer', 'Newest', 'Old one'], ['Old two']);
      // stored order is the list order: new tasks are unshifted
      expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Even newer', 'Newest', 'Old one', 'Old two']);
    });

    test('the dialog is reset each time it opens', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'One', due: '2099-01-01', description: 'd', color: '#00ff00' });
      await page.locator('#newItemBtn').click();
      await expect(page.locator('#titleInput')).toHaveValue('');
      await expect(page.locator('#dueInput')).toHaveValue('');
      await expect(page.locator('#descInput')).toHaveValue('');
      await expect(page.locator('#colorInput')).toHaveValue('#6d28d9');
    });

    test('an empty title is stopped by the form; a title of spaces is silently refused and the dialog stays open', async ({ page }) => {
      await boot(page, { base });
      await page.locator('#newItemBtn').click();
      await page.locator('#saveItemBtn').click(); // required: the browser blocks the submit
      await expect(page.locator('#itemDialog')).toBeVisible();
      expect(await page.locator('#titleInput').evaluate((el) => el.validity.valueMissing)).toBe(true);

      await page.fill('#titleInput', '    ');
      await page.locator('#saveItemBtn').click(); // passes `required`; the submit handler trims it to '' and returns
      await expect(page.locator('#itemDialog')).toBeVisible();
      await expectLists(page, [], []);
      expect(await storedTasks(page)).toBeNull(); // nothing was ever written: the key is absent, not '[]'
    });

    test('Cancel and the close button discard the dialog', async ({ page }) => {
      await boot(page, { base });
      for (const closer of ['#cancelItemBtn', '#closeDialogBtn']) {
        await page.locator('#newItemBtn').click();
        await page.fill('#titleInput', 'Never saved');
        await page.locator(closer).click();
        await expect(page.locator('#itemDialog')).toBeHidden();
        await expectLists(page, [], []);
      }
      expect(await storedTasks(page)).toBeNull(); // v1.1.2: nothing was ever written, so there is no list at all: the key is absent, not '[]'
    });

    test('the description renders URLs as links and a little markdown', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Links', description: 'Read https://example.com/page now, **bold** and *slanted*' });
      const desc = card(page, 'Links').locator('.desc');
      const link = desc.locator('a');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('href', 'https://example.com/page');
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer'); // v1.1.3
      await expect(desc.locator('b')).toHaveText('bold');
      await expect(desc.locator('i')).toHaveText('slanted');
      // the stored description is the text as typed, not the HTML
      expect((await storedTasks(page))[0].description).toBe('Read https://example.com/page now, **bold** and *slanted*');
    });

    test('the due text is relative to today', async ({ page }) => {
      await boot(page, { base });
      const dates = await page.evaluate(() => {
        const iso = (offset) => {
          const d = new Date();
          d.setDate(d.getDate() + offset);
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        };
        return { yesterday: iso(-1), today: iso(0), tomorrow: iso(1), later: iso(5), none: '' };
      });
      await addTask(page, { title: 'Later', due: dates.later });
      await addTask(page, { title: 'Tomorrow', due: dates.tomorrow });
      await addTask(page, { title: 'Today', due: dates.today });
      await addTask(page, { title: 'Yesterday', due: dates.yesterday });
      await addTask(page, { title: 'No date', due: dates.none });
      await expect(card(page, 'Later').locator('.due')).toHaveText(/ • in 5 days$/);
      await expect(card(page, 'Tomorrow').locator('.due')).toHaveText(/ • due tomorrow$/);
      await expect(card(page, 'Today').locator('.due')).toHaveText(/ • due today$/);
      await expect(card(page, 'Yesterday').locator('.due')).toHaveText(/ • overdue$/);
      await expect(card(page, 'No date').locator('.due')).toHaveText('');
      expect((await storedTasks(page)).find((t) => t.title === 'Later').due).toBe(dates.later);
    });
  });

  test.describe('edit', () => {
    const three = () => [
      task('t_edit0001', 'Alpha', { due: '2099-01-01', description: 'first', color: '#ff0000', createdAt: 1000 }),
      task('t_edit0002', 'Beta', { description: 'second', createdAt: 2000 }),
      task('t_edit0003', 'Gamma', { completed: true, createdAt: 3000 }),
    ];

    test('Edit opens "Edit Task" filled with the task', async ({ page }) => {
      await boot(page, { base, tasks: three() });
      await openEdit(page, 'Alpha');
      await expect(page.locator('#titleInput')).toHaveValue('Alpha');
      await expect(page.locator('#dueInput')).toHaveValue('2099-01-01');
      await expect(page.locator('#descInput')).toHaveValue('first');
      await expect(page.locator('#colorInput')).toHaveValue('#ff0000');
      await expect(page.locator('#attachmentPreview')).toBeEmpty();
    });

    // Changes on purpose in v1.1.2: the mutation stamps (§4.3) add updatedAt (completedAt on completing) to the stored shape.
    test('Save updates the task in place and keeps its id, createdAt, completed state and position', async ({ page }) => {
      await boot(page, { base, tasks: three() });
      await openEdit(page, 'Beta');
      await fillDialog(page, { title: ' Beta edited ', due: '2098-05-06', description: 'changed', color: '#00ff00' });
      const win = await within(page, async () => {
        await page.locator('#saveItemBtn').click();
        await expect(page.locator('#itemDialog')).toBeHidden();
      });

      await expectLists(page, ['Alpha', 'Beta edited'], ['Gamma']);
      const stored = await storedTasks(page);
      expect(stored.map((t) => t.id)).toEqual(['t_edit0001', 't_edit0002', 't_edit0003']);
      const { updatedAt, ...beta } = stored[1];
      expect(beta).toEqual({
        id: 't_edit0002', title: 'Beta edited', due: '2098-05-06', description: 'changed', color: '#00ff00', iconId: null, attachments: [],
        completed: false, createdAt: 2000,
      });
      expectStamp(updatedAt, win); // an edit that changes something is a content change (v1.1.2, item 8)
      expect(stored[0]).toEqual(three()[0]); // untouched
    });

    test('editing a completed task keeps it in Completed', async ({ page }) => {
      await boot(page, { base, tasks: three() });
      await openEdit(page, 'Gamma');
      await fillDialog(page, { title: 'Gamma 2' });
      await page.locator('#saveItemBtn').click();
      await expectLists(page, ['Alpha', 'Beta'], ['Gamma 2']);
      expect((await storedTasks(page))[2]).toMatchObject({ title: 'Gamma 2', completed: true, createdAt: 3000 });
    });

    test('Cancel and the close button leave the task as it was', async ({ page }) => {
      await boot(page, { base, tasks: three() });
      for (const closer of ['#cancelItemBtn', '#closeDialogBtn']) {
        await openEdit(page, 'Alpha');
        await fillDialog(page, { title: 'Changed but cancelled' });
        await page.locator(closer).click();
        await expect(page.locator('#itemDialog')).toBeHidden();
        await expectLists(page, ['Alpha', 'Beta'], ['Gamma']);
      }
      expect(await storedTasks(page)).toEqual(three());
    });

    test('New Task after opening and cancelling an edit creates a new task', async ({ page }) => {
      await boot(page, { base, tasks: three() });
      await openEdit(page, 'Alpha');
      await page.locator('#cancelItemBtn').click();
      await addTask(page, { title: 'Brand new' });
      await expectLists(page, ['Brand new', 'Alpha', 'Beta'], ['Gamma']);
    });

    // Changes on purpose in v1.1.2: Save patches only the fields the user changed (the dialog snapshots what its form shows
    // when it opens). v1.1.0 pinned that a Save of this task wrote every missing field (due, description, color, iconId and
    // attachments appeared); now a Save that changes nothing writes nothing, and a changed title adds only the title.
    // (v1.1.2's stamps, §4.3: a changed title also sets updatedAt.)
    test('a legacy task with missing fields: Save with no edits writes nothing, and an edited title is the only field that changes', async ({ page }) => {
      await boot(page, { base, tasks: [{ id: 't_minimal1', title: 'Only id and title' }] });
      await openEdit(page, 'Only id and title');
      // classic's dialog shows its defaults for what is missing
      await expect(page.locator('#dueInput')).toHaveValue('');
      await expect(page.locator('#descInput')).toHaveValue('');
      await expect(page.locator('#colorInput')).toHaveValue('#6d28d9');
      const seeded = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
      expect((await storedTasks(page))[0]).toEqual({ id: 't_minimal1', title: 'Only id and title' }); // as stored: no field appeared
      expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe(seeded); // the very same string: nothing was written

      await openEdit(page, 'Only id and title');
      await page.fill('#titleInput', 'Renamed');
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
      const renamed = (await storedTasks(page))[0];
      expect(renamed).toMatchObject({ id: 't_minimal1', title: 'Renamed' });
      expect(Object.keys(renamed).sort()).toEqual(['id', 'title', 'updatedAt']); // the title and its stamp: no other field appeared
    });

    test('a task without a title shows "(Untitled)" and cannot be saved until it gets one', async ({ page }) => {
      await boot(page, { base, tasks: [{ id: 't_notitle1', due: '2099-01-01', description: 'no title at all', completed: false }] });
      await expect(page.locator(`${TODO} .title`)).toHaveText('(Untitled)');
      await page.locator(`${TODO} .edit-btn`).click();
      await expect(page.locator('#titleInput')).toHaveValue('');
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeVisible();
      await fillDialog(page, { title: 'Now titled' });
      await page.locator('#saveItemBtn').click();
      await expectLists(page, ['Now titled'], []);
    });
  });

  test.describe('duplicate', () => {
    test('inserts a copy right after the original, titled "(copy)", with a new id and the same fields', async ({ page }) => {
      await boot(page, {
        base,
        tasks: [
          task('t_dup00001', 'First'),
          task('t_dup00002', 'Original', { due: '2099-03-04', description: 'keep me', color: '#abcdef', iconId: 'f_icon0001', attachments: [{ id: 'f_att00001', name: 'a.txt', type: 'text/plain' }] }),
          task('t_dup00003', 'Last'),
        ],
      });
      await card(page, 'Original').locator('.duplicate-btn').click();
      await expectLists(page, ['First', 'Original', 'Original (copy)', 'Last'], []);
      const stored = await storedTasks(page);
      const [orig, copy] = [stored[1], stored[2]];
      expect(copy.id).toMatch(/^t_[a-z0-9]{1,8}$/);
      expect(copy.id).not.toBe(orig.id);
      // Changes on purpose in v1.1.2 (B13, item 8): the copy gets createdAt = updatedAt = now and completedAt: null; the original is
      // untouched, and every other field is copied as it is (bugs-b13 pins the stamps in detail)
      const { id: _a, title: _b, createdAt: _c, updatedAt: _g, completedAt: _h, ...origRest } = orig;
      const { id: _d, title: _e, createdAt: _f, updatedAt: _i, completedAt: _j, ...copyRest } = copy;
      expect(copyRest).toEqual(origRest);
      expect(copy.completedAt).toBeNull();
      expect(copy.updatedAt).toBe(copy.createdAt);
      // the copy shares the original's file ids (classic never copies a blob)
      expect(copy.iconId).toBe('f_icon0001');
      expect(copy.attachments).toEqual([{ id: 'f_att00001', name: 'a.txt', type: 'text/plain' }]);
    });

    test('duplicating a completed task puts an active copy in Active', async ({ page }) => {
      await boot(page, { base, tasks: [task('t_dup00001', 'Active'), task('t_dup00002', 'Done one', { completed: true }), task('t_dup00003', 'Done two', { completed: true })] });
      await card(page, 'Done one').locator('.duplicate-btn').click();
      await expectLists(page, ['Active', 'Done one (copy)'], ['Done one', 'Done two']);
      const stored = await storedTasks(page);
      expect(stored.map((t) => [t.title, t.completed])).toEqual([['Active', false], ['Done one', true], ['Done one (copy)', false], ['Done two', true]]);
    });

    test('a copy of a copy accumulates the suffix, and the copy is independent of the original', async ({ page }) => {
      await boot(page, { base, tasks: [task('t_dup00001', 'Base', { description: 'one' })] });
      await card(page, 'Base').locator('.duplicate-btn').click();
      await card(page, 'Base (copy)').locator('.duplicate-btn').click();
      await expectLists(page, ['Base', 'Base (copy)', 'Base (copy) (copy)'], []);

      await openEdit(page, 'Base (copy)');
      await fillDialog(page, { description: 'two' });
      await page.locator('#saveItemBtn').click();
      const stored = await storedTasks(page);
      expect(stored.map((t) => t.description)).toEqual(['one', 'two', 'one']);
    });
  });

  test.describe('delete', () => {
    const tasks = () => [task('t_del00001', 'Keep'), task('t_del00002', 'Remove me'), task('t_del00003', 'Done', { completed: true })];

    test('asks "Delete this task?"; Cancel keeps it', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      const seen = answerDialogs(page, false);
      await card(page, 'Remove me').locator('.delete-btn').click();
      await expect.poll(() => seen.length).toBe(1);
      expect(seen[0]).toEqual({ type: 'confirm', message: 'Delete this task?' });
      await expectLists(page, ['Keep', 'Remove me'], ['Done']);
      expect(await storedTasks(page)).toEqual(tasks());
    });

    test('OK removes the task from the list and from storage, and the progress bar follows', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      answerDialogs(page, true);
      // the browser normalizes the style value to four decimals
      expect(await page.evaluate(() => document.getElementById('progressBar').style.width)).toBe('33.3333%');
      await card(page, 'Remove me').locator('.delete-btn').click();
      await expectLists(page, ['Keep'], ['Done']);
      expect((await storedTasks(page)).map((t) => t.id)).toEqual(['t_del00001', 't_del00003']);
      expect(await page.evaluate(() => document.getElementById('progressBar').style.width)).toBe('50%');
    });

    test('a completed task can be deleted too; deleting the last task leaves empty lists', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      answerDialogs(page, true);
      await card(page, 'Done').locator('.delete-btn').click();
      await expectLists(page, ['Keep', 'Remove me'], []);
      await card(page, 'Keep').locator('.delete-btn').click();
      await card(page, 'Remove me').locator('.delete-btn').click();
      await expectLists(page, [], []);
      expect(await storedTasks(page)).toEqual([]);
      expect(await page.evaluate(() => document.getElementById('progressBar').style.width)).toBe('0%');
    });
  });

  test.describe('complete', () => {
    const tasks = () => [task('t_cmp00001', 'A'), task('t_cmp00002', 'B'), task('t_cmp00003', 'C', { completed: true }), task('t_cmp00004', 'D')];

    // Changes on purpose in v1.1.2: the mutation stamps (§4.3) add updatedAt (completedAt on completing) to the stored shape.
    test('ticking the checkbox moves the task to Completed, in stored order, and nothing else changes in storage', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      const win = await within(page, () => setChecked(card(page, 'A').locator('.check'), true));
      // Completed is the stored order filtered (A is stored before C), not "most recent last"
      await expectLists(page, ['B', 'D'], ['A', 'C']);
      await expect(card(page, 'A')).toHaveClass(/completed/);
      await expect(card(page, 'A').locator('.check')).toBeChecked();
      const stored = await storedTasks(page);
      expect(stored.map((t) => t.id)).toEqual(['t_cmp00001', 't_cmp00002', 't_cmp00003', 't_cmp00004']);
      // exactly the expected change: completed flips, completedAt and updatedAt are stamped (v1.1.2, item 8), nothing else
      const { completedAt, updatedAt, ...a } = stored[0];
      expect(a).toEqual({ ...tasks()[0], completed: true });
      expectStamp(completedAt, win);
      expect(updatedAt).toBe(completedAt);
      expect(stored[1]).toEqual(tasks()[1]); // the others as stored
    });

    test('unticking moves it back to its stored position in Active', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await setChecked(card(page, 'C').locator('.check'), false);
      await expectLists(page, ['A', 'B', 'C', 'D'], []);
      await expect(card(page, 'C')).not.toHaveClass(/completed/);
      expect((await storedTasks(page))[2].completed).toBe(false);
    });

    test('the progress bar shows the completed share of all tasks', async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      const width = () => page.evaluate(() => document.getElementById('progressBar').style.width);
      expect(await width()).toBe('25%');
      await setChecked(card(page, 'A').locator('.check'), true);
      expect(await width()).toBe('50%');
      await setChecked(card(page, 'B').locator('.check'), true);
      await setChecked(card(page, 'D').locator('.check'), true);
      expect(await width()).toBe('100%');
      await setChecked(card(page, 'A').locator('.check'), false);
      expect(await width()).toBe('75%');
    });

    test('completed state survives a reload', { tag: '@nowebgl' }, async ({ page }) => {
      await boot(page, { base, tasks: tasks() });
      await setChecked(card(page, 'B').locator('.check'), true);
      await page.reload();
      await expectLists(page, ['A', 'D'], ['B', 'C']);
    });
  });
});
