// The About dialog in classic: what a first-time visitor sees (noFirstVisit absent), what is stored, and the other ways
// it opens. The upgrade notes (lastLoadedVersion older than VERSION, which fetches /version-readmes/..., B17) and the
// pre-2026 user without lastLoadedVersion (B4) belong to the bugs parts and are not touched here.
//
// Project choice:
//  - desktop, tablet, mobile: everything.
//  - @forcedark and @nowebgl: the first-visit test. It is the first thing every new user meets, in any browser setup, and
//    it must work with Force Dark on and with WebGL off. The About fetch and dialog don't depend on WebGL; without it the
//    B5 errors are declared below (the bugs1 part owns B5's test). The other tests add nothing for those projects.
//
// Settings -> About is a <button> without type inside the settings <form method="dialog">, so it also closes the settings
// dialog (B11, bugs1). The test for it therefore only asserts that the About dialog opens.

import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { guard } from '../../helpers/guard.js';
import { seed, readLocal } from '../../helpers/seed.js';
import { classicPath } from '../../helpers/paths.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

guard({
  allow: (info) => [
    ...(info.title.startsWith('when ABOUT.md cannot be loaded')
      ? [{ match: 'status of 404', reason: 'the test makes ABOUT.md answer 404 on purpose; the browser logs the failed load' }]
      : []),
    ...(info.project.name === 'nowebgl'
      ? [
          { match: /setSize/, reason: 'B5: particles.js throws at top level when renderer is null (no WebGL)' },
          { match: /PARTICLE_COLORS is not defined/, reason: 'B5: the particle globals are never defined, then start-up code reads them' },
          {
            match: /THREE\.WebGLRenderer: (A WebGL context could not be created|Error creating WebGL context)/,
            reason: 'three.js logs this itself when WebGL is off, which is what this project does on purpose',
          },
        ]
      : []),
  ],
});

const CURRENT_VERSION = { major: 1, minor: 0, ver: 1 };
const RETURNING_USER = { noFirstVisit: 'true', lastLoadedVersion: CURRENT_VERSION };

// The file the dialog renders is classic's own ABOUT.md, so its heading comes from disk rather than from a copy here.
const ABOUT_MD = fs.readFileSync(classicPath('ABOUT.md'), 'utf8');
const ABOUT_H1 = /^# (.+)$/m.exec(ABOUT_MD)[1].trim();

const dialog = (page) => page.locator('#readmeModal');

/**
 * Click something in the page. At 390 px classic's page is wider than the screen (the layout viewport is about 880 px, the
 * visual one 390) and its title block (.brand.center-screen) overlaps the header buttons, so on the mobile project
 * Playwright's hit test finds another element on top of the header buttons and the dialogs' close buttons. That layout
 * problem is reported as an open issue and not asserted here. On mobile the click is dispatched to the element instead:
 * the same handler runs. `target` is a selector or a Locator.
 */
async function press(page, target) {
  const locator = typeof target === 'string' ? page.locator(target) : target;
  if (test.info().project.name === 'mobile') await locator.dispatchEvent('click');
  else await locator.click();
}

async function boot(page, local) {
  await seed(page, { local });
  await page.goto(CLASSIC_URL);
}

test('first visit (noFirstVisit absent) opens the About dialog, renders ABOUT.md and marks the visit', { tag: ['@forcedark', '@nowebgl'] }, async ({ page }) => {
  const requests = [];
  page.on('request', (r) => requests.push(new URL(r.url()).pathname));
  await boot(page, {});

  await expect(dialog(page)).toBeVisible();
  expect(await dialog(page).evaluate((d) => d.open)).toBe(true);
  await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
  await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
  expect(await page.locator('#readmeContent h2').count()).toBeGreaterThan(0);
  expect(await page.locator('#readmeContent li').count()).toBeGreaterThan(0);
  await expect(page.locator('#readmeContent')).not.toHaveText('Loading...');

  // it was ABOUT.md that was fetched, from the site root, and nothing from /version-readmes/
  expect(requests.filter((p) => p === '/ABOUT.md')).toHaveLength(1);
  expect(requests.some((p) => p.startsWith('/version-readmes/'))).toBe(false);

  // the visit is recorded as the string 'true' (assigned through localStorage.noFirstVisit = true) and the version
  const local = await readLocal(page);
  expect(local.noFirstVisit).toBe('true');
  expect(JSON.parse(local.lastLoadedVersion)).toEqual(CURRENT_VERSION);
  expect(local.lastLoadedVersion).toBe('{"major":1,"minor":0,"ver":1}');
});

test('the visit is recorded as soon as About is requested, before ABOUT.md has loaded', async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  await page.route('**/ABOUT.md', async (route) => {
    await gate;
    await route.continue();
  });
  await boot(page, {});
  await page.waitForFunction(() => localStorage.getItem('noFirstVisit') === 'true');
  expect(await dialog(page).evaluate((d) => d.open)).toBe(false); // nothing shown yet
  expect(await page.locator('#readmeContent').textContent()).toBe('Loading...');
  release();
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
});

test('the dialog closes with its X, and a reload does not show it again', async ({ page }) => {
  await boot(page, {});
  await expect(dialog(page)).toBeVisible();
  await press(page, page.locator('#closeReadmeBtn'));
  await expect(dialog(page)).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => localStorage.getItem('hw.tasks') !== null);
  await page.waitForTimeout(300); // About, if it were going to open, does so after one fetch
  expect(await dialog(page).evaluate((d) => d.open)).toBe(false);
});

test('Escape closes the dialog', async ({ page }) => {
  await boot(page, {});
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
});

test('a returning user on the current version gets no dialog and no fetch of ABOUT.md', async ({ page }) => {
  const requests = [];
  page.on('request', (r) => requests.push(new URL(r.url()).pathname));
  await boot(page, RETURNING_USER);
  await page.waitForFunction(() => localStorage.getItem('hw.tasks') !== null);
  await page.waitForTimeout(300);
  expect(await dialog(page).evaluate((d) => d.open)).toBe(false);
  expect(requests.filter((p) => p === '/ABOUT.md' || p.startsWith('/version-readmes/'))).toEqual([]);
  const local = await readLocal(page);
  expect(local.lastLoadedVersion).toBe('{"major":1,"minor":0,"ver":1}'); // untouched
});

test('Settings -> About opens the About dialog with the same content', async ({ page }) => {
  await boot(page, RETURNING_USER);
  await page.waitForFunction(() => localStorage.getItem('hw.tasks') !== null);
  await press(page, '#settingsBtn');
  await expect(page.locator('#settingsModal')).toBeVisible();
  await press(page, page.locator('#settingsInfo'));
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
  await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
});

test('when ABOUT.md cannot be loaded the dialog still opens, with a red error and the title Error', async ({ page }) => {
  await page.route('**/ABOUT.md', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'nope' }));
  await boot(page, {});
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#readmeDialogTitle')).toHaveText('Error');
  await expect(page.locator('#readmeContent')).toHaveText('Error loading About page: ABOUT.md not found');
  expect(await page.locator('#readmeContent p').evaluate((p) => p.style.color)).toBe('red');
  // the visit was still recorded
  expect((await readLocal(page)).noFirstVisit).toBe('true');
});
