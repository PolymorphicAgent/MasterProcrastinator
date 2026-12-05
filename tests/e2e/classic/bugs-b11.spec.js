// B11: buttons and Enter in the settings dialog act on the dialog's own <form method="dialog">.
//  - The About button has no type, so clicking it submits the form and closes Settings (the About dialog then opens).
//  - Enter in a text field of Settings triggers the form's default button, which is the first button with no type: the
//    particle "reset" button. Its click handler resets the particle amount to 3500 and rebuilds the particles, so typing
//    a theme name and pressing Enter silently resets a setting. (Today it does not close the dialog; a fix that only
//    adds type="button" would make Enter submit through the Close button and close it, so the test pins both.)
// Fixed in v1.1.4 (type="button" on the settings buttons, and Enter in a field does not close the dialog); each test is
// a test.fail() until then. The reset button itself does not close the dialog today, so it needs no test.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fixture, tap, settle } from './bugs1-support.js';

guard();

async function openSettings(page) {
  await seed(page, fixture('v1-bug-b11.json')); // hw.particlesCount = 1000, a returning user
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#particleCount')).toHaveValue('1000'); // the control: the stored count is what the field shows
  await tap(page.locator('#settingsBtn'));
  await expect(page.locator('#settingsModal')).toBeVisible();
}

test.fail('B11: Enter in a settings field keeps the dialog open and the particle amount as it was', async ({ page }) => {
  await openSettings(page);
  await page.locator('#theme-name').fill('Some name');
  await page.locator('#theme-name').press('Enter');
  await settle(page, 300);

  await expect(page.locator('#settingsModal')).toBeVisible();
  await expect(page.locator('#particleCount')).toHaveValue('1000');
  expect(await page.evaluate(() => localStorage.getItem('hw.particlesCount'))).toBe('1000');
});

test.fail('B11: the About button opens About and leaves Settings open', async ({ page }) => {
  await openSettings(page);
  await tap(page.locator('#settingsInfo'));
  await expect(page.locator('#readmeModal')).toBeVisible();

  await expect(page.locator('#settingsModal')).toBeVisible();
});
