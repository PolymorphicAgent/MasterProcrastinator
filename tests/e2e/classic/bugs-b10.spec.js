// B10: the item dialog saves when it should not, and saves twice.
//  - part 1 (v1.1.2): nothing stops a second Save while the first is still storing files, so a fast double click on Save
//    makes two tasks.
//  - part 2 (v1.1.4): the keypress handler turns every Enter into a Save, so Enter with the Cancel button focused saves
//    the task instead of cancelling.
// Each test is a test.fail() until its fix. (Enter in the title field saving once is intended and is pinned by the
// add/edit characterization, not here.)

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture, tap, settle } from './bugs1-support.js';

guard();

const storedTitles = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hw.tasks') || '[]').map((t) => t.title));

test.fail('B10: a fast double click on Save makes one task, not two', async ({ page }) => {
  await seed(page, fixture('v1-bug-b10.json'));
  await page.goto(CLASSIC_URL);
  await tap(page.locator('#newItemBtn'));
  await page.locator('#titleInput').fill('Only once');
  // An attachment makes Save asynchronous (the file is written to IndexedDB before the task is added).
  await page.locator('#filesInput').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });

  // Two clicks before the first save has finished (a real double click is the same thing, only less repeatable).
  await page.locator('#saveItemBtn').evaluate((btn) => {
    btn.click();
    btn.click();
  });
  await expect(page.locator('#itemDialog')).not.toBeVisible();
  await settle(page, 500); // give a second save every chance to land

  expect(await storedTitles(page)).toEqual(['Only once']);
  await expect(page.locator('.todo-item')).toHaveCount(1);
});

test.fail('B10: Enter with the Cancel button focused does not save the task', async ({ page }) => {
  await seed(page, fixture('v1-bug-b10.json'));
  await page.goto(CLASSIC_URL);
  await tap(page.locator('#newItemBtn'));
  await page.locator('#titleInput').fill('Should not be saved');
  await page.locator('#cancelItemBtn').focus();
  await expect(page.locator('#cancelItemBtn')).toBeFocused();
  await page.keyboard.press('Enter');
  await settle(page, 300);

  expect(await storedTitles(page)).toEqual([]);
  await expect(page.locator('.todo-item')).toHaveCount(0);
});
