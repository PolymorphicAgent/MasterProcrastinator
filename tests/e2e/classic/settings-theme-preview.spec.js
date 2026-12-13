// v1.1.4, item 8 (B31): a colour changed in the theme editor is written inline on <html> as a preview. Closing Settings without Save
// (the cross, the bottom Close, Esc) applies the active theme again and the editor shows it; nothing is written. After Save the
// saved theme is the active one and closing keeps it. Real clicks and keys; the Storage spy of store-support.js counts the writes.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { fixture } from './bugs1-support.js';
import { answer, spiedWrites, spyWrites } from './store-support.js';

guard();

const rootVar = (page, name) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name);

async function boot(page) {
  await seed(page, fixture('v1-bug-b10.json')); // a returning user with no tasks, no About, no version notes
  await gotoClassic(page);
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  await spyWrites(page);
}

const CLOSERS = {
  'the cross': (page) => page.locator('#closeSettingsBtn').click(),
  'the bottom Close': (page) => page.locator('#closeSettingsBottomBtn').click(),
  'Esc': (page) => page.keyboard.press('Escape'),
};

for (const [label, close] of Object.entries(CLOSERS)) {
  test(`closing Settings by ${label} puts the active theme back, in the page and in the editor, and writes nothing`, async ({ page }) => {
    await boot(page);
    await page.locator('input[data-var="--bg"]').fill('#ff0000');
    await page.locator('input[data-var="--primary"]').fill('#00ff00');
    await page.locator('#theme-name').fill('half typed');
    await expect.poll(() => rootVar(page, '--bg')).toBe('#ff0000'); // the preview is on the page
    expect(await rootVar(page, '--primary')).toBe('#00ff00');

    await close(page);
    await expect(page.locator('#settingsModal')).toBeHidden();
    // the dialog's `close` event is queued after it closes, so the page puts the theme back a moment after the dialog is hidden
    await expect.poll(() => rootVar(page, '--bg')).toBe('#0b1220'); // Midnight
    expect(await rootVar(page, '--primary')).not.toBe('#00ff00');
    await expect(page.locator('input[data-var="--bg"]')).toHaveValue('#0b1220');
    await expect(page.locator('#theme-name')).toHaveValue('');
    expect(await spiedWrites(page)).toEqual([]);

    await page.reload();
    await expect(page.locator('#newItemBtn')).toBeVisible();
    expect(await rootVar(page, '--bg')).toBe('#0b1220');
  });
}

test('a custom active theme is the one that comes back, and a saved theme stays after closing', async ({ page }) => {
  await boot(page);
  answer(page, true); // the success alert
  await page.locator('input[data-var="--bg"]').fill('#112233');
  await page.locator('#theme-name').fill('B31 saved');
  await page.locator('#save-theme').click();
  await expect(page.locator('#theme-presets .theme-tile.active', { hasText: 'B31 saved' })).toHaveCount(1);
  expect(await rootVar(page, '--bg')).toBe('#112233');

  // a further, unsaved change on top of the saved theme
  await page.locator('input[data-var="--bg"]').fill('#ff0000');
  await expect.poll(() => rootVar(page, '--bg')).toBe('#ff0000');
  await page.locator('#closeSettingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeHidden();
  await expect.poll(() => rootVar(page, '--bg')).toBe('#112233'); // the saved theme, not the preview
  await page.locator('#settingsBtn').click();
  await expect(page.locator('input[data-var="--bg"]')).toHaveValue('#112233');
  await expect(page.locator('#theme-name')).toHaveValue('B31 saved');

  await page.reload();
  await expect(page.locator('#newItemBtn')).toBeVisible();
  expect(await rootVar(page, '--bg')).toBe('#112233');
});
