// Theme presets in classic, as they behave today: the ten built-in themes, how a pick is applied (inline CSS variables on
// <html>, data-theme, the particle colours), what is stored, and what survives a reload.
//
// Project choice:
//  - desktop, tablet, mobile: everything.
//  - @forcedark: only the light presets. Chromium's Force Dark changes how pixels are painted, not the inline variables or
//    data-theme that classic writes, so this pins that classic's own theme bookkeeping is the same under Force Dark.
//    How the page *looks* under Force Dark is v1.3.2 / v1.6.1's job (U6), not a v1.1.0 characterization.
//  - @nowebgl: the first-load default, one dark and one light preset, and the reload test. Theme code runs in a separate
//    script from the particles and doesn't need WebGL, so it must keep working without it. The particle assertions
//    (PARTICLE_COLORS, material.opacity) are skipped there: without WebGL particles.js dies at its first line (B5) and
//    those globals don't exist. The B5 errors are declared below, as smoke.spec.js does; the bugs1 part owns B5's test.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

guard({
  allow: (info) =>
    info.project.name === 'nowebgl'
      ? [
          { match: /setSize/, reason: 'B5: particles.js throws at top level when renderer is null (no WebGL)' },
          { match: /PARTICLE_COLORS is not defined/, reason: 'B5: the particle globals are never defined, then start-up code reads them' },
          {
            match: /THREE\.WebGLRenderer: (A WebGL context could not be created|Error creating WebGL context)/,
            reason: 'three.js logs this itself when WebGL is off, which is what this project does on purpose',
          },
        ]
      : [],
});

const RETURNING_USER = { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 } };

/** The ten presets, in tile order. Hard-coded on purpose: this is what classic ships today. */
const PRESETS = [
  { id: 'midnight', name: 'Midnight', light: false, bg: '#0b1220', text: '#e6eef8', primary: '#6d28d9', accent: '#6ee7b7', particles: { h: 220, s: 0.9, l: 0.1, opacity: 0.22 } },
  { id: 'soft-light', name: 'Soft Light', light: true, bg: '#f6f7fb', text: '#1a1a2e', primary: '#6d28d9', accent: '#10b981', particles: { h: 250, s: 1.0, l: 0.6, opacity: 0.55 } },
  { id: 'solar-warm', name: 'Solar Warm', light: false, bg: '#0f1720', text: '#f8efe8', primary: '#f59e0b', accent: '#f97316', particles: { h: 35, s: 0.95, l: 0.15, opacity: 0.28 } },
  { id: 'ocean-depths', name: 'Ocean Depths', light: false, bg: '#0a1628', text: '#e0f2fe', primary: '#0284c7', accent: '#22d3ee', particles: { h: 195, s: 0.85, l: 0.12, opacity: 0.25 } },
  { id: 'forest-night', name: 'Forest Night', light: false, bg: '#0d1512', text: '#d4e8d0', primary: '#16a34a', accent: '#a3e635', particles: { h: 140, s: 0.7, l: 0.12, opacity: 0.22 } },
  { id: 'rose-garden', name: 'Rose Garden', light: false, bg: '#1a0f14', text: '#fce7f3', primary: '#db2777', accent: '#f472b6', particles: { h: 330, s: 0.8, l: 0.15, opacity: 0.25 } },
  { id: 'cyberpunk', name: 'Cyberpunk', light: false, bg: '#0a0a0f', text: '#f0f0ff', primary: '#ff00ff', accent: '#00ffff', particles: { h: 290, s: 1.0, l: 0.2, opacity: 0.35 } },
  { id: 'coffee-house', name: 'Coffee House', light: false, bg: '#1c1410', text: '#f5e6d3', primary: '#8b5a2b', accent: '#c9a66b', particles: { h: 30, s: 0.5, l: 0.12, opacity: 0.2 } },
  { id: 'arctic-frost', name: 'Arctic Frost', light: true, bg: '#f0f9ff', text: '#0c4a6e', primary: '#0369a1', accent: '#06b6d4', particles: { h: 200, s: 0.6, l: 0.7, opacity: 0.5 } },
  { id: 'high-contrast', name: 'High Contrast', light: false, bg: '#000000', text: '#ffffff', primary: '#00ff00', accent: '#00ffff', particles: { h: 120, s: 1.0, l: 0.3, opacity: 0.4 } },
];
const byId = (id) => PRESETS.find((p) => p.id === id);

