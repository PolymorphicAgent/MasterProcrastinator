// v1.1.2 (brief item 1): classic's commit is a read-modify-write, so a tab that holds an old list patches the list that is
// stored, never its own copy. Two pages in one context share localStorage and IndexedDB. Tab B is held stale on purpose
// (store-support.js holdStale: its `storage` events are stopped in the capture phase), and before it acts the test waits in
// B, with no swallowed timeout, until B's localStorage holds A's write. Results are read in B, where the write happened.
//
// Not here: an edit against a delete (sync-save-as-new.spec.js), waiting while a dialog is open and a drag during a write
// (sync-storage-events.spec.js), theme saves (the rest part), the setItem spy and classic 1.0 (store-no-writes.spec.js, store-live1.spec.js) and the seal's
// timing (store-between-writes.spec.js).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { sealOf } from '../../helpers/seal.js';
import { answerDialogs, dragCard } from './tasks-support.js';
import { bootA, cardOf, openClassic, renameIn, seedSealed, storedRaw, storedTasks, storedTitles, task, untilTasksInclude, waitForLoaded } from './store-support.js';
import { fileIds, pastTheDay, queueOf, queuedIds } from './queue-support.js';

guard(); // both pages are in the test's context

// The helpers of the two-page specs make their classic pages WebGL-less (store-support.js noWebGL), so that software WebGL on every
// page doesn't make a two-page test pass the timeout when the workers share the machine. The test shows that they do.
test('the two-page helpers give classic pages with no WebGL renderer', async ({ page, context }) => {
  await bootA(page, [task('t_s1alpha', 'Alpha')]);
  const b = await openClassic(context);
  for (const p of [page, b]) expect(await p.evaluate(() => renderer === null)).toBe(true);
  await expect(page.locator('.todo-item')).toHaveCount(1); // classic carries on without the background
});

const THREE = () => [task('t_s1alpha', 'Alpha'), task('t_s1beta', 'Beta'), task('t_s1gamma', 'Gamma')];
const EDIT = 'Alpha edited in A';

test.describe('a stale tab patches the stored list', () => {
  test('a delete against a stale tab: the other tab\'s edit stays, and the tab shows the written list afterwards', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context, { stale: true });
    await renameIn(page, 'Alpha', EDIT);
    await untilTasksInclude(b, EDIT);
    await expect(b.locator('#todoList .todo-item .title').first()).toHaveText('Alpha'); // B is stale

    answerDialogs(b, true);
    await cardOf(b, 'Beta').locator('.delete-btn').click();
    await expect(b.locator('#todoList .todo-item .title')).toHaveText([EDIT, 'Gamma']); // memory is the written list
    expect(await storedTitles(b)).toEqual([EDIT, 'Gamma']);
    expect(await storedRaw(b, 'hw.tasksSeal')).toBe(sealOf(await storedRaw(b)));
  });

  test('a reorder against an edit: the dragged task moves, the edited title is kept', async ({ page, context }) => {
    await bootA(page, THREE());
    const b = await openClassic(context, { stale: true });
    await renameIn(page, 'Alpha', EDIT);
    await untilTasksInclude(b, EDIT);

    await dragCard(b, 'Gamma', 'Alpha', { where: 'above' }); // B still calls the first card "Alpha"
    await expect(b.locator('#todoList .todo-item .title')).toHaveText(['Gamma', EDIT, 'Beta']);
    expect(await storedTitles(b)).toEqual(['Gamma', EDIT, 'Beta']);
    // the written list is complete: nothing of A's edit is lost, no task is duplicated
    expect((await storedTasks(b)).map((t) => t.id)).toEqual(['t_s1gamma', 't_s1alpha', 't_s1beta']);
  });

  test('Clear completed removes what is completed in this tab and still completed in the stored list; the rest stays', async ({ page, context }) => {
    const tasks = [task('t_s1a', 'A done', { completed: true }), task('t_s1b', 'B open'), task('t_s1c', 'C open'), task('t_s1d', 'D done', { completed: true })];
    await bootA(page, tasks);
    const b = await openClassic(context, { stale: true });
    // A un-completes "A done" and completes "B open"
    await cardOf(page, 'A done').locator('.check').click();
    await cardOf(page, 'B open').locator('.check').click();
    await expect.poll(async () => (await storedTasks(page)).map((t) => t.completed)).toEqual([false, true, false, true]);
    await b.waitForFunction(() => JSON.parse(localStorage.getItem('hw.tasks')).find((t) => t.id === 't_s1b').completed === true);
    await expect(b.locator('#completedList .todo-item .title')).toHaveText(['A done', 'D done']); // B is stale

    answerDialogs(b, true);
    await b.locator('#clearCompletedBtn').click();
    // "D done" is completed in B and in the stored list: gone. "A done" is completed in B but no longer in the stored list: stays.
    // "B open" is completed in the stored list but not in B's: stays.
    await expect.poll(async () => (await storedTitles(b))).toEqual(['A done', 'B open', 'C open']);
    expect((await storedTasks(b)).map((t) => t.completed)).toEqual([false, true, false]);
  });

  test('import (replace) counts the stored list for its question, then writes the imported list whole, sealed', async ({ page, context }) => {
    await bootA(page, [], {});
    const b = await openClassic(context, { stale: true });
    await expect(b.locator('.todo-item')).toHaveCount(0);
    // A adds a task: the stored list now has one, while B still shows none
    await page.locator('#newItemBtn').click();
    await page.fill('#titleInput', 'Added in A');
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    await untilTasksInclude(b, 'Added in A');
    await expect(b.locator('.todo-item')).toHaveCount(0);

    const d = answerDialogs(b, true);
    const file = { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, tasks: [{ id: 't_imp1', title: 'Imported', attachments: [], updatedAt: 1234 }] })) };
    await b.setInputFiles('#importFile', file);
    await expect(b.locator('.todo-item .title')).toHaveText(['Imported']);
    // B's list was empty, but the stored one was not: the question was asked
    expect(d.map((x) => x.message)).toEqual(['Importing will OVERWRITE your current tasks. This is not reversible. Continue?']);
    expect(await storedTitles(b)).toEqual(['Imported']);
    expect((await storedTasks(b))[0].updatedAt).toBe(1234); // imported items keep the stamps they carry
    expect(await storedRaw(b, 'hw.tasksSeal')).toBe(sealOf(await storedRaw(b)));
  });
});

