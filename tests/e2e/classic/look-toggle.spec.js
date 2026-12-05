// The 🌗 button in classic, as it behaves today.
//
// Its click handler (js/app.js) reads a bare identifier `activeThemeId` that is not defined anywhere (the theme system
// keeps it at state.themeSystem.activeThemeId), so every click throws a ReferenceError before anything changes. The
// roadmap's B12 ("🌗 discards the theme") describes the intended fix from the user's side: 🌗 should flip between the
// last-used light and dark themes and flip back to the one that was picked. That is the test.fail() below. The first
// test pins what is true today and goes away with the B12 fix (v1.3.3, in the new app only: D2 leaves classic as it is).
//
// Project choice:
//  - desktop, tablet, mobile: everything.
//  - @forcedark and @nowebgl: the "today" test. The button is part of the header in every setup and its handler has
//    nothing to do with WebGL, so what a click does (nothing but the error) must be the same there. The B12 test.fail()
//    runs in the three normal projects only: it adds nothing in the special ones.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

guard({
  allow: (info) => [
    ...(/^(today:|B12:)/.test(info.title)
      ? [{ match: 'activeThemeId is not defined', reason: 'B12: the 🌗 handler reads an undefined global, so every click throws before the theme changes' }]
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

const RETURNING_USER = { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 } };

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

async function boot(page, local = {}) {
  await seed(page, { local: { ...RETURNING_USER, ...local } });
  await page.goto(CLASSIC_URL);
  await page.waitForFunction(() => localStorage.getItem('hw.tasks') !== null);
}

const look = (page) =>
  page.evaluate(() => ({
    dataTheme: document.documentElement.getAttribute('data-theme'),
    bg: document.documentElement.style.getPropertyValue('--bg').trim(),
    stored: localStorage.getItem('hw.mp_active_theme_v1'),
    active: state.themeSystem.activeThemeId,
  }));

test('today: the button is in the header, and a click throws "activeThemeId is not defined" and changes nothing', { tag: ['@forcedark', '@nowebgl'] }, async ({ page }) => {
  const errors = [];
  // only this button's error: without WebGL the start-up B5 errors are also page errors (declared in guard() above)
  page.on('pageerror', (e) => { if (e.message.includes('activeThemeId')) errors.push(`${e.name}: ${e.message}`); });
  await boot(page);

  const button = page.locator('#themeToggle');
  await expect(button).toBeVisible();
  await expect(button).toHaveText('🌗');
  await expect(button).toHaveAttribute('title', 'Toggle light/dark');

  const before = await look(page);
  expect(before).toEqual({ dataTheme: 'dark', bg: '#0b1220', stored: null, active: 'midnight' });

  await press(page, '#themeToggle');
  await expect.poll(() => errors).toEqual(['ReferenceError: activeThemeId is not defined']);
  expect(await look(page)).toEqual(before);

  // every further click throws again, still without any effect
  await press(page, '#themeToggle');
  await expect.poll(() => errors.length).toBe(2);
  expect(await look(page)).toEqual(before);
  // and nothing else broke: the rest of the page still works
  await press(page, '#newItemBtn');
  await expect(page.locator('#itemDialog')).toBeVisible();
});

test('today: from a light preset the click does not switch to a dark one either', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => { if (e.message.includes('activeThemeId')) errors.push(e.message); });
  await boot(page, { 'hw.mp_active_theme_v1': 'soft-light' });
  const before = await look(page);
  expect(before).toMatchObject({ dataTheme: 'light', bg: '#f6f7fb', stored: 'soft-light' });
  await press(page, '#themeToggle');
  await expect.poll(() => errors.length).toBe(1);
  expect(await look(page)).toEqual(before);
});

test('B12: 🌗 flips to the other brightness and flips back to the theme that was picked', async ({ page }) => {
  test.fail(); // classic: the handler throws, so the theme never changes
  await boot(page);
  await press(page, '#settingsBtn');
  await press(page, page.locator('.theme-tile[data-theme-id="ocean-depths"]'));
  await press(page, page.locator('#closeSettingsBtn'));
  expect((await look(page)).dataTheme).toBe('dark');

  await press(page, '#themeToggle');
  await expect.poll(async () => (await look(page)).dataTheme).toBe('light');

  await press(page, '#themeToggle');
  await expect.poll(async () => (await look(page)).active).toBe('ocean-depths'); // not Midnight, the first dark theme
  expect((await look(page)).dataTheme).toBe('dark');
});
