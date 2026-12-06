// The 🌗 button in classic.
//
// Its click handler (js/app.js) reads a bare identifier `activeThemeId` that is not defined anywhere (the theme system
// keeps it at state.themeSystem.activeThemeId), so every click throws a ReferenceError before anything changes. That is
// B25, fixed in v1.1.4: the handler reads state.themeSystem.activeThemeId and switches to the first preset of the other
// brightness, so from Midnight a click gives Soft Light and a second click gives Midnight again. The test.fail() below is
// B25's test and passes unchanged once the fix lands (v1.1.4 also removes the guard allowance below, in the same commit).
//
// B12 ("🌗 discards the theme": 🌗 should flip back to the theme that was picked, not to the first of its brightness) is
// fixed in the new app only (v1.3.3, D2), so its test belongs there, not here.
//
// Project choice:
//  - desktop, tablet, mobile: everything.
//  - @forcedark and @nowebgl: the B25 test. The button is part of the header in every setup and its handler has nothing
//    to do with WebGL, so what a click does must be the same there.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { knownUser } from '../../helpers/classic-version.js';
import { press } from './mobile-click.js';

guard({
  allow: (info) => [
    ...(/^B25:/.test(info.title)
      ? [
          {
            match: 'activeThemeId is not defined',
            reason: 'B25: the 🌗 handler reads an undeclared global, so every click throws; allowed so the test fails on its assertion. v1.1.4 removes it with the test.fail()',
          },
        ]
      : []),
    ...(info.project.name === 'nowebgl'
      ? [
          { match: /setSize/, reason: 'B5: particles.js throws at top level when renderer is null (no WebGL)' },
          { match: /PARTICLE_COLORS is not defined/, reason: 'B5: the particle globals are never defined, then start-up code reads them' },
          {
            match: /THREE\.WebGLRenderer: (A WebGL context could not be created|Error creating WebGL context)/,
            reason: 'B5: three.js logs this itself when WebGL is off (this project turns it off on purpose); v1.1.1 probes for WebGL before creating the renderer, so it is never logged, and deletes this allowance',
          },
        ]
      : []),
  ],
});

const RETURNING_USER = knownUser();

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

test('the 🌗 button is in the header, with its title', async ({ page }) => {
  await boot(page);
  const button = page.locator('#themeToggle');
  await expect(button).toBeVisible();
  await expect(button).toHaveText('🌗');
  await expect(button).toHaveAttribute('title', 'Toggle light/dark');
  expect(await look(page)).toEqual({ dataTheme: 'dark', bg: '#0b1220', stored: null, active: 'midnight' });
});

test('B25: from Midnight, 🌗 switches to Soft Light and back to Midnight, with no page error', { tag: ['@forcedark', '@nowebgl'] }, async ({ page }) => {
  test.fail(); // classic: the handler throws "activeThemeId is not defined", so nothing changes
  await boot(page);
  const errors = []; // registered after the start-up, so the B5 errors of the nowebgl project are not in it
  page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));

  await press(page, '#themeToggle');
  await expect.poll(async () => (await look(page)).active, { timeout: 3000 }).toBe('soft-light');
  expect(await look(page)).toMatchObject({ dataTheme: 'light', bg: '#f6f7fb', stored: 'soft-light' });

  await press(page, '#themeToggle');
  await expect.poll(async () => (await look(page)).active).toBe('midnight');
  expect(await look(page)).toMatchObject({ dataTheme: 'dark', bg: '#0b1220' });

  expect(errors).toEqual([]);
});
