// B9 (attachments only): removing an attachment in the Edit dialog is applied at once, so Cancel does not undo it.
// openEditor()'s remove button calls removeAttachment(), which edits the task, deletes the file from IndexedDB, saves
// and re-renders, all before Save is pressed. Fixed for classic in v1.1.4 (removal is staged until Save and discarded
// on Cancel); a test.fail() until then. Removing an icon stays new-app only (D2), so it has no test.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture } from './bugs1-support.js';

guard();

test.fail('B9: removing an attachment in Edit and pressing Cancel keeps the attachment', async ({ page }) => {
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