/** Seed storage, load classic, and wait until its start-up (loadLocal) is done. */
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
  await page.waitForFunction(() => localStorage.getItem('hw.tasks') !== null); // loadLocal ends with saveLocal()
}

async function openSettings(page) {
  await press(page, '#settingsBtn');
  await expect(page.locator('#settingsModal')).toBeVisible();
}

const tile = (page, id) => page.locator(`.theme-tile[data-theme-id="${id}"]`);

/** What the page shows for the theme: inline variables on <html>, data-theme, the body's painted background. */
function readTheme(page) {
  return page.evaluate(() => {
    const s = document.documentElement.style;
    const vars = {};
    for (let i = 0; i < s.length; i++) vars[s[i]] = s.getPropertyValue(s[i]).trim();
    return {
      vars,
      dataTheme: document.documentElement.getAttribute('data-theme'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      stateTheme: state.theme,
      activeId: state.themeSystem.activeThemeId,
      stored: localStorage.getItem('hw.mp_active_theme_v1'),
      activeTiles: [...document.querySelectorAll('.theme-tile.active')].map((t) => t.dataset.themeId),
    };
  });
}

function hexToRgbString(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
}

const noWebgl = (testInfo) => testInfo.project.name === 'nowebgl';

test('with nothing stored, classic starts on Midnight and does not write the theme key', { tag: ['@forcedark', '@nowebgl'] }, async ({ page }) => {
  await boot(page);
  const t = await readTheme(page);
  const m = byId('midnight');
  expect(t.vars).toMatchObject({ '--bg': m.bg, '--text': m.text, '--primary': m.primary, '--accent': m.accent });
  expect(t.dataTheme).toBe('dark');
  expect(t.stateTheme).toBe('dark');
  expect(t.bodyBg).toBe(hexToRgbString(m.bg));
  expect(t.activeId).toBe('midnight');
  expect(t.stored).toBeNull(); // only picking a tile writes hw.mp_active_theme_v1
  expect(t.activeTiles).toEqual(['midnight']);
});

test('the settings dialog lists the ten presets in order, with names and descriptions, none of them custom', async ({ page }) => {
  await boot(page);
  await openSettings(page);
  const tiles = page.locator('#theme-presets .theme-tile');
  await expect(tiles).toHaveCount(10);
  await expect(page.locator('#theme-presets .theme-tile-name')).toHaveText(PRESETS.map((p) => p.name));
  await expect(tiles.first()).toHaveAttribute('title', 'The default dark theme');
  await expect(tile(page, 'high-contrast')).toHaveAttribute('title', 'Maximum readability');
  await expect(page.locator('.theme-custom-badge')).toHaveCount(0);
  await expect(page.locator('.theme-tile-delete')).toHaveCount(0); // presets cannot be deleted
  await expect(tile(page, 'midnight')).toHaveClass(/\bactive\b/);
  // each tile previews the theme's background
  for (const p of PRESETS) {
    const bg = await tile(page, p.id).locator('.theme-tile-preview').evaluate((el) => el.style.background);
    expect(bg).toBe(hexToRgbString(p.bg));
  }
});

for (const p of PRESETS) {
  const tags = [];
  if (p.light) tags.push('@forcedark');
  if (['soft-light', 'cyberpunk'].includes(p.id)) tags.push('@nowebgl');
  test(`picking ${p.name} applies its variables, data-theme and particle colours and stores the id`, { tag: tags }, async ({ page }, testInfo) => {
    await boot(page);
    await openSettings(page);
    await press(page, tile(page, p.id));

    const t = await readTheme(page);
    expect(t.vars).toMatchObject({ '--bg': p.bg, '--text': p.text, '--primary': p.primary, '--accent': p.accent });
    expect(Object.keys(t.vars)).toEqual(expect.arrayContaining(['--surface', '--surface-2', '--link', '--muted', '--primary-500', '--ring', '--border']));
    expect(t.dataTheme).toBe(p.light ? 'light' : 'dark'); // decided by the luminance of --bg
    expect(t.stateTheme).toBe(p.light ? 'light' : 'dark');
    expect(t.bodyBg).toBe(hexToRgbString(p.bg));
    expect(t.stored).toBe(p.id);
    expect(t.activeId).toBe(p.id);
    expect(t.activeTiles).toEqual([p.id]);
    await expect(tile(page, p.id)).toHaveClass(/\bactive\b/);
    await expect(page.locator('#settingsModal')).toBeVisible(); // a tile is not a submit button: the dialog stays open

    if (!noWebgl(testInfo)) {
      const key = p.light ? 'light' : 'dark';
      const particles = await page.evaluate((k) => ({ colors: PARTICLE_COLORS[k], opacity: material.opacity }), key);
      expect(particles.colors).toEqual(p.particles);
      expect(particles.opacity).toBe(p.particles.opacity);
    }
  });
}

test('a picked preset survives a reload: variables, active tile and stored id', { tag: '@nowebgl' }, async ({ page }, testInfo) => {
  await boot(page);
  await openSettings(page);
  await press(page, tile(page, 'rose-garden'));
  await page.reload();
  await page.waitForFunction(() => localStorage.getItem('hw.tasks') !== null);

  const p = byId('rose-garden');
  const t = await readTheme(page);
  expect(t.vars).toMatchObject({ '--bg': p.bg, '--primary': p.primary });
  expect(t.dataTheme).toBe('dark');
  expect(t.stored).toBe('rose-garden');
  expect(t.activeTiles).toEqual(['rose-garden']);
  if (!noWebgl(testInfo)) {
    // A preset's particle settings only recolour a material that already exists, and on load that is a race in classic:
    // initThemeSystem runs on DOMContentLoaded, while initApp creates the material after an async loadLocal. Usually the
    // theme comes first, so the material starts from classic's built-in dark entry (opacity 0.22, not Rose Garden's 0.25).
    // When loadLocal finishes first (seen under load), the preset recolours the new material (0.25). Both are classic's
    // behaviour today, so the test accepts either and pins that nothing else is possible. (An earlier version pinned 0.22
    // alone and failed once in a full run.)
    await page.waitForFunction(() => typeof material !== 'undefined' && !!material); // created at the end of start-up
    const opacity = await page.evaluate(() => material.opacity);
    expect([0.22, 0.25]).toContain(opacity);
  }
});

test('switching presets applies the last one in full', async ({ page }) => {
  await boot(page);
  await openSettings(page);
  await press(page, tile(page, 'cyberpunk'));
  await press(page, tile(page, 'arctic-frost'));
  await press(page, tile(page, 'solar-warm'));
  const t = await readTheme(page);
  const p = byId('solar-warm');
  expect(t.vars).toMatchObject({ '--bg': p.bg, '--primary': p.primary, '--accent': p.accent, '--link': '#fbbf24', '--border': '#374151' });
  expect(t.dataTheme).toBe('dark');
  expect(t.stored).toBe('solar-warm');
  expect(t.activeTiles).toEqual(['solar-warm']);
});

test('a stored theme id that matches no theme shows Midnight, with no tile marked active', async ({ page }) => {
  // getThemeById falls back to the first preset, but state keeps the unknown id, so renderThemeTiles marks nothing.
  await boot(page, { 'hw.mp_active_theme_v1': 'does-not-exist' });
  const t = await readTheme(page);
  const m = byId('midnight');
  expect(t.vars).toMatchObject({ '--bg': m.bg, '--primary': m.primary });
  expect(t.dataTheme).toBe('dark');
  expect(t.activeId).toBe('does-not-exist');
  expect(t.stored).toBe('does-not-exist'); // untouched
  expect(t.activeTiles).toEqual([]);
});

test('a stored id of a light preset is applied on load', { tag: '@forcedark' }, async ({ page }) => {
  await boot(page, { 'hw.mp_active_theme_v1': 'arctic-frost' });
  const t = await readTheme(page);
  expect(t.vars).toMatchObject({ '--bg': '#f0f9ff', '--text': '#0c4a6e' });
  expect(t.dataTheme).toBe('light');
  expect(t.bodyBg).toBe(hexToRgbString('#f0f9ff'));
  expect(t.activeTiles).toEqual(['arctic-frost']);
});
