// Custom themes in classic, as they behave today, including hostile and odd stored values from
// tests/fixtures/v1-hostile-themes.json.
//
// Custom themes can only reach classic through localStorage ('hw.mp_custom_themes_v1'): the editor, the "Save as Custom
// Theme" and the theme import/export buttons live in a <form> that the HTML parser drops (B1), so none of them work. This
// spec seeds themes and exercises what does work: tiles, picking, deleting, reload. The dead editor is B1 (bugs1 part's
// test.fail()); nothing here clicks it or asserts that it is dead.
//
// Project choice:
//  - desktop, tablet, mobile: everything.
//  - @nowebgl: the markup-in-names test and the basic pick/delete tests. They only touch the DOM and localStorage, which is
//    what must keep working without WebGL.
//  - not @forcedark: Force Dark changes painting only, and everything here is DOM, CSS-variable and storage bookkeeping
//    (look-themes.spec covers the light/dark bookkeeping under Force Dark).

import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { characterize } from '../../helpers/characterize.js';
import { knownUser } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';

const HOSTILE = JSON.parse(fs.readFileSync(new URL('../../fixtures/v1-hostile-themes.json', import.meta.url), 'utf8'));

const NO_VARS_ERROR = {
  match: "Cannot read properties of undefined (reading '--bg')",
  reason: 'pinned odd behaviour (not a numbered bug): a stored custom theme without vars throws in the theme start-up code',
};

const JAVASCRIPT_URL_ERROR = {
  match: /net::ERR_UNKNOWN_URL_SCHEME|Loading the image 'javascript:window.__themeXss=5' violates the following Content Security Policy directive: "img-src |CSP violation: img-src blocked javascript /,
  kind: ['console.error', 'csp violation'],
  reason:
    'the fixture puts url("javascript:...") in --bg, which a background shorthand loads as an image. Without a CSP the browser refuses the scheme and logs ' +
    'net::ERR_UNKNOWN_URL_SCHEME; under the CSP (v1.1.1) img-src refuses it first, which is the policy doing its job, and logs the violation instead. ' +
    'Pinned: classic hands theme values to the CSS engine unchecked',
};

guard({
  allow: (info) => [
    ...(info.title.startsWith('values that are not colours') ? [JAVASCRIPT_URL_ERROR] : []),
    ...(info.title.startsWith('a theme without vars') || info.title.startsWith('a stored active id') ? [NO_VARS_ERROR] : []),
  ],
});

const RETURNING_USER = knownUser();
const THEMES_KEY = 'hw.mp_custom_themes_v1';
const ACTIVE_KEY = 'hw.mp_active_theme_v1';

/** An ordinary custom theme, in the shape classic would have saved. */
const SUNSET = {
  id: 'custom_1700000000000_sunset',
  name: 'Sunset',
  description: 'Custom theme',
  isPreset: false,
  vars: {
    '--bg': '#2b1020',
    '--text': '#ffe8d6',
    '--surface': '#3c1a2e',
    '--surface-2': '#4d2640',
    '--link': '#ffb347',
    '--muted': '#b08a96',
    '--primary': '#e8590c',
    '--primary-500': '#fd7e14',
    '--accent': '#ffd43b',
    '--ring': '#e8590c',
    '--border': '#6b3a55',
  },
  particles: { h: 20, s: 0.9, l: 0.3, opacity: 0.4 },
};
const DAWN = {
  id: 'custom_1700000000001_dawn',
  name: 'Dawn',
  description: 'Custom theme',
  isPreset: false,
  vars: { ...SUNSET.vars, '--bg': '#fdf6e3', '--text': '#073642', '--surface': '#ffffff' },
  particles: { h: 45, s: 0.8, l: 0.6, opacity: 0.5 },
};

/** Seed custom themes (an array, or a raw string for corrupt data) plus other keys, load classic at `base` and wait for start-up. */
async function boot(page, base, themes, local = {}) {
  await seed(page, { local: { ...RETURNING_USER, [THEMES_KEY]: themes, ...local } });
  await page.goto(base);
  await waitForLoaded(page);
}

async function openSettings(page) {
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
}

