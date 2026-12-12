// B8: orphaned blobs. Clear completed, an import that overwrites the list, and replacing an icon used to free nothing, so the
// records stayed in IndexedDB for good. Since v1.1.3 every action that stops using a file queues it in mp.pendingDeletes (deferred
// 24 h, roadmap 4.8), and classic deletes the due ones on load and in its 20-minute task. So each test does the action, lets 25
// hours pass on a fake clock (the 20-minute tick fires, then a reload processes due entries on load too), and expects the
// unreferenced record to be gone. (Deleting a task or removing an attachment queues the same way: files-attach, tasks-persistence
// and store-two-tabs pin it; queue-processor.spec.js holds the rest of B8's tests: the processor's stop rules and the later-entry rule.)

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, seed } from '../../helpers/seed.js';
import { gotoClassic, waitForLoaded } from './ready.js';
import { fixture, fixtureBuffer, PNG_1X1, settle } from './bugs1-support.js';

guard();


/** Boot classic on the orphans fixture: t_b08a (completed, file f_b08att) and t_b08b (active, icon f_b08icon). */
async function boot(page) {
  await seed(page, fixture('v1-bug-b08-orphans.json'));
  await page.clock.install(); // time still flows; it only lets the test jump ahead
  await gotoClassic(page);
  await expect(page.locator('.todo-item')).toHaveCount(2);
  expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_b08att', 'f_b08icon']);
}

const taskIds = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hw.tasks') || '[]').map((t) => t.id));
const fileIds = async (page) => (await readFiles(page)).map((f) => f.id);

/** Let a day pass: the 20-minute tick runs once, then a reload runs the on-load processing. */
async function afterADay(page) {
  await page.clock.fastForward('25:00:00');
  await settle(page, 300);
  await page.reload();
  await waitForLoaded(page);
  await expect(page.locator('#newItemBtn')).toBeVisible();
}

test('B8: Clear completed frees the file of the task it removed', async ({ page }) => {
  page.on('dialog', (d) => d.accept()); // "Clear all completed tasks?"
  await boot(page);
  await page.locator('#clearCompletedBtn').click();
  await expect(page.locator('.todo-item')).toHaveCount(1);
  expect(await taskIds(page)).toEqual(['t_b08b']);

  await afterADay(page);
  await expect.poll(() => fileIds(page), { timeout: 5000 }).toEqual(['f_b08icon']); // the icon is still in use and stays
});

test('B8: an import that overwrites the list frees the files of the old tasks', async ({ page }) => {
  page.on('dialog', (d) => d.accept()); // "Importing will OVERWRITE your current tasks..."
  await boot(page);
  await page.locator('#importFile').setInputFiles({
    name: 'todo-list.json',
    mimeType: 'application/json',
    buffer: fixtureBuffer('v1-bug-b08-import.json'),
  });
  await expect(page.locator('.todo-item')).toHaveCount(1);
  expect(await taskIds(page)).toEqual(['t_b08imp']);

  await afterADay(page);
  await expect.poll(() => fileIds(page), { timeout: 5000 }).toEqual([]); // nothing references either file any more
});

test('B8: replacing an icon frees the old icon file', async ({ page }) => {
  await boot(page);
  await page.locator('.todo-item', { hasText: 'Active with an icon' }).getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.locator('#iconInput').setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: PNG_1X1 });
  await page.locator('#saveItemBtn').click();
  await expect(page.locator('#itemDialog')).not.toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hw.tasks')));
  const iconId = stored.find((t) => t.id === 't_b08b').iconId;
  expect(iconId).toMatch(/^f_/);
  expect(iconId).not.toBe('f_b08icon');

  await afterADay(page);
  await expect.poll(() => fileIds(page), { timeout: 5000 }).toEqual(['f_b08att', iconId].sort()); // old icon gone, the rest kept
});
