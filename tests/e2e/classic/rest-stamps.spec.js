// v1.1.2, brief item 8 (roadmap §4.3): classic's mutation stamps. `updatedAt = Date.now()` on every content change (an edit
// that changes something, completing or un-completing by the checkbox or by a drag, an icon change, an attachment removal on
// the card's pill and in the dialog); completing sets `completedAt` to the same instant, un-completing sets it to null.
// Reordering is not a content change, and neither are the inline move, a delete, Clear completed or an import (it keeps the
// stamps the file carries). A task made in New Task and a duplicate are covered in tasks-crud and bugs-b13.
//
// Project choice: desktop, tablet and mobile run everything (the specs click for real).
// Not @forcedark / @nowebgl: nothing here depends on painting or on WebGL.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { answerDialogs, boot, bootFixture, card, dragCard, expectLists, expectStamp, openEdit, storedTasks, task, setChecked, within } from './tasks-support.js';
import { PNG_1X1, bootA, cardOf, openClassic, storedRaw, untilTasksInclude } from './store-support.js';

guard();

const byId = (list, id) => list.find((t) => t.id === id);

test.describe('completing and un-completing', () => {
  test('the checkbox stamps completedAt and updatedAt with one instant; un-completing sets completedAt to null and updatedAt to now', async ({ page }) => {
    await boot(page, { tasks: [task('t_st00001', 'One', { createdAt: 1000 })] });
    const done = await within(page, () => setChecked(card(page, 'One').locator('.check'), true));
    let t = (await storedTasks(page))[0];
    expectStamp(t.completedAt, done);
    expect(t.updatedAt).toBe(t.completedAt);
    expect(t.completed).toBe(true);
    expect(t.createdAt).toBe(1000);

    const undone = await within(page, () => setChecked(card(page, 'One').locator('.check'), false));
    t = (await storedTasks(page))[0];
    expect(t.completed).toBe(false);
    expect(t.completedAt).toBeNull();
    expectStamp(t.updatedAt, undone);
    expect(t.createdAt).toBe(1000);
  });

  test('a drag between the lists is a content change too: onto Completed stamps completedAt and updatedAt, back sets completedAt to null', async ({ page }) => {
    await boot(page, { tasks: [task('t_st00001', 'One'), task('t_st00002', 'Two')] });
    const done = await within(page, () => dragCard(page, 'One', '#completedList'));
    await expectLists(page, ['Two'], ['One']);
    let one = byId(await storedTasks(page), 't_st00001');
    expectStamp(one.completedAt, done);
    expect(one.updatedAt).toBe(one.completedAt);
    expect(byId(await storedTasks(page), 't_st00002')).toEqual(task('t_st00002', 'Two')); // the other task is not touched

    const back = await within(page, () => dragCard(page, 'One', '#todoList'));
    await expectLists(page, ['Two', 'One'], []);
    one = byId(await storedTasks(page), 't_st00001');
    expect(one.completed).toBe(false);
    expect(one.completedAt).toBeNull();
    expectStamp(one.updatedAt, back);
  });

  test('a toggle that finds the task already completed (another tab did it) changes nothing and stamps nothing', async ({ page, context }) => {
    await bootA(page, [task('t_st00001', 'One'), task('t_st00002', 'Two')]);
    const b = await openClassic(context, { stale: true }); // B stays stale: its in-memory list is the old one
    await setChecked(card(page, 'One').locator('.check'), true);
    await untilTasksInclude(b, '"completedAt"');
    await expect(cardOf(b, 'One').locator('.check')).not.toBeChecked(); // B still shows it as active
    const stored = await storedRaw(b);

    await cardOf(b, 'One').locator('.check').click(); // B ticks the box of a task that is already completed
    await expect.poll(() => cardOf(b, 'One').locator('.check').isChecked()).toBe(false); // the box is put back
    expect(await storedRaw(b)).toBe(stored); // not rewritten: completedAt is still the first tab's instant, and so is updatedAt
  });
});

