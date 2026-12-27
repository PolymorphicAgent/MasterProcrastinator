// The theme engine at `/` (v1.3.3, brief item 23, T1 to T10): the ten presets from their stored ids, a tile pick, B12's 🌗, an unknown or
// invalid active id, a classic user's custom themes, classic side by side, a read-only store, a malformed `mp.settings`, id collisions and the
// hostile themes of tests/fixtures/v1-hostile-themes.json. Real-mode tests (real storage is the point; the preview's own are themes-preview.spec.js),
// each after ready, every one with `guard()` and no allowance.
//
// A seen-only profile (the two seen keys of `seenLocal`) is an empty profile for the first load (`isEmptyProfile`), so it takes no `pre2` and the
// store is ready in every engine, WebKit included: T2 and T3 run there. The others run in Chromium's projects only (no @smoke tag).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   T1   one preset's `onPrimary` swapped in presets.js (the button's computed color is not the contrast rule's)
//   T2   the pick applied without `tx.setActiveTheme` (the reload shows Midnight)
//   T3   no `refresh()` after a saved pick (the page's theme stays `source: 'page'`: toggleTarget reads storage at the click, so the toggle itself
//        still works; the source is what shows the missing re-read)
//   T4   `attach` writing `'midnight'` back on a fallback (the active key changes; the spy sees the write)
//   T5   no removal of `ENGINE_PROPS` before `applyTheme` sets the next theme (th2's shadow stays after th1 is picked)
//   T6   `refresh()` calling `pick` (a write-back: the new app's page writes the theme keys when classic picks)
//   T7   a refusal mapped to `'saved'` in `failedResult`'s caller (no toast)
//   T8   a `malformed` settings result reported as `failed` (a toast shows)
//   T9   the last duplicate custom id winning in `customThemesOf`
//   T10  `vars` not validated in `customThemesOf` (a hostile value reaches `<html>`)

import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, openClassic, spyLog, waitForLoaded } from '../classic/store-support.js';
import { PRESETS } from '../../../src/theme/presets.js';
import { THEME_NOT_SAVED } from '../../../src/theme/engine.js';
import { PRESET_THEME_IDS, THEME_VARS } from '../../../src/core/themeschema.js';
import { noWebGL, seedFixtureLocal, seedKeys, themeState, waitBooted } from './support.js';

// v1.3.4: no WebGL in this spec (tests/unit/app-webgl.test.js): the particle field is not its subject, a fake clock would step a running
// field once per frame, and every test here then also shows that a page without WebGL logs and throws nothing (guard()).
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const ACTIVE = 'hw.mp_active_theme_v1';
const THEMES = 'hw.mp_custom_themes_v1';
const SETTINGS = 'mp.settings';
const THEME_KEYS = [ACTIVE, THEMES, SETTINGS];
const SEEN_KEYS = ['mp.welcomed', 'mp.lastSeenVersion'];
const HOSTILE = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-hostile-themes.json', import.meta.url), 'utf8'));

const LIGHT_PRESETS = new Set(['soft-light', 'arctic-frost']);
const DANGER_PRESETS = new Set(['solar-warm', 'high-contrast']);

// ----- helpers -----

