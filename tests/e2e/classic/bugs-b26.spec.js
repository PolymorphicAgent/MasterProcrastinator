// B26 (roadmap §10): classic is not usable at phone width. At 390 px the page is about 880 px wide: the header's title
// block keeps its full width (logo and title about 720 px) and the action buttons sit to its right, off the screen, and
// the header intercepts real taps ("<header class="app-header"> intercepts pointer events"). The dialogs' close buttons
// are refused the same way. Fixed in v1.1.4 (responsive header), together with B25 (the 🌗 handler's throw).
//
// Mobile project only: the other widths have no problem. This is the one spec that uses real taps (never
// dispatchEvent): every other spec on the mobile project dispatches the click event through mobile-click.js, which
// v1.1.4 deletes once this test passes.
//
// Today the test fails on its first assertion (the page's scrollWidth is about 880, not 390). Once that holds, it checks
// that real taps reach the header buttons and the dialogs' close buttons.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

guard({
  allow: [
    {
      match: 'activeThemeId is not defined',
      reason: 'B25, fixed in the same version (v1.1.4); remove this allowance with B25\'s test.fail()',
    },
  ],
});

const RETURNING_USER = { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 } };

// A tap that is refused ("intercepts pointer events") retries until its timeout; two seconds is enough for a real tap.
const TAP = { timeout: 2000 };

test.fail('B26: at 390 px classic fits the screen, and real taps reach the header buttons and the dialogs\' close buttons', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'B26 is about the 390 px layout: only the mobile project has it');
  await seed(page, { local: { ...RETURNING_USER, 'hw.tasks': [] } });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#newItemBtn')).toBeAttached();

  // The title types out in 3 s and its width changes while it does: measure after the animation has finished.
  await page.waitForFunction(() => {
    const typing = document.querySelector('.typing-title')?.getAnimations().find((a) => a.animationName === 'typing');
    return !!document.querySelector('.typing-title') && (!typing || typing.playState === 'finished');
  });

  // The page fits the screen: no horizontal overflow (today about 880).
  const width = page.viewportSize().width;
  expect(width).toBe(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

  // New Task opens the dialog, and its close button closes it.
  await page.locator('#newItemBtn').tap(TAP);
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.locator('#closeDialogBtn').tap(TAP);
  await expect(page.locator('#itemDialog')).toBeHidden();

  // Settings opens its dialog, and #closeSettingsBtn closes it.
  await page.locator('#settingsBtn').tap(TAP);
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#closeSettingsBtn').tap(TAP);
  await expect(page.locator('#settingsModal')).toBeHidden();

  // Export starts a download.
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.locator('#exportBtn').tap(TAP)]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);

  // Import opens the file chooser.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), page.locator('#importBtn').tap(TAP)]);
  expect(chooser).toBeTruthy();

  // A tap on 🌗 reaches the button (its handler throws until B25 is fixed, which is allowed above).
  await page.evaluate(() => {
    window.__themeToggleClicks = 0;
    document.getElementById('themeToggle').addEventListener('click', () => { window.__themeToggleClicks++; });
  });
  await page.locator('#themeToggle').tap(TAP);
  expect(await page.evaluate(() => window.__themeToggleClicks)).toBe(1);
});