const tile = (page, id) => page.locator(`xpath=//*[contains(concat(' ', @class, ' '), ' theme-tile ')][@data-theme-id=${xpathString(id)}]`);
/**
 * Click a tile's delete button. Until v1.1.4 (B11) the button had no type inside the settings <form method="dialog">, so the
 * click also submitted that form and closed the settings dialog; it has type="button" now and Settings stays open.
 * Whether the dialog stays open is not this spec's business: it only reopens it when it needs it.
 */
async function clickDelete(page, id) {
  await ensureSettingsOpen(page);
  await tile(page, id).locator('.theme-tile-delete').click();
}

async function ensureSettingsOpen(page) {
  if (!(await page.locator('#settingsModal').evaluate((d) => d.open))) await openSettings(page);
}

const tileByName = (page, name) => page.locator('.theme-tile', { hasText: name });

function xpathString(s) {
  if (!s.includes("'")) return `'${s}'`;
  if (!s.includes('"')) return `"${s}"`;
  return `concat('${s.split("'").join(`', "'", '`)}')`;
}

/** Inline variables on <html> and the other things a theme sets. */
function readTheme(page) {
  return page.evaluate(() => {
    const s = document.documentElement.style;
    const vars = {};
    for (let i = 0; i < s.length; i++) vars[s[i]] = s.getPropertyValue(s[i]).trim();
    return {
      vars,
      dataTheme: document.documentElement.getAttribute('data-theme'),
      stateTheme: state.theme,
      activeId: state.themeSystem.activeThemeId,
      stored: localStorage.getItem('hw.mp_active_theme_v1'),
      tileIds: [...document.querySelectorAll('#theme-presets .theme-tile')].map((t) => t.dataset.themeId),
      activeTiles: [...document.querySelectorAll('.theme-tile.active')].map((t) => t.dataset.themeId),
      xss: window.__themeXss,
    };
  });
}

const noWebgl = (testInfo) => testInfo.project.name === 'nowebgl';
const PRESET_IDS = ['midnight', 'soft-light', 'solar-warm', 'ocean-depths', 'forest-night', 'rose-garden', 'cyberpunk', 'coffee-house', 'arctic-frost', 'high-contrast'];

