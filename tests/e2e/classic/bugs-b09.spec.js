// B9 (attachments only): removing an attachment in the Edit dialog is applied at once, so Cancel does not undo it.
// openEditor()'s remove button calls removeAttachment(), which edits the task, deletes the file from IndexedDB, saves
// and re-renders, all before Save is pressed. Fixed for classic in v1.1.4 (removal is staged until Save and discarded
// on Cancel); a test.fail() until then. Removing an icon stays new-app only (D2), so it has no test.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture, tap } from './bugs1-support.js';

guard();

test.fail('B9: removing an attachment in Edit and pressing Cancel keeps the attachment', async ({ page }) => {
  page.on('dialog', (d) => d.accept()); // "Remove this attachment?"
  await seed(page, fixture('v1-bug-b09-attachment.json')); // one task with notes.txt (f_b09att)
  await page.goto(CLASSIC_URL);
  const card = page.locator('.todo-item', { hasText: 'Has a file' });
  await expect(card.locator('.attachment-pill')).toHaveCount(1);

  await tap(card.getByRole('button', { name: 'Edit' }));
  await expect(page.locator('#itemDialog')).toBeVisible();
  await tap(page.locator('#attachmentPreview .remove-attachment-btn'));
  await tap(page.locator('#cancelItemBtn'));
  await expect(page.locator('#itemDialog')).not.toBeVisible();

  // Cancel discards the removal: the card, the stored task and the stored file are all as before.
  await expect(card.locator('.attachment-pill')).toHaveCount(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('hw.tasks')));
  expect(stored[0].attachments.map((a) => a.id)).toEqual(['f_b09att']);
  expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_b09att']);
});