test.describe('edits', () => {
  test('choosing an icon is a content change (updatedAt) even when no text field changed', async ({ page }) => {
    await boot(page, { tasks: [task('t_st00001', 'One', { createdAt: 1000 })] });
    await openEdit(page, 'One');
    await page.setInputFiles('#iconInput', { name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1X1, 'base64') });
    const win = await within(page, async () => {
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
    });
    const t = (await storedTasks(page))[0];
    expect(t.iconId).toMatch(/^f_/);
    expect(t.title).toBe('One');
    expectStamp(t.updatedAt, win);
    expect(t.createdAt).toBe(1000);
    expect('completedAt' in t).toBe(false); // an edit doesn't touch completedAt
  });

  test('a Save that changes nothing stamps nothing and writes nothing', async ({ page }) => {
    await boot(page, { tasks: [task('t_st00001', 'One')] });
    const before = (await readLocal(page, ['hw.tasks']))['hw.tasks'];
    await openEdit(page, 'One');
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe(before);
  });

  test("an attachment's cross, on the card and in the dialog (at Save), is a content change (updatedAt); nothing but the attachments and the stamp changes", async ({ page }) => {
    const att = (n) => ({ id: `f_stat${n}`, name: `${n}.txt`, type: 'text/plain' });
    await boot(page, {
      tasks: [task('t_st00001', 'One', { attachments: [att('a'), att('b')], createdAt: 1000 })],
      files: [att('a'), att('b')].map((a) => ({ ...a, text: a.name })),
    });
    answerDialogs(page, true);

    // the card's pill
    const first = await within(page, async () => {
      await card(page, 'One').locator('.attachment-pill', { hasText: 'a.txt' }).locator('.remove-attachment-btn').click();
      await expect(card(page, 'One').locator('.attachment-pill')).toHaveCount(1);
    });
    let t = (await storedTasks(page))[0];
    expect(t.attachments).toEqual([att('b')]);
    expectStamp(t.updatedAt, first);
    expect(t).toMatchObject({ title: 'One', createdAt: 1000, completed: false });

    // the dialog's cross: Changes on purpose in v1.1.4 (B9): it stages the removal, so the stamp comes at Save
    await openEdit(page, 'One');
    await page.locator('#attachmentPreview .remove-attachment-btn').click();
    await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(0);
    expect((await storedTasks(page))[0].attachments).toEqual([att('b')]); // nothing written yet
    const second = await within(page, async () => {
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
    });
    t = (await storedTasks(page))[0];
    expect(t.attachments).toEqual([]);
    expectStamp(t.updatedAt, second);
    expect(t.updatedAt).toBeGreaterThanOrEqual(first.after);
  });
});

test.describe('what is not a content change', () => {
  test('a reorder stamps nothing and writes every other item as it was; an item without an id gets one, still without a stamp', async ({ page }) => {
    const idless = { title: 'No id', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false };
    const list = [task('t_st00001', 'One'), task('t_st00002', 'Two'), idless];
    await boot(page, { tasks: list });
    await dragCard(page, 'No id', 'One', { where: 'above' });
    await expectLists(page, ['No id', 'One', 'Two'], []);
    const stored = await storedTasks(page);
    expect(stored.map((t) => t.title)).toEqual(['No id', 'One', 'Two']);
    expect(byId(stored, 't_st00001')).toEqual(list[0]);
    expect(byId(stored, 't_st00002')).toEqual(list[1]);
    const given = stored[0];
    expect(given.id).toMatch(/^t_[a-z0-9]+$/);
    expect(Object.keys(given).sort()).toEqual([...Object.keys(idless), 'id'].sort()); // an id and nothing else: no updatedAt
  });

  test('a delete and Clear completed stamp no other task', async ({ page }) => {
    const list = [task('t_st00001', 'One'), task('t_st00002', 'Two', { completed: true }), task('t_st00003', 'Three')];
    await boot(page, { tasks: list });
    answerDialogs(page, true);
    await card(page, 'One').locator('.delete-btn').click();
    await expectLists(page, ['Three'], ['Two']);
    await page.locator('#clearCompletedBtn').click();
    await expectLists(page, ['Three'], []);
    expect(await storedTasks(page)).toEqual([list[2]]);
  });

  test('the load\'s inline move stamps nothing (it is not a content change)', async ({ page }) => {
    const fx = await bootFixture(page, 'v1-classic-legacy-inline.json');
    const stored = await storedTasks(page);
    expect(stored).toHaveLength(fx.local['hw.tasks'].length);
    for (const t of stored) {
      expect(t.iconDataURL).toBeUndefined(); // the move ran
      expect(t.updatedAt).toBe(fx.local['hw.tasks'].find((s) => s.id === t.id).updatedAt); // and left the stamp as it was (usually none)
    }
  });

  test('an import keeps the stamps the file carries and stamps nothing new', async ({ page }) => {
    await boot(page);
    answerDialogs(page, true);
    const tasks = [
      { id: 't_imp0001', title: 'Stamped', due: '', description: '', color: '#6d28d9', attachments: [], completed: true, createdAt: 1000, updatedAt: 2000, completedAt: 3000 },
      { id: 't_imp0002', title: 'Plain', due: '', description: '', color: '#6d28d9', attachments: [], completed: false, createdAt: 1000 },
    ];
    await page.setInputFiles('#importFile', { name: 'todo-list.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), tasks })) });
    await expectLists(page, ['Plain'], ['Stamped']);
    const stored = await storedTasks(page);
    expect(byId(stored, 't_imp0001')).toEqual({ ...tasks[0], iconId: undefined });
    expect(byId(stored, 't_imp0002')).toEqual({ ...tasks[1], iconId: undefined });
    expect('updatedAt' in byId(stored, 't_imp0002')).toBe(false);
  });
});
