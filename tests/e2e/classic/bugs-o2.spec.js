// O2 (= B15): the `n` shortcut fires when it should not. The keydown handler opens "New Task" for every `n` unless the
// item dialog is open or the filter box has focus, and calls preventDefault, so typing an "n" in a Settings field opens a
// New Task dialog on top of Settings and the letter never reaches the field; Ctrl+N and Cmd+N open it too (and lose the
// browser's own shortcut), as does `n` while Settings or About is open, and `n` during IME composition.
// Fixed in v1.1.4 (`n` is ignored while typing in any field, with modifiers, on key repeat, during IME composition, and
// while any dialog is open); each test is a test.fail() until then. (The key-repeat case is left out: after the fix a
// repeated `n` is typed into the dialog's own title field, so there is no stable assertion.)

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture, tap } from './bugs1-support.js';

guard();

async function boot(page) {
  await seed(page, fixture('v1-bug-b10.json')); // a returning user with no tasks
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#newItemBtn')).toBeVisible();
}

test('shortcut control: n on the bare page opens New Task', async ({ page }) => {
  await boot(page);
  await page.keyboard.press('n');
  await expect(page.locator('#itemDialog')).toBeVisible();
  await expect(page.locator('#dialogTitle')).toHaveText('New Task');
});

test.fail('B15 (O2): typing "n" in a Settings field types it and opens nothing', async ({ page }) => {
  await boot(page);
  await tap(page.locator('#settingsBtn'));
  await page.locator('#theme-name').focus();
  await page.keyboard.press('n');

  await expect(page.locator('#theme-name')).toHaveValue('n');
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test.fail('B15 (O2): n while Settings is open (focus not in a field) does not open New Task', async ({ page }) => {
  await boot(page);
  await tap(page.locator('#settingsBtn'));
  await page.locator('#closeSettingsBtn').focus();
  await page.keyboard.press('n');

  await expect(page.locator('#itemDialog')).not.toBeVisible();
  await expect(page.locator('#settingsModal')).toBeVisible();
});

test.fail('B15 (O2): Ctrl+N does not open New Task', async ({ page }) => {
  await boot(page);
  await page.keyboard.press('Control+n');
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test.fail('B15 (O2): n during IME composition does not open New Task', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', isComposing: true, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});