test.describe('the edit dialog patches only what the user changed', () => {
  test('a task with a hostile color: Save with no edits writes nothing, and the stored color stays as it is', async ({ page }) => {
    const hostile = 'red; background: url(javascript:window.__pwned=1)';
    const list = [task('t_s1host', 'Hostile color', { color: hostile, description: 'a\r\nb' })];
    await bootA(page, list);
    const before = await storedRaw(page);
    await cardOf(page, 'Hostile color').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    // the color input turns the invalid color into #000000, and the textarea turns CRLF into LF: not edits by the user
    await expect(page.locator('#colorInput')).toHaveValue('#000000');
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect(await storedRaw(page)).toBe(before);
    expect((await storedTasks(page))[0].color).toBe(hostile);

    // an edit of the title alone changes the title alone
    await cardOf(page, 'Hostile color').locator('.edit-btn').click();
    await page.fill('#titleInput', 'Hostile color, renamed');
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    // (a changed title is a content change: it also sets updatedAt, v1.1.2 item 8)
    const { updatedAt, ...renamed } = (await storedTasks(page))[0];
    expect(renamed).toEqual({ ...list[0], title: 'Hostile color, renamed' });
    expect(typeof updatedAt).toBe('number');
  });

  test('Save appends a chosen file to the stored task\'s attachments, including ones another tab added', async ({ page, context }) => {
    const list = [task('t_s1att', 'With files', { attachments: [{ id: 'f_s1one', name: 'one.txt', type: 'text/plain' }] })];
    await seedSealed(page, list, { files: [{ id: 'f_s1one', name: 'one.txt', type: 'text/plain', text: 'one' }, { id: 'f_s1two', name: 'two.txt', type: 'text/plain', text: 'two' }] });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    const b = await openClassic(context, { stale: true });
    // tab B opens the edit dialog and chooses a file, then tab A (through a sealed write of its own) adds an attachment
    await cardOf(b, 'With files').locator('.edit-btn').click();
    await expect(b.locator('#itemDialog')).toBeVisible();
    await b.setInputFiles('#filesInput', { name: 'three.txt', mimeType: 'text/plain', buffer: Buffer.from('three') });
    await page.evaluate(() => {
      const withTwo = JSON.parse(localStorage.getItem('hw.tasks'));
      withTwo[0].attachments.push({ id: 'f_s1two', name: 'two.txt', type: 'text/plain' });
      const text = JSON.stringify(withTwo);
      // a 1.1 tab's write: the seal first, then the list (storeWriteTasks)
      storeWriteTasks(text);
    });
    await untilTasksInclude(b, 'f_s1two');
    await b.locator('#saveItemBtn').click();
    await expect(b.locator('#itemDialog')).toBeHidden();
    const stored = await storedTasks(b);
    expect(stored[0].attachments.map((a) => a.name)).toEqual(['one.txt', 'two.txt', 'three.txt']);
    expect(stored[0].attachments.map((a) => Object.keys(a).sort().join())).toEqual(['id,name,type', 'id,name,type', 'id,name,type']);
  });
});