async function openReal(page) {
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

/** `#rrggbb` or `#rgb` as 'rgb(r, g, b)', as the browser serializes a computed color. */
function rgbText(hex) {
  let d = hex.replace('#', '');
  if (d.length === 3) d = [...d].map((c) => c + c).join('');
  const n = [0, 2, 4].map((i) => parseInt(d.slice(i, i + 2), 16));
  return `rgb(${n[0]}, ${n[1]}, ${n[2]})`;
}

/** WCAG contrast of white on `hex`, the spec's own calculation (F3's `onCol`): white when it reaches 4.5:1, else black. */
function buttonTextOn(hex) {
  const d = hex.replace('#', '');
  const lin = (i) => {
    const x = parseInt(d.slice(i, i + 2), 16) / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(0) + 0.7152 * lin(2) + 0.0722 * lin(4);
  return 1.05 / (lum + 0.05) >= 4.5 ? '#ffffff' : '#000000';
}

const stored = (page, keys = THEME_KEYS) => readLocal(page, keys);
const settingsOf = async (page) => {
  const raw = (await stored(page, [SETTINGS]))[SETTINGS];
  return raw === undefined ? null : JSON.parse(raw);
};

const openSettingsDialog = async (page) => {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
};

/** Open Settings on Appearance. */
async function openAppearance(page) {
  const dialog = await openSettingsDialog(page);
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  await expect(dialog.locator('.theme-tile').first()).toBeVisible();
  return dialog;
}

const tileOf = (page, id) => page.locator(`.theme-tile[data-theme-id="${id}"]`);

/** Pick a theme by its tile (Settings > Appearance), then close the dialog with Esc. */
async function pickTile(page, id) {
  const dialog = await openAppearance(page);
  await tileOf(page, id).click();
  await expect(tileOf(page, id)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
}

/** Wait until the store has no save in flight and the settled pick's `.then` (its toast) has run: one macrotask after `idle()`. */
const settled = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  const b = await boot;
  await b.store.idle();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
});

const toggleButton = (page) => page.getByRole('button', { name: 'Toggle light or dark theme', exact: true });

/** Wait until storage holds `active` and `settings` (an object, compared whole). */
async function untilStored(page, active, settings, label) {
  await expect.poll(async () => ({ active: (await stored(page, [ACTIVE]))[ACTIVE] ?? null, settings: await settingsOf(page) }), label)
    .toEqual({ active, settings });
  // the engine re-reads storage once the pick has settled: the page's theme is now the stored one, no longer only this page's
  await expect.poll(async () => (await themeState(page)).source, `${label}: the page shows what storage holds`).toBe('stored');
  // a count, not `toHaveCount(0)` (which retries until the toast has timed out): a stored pick says nothing
  expect(await page.locator('.toast').count(), `${label}: no toast`).toBe(0);
}

// ----- T1 -----

for (const id of PRESET_THEME_IDS) {
  test(`T1. ${id} applies from its stored id`, async ({ page }) => {
    const preset = PRESETS.find((p) => p.id === id);
    await seedKeys(page, { [ACTIVE]: id });
    await openReal(page);
    const t = await themeState(page);
    expect(t.id).toBe(id);
    expect(t.source).toBe('stored');
    for (const name of THEME_VARS) expect(t.props[name], `${id} ${name}`).toBe(preset.vars[name]);
    const mode = LIGHT_PRESETS.has(id) ? 'light' : 'dark';
    expect(t.mode).toBe(mode);
    expect(t.meta).toBe(mode === 'light' ? 'only light' : 'dark');
    // the button text follows the contrast rule, computed here from the preset's own --primary and --primary-500
    expect(t.props['--on-primary'], `${id} --on-primary`).toBe(buttonTextOn(preset.vars['--primary']));
    expect(t.props['--on-primary-500'], `${id} --on-primary-500`).toBe(buttonTextOn(preset.vars['--primary-500']));
    expect(t.props['--danger'], `${id} --danger`).toBe(DANGER_PRESETS.has(id) ? '#fca5a5' : null);
    expect(t.props['--card-shadow']).toBeNull();
    const painted = await page.evaluate(() => ({
      button: getComputedStyle(document.querySelector('#new-button')).color,
      body: getComputedStyle(document.body).backgroundColor,
    }));
    expect(painted.button, `${id}: the New button's text`).toBe(rgbText(buttonTextOn(preset.vars['--primary'])));
    expect(painted.body, `${id}: the page background`).toBe(rgbText(preset.vars['--bg']));
  });
}

// ----- T2 -----

test('T2. a tile pick shows at once, is stored, and a reload shows it @smoke', async ({ page }) => {
  await seedKeys(page, {});
  await openReal(page);
  expect((await themeState(page)).id).toBe('midnight');
  await openAppearance(page);
  await tileOf(page, 'solar-warm').click();
  // at once: the page, the tile and the mode's other values
  await expect(page.locator('html')).toHaveCSS('--bg', PRESETS.find((p) => p.id === 'solar-warm').vars['--bg']);
  await expect(tileOf(page, 'solar-warm')).toHaveAttribute('aria-pressed', 'true');
  await expect(tileOf(page, 'midnight')).toHaveAttribute('aria-pressed', 'false');
  await untilStored(page, 'solar-warm', { lastDarkTheme: 'solar-warm' }, 'the pick is stored');
  expect(await page.locator('.toast').count(), 'a stored pick says nothing').toBe(0);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  const t = await themeState(page);
  expect(t.id).toBe('solar-warm');
  expect(t.source).toBe('stored');
  await openAppearance(page);
  await expect(tileOf(page, 'solar-warm')).toHaveAttribute('aria-pressed', 'true');
});

// ----- T3 -----

test('T3. 🌗 follows B12: it remembers the last light and the last dark theme @smoke', async ({ page }) => {
  await seedKeys(page, {});
  await openReal(page);
  const toggle = toggleButton(page);
  const idNow = async () => (await themeState(page)).id;

  // Midnight, 🌗 Soft Light, 🌗 Midnight
  await toggle.click();
  await untilStored(page, 'soft-light', { lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' }, '🌗 to Soft Light');
  expect(await idNow()).toBe('soft-light');
  await toggle.click();
  await untilStored(page, 'midnight', { lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' }, '🌗 back to Midnight');
  expect(await idNow()).toBe('midnight');

  // pick Arctic Frost (a light theme), 🌗 Midnight, 🌗 Arctic Frost
  await pickTile(page, 'arctic-frost');
  await untilStored(page, 'arctic-frost', { lastLightTheme: 'arctic-frost', lastDarkTheme: 'midnight' }, 'pick Arctic Frost');
  expect(await idNow()).toBe('arctic-frost');
  await toggle.click();
  await untilStored(page, 'midnight', { lastLightTheme: 'arctic-frost', lastDarkTheme: 'midnight' }, '🌗 from Arctic Frost to Midnight');
  expect(await idNow()).toBe('midnight');
  await toggle.click();
  await untilStored(page, 'arctic-frost', { lastLightTheme: 'arctic-frost', lastDarkTheme: 'midnight' }, '🌗 back to Arctic Frost');
  expect(await idNow()).toBe('arctic-frost');

  // pick Cyberpunk (dark), 🌗 Arctic Frost, 🌗 Cyberpunk
  await pickTile(page, 'cyberpunk');
  await untilStored(page, 'cyberpunk', { lastLightTheme: 'arctic-frost', lastDarkTheme: 'cyberpunk' }, 'pick Cyberpunk');
  await toggle.click();
  await untilStored(page, 'arctic-frost', { lastLightTheme: 'arctic-frost', lastDarkTheme: 'cyberpunk' }, '🌗 from Cyberpunk to Arctic Frost');
  expect(await idNow()).toBe('arctic-frost');
  await toggle.click();
  await untilStored(page, 'cyberpunk', { lastLightTheme: 'arctic-frost', lastDarkTheme: 'cyberpunk' }, '🌗 back to Cyberpunk');
  expect(await idNow()).toBe('cyberpunk');
  expect(await page.locator('.toast').count(), 'every step was stored: no toast').toBe(0); // a count now: toHaveCount(0) would wait the toast out

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect(await idNow()).toBe('cyberpunk');
});

test('T3b. a remembered custom theme of the wrong mode is ignored: Soft Light (v2-themes)', async ({ page }) => {
  // v2-themes: the active theme is th2 (dark) and `lastLightTheme` names th1, which is dark too (its --bg is #0a1a2a)
  await seedFixtureLocal(page, 'v2-themes');
  await openReal(page);
  const t = await themeState(page);
  expect(t.id).toBe('custom_1797152400001_th2');
  expect(t.mode).toBe('dark');
  await toggleButton(page).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect((await themeState(page)).id).toBe('soft-light');
  await expect.poll(async () => (await stored(page, [ACTIVE]))[ACTIVE]).toBe('soft-light');
});

// ----- T4 -----

const FALLBACK_IDS = [
  ['an empty id', '', {}],
  ['an unknown id', 'nope', {}],
  ['a 201-character id', 'x'.repeat(201), {}],
  ['constructor', 'constructor', {}],
  ['__proto__', '__proto__', {}],
  ['a custom id whose entry is null', 'custom_gone', { [THEMES]: [null] }],
  ['a custom id over an unreadable themes key', 'custom_gone', { [THEMES]: '{' }],
];

for (const [label, id, extra] of FALLBACK_IDS) {
  test(`T4. ${label}: Midnight shows, its tile is pressed and the load writes no theme key`, async ({ page }) => {
    await page.addInitScript(STORAGE_SPY);
    await seedKeys(page, { [ACTIVE]: id, ...extra });
    const before = await stored(page);
    await openReal(page);
    const t = await themeState(page);
    expect(t.id).toBe('midnight');
    expect(t.source).toBe(id === '' ? 'default' : 'fallback');
    expect(t.mode).toBe('dark');
    await openAppearance(page);
    await expect(tileOf(page, 'midnight')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.theme-tile[aria-pressed="true"]')).toHaveCount(1);
    const writes = (await spyLog(page)).filter((w) => THEME_KEYS.includes(w.key));
    expect(writes, 'no write of a theme key during the load').toEqual([]);
    expect(await stored(page), 'the theme keys are as seeded').toEqual(before);
  });
}

// ----- T5 -----

const FIXTURE_V2_THEMES = JSON.parse(fs.readFileSync(new URL('../../fixtures/v2-themes.json', import.meta.url), 'utf8')).local;
const [TH1, TH2, TH3] = FIXTURE_V2_THEMES[THEMES];

test('T5. a classic user\'s custom themes apply value for value, only the known names reach <html>, and a pick replaces every managed property', async ({ page }) => {
  await seedFixtureLocal(page, 'v2-themes');
  await openReal(page);
  const unknownNames = () => page.evaluate(async () => {
    const { ENGINE_PROPS } = await import('/src/theme/engine.js');
    const root = document.documentElement;
    const names = [];
    for (let i = 0; i < root.style.length; i++) names.push(root.style[i]);
    return names.filter((n) => !ENGINE_PROPS.includes(n));
  });

  // th2 (active): its five vars, its shadow, the mode's tokens for the rest
  let t = await themeState(page);
  expect(t.id).toBe(TH2.id);
  for (const [name, value] of Object.entries(TH2.vars)) expect(t.props[name], name).toBe(value);
  for (const name of ['--surface-2', '--link', '--muted', '--primary-500', '--ring', '--border', '--on-primary-500', '--danger']) {
    expect(t.props[name], `${name} is the mode's token`).toBeNull();
  }
  expect(t.props['--card-shadow']).toBe(TH2.shadow);
  expect(t.props['--on-primary']).toBe(buttonTextOn(TH2.vars['--primary']));
  const midnight = PRESETS.find((p) => p.id === 'midnight');
  const computed = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--surface-2').trim());
  expect(computed.toLowerCase(), "the mode's own --surface-2").toBe(midnight.vars['--surface-2']);
  expect(await unknownNames(), 'no unknown name on <html>').toEqual([]);

  // th3 carries --future-var and --another-future: neither reaches the page
  await pickTile(page, TH3.id);
  t = await themeState(page);
  expect(t.id).toBe(TH3.id);
  expect(t.props['--card-shadow'], "th3 has no shadow: th2's is gone").toBeNull();
  expect(await unknownNames()).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--future-var'))).toBe('');

  // th1: every managed property is th1's, th2's shadow and th3's leftovers are gone
  await pickTile(page, TH1.id);
  t = await themeState(page);
  expect(t.id).toBe(TH1.id);
  for (const name of THEME_VARS) expect(t.props[name], name).toBe(TH1.vars[name]);
  expect(t.props['--card-shadow']).toBeNull();
  expect(t.props['--danger']).toBeNull();
  await pickTile(page, TH2.id);
  expect((await themeState(page)).props['--card-shadow'], 'th2 again: its shadow is back').toBe(TH2.shadow);
});

// ----- T6 -----

test('T6. classic side by side: each app adopts the other\'s pick and neither writes it back', async ({ page, context }) => {
  await seedFixtureLocal(page, 'v2-themes', { local: { [ACTIVE]: 'midnight' } });
  await page.addInitScript(STORAGE_SPY);
  await openReal(page);
  const classic = await openClassic(context);
  await classic.addInitScript(STORAGE_SPY);
  await classic.reload();
  await waitForLoaded(classic);
  expect(await classic.evaluate(() => state.themeSystem.activeThemeId)).toBe('midnight');

  // a preset picked in classic shows in the new app, which writes nothing
  await classic.evaluate(() => selectTheme('cyberpunk'));
  await expect.poll(async () => (await themeState(page)).id, 'the new app adopts classic\'s pick').toBe('cyberpunk');
  expect(await stored(page, [ACTIVE])).toEqual({ [ACTIVE]: 'cyberpunk' });
  expect((await spyLog(page)).filter((w) => THEME_KEYS.includes(w.key)), 'the new app wrote no theme key').toEqual([]);
  await expect(page.locator('html')).toHaveCSS('--bg', PRESETS.find((p) => p.id === 'cyberpunk').vars['--bg']);

  // a pick in the new app shows in classic, which writes no theme key
  const classicWritesBefore = (await spyLog(classic)).length;
  await pickTile(page, 'ocean-depths');
  await expect.poll(() => classic.evaluate(() => state.themeSystem.activeThemeId), 'classic adopts the new app\'s pick').toBe('ocean-depths');
  expect((await stored(page, [ACTIVE]))[ACTIVE]).toBe('ocean-depths');
  const classicWrites = (await spyLog(classic)).slice(classicWritesBefore).filter((w) => THEME_KEYS.includes(w.key));
  expect(classicWrites, 'classic wrote no theme key after the new app\'s pick').toEqual([]);

  // and a custom theme picked in classic (the stored custom id) shows in the new app
  await classic.evaluate((id) => selectTheme(id), TH3.id);
  await expect.poll(async () => (await themeState(page)).id).toBe(TH3.id);
});

// ----- T7 -----

test('T7. a read-only store: 🌗 and a tile change the page, say it was not saved, and write no theme or seen key', async ({ page }) => {
  await seedKeys(page, { 'hw.schema': '3' });
  const before = await stored(page, [...THEME_KEYS, ...SEEN_KEYS]);
  await openReal(page);
  await expect(page.locator('#app-status')).toContainText('Read-only');

  await toggleButton(page).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.toast .toast-text')).toHaveText(THEME_NOT_SAVED); // Changes on purpose in v1.9.0: Report this

  await openAppearance(page);
  await tileOf(page, 'solar-warm').click();
  await expect(page.locator('html')).toHaveCSS('--bg', PRESETS.find((p) => p.id === 'solar-warm').vars['--bg']);
  await expect(page.locator('dialog .toast .toast-text')).toHaveText(THEME_NOT_SAVED); // Changes on purpose in v1.9.0: Report this
  await expect(tileOf(page, 'solar-warm')).toHaveAttribute('aria-pressed', 'true');

  expect(await stored(page, [...THEME_KEYS, ...SEEN_KEYS])).toEqual(before);
});

// ----- T8 -----

test('T8. an unreadable mp.settings: a pick saves the active key, leaves the settings as they are and says nothing; 🌗 goes to Soft Light', async ({ page }) => {
  await seedKeys(page, { [SETTINGS]: '{' });
  await openReal(page);
  await pickTile(page, 'solar-warm');
  await expect.poll(async () => (await stored(page, [ACTIVE]))[ACTIVE], 'the active key is saved').toBe('solar-warm');
  await settled(page);
  expect((await stored(page, [SETTINGS]))[SETTINGS]).toBe('{');
  expect(await page.locator('.toast').count(), 'no toast: the theme is saved').toBe(0);

  await toggleButton(page).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect((await themeState(page)).id).toBe('soft-light');
  await expect.poll(async () => (await stored(page, [ACTIVE]))[ACTIVE]).toBe('soft-light');
  await settled(page);
  expect((await stored(page, [SETTINGS]))[SETTINGS]).toBe('{');
  expect(await page.locator('.toast').count(), 'no toast').toBe(0);
});

// ----- T9 -----

test('T9. id collisions: a custom theme with a preset id is not listed, a repeated custom id lists once (the first entry)', async ({ page }) => {
  const idEdges = HOSTILE.idEdges;
  await seedKeys(page, { [ACTIVE]: 'midnight', [THEMES]: idEdges });
  await openReal(page);
  // 'midnight' applies the preset's values, not the impostor's (#ffffff)
  const t = await themeState(page);
  expect(t.id).toBe('midnight');
  expect(t.props['--bg']).toBe(PRESETS.find((p) => p.id === 'midnight').vars['--bg']);

  await openAppearance(page);
  const ids = await page.locator('.theme-tile').evaluateAll((els) => els.map((e) => e.getAttribute('data-theme-id')));
  expect(ids).toEqual([...PRESET_THEME_IDS, 'custom_dup', 'quote"and\'space <b>', 'custom_preset_flag']);
  const names = await page.locator('.theme-tile b').allTextContents();
  expect(names[0], 'one Midnight tile: the preset').toBe('Midnight');
  expect(names.filter((n) => n === 'Midnight')).toHaveLength(1);
  expect(names[PRESET_THEME_IDS.length]).toBe('Duplicate id, first');
  expect(names).not.toContain('Duplicate id, second');
  expect(names).not.toContain('Impostor of a preset id');

  // picking the duplicated id applies the first entry's values
  await tileOf(page, 'custom_dup').click();
  await expect(page.locator('html')).toHaveCSS('--bg', '#112233');
});

// ----- T10 -----

const HOSTILE_GROUPS = Object.keys(HOSTILE).filter((k) => k !== '_note');
const COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\([0-9., %]+\)|hsla?\([0-9., %deg]+\))$/i;

/** The seeds of a group: the themes key's raw value and the custom id to make active. The crashers are four seeds, the others one. */
function seedsOf(group) {
  const value = HOSTILE[group];
  if (group === 'crashers') {
    return [
      { themes: value.noVars, active: 'custom_no_vars' },
      { themes: value.nullEntry, active: 'custom_before_null' },
      { themes: value.notAnArray, active: 'custom_object_not_array' },
      { themes: value.corruptJson, active: 'custom_cut' },
    ];
  }
  const first = value.find((e) => e !== null && typeof e === 'object' && typeof e.id === 'string');
  return [{ themes: value, active: first.id }];
}

for (const group of HOSTILE_GROUPS) {
  test(`T10. hostile themes, ${group}: nothing runs, names are text and no invalid value reaches <html>`, async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    for (const { themes, active } of seedsOf(group)) {
      await seedKeys(page, { [ACTIVE]: active, [THEMES]: themes });
      await openReal(page);
      const label = `${group} (${active})`;
      expect(await page.evaluate(() => window.__themeXss), `${label}: no script ran`).toBeUndefined();
      const html = await page.evaluate(async () => {
        const { ENGINE_PROPS } = await import('/src/theme/engine.js');
        const root = document.documentElement;
        const props = {};
        for (let i = 0; i < root.style.length; i++) props[root.style[i]] = root.style.getPropertyValue(root.style[i]);
        return { props, managed: ENGINE_PROPS };
      });
      for (const [name, value] of Object.entries(html.props)) {
        expect(html.managed, `${label}: ${name} is a managed property`).toContain(name);
        if (name === '--card-shadow') expect(value, `${label}: ${name}`).toMatch(/^[-0-9a-z .,()%#]+$/i);
        else expect(value, `${label}: ${name}`).toMatch(COLOR_RE);
      }

      const dialog = await openAppearance(page);
      // every tile is text and swatches: no element a name made, no markup in a name
      const tags = await dialog.locator('.presets *').evaluateAll((els) => [...new Set(els.map((e) => e.tagName.toLowerCase()))].sort());
      expect(tags, `${label}: only the tiles' own elements`).toEqual(['b', 'button', 'i', 'small', 'span'].filter((t) => tags.includes(t)));
      expect(await dialog.locator('.presets img, .presets svg, .presets script, .presets style').count()).toBe(0);
      const rendered = await dialog.locator('.theme-tile b').allTextContents();
      if (group === 'markup') {
        expect(rendered).toContain(HOSTILE.markup[0].name);
        expect(rendered).toContain(HOSTILE.markup[1].name);
      }
      if (group === 'nameEdges') {
        // an empty and a non-string name show the fallback; a name with direction marks and a NUL shows as the text it is
        expect(rendered.slice(PRESET_THEME_IDS.length)).toEqual(['Untitled theme', 'Untitled theme', HOSTILE.nameEdges[2].name]);
      }
      expect(await page.evaluate(() => window.__themeXss), `${label}: no script ran after the dialog`).toBeUndefined();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    }
    expect(pageErrors, `${group}: no page error`).toEqual([]);
  });
}
