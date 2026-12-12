// v1.1.2 (brief item 4): saving an edit of a task that another tab deleted. The commit finds the task missing and writes nothing,
// then classic asks "This task was deleted in another tab. Save your changes as a new task?". OK runs a new commit on a fresh
// read that adds a task built from the copy the dialog read (every field, unknown ones included), with the user's changed fields
// and appended files applied, a fresh t_ id, createdAt = updatedAt = now, `completed` as it was and completedAt = now if completed,
// else null; file references in the copy are kept. If that fresh read finds the original id again, the edit's patch applies to it.
// Cancel deletes at once the file records this save wrote and leaves the dialog open with the typed edit (v1.1.2, R7).
//
// Tab A opens the edit dialog and types (unsaved input, so it adopts nothing: it stays on the old list), tab B (classic 1.1) deletes
// the task; A then saves. B's writes during A's open question are made from the dialog handler, through B's own commit helpers.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles } from '../../helpers/seed.js';
import { answerDialogs } from './tasks-support.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { answerQuestion, cardOf, expectQuestion, heardKey, listenStorage, openClassic, plainOriginPage, seedSealed, settledOnStored, storedRaw, storedTasks, storedTitles, task, waitForLoaded, watchDialogs } from './store-support.js';

guard();

const QUESTION = 'This task was deleted in another tab. Save your changes as a new task?';
const IDS = ['t_n1alpha', 't_n1beta', 't_n1gamma'];

const list = (alphaExtra = {}) => [
  task(IDS[0], 'Alpha', {
    kind: 'event', location: 'Room 4', reminders: [10, 60], updatedAt: 1700000005000, shadowField: { nested: [1, 2] },
    attachments: [{ id: 'f_n1gone', name: 'gone.txt', type: 'text/plain' }, { id: 'f_n1kept', name: 'kept.txt', type: 'text/plain' }],
    ...alphaExtra,
  }),
  task(IDS[1], 'Beta'),
  task(IDS[2], 'Gamma'),
];
const FILES = [{ id: 'f_n1kept', name: 'kept.txt', type: 'text/plain', text: 'kept' }]; // f_n1gone has no record: it shows as unavailable

/** Tab A on the list, tab B opened, A's edit dialog open on Alpha with a typed title and a chosen file. */
async function setup(page, context, alphaExtra = {}) {
  await seedSealed(page, list(alphaExtra), { files: FILES });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const b = await openClassic(context);
  await cardOf(page, 'Alpha').locator('.edit-btn').click();
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.fill('#titleInput', 'Alpha typed');
  await page.setInputFiles('#filesInput', { name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('new file') });
  return b;
}

/** B deletes a card (its own confirm accepted) and A has taken the write in. */
async function bDeletes(page, b, title) {
  await listenStorage(page);
  answerDialogs(b, true);
  await cardOf(b, title).locator('.delete-btn').click();
  await expect.poll(() => storedTitles(b)).not.toContain(title);
  await settledOnStored(page);
}

const fileIds = async (page) => (await readFiles(page)).map((f) => f.id);

for (const completed of [false, true]) {
  test(`OK saves the edit as a new task built from the dialog's copy (${completed ? 'a completed task' : 'an active task'})`, async ({ page, context }) => {
    const b = await setup(page, context, { completed });
    await bDeletes(page, b, 'Alpha');
    expect(await storedTitles(page)).toEqual(['Beta', 'Gamma']);
    const filesBefore = await fileIds(page);

    const asked = [];
    page.on('dialog', async (dialog) => { asked.push(dialog.message()); await dialog.accept(); });
    const before = Date.now();
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect(asked).toEqual([QUESTION]);

    const stored = await storedTasks(page);
    expect(stored.map((t) => t.title)).toEqual(['Alpha typed', 'Beta', 'Gamma']);
    const [made] = stored;
    expect(made.id).toMatch(/^t_[a-z0-9]+$/);
    expect(IDS).not.toContain(made.id); // a fresh id
    expect(made.createdAt).toBeGreaterThanOrEqual(before);
    expect(made.updatedAt).toBe(made.createdAt);
    expect(made.completed).toBe(completed);
    if (completed) expect(made.completedAt).toBe(made.createdAt);
    else expect(made.completedAt).toBeNull();
    // every field of the copy, unknown ones too; the references that the copy held are kept (f_n1gone has no record), the new file is appended
    expect(made.kind).toBe('event');
    expect(made.location).toBe('Room 4');
    expect(made.reminders).toEqual([10, 60]);
    expect(made.shadowField).toEqual({ nested: [1, 2] });
    expect(made.attachments.map((a) => a.id).slice(0, 2)).toEqual(['f_n1gone', 'f_n1kept']);
    expect(made.attachments.map((a) => a.name)).toEqual(['gone.txt', 'kept.txt', 'new.txt']);
    expect(made.attachments.map((a) => Object.keys(a).sort().join())).toEqual(['id,name,type', 'id,name,type', 'id,name,type']);
    expect(await fileIds(page)).toEqual([...filesBefore, made.attachments[2].id].sort()); // the new file's record stays
    // the tab shows the written list
    await expect(page.locator('.todo-item .title')).toHaveText(completed ? ['Beta', 'Gamma', 'Alpha typed'] : ['Alpha typed', 'Beta', 'Gamma']);
  });
}

