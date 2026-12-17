// The 🌗 button in classic.
//
// Its click handler (js/app.js) reads a bare identifier `activeThemeId` that is not defined anywhere (the theme system
// keeps it at state.themeSystem.activeThemeId), so every click throws a ReferenceError before anything changes. That is
// B25, fixed in v1.1.4: the handler reads state.themeSystem.activeThemeId and switches to the first preset of the other
// brightness (as isLightColor judges the current theme's --bg), so from Midnight a click gives Soft Light and a second
// click gives Midnight again. Before the fix every click threw a ReferenceError ("activeThemeId is not defined").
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
import { characterize } from '../../helpers/characterize.js';
import { knownUser } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';

guard();

const RETURNING_USER = knownUser();

async function boot(page, base, local = {}) {
  await seed(page, { local: { ...RETURNING_USER, ...local } });
  await page.goto(base);
  await waitForLoaded(page);
}

const look = (page) =>
  page.evaluate(() => ({
    dataTheme: document.documentElement.getAttribute('data-theme'),
    bg: document.documentElement.style.getPropertyValue('--bg').trim(),
    stored: localStorage.getItem('hw.mp_active_theme_v1'),
    active: state.themeSystem.activeThemeId,
  }));

characterize((base) => {
  test('the 🌗 button is in the header, with its title', async ({ page }) => {
    await boot(page, base);
    const button = page.locator('#themeToggle');
    await expect(button).toBeVisible();
    await expect(button).toHaveText('🌗');
    await expect(button).toHaveAttribute('title', 'Toggle light/dark');
    expect(await look(page)).toEqual({ dataTheme: 'dark', bg: '#0b1220', stored: null, active: 'midnight' });
  });

  const TOGGLE_OPTIONS = { tag: ['@forcedark', '@nowebgl'] };

  /** Click 🌗 once and wait for the theme to change; returns the look after it. */
  async function toggle(page, from) {
    await page.locator('#themeToggle').click();
    await expect.poll(async () => (await look(page)).active, { timeout: 3000 }).not.toBe(from);
    return look(page);
  }

  test('B25: from Midnight, 🌗 switches to Soft Light and back to Midnight, with no page error', TOGGLE_OPTIONS, async ({ page }) => {
    await boot(page, base);
    const errors = []; // registered after the start-up
    page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));

    expect(await toggle(page, 'midnight')).toMatchObject({ dataTheme: 'light', bg: '#f6f7fb', stored: 'soft-light', active: 'soft-light' });
    expect(await toggle(page, 'soft-light')).toMatchObject({ dataTheme: 'dark', bg: '#0b1220', stored: 'midnight', active: 'midnight' });

    expect(errors).toEqual([]);
  });

  test('B25: from the light preset Arctic Frost, 🌗 gives Midnight, with no page error', TOGGLE_OPTIONS, async ({ page }) => {
    await boot(page, base, { 'hw.mp_active_theme_v1': 'arctic-frost' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
    expect(await look(page)).toMatchObject({ active: 'arctic-frost', dataTheme: 'light' });

    expect(await toggle(page, 'arctic-frost')).toMatchObject({ dataTheme: 'dark', bg: '#0b1220', stored: 'midnight', active: 'midnight' });
    expect(errors).toEqual([]);
  });

  const customTheme = (id, bg, text) => ({
    id,
    name: id,
    description: 'Custom theme',
    isPreset: false,
    vars: {
      '--bg': bg, '--text': text, '--surface': bg, '--surface-2': bg, '--link': '#3366cc', '--muted': '#888888',
      '--primary': '#6d28d9', '--primary-500': '#7c3aed', '--accent': '#6ee7b7', '--ring': '#6d28d9', '--border': '#888888',
    },
    particles: { h: 200, s: 0.6, l: 0.5, opacity: 0.4 },
  });

  test('B25: from a custom dark theme 🌗 gives Soft Light, and from a custom light one (--bg #f0f0f0) it gives Midnight', TOGGLE_OPTIONS, async ({ page }) => {
    const dark = customTheme('custom_1700000000000_dark', '#101820', '#eeeeee');
    const light = customTheme('custom_1700000000001_light', '#f0f0f0', '#111111');
    await boot(page, base, { 'hw.mp_custom_themes_v1': [dark, light], 'hw.mp_active_theme_v1': dark.id });
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
    expect(await look(page)).toMatchObject({ active: dark.id, bg: '#101820' });

    expect(await toggle(page, dark.id)).toMatchObject({ dataTheme: 'light', bg: '#f6f7fb', stored: 'soft-light', active: 'soft-light' });

    // Pick the custom light theme through the page's own function (the tiles are in Settings), then toggle.
    await page.evaluate((id) => selectTheme(id), light.id);
    expect(await look(page)).toMatchObject({ active: light.id, bg: '#f0f0f0', stored: light.id });
    expect(await toggle(page, light.id)).toMatchObject({ dataTheme: 'dark', bg: '#0b1220', stored: 'midnight', active: 'midnight' });
    expect(errors).toEqual([]);
  });
});
