// v1.1.2 (B10, part 2 of its guard, R13): the item form's submit handler returns at once when Save is already disabled, before
// setSaving(true). The disabled Save button alone stopped a click, Enter (the keypress handler clicks Save) and implicit submission,
// but not a `submit` event of the form that arrives some other way (a dispatched event, requestSubmit()). Each test makes one task
// with a chosen file, which makes the save asynchronous (the file is put into IndexedDB first), and a second submit arrives before
// the first has finished: one task and one file record must result. bugs-b10.spec.js has the double click and Save's state on every exit.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { characterize } from '../../helpers/characterize.js';
import { knownUser } from '../../helpers/classic-version.js';
import { settle } from './bugs1-support.js';
import { storedFiles } from './files-support.js';
import { storedTitles, waitForLoaded } from './store-support.js';

guard();

/** Open classic at `base`, then New Task with a title and one chosen file, ready to Save. */
async function prepare(page, base) {
  await seed(page, { local: { ...knownUser() } });
  await page.goto(base);
  await waitForLoaded(page);
  await page.locator('#newItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.fill('#titleInput', 'Once');
  await page.setInputFiles('#filesInput', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
}

/** The dialog has closed after the save, a second save has had every chance to land: one task, one file, in storage and on the page. */
async function expectOneTask(page) {
  await expect(page.locator('#itemDialog')).toBeHidden();
  await settle(page, 500);
  expect(await storedTitles(page)).toEqual(['Once']);
  expect(await storedFiles(page)).toHaveLength(1);
  await expect(page.locator('.todo-item')).toHaveCount(1);
}

characterize((base) => {
  test('R13: two dispatched submit events of the form, with a chosen file, make one task', async ({ page }) => {
    await prepare(page, base);
    await page.locator('#itemForm').evaluate((form) => {
      form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    });
    await expectOneTask(page);
  });

  test('R13: requestSubmit() twice, with a chosen file, makes one task', async ({ page }) => {
    await prepare(page, base);
    await page.locator('#itemForm').evaluate((form) => {
      form.requestSubmit();
      form.requestSubmit();
    });
    await expectOneTask(page);
  });

  test('R13: Enter in the title, then a click on Save before the first save has finished, makes one task', async ({ page }) => {
    await prepare(page, base);
    // in one step, so that the second action comes before the first save has stored its file: Enter is classic's keypress
    // handler (it clicks Save), then the click is a second one on the disabled button
    await page.locator('#titleInput').evaluate((input) => {
      input.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true }));
      document.getElementById('saveItemBtn').click();
    });
    await expectOneTask(page);
  });
});
