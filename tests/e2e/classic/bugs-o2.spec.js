// O2 (= B15): the `n` shortcut fires when it should not. The keydown handler opens "New Task" for every `n` unless the
// item dialog is open or the filter box has focus, and calls preventDefault, so typing an "n" in a Settings field opens a
// New Task dialog on top of Settings and the letter never reaches the field; Ctrl+N and Cmd+N open it too (and lose the
// browser's own shortcut), as does `n` while Settings or About is open, and `n` during IME composition.
// Fixed in v1.1.4 (item 16: `n` is ignored while typing in any field, with modifiers, on key repeat, during IME composition, and
// while any dialog is open). The key-repeat case is a dispatched keydown with `repeat: true` on the page body, which has no field to
// type into.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture } from './bugs1-support.js';

guard();

async function boot(page) {
  await seed(page, fixture('v1-bug-b10.json')); // a returning user with no tasks
  await gotoClassic(page);
  await expect(page.locator('#newItemBtn')).toBeVisible();
}

test('shortcut control: n on the bare page opens New Task', async ({ page }) => {
  await boot(page);
  await page.keyboard.press('n');
  await expect(page.locator('#itemDialog')).toBeVisible();
  await expect(page.locator('#dialogTitle')).toHaveText('New Task');
});

test('B15 (O2): typing "n" in a Settings field types it and opens nothing', async ({ page }) => {
  await boot(page);
  await page.locator('#settingsBtn').click();
  await page.locator('#theme-name').focus();
  await page.keyboard.press('n');

  await expect(page.locator('#theme-name')).toHaveValue('n');
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test('B15 (O2): n while Settings is open (focus not in a field) does not open New Task', async ({ page }) => {
  await boot(page);
  await page.locator('#settingsBtn').click();
  await page.locator('#closeSettingsBtn').focus();
  await page.keyboard.press('n');

  await expect(page.locator('#itemDialog')).not.toBeVisible();
  await expect(page.locator('#settingsModal')).toBeVisible();
});

test('B15 (O2): Ctrl+N does not open New Task', async ({ page }) => {
  await boot(page);
  await page.keyboard.press('Control+n');
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test('B15 (O2): n during IME composition does not open New Task', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', isComposing: true, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test('B15 (O2): Meta+N and Alt+N do not open New Task', async ({ page }) => {
  await boot(page);
  await page.keyboard.press('Meta+n');
  await page.keyboard.press('Alt+n');
  await page.waitForTimeout(200); // a negative check
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test('B15 (O2): a repeated n (key held down) does not open New Task', async ({ page }) => {
  await boot(page);
  const prevented = await page.evaluate(() => {
    const e = new KeyboardEvent('keydown', { key: 'n', repeat: true, bubbles: true, cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test('B15 (O2): keyCode 229 (an IME key) does not open New Task', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', keyCode: 229, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test('B15 (O2): n with About open does not open New Task', async ({ page }) => {
  await boot(page);
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsInfo').click();
  await expect(page.locator('#readmeModal')).toBeVisible();
  await page.keyboard.press('n');
  await page.waitForTimeout(200);
  await expect(page.locator('#itemDialog')).not.toBeVisible();
  await expect(page.locator('#readmeModal')).toBeVisible();
});

test('B15 (O2): n in the particle count field and in the sort select opens nothing', async ({ page }) => {
  await boot(page);
  await page.locator('#settingsBtn').click();
  await page.locator('#particleCount').focus();
  await page.keyboard.press('n');
  await page.waitForTimeout(200);
  await expect(page.locator('#itemDialog')).not.toBeVisible();
  // outside Settings: the sort select is a field of the page
  await page.keyboard.press('Escape');
  await expect(page.locator('#settingsModal')).toBeHidden();
  await page.locator('#sortSelect').focus();
  await page.keyboard.press('n');
  await page.waitForTimeout(200);
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});

test('B15 (O2): Shift+N opens nothing', async ({ page }) => {
  await boot(page);
  await page.keyboard.press('Shift+N');
  await page.waitForTimeout(200);
  await expect(page.locator('#itemDialog')).not.toBeVisible();
});