characterize((base) => {
  test.describe('ordinary custom themes', () => {
    test('are listed after the presets with a Custom badge, a delete button and their description as title', { tag: '@nowebgl' }, async ({ page }) => {
      await boot(page, base, [SUNSET, DAWN]);
      await openSettings(page);
      const t = await readTheme(page);
      expect(t.tileIds).toEqual([...PRESET_IDS, SUNSET.id, DAWN.id]);
      await expect(page.locator('.theme-custom-badge')).toHaveCount(2);
      await expect(page.locator('.theme-tile-delete')).toHaveCount(2);
      const sunset = tile(page, SUNSET.id);
      await expect(sunset.locator('.theme-tile-name')).toHaveText('Sunset✦ Custom');
      await expect(sunset).toHaveAttribute('title', 'Custom theme');
      const bg = await sunset.locator('.theme-tile-preview').evaluate((el) => el.style.background);
      expect(bg).toBe('rgb(43, 16, 32)');
      // the preview shows four dots: primary, accent, text, surface
      await expect(sunset.locator('.theme-color-dot')).toHaveCount(4);
      expect(t.activeTiles).toEqual(['midnight']);
    });

    test('picking one applies its variables, data-theme and particle colours, and stores its id', { tag: '@nowebgl' }, async ({ page }, testInfo) => {
      await boot(page, base, [SUNSET, DAWN]);
      await openSettings(page);
      await tile(page, DAWN.id).click();
      const t = await readTheme(page);
      expect(t.vars).toMatchObject({ '--bg': '#fdf6e3', '--text': '#073642', '--surface': '#ffffff', '--accent': '#ffd43b' });
      expect(t.dataTheme).toBe('light');
      expect(t.stateTheme).toBe('light');
      expect(t.stored).toBe(DAWN.id);
      expect(t.activeTiles).toEqual([DAWN.id]);
      if (!noWebgl(testInfo)) {
        const p = await page.evaluate(() => ({ light: PARTICLE_COLORS.light, opacity: material.opacity }));
        expect(p.light).toEqual(DAWN.particles);
        expect(p.opacity).toBe(0.5);
      }
    });

    test('a picked custom theme is still applied after a reload, and the stored list is unchanged', async ({ page }) => {
      await boot(page, base, [SUNSET, DAWN]);
      await openSettings(page);
      await tile(page, SUNSET.id).click();
      await page.reload();
      await waitForLoaded(page);
      const t = await readTheme(page);
      expect(t.vars).toMatchObject({ '--bg': '#2b1020', '--primary': '#e8590c' });
      expect(t.dataTheme).toBe('dark');
      expect(t.activeTiles).toEqual([SUNSET.id]);
      expect(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), THEMES_KEY))).toEqual([SUNSET, DAWN]);
    });

    test('the delete button asks first: Cancel keeps the theme, OK removes it from the tiles and from storage', { tag: '@nowebgl' }, async ({ page }) => {
      await boot(page, base, [SUNSET, DAWN]);
      await openSettings(page);

      const messages = [];
      page.on('dialog', async (d) => {
        messages.push(`${d.type()}: ${d.message()}`);
        if (messages.length === 1) await d.dismiss();
        else await d.accept();
      });

      await clickDelete(page, SUNSET.id);
      await expect.poll(() => messages.length).toBe(1);
      expect((await readTheme(page)).tileIds).toContain(SUNSET.id);
      expect(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), THEMES_KEY))).toHaveLength(2);

      await clickDelete(page, SUNSET.id);
      await expect.poll(() => messages.length).toBe(2);
      expect(messages).toEqual(['confirm: Delete this custom theme?', 'confirm: Delete this custom theme?']);
      await expect(tile(page, SUNSET.id)).toHaveCount(0);
      expect((await readTheme(page)).tileIds).toEqual([...PRESET_IDS, DAWN.id]);
      expect(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), THEMES_KEY))).toEqual([DAWN]);
      // Deleting is not picking: the delete click does not bubble up to the tile, so the active theme is untouched.
      const t = await readTheme(page);
      expect(t.activeTiles).toEqual(['midnight']);
      expect(t.stored).toBeNull();
    });

    test('deleting the active custom theme falls back to Midnight and stores that', async ({ page }) => {
      await boot(page, base, [SUNSET, DAWN]);
      await openSettings(page);
      await tile(page, DAWN.id).click();
      expect((await readTheme(page)).dataTheme).toBe('light');
      page.once('dialog', (d) => d.accept());
      await clickDelete(page, DAWN.id);
      await expect(tile(page, DAWN.id)).toHaveCount(0);
      const t = await readTheme(page);
      expect(t.vars).toMatchObject({ '--bg': '#0b1220', '--primary': '#6d28d9' });
      expect(t.dataTheme).toBe('dark');
      expect(t.stored).toBe('midnight');
      expect(t.activeTiles).toEqual(['midnight']);
    });

    test('deleting another custom theme leaves the active one and the stored id alone', async ({ page }) => {
      await boot(page, base, [SUNSET, DAWN]);
      await openSettings(page);
      await tile(page, DAWN.id).click();
      page.once('dialog', (d) => d.accept());
      await clickDelete(page, SUNSET.id);
      await expect(tile(page, SUNSET.id)).toHaveCount(0);
      const t = await readTheme(page);
      expect(t.vars).toMatchObject({ '--bg': '#fdf6e3' });
      expect(t.stored).toBe(DAWN.id);
      expect(t.activeTiles).toEqual([DAWN.id]);
    });

    test('a theme never removes what the previous theme set: only the variables it defines change', async ({ page }) => {
      // applyThemeToDOM only calls setProperty for the keys of the picked theme. Odd, pinned as it is.
      await boot(page, base, HOSTILE.partial);
      await openSettings(page);
      await tileByName(page, 'Cyberpunk').click();
      await tileByName(page, 'Partial vars').click();
      const t = await readTheme(page);
      expect(t.vars['--bg']).toBe('#f4f4f4');
      expect(t.vars['--accent']).toBe('#ff7700');
      // everything else is still Cyberpunk's
      expect(t.vars['--primary']).toBe('#ff00ff');
      expect(t.vars['--text']).toBe('#f0f0ff');
      expect(t.dataTheme).toBe('light'); // from the new --bg
    });
  });

  test.describe('hostile and odd theme values', () => {
    test('markup in names, descriptions and ids is shown as text and never runs', { tag: '@nowebgl' }, async ({ page }) => {
      await boot(page, base, HOSTILE.markup);
      await openSettings(page);
      const [one, two] = HOSTILE.markup;
      const t1 = tile(page, one.id);
      const t2 = tile(page, two.id);
      await expect(t1.locator('.theme-tile-name')).toHaveText(`${one.name}✦ Custom`);
      await expect(t2.locator('.theme-tile-name')).toHaveText(`${two.name}✦ Custom`);
      await expect(t1).toHaveAttribute('title', one.description);
      await expect(t2).toHaveAttribute('title', two.description);
      // nothing in the tiles is an element made from the strings
      expect(await page.locator('#theme-presets img, #theme-presets svg, #theme-presets script, #theme-presets b').count()).toBe(0);

      await t1.click();
      await t2.click();
      await page.waitForTimeout(200); // a broken onerror / onload would have fired by now
      const t = await readTheme(page);
      // Since v1.1.1 the CSP blocks inline handlers, so this flag stays unset whatever classic does; the element count above and the
      // script count below are what discriminate.
      expect(t.xss).toBeUndefined();
      expect(t.stored).toBe(two.id);
      expect(t.vars).toMatchObject({ '--bg': '#182010' });
      expect(await page.locator('script:not([src])').count()).toBe(0);
    });

    test('values that are not colours: applying them throws nothing, and classic keeps working', async ({ page }) => {
      await boot(page, base, HOSTILE.cssValues);
      await openSettings(page);
      const before = await readTheme(page);
      expect(before.vars['--surface']).toBe('#151f32'); // Midnight's, set at start-up
      await tileByName(page, 'CSS values').click();
      await page.waitForTimeout(200);
      const t = await readTheme(page);
      // The only evidence here is this flag, and a javascript: URL in a CSS value never runs in any engine (the browser refuses the scheme;
      // under the CSP, img-src refuses it first, see JAVASCRIPT_URL_ERROR). So it pins what classic hands to the CSS engine, not a defence.
      expect(t.xss).toBeUndefined();
      expect(t.stored).toBe('custom_css_values');
      // --bg is not a hex colour, so isLightColor() gives false and the theme counts as dark
      expect(t.dataTheme).toBe('dark');
      // setProperty with '' removes the property: an empty --surface erased Midnight's inline value
      expect(t.vars['--surface']).toBeUndefined();
      // a number is stored as its string
      expect(t.vars['--muted']).toBe('12345');
      // the page is still usable
      await page.locator('#closeSettingsBtn').click();
      await page.locator('#newItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeVisible();
    });

    test('variable names that are not --custom-properties are applied to <html> as CSS properties, and stay after the next pick', async ({ page }) => {
      // A theme can set any CSS property on <html>, not just variables (here a border). Nothing ever removes it again.
      await boot(page, base, HOSTILE.propertyNames);
      await openSettings(page);
      await tileByName(page, 'Property names').click();
      let t = await readTheme(page);
      expect(t.vars['--extra']).toBe('13px');
      expect(t.vars['border-top-width']).toBe('9px');
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).borderTopWidth)).toBe('9px');
      expect(await page.evaluate(() => ({}).polluted)).toBeUndefined();
      expect(Object.keys(t.vars)).not.toContain('__proto__');

      await tileByName(page, 'Midnight').click();
      t = await readTheme(page);
      expect(t.vars['--bg']).toBe('#0b1220'); // Midnight's own variables are back...
      expect(t.vars['--extra']).toBe('13px'); // ...but what the other theme added is still there
      expect(t.vars['border-top-width']).toBe('9px');
      expect(t.stored).toBe('midnight');
    });

    test('light or dark is decided by a six-digit hex --bg only', async ({ page }) => {
      // isLightColor() uses /^#?([a-f\d]{2}){3}$/i: a 3-digit hex, a named colour and rgb() don't parse and count as dark;
      // the '#' is optional; the threshold is a luminance above 0.5 (#808080 is light, #7f7f7f is dark).
      const expected = {
        custom_lum_3digit: 'dark',
        custom_lum_named: 'dark',
        custom_lum_rgb: 'dark',
        custom_lum_upper: 'light',
        custom_lum_nohash: 'light',
        custom_lum_edge: 'dark',
        custom_lum_edge_light: 'light',
      };
      await boot(page, base, HOSTILE.luminance);
      await openSettings(page);
      for (const [id, want] of Object.entries(expected)) {
        await tile(page, id).click();
        expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), id).toBe(want);
      }
    });

    test('a theme with an empty vars object changes no variable, counts as dark, and still sets the particle colours', async ({ page }) => {
      await boot(page, base, HOSTILE.partial);
      await openSettings(page);
      await tileByName(page, 'Soft Light').click();
      expect((await readTheme(page)).dataTheme).toBe('light');
      await tileByName(page, 'Empty vars').click();
      const t = await readTheme(page);
      expect(t.vars['--bg']).toBe('#f6f7fb'); // still Soft Light's
      expect(t.dataTheme).toBe('dark'); // the missing --bg defaults to Midnight's for the luminance check
      expect(t.stored).toBe('custom_empty_vars');
      expect(await page.evaluate(() => PARTICLE_COLORS.dark)).toEqual({ h: 40, s: 0.5, l: 0.2, opacity: 0.3 });
    });

    test('a theme without particles changes no particle colour', async ({ page }) => {
      await boot(page, base, HOSTILE.partial);
      await openSettings(page);
      const before = await page.evaluate(() => JSON.stringify(PARTICLE_COLORS));
      await tileByName(page, 'Partial vars').click();
      expect(await page.evaluate(() => JSON.stringify(PARTICLE_COLORS))).toBe(before);
    });

    test('particle settings that are text, null, negative or huge are copied as they are, and the animation keeps running', async ({ page }) => {
      await boot(page, base, HOSTILE.particleValues);
      await openSettings(page);
      await tileByName(page, 'Particle values').click();
      await page.waitForTimeout(300);
      const p = await page.evaluate(() => ({ dark: PARTICLE_COLORS.dark, opacity: material.opacity, running: animationId !== null }));
      expect(p.dark).toEqual({ h: 'abc', s: null, l: -5, opacity: 99 });
      expect(p.opacity).toBe(99);
      expect(p.running).toBe(true);
      expect((await readTheme(page)).stored).toBe('custom_particle_values');
    });

    test('ids: a custom theme with a preset id never wins, duplicate ids resolve to the first, odd ids work as data attributes', async ({ page }) => {
      await boot(page, base, HOSTILE.idEdges);
      await openSettings(page);
      let t = await readTheme(page);
      // the impostor "midnight" and the real preset both get a tile, and both count as active
      expect(t.tileIds.filter((id) => id === 'midnight')).toHaveLength(2);
      expect(t.activeTiles).toEqual(['midnight', 'midnight']);

      // clicking the impostor applies the preset (getThemeById finds presets first)
      await tileByName(page, 'Impostor of a preset id').click();
      t = await readTheme(page);
      expect(t.vars['--bg']).toBe('#0b1220');
      expect(t.dataTheme).toBe('dark');

      // two themes with the same id: the second tile applies the first one's colours
      await tileByName(page, 'Duplicate id, second').click();
      t = await readTheme(page);
      expect(t.vars['--bg']).toBe('#112233');
      expect(t.stored).toBe('custom_dup');
      expect(t.activeTiles).toEqual(['custom_dup', 'custom_dup']);

      // an id with quotes and markup is only ever used as data
      await tileByName(page, 'Id with markup and quotes').click();
      t = await readTheme(page);
      expect(t.vars['--bg']).toBe('#221133');
      expect(t.stored).toBe(`quote"and'space <b>`);
      expect(await page.locator('#theme-presets b').count()).toBe(0);

      // isPreset in storage is ignored: every stored theme is custom
      await expect(tileByName(page, 'Claims to be a preset').locator('.theme-custom-badge')).toHaveCount(1);
      await expect(tileByName(page, 'Claims to be a preset').locator('.theme-tile-delete')).toHaveCount(1);
    });

    test('odd names: empty, a number, bidi and NUL characters are shown as text', async ({ page }) => {
      await boot(page, base, HOSTILE.nameEdges);
      await openSettings(page);
      const names = page.locator('#theme-presets .theme-tile-name');
      await expect(names).toHaveCount(13);
      await expect(names.nth(10)).toHaveText('✦ Custom');
      await expect(names.nth(11)).toHaveText('42✦ Custom');
      await expect(names.nth(12)).toContainText('evil');
      await tile(page, 'custom_name_empty').click();
      expect((await readTheme(page)).stored).toBe('custom_name_empty');
    });
  });

  test.describe('stored custom themes that break start-up code or are not a list', () => {
    const problem = (page) => {
      const warnings = [];
      page.on('console', (m) => {
        if (m.type() === 'warning') warnings.push(m.text());
      });
      return warnings;
    };

    test('a theme without vars stops the theme start-up at that tile (page error), the app itself keeps working', async ({ page }) => {
      // createThemeTile reads theme.vars['--bg'] with no guard: the tiles after the presets are never built and
      // initThemeSystem stops there. Not one of the numbered bugs; pinned as it is.
      test.info().annotations.push({ type: 'pinned', description: 'a custom theme without vars throws in createThemeTile' });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await boot(page, base, HOSTILE.crashers.noVars);
      await expect.poll(() => errors.length).toBeGreaterThan(0);
      expect(errors[0]).toContain("Cannot read properties of undefined (reading '--bg')");
      const t = await readTheme(page);
      expect(t.tileIds).toEqual(PRESET_IDS); // the 10 presets were appended before the throw
      expect(t.vars['--bg']).toBe('#0b1220'); // the active theme was applied before it
      await page.locator('#newItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeVisible();
    });

    test('a stored active id that points at a theme without vars stops theme start-up before any tile is built', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await boot(page, base, HOSTILE.crashers.noVars, { [ACTIVE_KEY]: 'custom_no_vars' });
      await expect.poll(() => errors.length).toBeGreaterThan(0);
      expect(errors[0]).toContain("Cannot read properties of undefined (reading '--bg')");
      const t = await readTheme(page);
      expect(t.tileIds).toEqual([]); // loadActiveTheme threw first
      expect(t.dataTheme).toBeNull();
      await page.locator('#newItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeVisible();
    });

    // Changes on purpose in v1.1.2 (brief item 6): an entry that is not an object with a string id is skipped on display, and only
    // that entry (it used to drop every custom theme). It stays in storage as it is, and the loader warns once, with the same prefix.
    test('a null entry in the list hides only itself (one warning, not an error); the stored text is untouched', async ({ page }) => {
      const warnings = problem(page);
      await boot(page, base, HOSTILE.crashers.nullEntry);
      await openSettings(page);
      const t = await readTheme(page);
      expect(t.tileIds).toEqual([...PRESET_IDS, 'custom_before_null', 'custom_after_null']);
      expect(warnings.filter((w) => w.startsWith('Failed to load custom themes:'))).toHaveLength(1);
      await page.locator('.theme-tile', { hasText: 'Cyberpunk' }).click();
      expect(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), THEMES_KEY))).toEqual(HOSTILE.crashers.nullEntry);
    });

    test('a stored object instead of an array gives no custom themes (a warning); the stored text is untouched', async ({ page }) => {
      const warnings = problem(page);
      await boot(page, base, HOSTILE.crashers.notAnArray);
      const t = await readTheme(page);
      expect(t.tileIds).toEqual(PRESET_IDS);
      expect(warnings.some((w) => w.startsWith('Failed to load custom themes:'))).toBe(true);
      expect(JSON.parse(await page.evaluate((k) => localStorage.getItem(k), THEMES_KEY))).toEqual(HOSTILE.crashers.notAnArray);
    });

    test('corrupt JSON gives no custom themes (a warning); picking a preset leaves the corrupt text in storage', async ({ page }) => {
      const warnings = problem(page);
      await boot(page, base, HOSTILE.crashers.corruptJson);
      await openSettings(page);
      expect((await readTheme(page)).tileIds).toEqual(PRESET_IDS);
      expect(warnings.some((w) => w.startsWith('Failed to load custom themes:'))).toBe(true);
      await page.locator('.theme-tile', { hasText: 'Ocean Depths' }).click();
      expect(await page.evaluate((k) => localStorage.getItem(k), THEMES_KEY)).toBe(HOSTILE.crashers.corruptJson);
    });
  });
});