// Changes on purpose in v1.1.2 (R7): Cancel used to close the dialog and throw the typed edit away. Chrome also answers a confirm
// with false when the user switches tabs, so Cancel now deletes the records this save wrote and leaves the dialog open with its
// input and Save enabled again. A second Save asks again.
test('Cancel deletes at once the file records this save wrote and leaves the dialog open with the typed edit; a second Save asks again, and OK saves the new task', async ({ page, context }) => {
  const b = await setup(page, context);
  await bDeletes(page, b, 'Alpha');
  const rawBefore = await storedRaw(page);
  const filesBefore = await fileIds(page);

  const asked = [];
  let accept = false;
  page.on('dialog', async (dialog) => {
    asked.push(dialog.message());
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  });
  await page.locator('#saveItemBtn').click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked).toEqual([QUESTION]);
  // the record written for the chosen file is gone: the set of f_ records is what it was before the Save
  await expect.poll(() => fileIds(page)).toEqual(filesBefore);
  // the dialog is still open with what was typed, Save is enabled again, and nothing was written
  await expect(page.locator('#itemDialog')).toBeVisible();
  await expect(page.locator('#titleInput')).toHaveValue('Alpha typed');
  await expect(page.locator('#saveItemBtn')).toBeEnabled();
  expect(await storedRaw(page)).toBe(rawBefore);
  expect(await storedTitles(page)).toEqual(['Beta', 'Gamma']);

  // Save again: asked again; OK saves the new task, with the chosen file stored again
  accept = true;
  await page.locator('#saveItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden();
  expect(asked).toEqual([QUESTION, QUESTION]);
  await expect.poll(() => storedTitles(page)).toEqual(['Alpha typed', 'Beta', 'Gamma']);
  const [made] = await storedTasks(page);
  expect(made.attachments.map((a) => a.name)).toEqual(['gone.txt', 'kept.txt', 'new.txt']);
  expect(await fileIds(page)).toEqual([...filesBefore, made.attachments[2].id].sort());
});

test('Cancel, then Esc on the dialog, leaves the stored list as it was and the file records unchanged', async ({ page, context }) => {
  const b = await setup(page, context);
  await bDeletes(page, b, 'Alpha');
  const rawBefore = await storedRaw(page);
  const filesBefore = await fileIds(page);
  const asked = [];
  page.on('dialog', async (dialog) => { asked.push(dialog.message()); await dialog.dismiss(); });
  await page.locator('#saveItemBtn').click();
  await expect.poll(() => asked.length).toBe(1);
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#itemDialog')).toBeHidden();
  expect(await storedRaw(page)).toBe(rawBefore);
  await expect.poll(() => fileIds(page)).toEqual(filesBefore);
  await expect(page.locator('.todo-item .title')).toHaveText(['Beta', 'Gamma']);
});

test('a write from the other tab that lands while the question is open survives, and so does the new task', async ({ page, context }) => {
  const b = await setup(page, context);
  await bDeletes(page, b, 'Alpha');
  page.once('dialog', async (dialog) => {
    // B writes while the confirm is open (a sealed write of its own, as classic 1.1 does)
    await b.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('hw.tasks'));
      stored.push({ id: 't_n1landed', title: 'Landed meanwhile', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1 });
      storeWriteTasks(JSON.stringify(stored));
    });
    await dialog.accept();
  });
  await page.locator('#saveItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden();
  await expect.poll(() => storedTitles(page)).toEqual(['Alpha typed', 'Beta', 'Gamma', 'Landed meanwhile']);
});

test('if another tab put the original task back while the question was open, the edit applies to it and no new task is made', async ({ page, context }) => {
  const b = await setup(page, context);
  await bDeletes(page, b, 'Alpha');
  page.once('dialog', async (dialog) => {
    await b.evaluate((original) => {
      const stored = JSON.parse(localStorage.getItem('hw.tasks'));
      stored.unshift(original);
      storeWriteTasks(JSON.stringify(stored));
    }, list()[0]);
    await dialog.accept();
  });
  await page.locator('#saveItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden();
  await expect.poll(() => storedTitles(page)).toEqual(['Alpha typed', 'Beta', 'Gamma']);
  const stored = await storedTasks(page);
  expect(stored[0].id).toBe(IDS[0]); // the original, patched: not a new task
  expect(stored[0].attachments.map((a) => a.name)).toEqual(['gone.txt', 'kept.txt', 'new.txt']);
});

test('a seal mismatch before the save: the Put back question comes first, "Put back" restores the list that still has the task, and the edit applies to it (no question about a deleted task)', async ({ page, context }) => {
  // An old tab (no seal update) wrote the list without Alpha. The save meets the mismatch: the commit waits, the Put back question
  // comes, and the commit runs after it on the list that Put back wrote (the last sealed list, which has Alpha).
  await seedSealed(page, list(), { files: FILES });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const asked = watchDialogs(page);
  await cardOf(page, 'Alpha').locator('.edit-btn').click();
  await page.fill('#titleInput', 'Alpha typed');
  const old = await plainOriginPage(context);
  await listenStorage(page);
  // an old tab's write: the same tasks without Alpha, no seal update
  await old.evaluate(() => localStorage.setItem('hw.tasks', JSON.stringify(JSON.parse(localStorage.getItem('hw.tasks')).slice(1))));
  await heardKey(page, 'hw.tasks');
  await page.locator('#saveItemBtn').click();
  await expectQuestion(page); // a dialog of the page, over the item dialog, which waits for the answer with the Save pending
  await expect(page.locator('#itemDialog')).toBeVisible();
  await answerQuestion(page, true);
  await expect(page.locator('#itemDialog')).toBeHidden();
  await expect.poll(() => storedTitles(page)).toEqual(['Alpha typed', 'Beta', 'Gamma']);
  expect(asked).toEqual([]); // no browser dialog
});
