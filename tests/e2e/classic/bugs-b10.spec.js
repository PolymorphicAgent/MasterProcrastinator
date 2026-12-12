// B10: the item dialog saves when it should not, and saves twice.
//  - part 1 (fixed in v1.1.2): nothing stopped a second Save while the first was still storing files, so a fast double
//    click on Save made two tasks. Save is now disabled synchronously at the start of the submit handler and enabled again
//    on every exit (the empty-title return, a failed save, Cancel, the cross, Esc and the next openEditor). Plain tests.
//  - part 2 (v1.1.4): the keypress handler turns every Enter into a Save, so Enter with the Cancel button focused saves
//    the task instead of cancelling. Fixed in v1.1.4 (item 15): the Enter branch clicks Save only from the title and the due date.
//    Each test below types a title first: with an empty title, or an unchanged edit, Save does nothing, so a test without one would
//    pass on the code before the fix too. (B32, Enter on the Put back question's buttons, is in store-putback.spec.js.)

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture, settle } from './bugs1-support.js';
import { waitForLoaded } from './ready.js';

guard();

const storedTitles = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('hw.tasks') || '[]').map((t) => t.title));

test('B10: a fast double click on Save makes one task, not two', async ({ page }) => {
  await seed(page, fixture('v1-bug-b10.json'));
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await page.locator('#newItemBtn').click();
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

test('B10: Save is disabled in the same step as the click while it stores files, and enabled again on every exit', async ({ page }) => {
  await seed(page, fixture('v1-bug-b10.json'));
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const save = page.locator('#saveItemBtn');

  // a click that stops at the empty title returns in the same step: Save is enabled again and the dialog stays open
  await page.locator('#newItemBtn').click();
  await page.locator('#titleInput').fill('   ');
  expect(await save.evaluate((btn) => { btn.click(); return btn.disabled; })).toBe(false);
  await expect(page.locator('#itemDialog')).toBeVisible(); // a title of spaces is refused
  await expect(save).toBeEnabled();

  // Cancel, then the next New Task: enabled
  await page.locator('#cancelItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden();
  await page.locator('#newItemBtn').click();
  await expect(save).toBeEnabled();

  // a Save that stores a file disables it in the same step (it awaits the put), and the dialog's close enables it again
  await page.locator('#titleInput').fill('Saved once');
  await page.locator('#filesInput').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  expect(await save.evaluate((btn) => { btn.click(); return btn.disabled; })).toBe(true);
  await expect(page.locator('#itemDialog')).toBeHidden();
  await expect(save).toBeEnabled();
  expect(await storedTitles(page)).toEqual(['Saved once']);

  // Esc and the cross end the dialog with Save enabled too
  await page.locator('#newItemBtn').click();
  await page.locator('#titleInput').fill('Never saved');
  await save.evaluate((btn) => { btn.disabled = true; }); // as if a Save were pending when the user gives up
  await page.keyboard.press('Escape');
  await expect(page.locator('#itemDialog')).toBeHidden();
  await expect(save).toBeEnabled();
  await page.locator('#newItemBtn').click();
  await save.evaluate((btn) => { btn.disabled = true; });
  await page.locator('#closeDialogBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden();
  await expect(save).toBeEnabled();
  expect(await storedTitles(page)).toEqual(['Saved once']);
});

/** New Task with a typed title (so that a stray Save would store a task). */
async function openWithTitle(page, title) {
  await seed(page, fixture('v1-bug-b10.json'));
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await page.locator('#newItemBtn').click();
  await page.locator('#titleInput').fill(title);
}

test('B10: Enter with the Cancel button focused does not save the task: it cancels', async ({ page }) => {
  await openWithTitle(page, 'Should not be saved');
  await page.locator('#cancelItemBtn').focus();
  await expect(page.locator('#cancelItemBtn')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#itemDialog')).toBeHidden();
  await settle(page, 300);

  expect(await storedTitles(page)).toEqual([]);
  await expect(page.locator('.todo-item')).toHaveCount(0);
});

test("B10: Enter on the dialog's close button closes it and saves nothing", async ({ page }) => {
  await openWithTitle(page, 'Should not be saved either');
  await page.locator('#closeDialogBtn').focus();
  await expect(page.locator('#closeDialogBtn')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#itemDialog')).toBeHidden();
  await settle(page, 300);

  expect(await storedTitles(page)).toEqual([]);
  await expect(page.locator('.todo-item')).toHaveCount(0);
});

test('B10: Enter in the colour input saves nothing and leaves the dialog open', async ({ page }) => {
  await openWithTitle(page, 'Not yet');
  await page.locator('#colorInput').focus();
  await expect(page.locator('#colorInput')).toBeFocused();
  await page.keyboard.press('Enter');
  await settle(page, 300);

  await expect(page.locator('#itemDialog')).toBeVisible();
  expect(await storedTitles(page)).toEqual([]);
});

test('B10: Enter in the title saves once, and Enter in the due date saves too (the shortcut that stays)', async ({ page }) => {
  await openWithTitle(page, 'Saved by Enter');
  await page.locator('#titleInput').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#itemDialog')).toBeHidden();
  await settle(page, 300);
  expect(await storedTitles(page)).toEqual(['Saved by Enter']);

  await page.locator('#newItemBtn').click();
  await page.locator('#titleInput').fill('Saved from the date');
  await page.locator('#dueInput').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#itemDialog')).toBeHidden();
  await settle(page, 300);
  expect(await storedTitles(page)).toEqual(['Saved from the date', 'Saved by Enter']);
});

test('B10: Enter in the description adds a line and saves nothing (as ever)', async ({ page }) => {
  await openWithTitle(page, 'Not yet');
  await page.locator('#descInput').fill('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await settle(page, 300);
  await expect(page.locator('#itemDialog')).toBeVisible();
  await expect(page.locator('#descInput')).toHaveValue('one\ntwo');
  expect(await storedTitles(page)).toEqual([]);
});