test.describe('the dialog\'s attachment cross', () => {
  const withFile = () => [task('t_s1x', 'Has a file', { attachments: [{ id: 'f_s1x', name: 'x.txt', type: 'text/plain' }] })];
  const cross = (page) => page.locator('#attachmentPreview .remove-attachment-btn');

  async function openIt(page) {
    await seedSealed(page, withFile(), { files: [{ id: 'f_s1x', name: 'x.txt', type: 'text/plain', text: 'hello' }] });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await cardOf(page, 'Has a file').locator('.edit-btn').click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await expect(cross(page)).toHaveCount(1);
  }

  test('a dismissed confirm changes nothing and leaves the dialog open (the cross no longer submits the form)', async ({ page }) => {
    await openIt(page);
    const before = await storedRaw(page);
    await page.fill('#titleInput', 'Typed before');
    answerDialogs(page, false);
    await cross(page).click();
    await expect(page.locator('#itemDialog')).toBeVisible();
    await expect(page.locator('#titleInput')).toHaveValue('Typed before');
    expect(await storedRaw(page)).toBe(before);
    expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_s1x']);
  });

  // Changes on purpose in v1.1.3 (B8): the freed file is queued in mp.pendingDeletes and deleted a day later, not at once.
  // Changes on purpose in v1.1.4 (B9): the cross only stages the removal; the removal, its stamp and its queue entry come at Save.
  test('an accepted confirm stages the removal and keeps the typed title; Save then removes the attachment, stamps it and queues its file', async ({ page }) => {
    await page.clock.install(); // time still flows; the test lets a day pass below
    await openIt(page);
    await page.fill('#titleInput', 'Typed before');
    const before = await storedRaw(page);
    answerDialogs(page, true);
    await cross(page).click();
    // staged: the preview has no attachment any more, and nothing is stored, queued or deleted
    await expect(cross(page)).toHaveCount(0);
    await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(0);
    await expect(page.locator('#itemDialog')).toBeVisible();
    await expect(page.locator('#titleInput')).toHaveValue('Typed before');
    await page.waitForTimeout(500); // a negative check: the settle (250 ms) is over, and no commit has run
    expect(await storedRaw(page)).toBe(before);
    expect(await queuedIds(page)).toEqual([]);
    expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_s1x']);

    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    const [t] = await storedTasks(page);
    expect(t.title).toBe('Typed before');
    expect(t.attachments).toEqual([]); // removed by Save
    expect(typeof t.updatedAt).toBe('number');
    expect(await queuedIds(page)).toEqual(['f_s1x']);
    expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_s1x']); // still there until the day has passed
    await pastTheDay(page);
    expect(await fileIds(page)).toEqual([]);
  });

  // Changes on purpose in v1.1.3 (B8): the freed file is queued in mp.pendingDeletes and deleted a day later, not at once.
  test('the cross on the card\'s pill removes the attachment through the commit as well', async ({ page }) => {
    await page.clock.install();
    await seedSealed(page, withFile(), { files: [{ id: 'f_s1x', name: 'x.txt', type: 'text/plain', text: 'hello' }] });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    answerDialogs(page, true);
    await page.locator('.attachment-pill .remove-attachment-btn').click();
    await expect.poll(async () => (await storedTasks(page))[0].attachments).toEqual([]);
    expect(await queuedIds(page)).toEqual(['f_s1x']);
    expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_s1x']);
    await pastTheDay(page);
    expect(await fileIds(page)).toEqual([]);
    expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(await storedRaw(page)));
  });

  test('a file that another task still references is not deleted when this task\'s attachment is removed', async ({ page }) => {
    const list = [...withFile(), task('t_s1y', 'Shares it', { attachments: [{ id: 'f_s1x', name: 'x.txt', type: 'text/plain' }] })];
    await seedSealed(page, list, { files: [{ id: 'f_s1x', name: 'x.txt', type: 'text/plain', text: 'hello' }] });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    answerDialogs(page, true);
    await cardOf(page, 'Has a file').locator('.attachment-pill .remove-attachment-btn').click();
    await expect.poll(async () => (await storedTasks(page))[0].attachments).toEqual([]);
    expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_s1x']); // still used by the other task
    expect(await queueOf(page)).toEqual([]); // so it is not even queued (B8: the written list still references it)
    expect((await storedTasks(page))[1].attachments).toEqual([{ id: 'f_s1x', name: 'x.txt', type: 'text/plain' }]);
  });
});
