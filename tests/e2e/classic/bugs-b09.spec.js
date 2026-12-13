// B9 (attachments only): removing an attachment in the Edit dialog was applied at once, so Cancel did not undo it.
// Fixed in v1.1.4 (item 17): the dialog's cross stages the removal in memory; Save removes it from the fresh item (and
// queues the file), and Cancel, the dialog's close button and Esc discard it. Removing an icon stays new-app only (D2), so it
// has no test. The tests that store a Blob run in the Chromium projects only (WebKit on Windows can't store one).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture } from './bugs1-support.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { queuedIds } from './queue-support.js';
import { bootA, cardOf, openClassic, seedSealed, spiedWrites, spyWrites, storedRaw, storedTasks, task, waitForLoaded } from './store-support.js';

guard();

test('B9: removing an attachment in Edit and pressing Cancel keeps the attachment', async ({ page }) => {
  page.on('dialog', (d) => d.accept()); // "Remove this attachment?"
  await seed(page, fixture('v1-bug-b09-attachment.json')); // one task with notes.txt (f_b09att)
  await gotoClassic(page);
  const card = page.locator('.todo-item', { hasText: 'Has a file' });
  await expect(card.locator('.attachment-pill')).toHaveCount(1);

  await card.getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.locator('#attachmentPreview .remove-attachment-btn').click();
  await page.locator('#cancelItemBtn').click();
  await expect(page.locator('#itemDialog')).not.toBeVisible();
  // The removal's commit waits out the settle after the confirm (R1, v1.1.2), so it lands up to 250 ms after Cancel: look only once
  // the store is idle, or a fast pass would see the list before the removal and pass by chance.
  await expect.poll(() => page.evaluate(() => storeQueue.length === 0 && !storeDeciding && storeSettleLeft() === 0)).toBe(true);

  // Cancel discards the removal: the card, the stored task and the stored file are all as before.
  await expect(card.locator('.attachment-pill')).toHaveCount(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hw.tasks')));
  expect(stored[0].attachments.map((a) => a.id)).toEqual(['f_b09att']);
  expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_b09att']);
});

// ---- v1.1.4 (item 17): the staging, its lifetime and what Save does with it ----

const att = (id, name = `${id}.txt`) => ({ id, name, type: 'text/plain' });
const fileOf = (id) => ({ ...att(id), text: `body of ${id}` });
const cross = (page) => page.locator('#attachmentPreview .remove-attachment-btn');
const acceptDialogs = (page) => page.on('dialog', (d) => d.accept());
const idle = (page) => page.waitForFunction(() => storeQueue.length === 0 && !storeDeciding && storeSettleLeft() === 0);

async function openEdit(page, title) {
  await cardOf(page, title).locator('.edit-btn').click();
  await expect(page.locator('#itemDialog')).toBeVisible();
}

/** A page with one task "Has a file" holding the attachments `ids`, the files stored, the edit dialog open. */
async function boot(page, ids = ['f_b9a'], { open = true, extraTasks = [], extraFiles = [] } = {}) {
  const list = [task('t_b9', 'Has a file', { attachments: ids.map((id) => att(id)) }), ...extraTasks];
  await seedSealed(page, list, { files: [...ids, ...extraFiles].map(fileOf) });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  if (open) {
    await openEdit(page, 'Has a file');
    await expect(cross(page)).toHaveCount(ids.length);
  }
}

test.describe('B9: a staged removal is discarded by the dialog\'s other ways out', () => {
  for (const [name, close] of [
    ["the dialog's close button", (page) => page.locator('#closeDialogBtn').click()],
    ['Esc', (page) => page.keyboard.press('Escape')],
  ]) {
    test(`the attachment's cross, then ${name}: nothing is stored, queued or deleted, and the next Edit shows the attachment again`, async ({ page }) => {
      acceptDialogs(page);
      await boot(page);
      const before = await storedRaw(page);
      await cross(page).click();
      await expect(cross(page)).toHaveCount(0);
      await close(page);
      await expect(page.locator('#itemDialog')).toBeHidden();
      await idle(page);
      expect(await storedRaw(page)).toBe(before);
      expect(await queuedIds(page)).toEqual([]);
      expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_b9a']);
      await openEdit(page, 'Has a file'); // the set was cleared: the new dialog has the attachment
      await expect(cross(page)).toHaveCount(1);
      await page.locator('#saveItemBtn').click(); // and a Save with no change writes nothing
      await expect(page.locator('#itemDialog')).toBeHidden();
      expect(await storedRaw(page)).toBe(before);
    });
  }
});

test.describe('B9: what Save does with a staged removal', () => {
  test('Save removes the attachment from the stored task (stamp, queue entry), keeps the others and leaves the title as stored', async ({ page }) => {
    acceptDialogs(page);
    await boot(page, ['f_b9a', 'f_b9b']);
    await page.locator('#attachmentPreview .preview-card').filter({ hasText: 'f_b9a.txt' }).locator('.remove-attachment-btn').click();
    await expect(page.locator('#attachmentPreview .preview-card')).toHaveCount(1); // removed, not hidden
    const before = Date.now();
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    const [t] = await storedTasks(page);
    expect(t.attachments).toEqual([att('f_b9b')]);
    expect(t.title).toBe('Has a file');
    expect(t.updatedAt).toBeGreaterThanOrEqual(before - 5);
    expect(await queuedIds(page)).toEqual(['f_b9a']);
    expect((await readFiles(page)).map((f) => f.id).sort()).toEqual(['f_b9a', 'f_b9b']); // deleted a day later, never at once
  });

  test('a file that another task still references is not queued', async ({ page }) => {
    acceptDialogs(page);
    await boot(page, ['f_b9a'], { extraTasks: [task('t_b9other', 'Shares it', { attachments: [att('f_b9a')] })] });
    await cross(page).click();
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    const stored = await storedTasks(page);
    expect(stored[0].attachments).toEqual([]);
    expect(stored[1].attachments).toEqual([att('f_b9a')]);
    expect(await queuedIds(page)).toEqual([]);
  });

  test('a staged removal holds back another tab\'s adopted list until the dialog closes', async ({ page, context }) => {
    acceptDialogs(page);
    await boot(page);
    const b = await openClassic(context);
    await cross(page).click();
    await expect(cross(page)).toHaveCount(0);
    await b.evaluate(() => {
      const list = JSON.parse(localStorage.getItem('hw.tasks'));
      list.push({ id: 't_b9_b', title: 'From tab B', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1 });
      storeWriteTasks(JSON.stringify(list));
    });
    await page.waitForTimeout(700); // a negative check: the event, the settle and the seal check are over
    await expect(page.locator('#todoList .todo-item')).toHaveCount(1); // not drawn behind the dialog
    await page.locator('#cancelItemBtn').click();
    await expect(page.locator('#todoList .todo-item')).toHaveCount(2); // adopted once the dialog has closed
    expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Has a file', 'From tab B']);
  });

  test('another tab adds an attachment while one is staged: Save keeps the new one and removes the staged one', async ({ page, context }) => {
    acceptDialogs(page);
    await boot(page, ['f_b9a'], { extraFiles: ['f_b9new'] });
    const b = await openClassic(context);
    await cross(page).click();
    await b.evaluate(() => {
      const list = JSON.parse(localStorage.getItem('hw.tasks'));
      list[0].attachments.push({ id: 'f_b9new', name: 'f_b9new.txt', type: 'text/plain' });
      storeWriteTasks(JSON.stringify(list));
    });
    await page.waitForTimeout(500);
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    const [t] = await storedTasks(page);
    expect(t.attachments).toEqual([att('f_b9new')]);
    expect(await queuedIds(page)).toEqual(['f_b9a']);
  });

  test('another tab removes the staged attachment first: Save with no other change writes nothing and queues nothing', async ({ page, context }) => {
    acceptDialogs(page);
    await boot(page);
    const b = await openClassic(context);
    await cross(page).click();
    await b.evaluate(() => {
      const list = JSON.parse(localStorage.getItem('hw.tasks'));
      list[0].attachments = [];
      storeWriteTasks(JSON.stringify(list));
    });
    await page.waitForTimeout(500);
    const before = await storedRaw(page);
    await spyWrites(page);
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#itemDialog')).toBeHidden();
    await idle(page);
    expect(await spiedWrites(page)).toEqual([]); // not even the seal
    expect(await storedRaw(page)).toBe(before);
    expect(await queuedIds(page)).toEqual([]);
  });

  test('Cancel while Save\'s file puts run does not drop Save\'s removal', async ({ page }) => {
    acceptDialogs(page);
    await boot(page);
    // hold the put of the new file: Save is then suspended at its first await
    await page.evaluate(() => {
      const original = window.putFileBlob;
      window.__release = null;
      const gate = new Promise((resolve) => { window.__release = resolve; });
      window.putFileBlob = async function (...args) { await gate; return original.apply(this, args); };
    });
    await cross(page).click();
    await page.locator('#filesInput').setInputFiles({ name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('new') });
    await page.locator('#saveItemBtn').click();
    await expect(page.locator('#saveItemBtn')).toBeDisabled();
    await page.locator('#cancelItemBtn').click(); // clears the dialog's set, not Save's copy
    await expect(page.locator('#itemDialog')).toBeHidden();
    await page.evaluate(() => window.__release());
    await expect.poll(async () => (await storedTasks(page))[0].attachments.map((a) => a.name)).toEqual(['new.txt']);
    expect(await queuedIds(page)).toEqual(['f_b9a']);
  });

  test('save as new, after another tab deleted the task: the new task has no staged attachment, and nothing is queued', async ({ page, context }) => {
    acceptDialogs(page);
    await boot(page, ['f_b9a', 'f_b9b']);
    const b = await openClassic(context);
    await page.locator('#attachmentPreview .preview-card').filter({ hasText: 'f_b9a.txt' }).locator('.remove-attachment-btn').click();
    await b.evaluate(() => {
      storeWriteTasks('[]');
    });
    await page.waitForTimeout(500);
    await page.locator('#saveItemBtn').click(); // "Save your changes as a new task?" is accepted
    await expect(page.locator('#itemDialog')).toBeHidden();
    await expect.poll(async () => (await storedTasks(page)).length).toBe(1);
    const [t] = await storedTasks(page);
    expect(t.title).toBe('Has a file');
    expect(t.id).not.toBe('t_b9');
    expect(t.attachments).toEqual([att('f_b9b')]);
    expect(await queuedIds(page)).toEqual([]); // the deleting tab queues the old task's files
  });
});
