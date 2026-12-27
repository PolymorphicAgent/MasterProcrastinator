// The Settings dialog at `/` (v1.3.3, brief item 24, S1 to S7): opening, the tabs and their keys, B11 (no Enter or button submits anything),
// Appearance's tiles, About, a failed About fetch and the layout. Real-mode tests on a seen-only profile (no first-load dialog), after ready, each
// with `guard()` (S6 allows its one failed resource, with its reason).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   S1   the last tab not remembered (the module state dropped: the second open is on General)
//   S2   activation on Enter only (manual activation: an arrow moves the focus but selects nothing)
//   S3   the panels inside a `<form method="dialog">` (the input's Enter closes the dialog)
//   S4   the pressed tile rule given `outline: 2px solid var(--focus)` (its focused offset is not 2 px and it keeps an outline once unfocused);
//        the tiles rebuilt on every apply (the node identity check fails)
//   S4b  `min-width: 0` and `overflow-wrap: anywhere` dropped from the theme tile and its name, and the tile's `1fr` track (the panel scrolls
//        sideways and the name leaves the tile)
//   S5   the notes rendered at `headingOffset: 2` (an h2, then an h4)
//   S6   a rejected About fetch left unhandled (a page error)
//   S7   the tabs put inside a scrolling `.dlg-body` (the tablist scrolls away); `.mp-settings` without the `dialog.` prefix (780 px);
//        the forced-colors block dropped (the swatches' `forced-color-adjust`, the selected tab's border)
//   S1   (v1.4.4) the None tile not pressed with no default, or the color row drawn with no saved color
//   S7c  `.tiles` given `flex-wrap: nowrap`
// v1.3.4: Settings opens with the page's particle control (S1 and S3 fail on a page error when src/main.js stops passing `particles`: S3 also drives
// the four enabled particle controls with Enter and Space); S4's second page runs without WebGL (`noWebGL`).

import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { PRESETS, aboutNudgeLines } from '../../../src/theme/presets.js';
import { ABOUT_FAILED_TEXT, ABOUT_PREVIEW_NOTE, CLASSIC_TEXT_REAL } from '../../../src/ui/settings/about.js';
import { CREATED_SWITCH_HINT, CREATED_SWITCH_LABEL, GENERAL_TEXT, SEARCH_SWITCH_HINT, SEARCH_SWITCH_LABEL } from '../../../src/ui/settings/dialog.js';
import { CUSTOM_BADGE_TEXT } from '../../../src/ui/settings/appearance.js';
import { FEEDBACK_WORDS } from '../../../src/ui/dialog-feedback.js';
import { THEME_WORDS } from '../../../src/ui/settings/theme-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  defaultColorGroup, defaultIconGroup, noWebGL, noneTile, savedColors, savedIcons, searchSwitch, seedFixtureLocal, seedKeys, seedTiles, stampOf, tilesOf,
  useThemeColorButton, waitBooted,
} from './support.js';

guard({
  allow: (testInfo) => (testInfo.title.startsWith('S6. ')
    ? [{ match: /status of 500|ABOUT\.md/, kind: ['console.error'], reason: 'v1.3.3 S6: the About fetch fails on purpose' }]
    : []),
});

const TABS = ['General', 'Appearance', 'Notifications', 'Data', 'About'];
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function openReal(page) {
  await seedKeys(page, {});
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

const settingsButton = (page) => page.getByRole('button', { name: 'Open settings', exact: true });
const dialogOf = (page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const tab = (page, name) => page.getByRole('tab', { name, exact: true });

async function openSettings(page) {
  await settingsButton(page).click();
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

const selectedTabName = (page) => page.locator('[role="tab"][aria-selected="true"]').textContent();

/** Wait for About's content (the head row's pill is its first element). */
async function openAbout(page) {
  const dialog = await openSettings(page);
  await tab(page, 'About').click();
  await expect(dialog.locator('.about .pill')).toBeVisible();
  return dialog;
}

// ----- S1 -----

test('S1. ⚙️ and ⋯ open Settings; the last tab is remembered; Done, ✕ and Esc close it and the focus comes back @smoke', async ({ page }) => {
  await openReal(page);
  const gear = settingsButton(page);

  // first open: General, and the focus is on it
  let dialog = await openSettings(page);
  await expect(tab(page, 'General')).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 'General')).toBeFocused();
  // Changes on purpose in v1.4.1: General holds the "Show date created on cards" switch (named and described by its own text, off on a profile that
  // stores nothing) above the sentence about later settings
  const created = dialog.getByRole('switch', { name: CREATED_SWITCH_LABEL, exact: true });
  await expect(created).toBeVisible();
  await expect(created).not.toBeChecked();
  await expect(created).toHaveAccessibleDescription(CREATED_SWITCH_HINT);
  await expect(dialog.locator('#settings-panel-general')).toContainText(GENERAL_TEXT);
  // Changes on purpose in v1.4.3: General holds a second switch, "Search in the toolbar" (off on a profile that stores nothing), right after the first, and the sentence
  // about later settings names the default color and icon only
  await expect(dialog.locator('#settings-panel-general').getByRole('switch')).toHaveCount(2);
  const search = searchSwitch(dialog);
  await expect(search).toBeVisible();
  await expect(search).not.toBeChecked();
  await expect(search).toHaveAccessibleDescription(SEARCH_SWITCH_HINT);
  await expect(dialog.locator('#settings-panel-general').getByRole('switch').nth(0)).toHaveAccessibleName(CREATED_SWITCH_LABEL);
  await expect(dialog.locator('#settings-panel-general').getByRole('switch').nth(1)).toHaveAccessibleName(SEARCH_SWITCH_LABEL);
  // Changes on purpose in v1.4.4: General holds two named groups for the defaults of new tasks. On a profile that stores neither a default nor a tile, the
  // color input says it follows the theme and has no "Use theme color", no color row shows, and the icon's row is the pressed None tile alone
  const color = defaultColorGroup(dialog);
  await expect(color.getByLabel(TILE_WORDS.defaultColor, { exact: true })).toHaveAccessibleDescription(TASK_WORDS.themeColor);
  await expect(savedColors(dialog)).toHaveCount(0);
  await expect(useThemeColorButton(dialog)).toHaveCount(0);
  await expect(tilesOf(defaultIconGroup(dialog))).toHaveCount(1);
  await expect(noneTile(dialog)).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('#settings-panel-general')).toContainText(TILE_WORDS.defaultNote);
  // About, then Done
  await tab(page, 'About').click();
  expect(await selectedTabName(page)).toBe('About');
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(gear, 'focus back on the opener after Done').toBeFocused();

  // reopen: About again (the last tab selected in this page)
  dialog = await openSettings(page);
  expect(await selectedTabName(page)).toBe('About');
  await expect(tab(page, 'About')).toBeFocused();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(gear, 'focus back on the opener after the cross').toBeFocused();

  // the ⋯ menu's Settings item
  const more = page.getByRole('button', { name: 'More options', exact: true });
  await more.click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  expect(await selectedTabName(page)).toBe('About');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(more, 'focus back on the menu button after Esc').toBeFocused();

  // ⚙️ and Esc
  await gear.click();
  await expect(dialogOf(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialogOf(page)).toHaveCount(0);
  await expect(gear).toBeFocused();
});

// ----- S2 -----

test('S2. the tab keys: arrows (both pairs), Home, End and wrapping select as they move the focus; the orientation follows the width', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReal(page);
  const dialog = await openSettings(page);
  const list = dialog.getByRole('tablist');
  await expect(list).toHaveAttribute('aria-orientation', 'vertical');

  /** Exactly the tab `name` is selected, focused, tabbable; its panel is the only one shown. */
  async function expectTab(name, step) {
    const i = TABS.indexOf(name);
    for (const [j, t] of TABS.entries()) {
      await expect(tab(page, t), `${step}: ${t} aria-selected`).toHaveAttribute('aria-selected', j === i ? 'true' : 'false');
      await expect(tab(page, t), `${step}: ${t} tabindex`).toHaveAttribute('tabindex', j === i ? '0' : '-1');
      const panel = page.locator(`#settings-panel-${t.toLowerCase()}`);
      if (j === i) await expect(panel, `${step}: ${t} panel shown`).not.toHaveAttribute('hidden', /.*/);
      else await expect(panel, `${step}: ${t} panel hidden`).toHaveAttribute('hidden', '');
    }
    await expect(tab(page, name), `${step}: focus`).toBeFocused();
  }

  await expectTab('General', 'open');
  const steps = [
    ['ArrowDown', 'Appearance'], ['ArrowRight', 'Notifications'], ['ArrowUp', 'Appearance'], ['ArrowLeft', 'General'],
    ['ArrowLeft', 'About'], ['ArrowRight', 'General'], ['End', 'About'], ['ArrowDown', 'General'], ['ArrowUp', 'About'], ['Home', 'General'],
  ];
  for (const [key, want] of steps) {
    await page.keyboard.press(key);
    await expectTab(want, key);
  }

  // the orientation follows the width live, in both directions
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list).toHaveAttribute('aria-orientation', 'horizontal');
  await page.keyboard.press('ArrowRight'); // both pairs work in the row layout
  await expectTab('Appearance', 'at 390: ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expectTab('Notifications', 'at 390: ArrowDown');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(list).toHaveAttribute('aria-orientation', 'vertical');
});

// ----- S3 -----

test('S3. B11: Enter and Space on every control of every panel leave the dialog open, and so does Enter in an input @smoke', async ({ page }) => {
  await openReal(page);
  const dialog = await openSettings(page);

  /**
   * The controls a user can focus in the shown panel: buttons, inputs, selects, textareas and summaries (a link is left out: Enter follows it).
   * Changes on purpose in v1.6.0: the theme editor's Save, Import and Export are left out (theme-editor.spec.js' TE9 presses them), and so is what is
   * `inert` (its sample card). Every other control of the editor stays in the loop.
   * Changes on purpose in v1.9.0: About's Send feedback opens the form over Settings, so after each of its two keys the form is shown to be there and is
   * closed with Esc; the Settings dialog has stayed open under it.
   */
  const form = page.locator('dialog.mp-feedback');
  let formsOpened = 0;
  async function exercise(label) {
    const controls = dialog.locator('.spanel:not([hidden]) :is(button, input, select, textarea, summary)');
    const skipped = await controls.evaluateAll((els, texts) => els.map((el) => el.closest('[inert]') !== null
      || (el.closest('.theme-editor') !== null && texts.includes(el.textContent))), [THEME_WORDS.save, THEME_WORDS.importTheme, THEME_WORDS.exportTheme]);
    const count = skipped.length;
    for (let i = 0; i < count; i++) {
      if (skipped[i]) continue;
      const c = controls.nth(i);
      for (const key of ['Enter', 'Space']) {
        await c.focus();
        await page.keyboard.press(key);
        await expect(dialog, `${label}: ${key} on control ${i} left the dialog open`).toBeVisible();
        if (label === 'About' && await c.textContent() === FEEDBACK_WORDS.title) {
          await expect(form, `${key} on Send feedback opened the form`).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(form).toBeHidden();
          await expect(dialog, `${key}: Esc closed the form only`).toBeVisible();
          formsOpened += 1;
        }
      }
    }
    return count;
  }

  let controls = 0;
  for (const name of TABS) {
    const t = tab(page, name);
    await t.focus();
    await page.keyboard.press('Enter'); // Enter and Space on a tab button
    await expect(dialog).toBeVisible();
    await t.focus();
    await page.keyboard.press('Space');
    await expect(dialog).toBeVisible();
    await t.click();
    if (name === 'About') {
      await expect(dialog.locator('.about .pill')).toBeVisible();
      await expect(dialog.locator('.about .md-doc')).toHaveCount(2); // v1.7.0: the head comes first; the What's new summary is one of the controls
    }
    controls += await exercise(name);
  }
  expect(controls, 'Appearance alone has ten tiles').toBeGreaterThanOrEqual(10);
  expect(formsOpened, 'About has Send feedback, pressed with both keys').toBe(2);

  // an input a test adds to the panel takes Enter and the dialog stays open
  await tab(page, 'General').click();
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 's3-input';
    document.querySelector('.spanel:not([hidden])').append(input);
  });
  await page.locator('#s3-input').focus();
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(page.locator('#s3-input')).toHaveValue('x');
});

// ----- S4 -----

test('S4. Appearance: the ten presets then the custom themes and their ×, another page\'s pick on the same tiles, the pressed tile\'s ring', async ({ page, context }) => {
  await seedFixtureLocal(page, 'v2-themes', { local: { 'hw.mp_active_theme_v1': 'midnight' } });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openSettings(page);
  await tab(page, 'Appearance').click();
  const tiles = dialog.locator('.theme-tile');
  await expect(tiles).toHaveCount(13);

  // ten presets in order, with names and descriptions
  const presets = tiles.filter({ hasNot: page.locator('.cbadge') });
  await expect(presets).toHaveCount(10);
  expect(await presets.locator('b').allTextContents()).toEqual(PRESETS.map((p) => p.name));
  expect(await presets.locator('small').allTextContents()).toEqual(PRESETS.map((p) => p.description));
  expect(await presets.evaluateAll((els) => els.map((e) => e.getAttribute('data-theme-id')))).toEqual(PRESETS.map((p) => p.id));
  // then the custom themes, each with the badge
  const customs = tiles.filter({ has: page.locator('.cbadge') });
  await expect(customs).toHaveCount(3);
  expect(await customs.locator('b').allTextContents()).toEqual(['Classic only', 'With v2 fields', 'Unknown field and extra vars']);
  expect(await customs.locator('.cbadge').allTextContents()).toEqual([CUSTOM_BADGE_TEXT, CUSTOM_BADGE_TEXT, CUSTOM_BADGE_TEXT]);
  expect(await tiles.evaluateAll((els) => els.map((e) => e.className.includes('cbadge')))).toEqual(Array(13).fill(false));

  // Changes on purpose in v1.6.0: the D16 note is gone (the editor takes its place), and each custom tile has its ×, shown on hover (always where
  // there is no hover)
  await expect(dialog.getByText('coming in 1.6')).toHaveCount(0);
  const crosses = dialog.locator('.presets .tx');
  await expect(crosses).toHaveCount(3);
  expect(await crosses.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(['Classic only', 'With v2 fields', 'Unknown field and extra vars'].map((n) => `Delete the theme “${n}”`));
  if (await page.evaluate(() => matchMedia('(hover: none)').matches)) {
    await expect(crosses.first()).toBeVisible();
  } else {
    await expect(crosses.first()).toBeHidden();
    await customs.first().hover();
    await expect(crosses.first()).toBeVisible();
  }

  // the pressed tile's accessible name has no check mark (the tick is aria-hidden)
  const midnight = page.locator('.theme-tile[data-theme-id="midnight"]');
  await expect(midnight).toHaveAttribute('aria-pressed', 'true');
  await expect(midnight).toHaveAccessibleName(/^Midnight/);
  await expect(midnight).not.toHaveAccessibleName(/✓/);
  await expect(midnight.locator('.tick')).toBeVisible();

  // another page's pick shows pressed while the dialog is open, on the very same tile elements
  await page.evaluate(() => document.querySelectorAll('.theme-tile').forEach((e, i) => { e.dataset.mark = String(i); e.__mark = i; }));
  const other = await context.newPage();
  await noWebGL(other); // the second page has no field: two live software-WebGL pages made the two-page specs of classic ten times slower (v1.3.4)
  await other.goto(REAL_URL);
  expect(await waitBooted(other)).toBe('ready');
  await other.getByRole('button', { name: 'Open settings', exact: true }).click();
  await other.getByRole('tab', { name: 'Appearance', exact: true }).click();
  await other.locator('.theme-tile[data-theme-id="forest-night"]').click();
  await expect(other.locator('.theme-tile[data-theme-id="forest-night"]')).toHaveAttribute('aria-pressed', 'true');
  const forest = page.locator('.theme-tile[data-theme-id="forest-night"]');
  await expect(forest, 'the other page\'s pick shows pressed').toHaveAttribute('aria-pressed', 'true');
  await expect(midnight).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => [...document.querySelectorAll('.theme-tile')].map((e) => e.__mark)), 'the same elements: no rebuild').toEqual([...Array(13).keys()]);
  await other.close();

  // the pressed tile with the keyboard on it keeps the focus ring (2 px, offset 2 px); once the focus moves on, the ring is the tile's own inset
  const ring = (id) => page.locator(`.theme-tile[data-theme-id="${id}"]`).evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, offset: s.outlineOffset, width: s.outlineWidth, shadow: s.boxShadow };
  });
  await tab(page, 'Appearance').focus();
  await page.keyboard.press('Tab'); // the panel (tabindex 0)
  await page.keyboard.press('Tab'); // the first tile (Midnight)
  await expect(page.locator('.theme-tile[data-theme-id="midnight"]')).toBeFocused();
  // the other page's pick left Midnight unpressed: pick it again by the keyboard so the focused tile is the pressed one
  await page.keyboard.press('Enter');
  await expect(page.locator('.theme-tile[data-theme-id="midnight"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.theme-tile[data-theme-id="midnight"]')).toBeFocused();
  const focused = await ring('midnight');
  expect(focused.style, 'the focused pressed tile has the focus outline').toBe('solid');
  expect(focused.offset, 'its offset is the focus ring\'s 2 px').toBe('2px');
  expect(focused.width).toBe('2px');
  await page.keyboard.press('Tab');
  await expect(page.locator('.theme-tile[data-theme-id="soft-light"]')).toBeFocused();
  const unfocused = await ring('midnight');
  expect(unfocused.style, 'the unfocused pressed tile has no outline').toBe('none');
  expect(unfocused.shadow, 'it keeps its inset ring').not.toBe('none');
});

// ----- S4b -----

const LONG_NAME = 'Averyveryveryveryverylongcustomthemenamewithoutanyspaces_abcdefghijklmnopqrstuvwxyz0123456789';

test('S4b. a custom theme\'s long name with no spaces stays inside its tile: the panel has no sideways scroll at 1440 and 390 px', async ({ page }) => {
  expect(LONG_NAME.length).toBe(93);
  const theme = { id: 'custom_long', name: LONG_NAME, vars: { '--bg': '#101018', '--primary': '#8b5cf6' } };
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await seedKeys(page, { 'hw.mp_custom_themes_v1': JSON.stringify([theme]) });
    await page.goto(REAL_URL);
    expect(await waitBooted(page)).toBe('ready');
    const dialog = await openSettings(page);
    await tab(page, 'Appearance').click();
    const tile = dialog.locator('.theme-tile', { hasText: LONG_NAME });
    await expect(tile).toBeVisible();
    // the full name is still the tile's accessible name
    await expect(tile).toHaveAccessibleName(new RegExp(`^${LONG_NAME}`));
    const m = await page.evaluate(() => {
      const panel = document.querySelector('#settings-panel-appearance');
      const t = [...document.querySelectorAll('.theme-tile')].find((e) => e.textContent.includes('Averyvery'));
      const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, bottom: b.bottom }; };
      return { scroll: panel.scrollWidth, client: panel.clientWidth, tile: r(t), name: r(t.querySelector('b')), sw: r(t.querySelector('.sw4')) };
    });
    expect(m.scroll, `the panel does not scroll sideways at ${width}`).toBe(m.client);
    expect(m.name.left).toBeGreaterThanOrEqual(m.tile.left - 0.5);
    expect(m.name.right, `the name is inside the tile at ${width}`).toBeLessThanOrEqual(m.tile.right + 0.5);
    expect(m.sw.right, `the swatch strip is inside the tile at ${width}`).toBeLessThanOrEqual(m.tile.right + 0.5);
  }
});

// ----- S5 -----

/** The `#` and `##` headings of a project Markdown file: `[{ depth, text }]`, the title (depth 1) included. */
function headingsOf(file) {
  const text = fs.readFileSync(`${REPO_ROOT}/${file}`, 'utf8');
  return [...text.matchAll(/^(#{1,6}) (.+)$/gm)].map((m) => ({ depth: m[1].length, text: m[2].trim() }));
}

test('S5. About: the head row, the notes and ABOUT as h3 sections, the classic block and its links, no skipped heading level @smoke', async ({ page }) => {
  await openReal(page);
  const dialog = await openAbout(page);
  const { version } = stampOf();
  const minor = version.split('.').slice(0, 2).join('.');

  await expect(dialog.locator('.about .pill')).toHaveText(`v${version}`);
  await expect(dialog.locator('.about-head img')).toHaveAttribute('alt', '');
  await expect(dialog.locator('details.whatsnew summary')).toHaveText(`What's new in ${minor}`);
  await expect(dialog.locator('details.whatsnew')).toHaveJSProperty('open', true);

  // the headings: the notes' `##` and ABOUT's `##` are h3 (their `#` title dropped), then "Classic version"
  const notes = headingsOf(`version-readmes/${minor}.md`).filter((h) => h.depth === 2).map((h) => h.text);
  const about = headingsOf('ABOUT.md').filter((h) => h.depth === 2).map((h) => h.text);
  const h3 = await dialog.locator('.about h3').allTextContents();
  expect(h3).toEqual([...notes, ...about, 'Classic version']);
  expect(await dialog.locator('.about h1, .about h2').count(), 'the dialog title is the only h2').toBe(0);

  // no level is skipped anywhere in the dialog, in document order
  const levels = await dialog.locator('h1, h2, h3, h4, h5, h6').evaluateAll((els) => els.map((e) => Number(e.tagName[1])));
  expect(levels[0], 'the dialog title is an h2').toBe(2);
  levels.forEach((level, i) => {
    if (i > 0) expect(level, `heading ${i} (h${level}) after h${levels[i - 1]}`).toBeLessThanOrEqual(levels[i - 1] + 1);
  });

  // the nudge list: one line per preset with nudges, then the button text line and the danger line
  const items = await dialog.locator('.about li').allTextContents();
  for (const line of aboutNudgeLines(PRESETS)) {
    const text = line.replace(/^- /, '').replace(/[*`]/g, '');
    expect(items, `a list item for: ${text}`).toContain(text);
  }

  // the classic block: the real-mode text, the link, no preview note
  await expect(dialog.locator('.classic p')).toHaveText(CLASSIC_TEXT_REAL);
  await expect(dialog.getByText(ABOUT_PREVIEW_NOTE)).toHaveCount(0);
  const classicLink = dialog.getByRole('link', { name: 'Open classic version', exact: true });
  await expect(classicLink).toHaveAttribute('href', 'v1/');
  await expect(classicLink).not.toHaveAttribute('target', /.*/);
  // an external link of the Markdown opens in a new tab and keeps the opener out
  const external = dialog.locator('.md-doc a[href^="https://"]');
  expect(await external.count()).toBeGreaterThan(0);
  for (const a of await external.all()) {
    await expect(a).toHaveAttribute('target', '_blank');
    expect(await a.getAttribute('rel')).toMatch(/\bnoopener\b/);
    expect(await a.getAttribute('rel')).toMatch(/\bnoreferrer\b/);
  }
  // the project's own links (v1/) stay in the tab
  for (const a of await dialog.locator('.md-doc a[href="v1/"]').all()) await expect(a).not.toHaveAttribute('target', /.*/);
  // (the guard fails this test on a CSP or Trusted Types violation or a console error)
});

// ----- S6 -----

test('S6. a failed About fetch: the panel says so and nothing throws', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/ABOUT.md', (route) => route.fulfill({ status: 500, contentType: 'text/plain', body: 'no' }));
  await openReal(page);
  const dialog = await openSettings(page);
  await tab(page, 'About').click();
  // Changes on purpose in v1.7.0 (item 8): the panel keeps its head, its build and update lines and the Classic version block; only the two texts are missing
  const about = dialog.locator('#settings-panel-about .about');
  await expect(about.locator('.hint-line').filter({ hasText: ABOUT_FAILED_TEXT })).toHaveText(ABOUT_FAILED_TEXT);
  await expect(about.locator('.pill')).toBeVisible();
  await expect(about.locator('.about-head .hint-line').filter({ hasText: `Build ${stampOf().build}` })).toBeVisible();
  await expect(about.locator('.about-update .hint-line')).toHaveText(/^Up to date\. Last check: .+\.$/);
  await expect(about.locator('.about-update button')).toBeHidden();
  await expect(about.getByRole('heading', { name: 'Classic version' })).toBeVisible();
  await expect(about.locator('.md-doc')).toHaveCount(0);
  // the other panels still work
  await tab(page, 'General').click();
  // Changes on purpose in v1.4.4: General has more than one hint line (the default icon's and the defaults' too), so the shortcuts' line is named by its text
  await expect(dialog.locator('#settings-panel-general .hint-line').filter({ hasText: GENERAL_TEXT })).toBeVisible();
  expect(errors, 'no page error').toEqual([]);
});

// ----- S7 -----

/** The dialog's and the panel's boxes, and whether the page scrolls sideways. */
const boxes = (page) => page.evaluate(() => {
  const r = (el) => {
    const b = el.getBoundingClientRect();
    return { x: b.x, y: b.y, width: b.width, height: b.height, right: b.right, bottom: b.bottom };
  };
  const shown = document.querySelector('.spanel:not([hidden])');
  return {
    dialog: r(document.querySelector('dialog.mp-settings')),
    tabs: r(document.querySelector('.stabs')),
    panel: r(shown),
    viewport: { width: document.documentElement.clientWidth, height: window.innerHeight },
    scrollWidth: document.documentElement.scrollWidth,
    orientation: document.querySelector('.stabs').getAttribute('aria-orientation'),
  };
});

async function layoutAt(page, width, height) {
  await page.setViewportSize({ width, height });
  const dialog = await openSettings(page);
  await tab(page, 'General').click();
  const general = await boxes(page);
  await tab(page, 'About').click();
  await expect(dialog.locator('.about .pill')).toBeVisible();
  await expect(dialog.locator('.classic')).toBeVisible();
  await expect(dialog.locator('.about .md-doc')).toHaveCount(2); // v1.7.0: the head and the Classic block come first; the scroll needs the texts
  const about = await boxes(page);
  // scroll the About panel to its end: the tab list does not move
  // (every scroller from the panel up to the page is scrolled to its end, so a layout that scrolls the tab list with the content is caught too)
  await page.locator('#settings-panel-about').evaluate((el) => {
    for (let e = el; e !== null; e = e.parentElement) e.scrollTop = e.scrollHeight;
  });
  await expect.poll(() => page.locator('#settings-panel-about').evaluate((el) => {
    let total = 0;
    for (let e = el; e !== null; e = e.parentElement) total += e.scrollTop;
    return total;
  }), 'something scrolled').toBeGreaterThan(0);
  const scrolled = await boxes(page);
  scrolled.panelScroll = await page.locator('#settings-panel-about').evaluate((el) => el.scrollTop);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  return { general, about, scrolled };
}

test('S7. layout: a column left of the panel at 1440, a row above it at 390; one dialog height; the tab list stays put when the panel scrolls', async ({ page }) => {
  await openReal(page);
  const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;

  const wide = await layoutAt(page, 1440, 900);
  expect(wide.general.orientation).toBe('vertical');
  expect(wide.general.dialog.width, 'the dialog is 880 px wide').toBe(880);
  expect(wide.general.tabs.right, 'the tabs are a column left of the panel').toBeLessThanOrEqual(wide.general.panel.x + 1);
  expect(near(wide.general.tabs.y, wide.general.panel.y, 12), 'level with it').toBe(true);
  expect(wide.general.tabs.height, 'a column, not a row').toBeGreaterThan(wide.general.tabs.width);
  expect(wide.general.dialog.height, 'one height on General and About').toBe(wide.about.dialog.height);
  expect(wide.scrolled.tabs, 'the tab list did not move when About scrolled to its end').toEqual(wide.about.tabs);
  expect(wide.scrolled.tabs.y).toBeGreaterThanOrEqual(0);
  expect(wide.scrolled.tabs.bottom).toBeLessThanOrEqual(wide.scrolled.viewport.height);
  expect(wide.scrolled.panelScroll, 'it is the panel that scrolls').toBeGreaterThan(0);

  const narrow = await layoutAt(page, 390, 844);
  expect(narrow.general.orientation).toBe('horizontal');
  expect(narrow.general.tabs.bottom, 'the tabs are a row above the panel').toBeLessThanOrEqual(narrow.general.panel.y + 1);
  expect(narrow.general.tabs.width, 'a row, not a column').toBeGreaterThan(narrow.general.tabs.height);
  expect(narrow.general.scrollWidth, 'no horizontal scroll').toBeLessThanOrEqual(narrow.general.viewport.width);
  expect(narrow.about.scrollWidth).toBeLessThanOrEqual(narrow.about.viewport.width);
  expect(narrow.general.dialog.x).toBeGreaterThanOrEqual(0);
  expect(narrow.general.dialog.right).toBeLessThanOrEqual(narrow.general.viewport.width);
  expect(narrow.general.dialog.height, 'one height on General and About').toBe(narrow.about.dialog.height);
  expect(narrow.scrolled.tabs, 'the tab list did not move when About scrolled to its end').toEqual(narrow.about.tabs);
  expect(narrow.scrolled.tabs.y).toBeGreaterThanOrEqual(0);
  expect(narrow.scrolled.tabs.bottom).toBeLessThanOrEqual(narrow.scrolled.viewport.height);
  expect(narrow.scrolled.panelScroll, 'it is the panel that scrolls').toBeGreaterThan(0);
});

// Changes on purpose in v1.4.4: General holds rows of saved tiles, which wrap inside the panel
test('S7c. General with many saved colors, saved icons and both defaults: the tile rows wrap and the panel does not scroll sideways, down to 320 px', async ({ page }) => {
  const colors = ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666', '#777777', '#888888', '#999999', '#aaaaaa', '#bbbbbb', '#cccccc'];
  const files = Array.from({ length: 10 }, (_, i) => ({ id: `f_s7cicon${i}`, name: `icon-${i}.png`, type: 'image/png', base64: PNG }));
  await seedKeys(page, {});
  await seedTiles(page, { colors, icons: files.map((f) => f.id), defaultColor: colors[0], defaultIconId: files[0].id, files });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
    const dialog = await openSettings(page);
    await tab(page, 'General').click();
    await expect(tilesOf(savedColors(dialog))).toHaveCount(colors.length);
    await expect(tilesOf(savedIcons(dialog))).toHaveCount(files.length + 1); // None first
    await expect(useThemeColorButton(dialog)).toBeVisible();
    const m = await page.locator('#settings-panel-general').evaluate((panel) => {
      const right = panel.getBoundingClientRect().right;
      const tiles = [...panel.querySelectorAll('button.tile')];
      return {
        scroll: panel.scrollWidth, client: panel.clientWidth,
        outside: tiles.filter((t) => t.getBoundingClientRect().right > right + 0.5).length,
        lines: new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().top))).size,
      };
    });
    expect(m.scroll, `the panel does not scroll sideways at ${width}`).toBe(m.client);
    expect(m.outside, `every tile is inside the panel at ${width}`).toBe(0);
    if (width <= 390) expect(m.lines, `the two rows wrap at ${width}`).toBeGreaterThan(2);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});

test('S7b. forced colors: the swatches keep their colors and the selected tab stays marked', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'forced-colors emulation is Chromium only');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReal(page);
  await page.emulateMedia({ forcedColors: 'active' });
  const dialog = await openSettings(page);
  await tab(page, 'Appearance').click();
  const swatch = dialog.locator('.theme-tile .sw4').first();
  await expect(swatch).toHaveCSS('forced-color-adjust', 'none');
  const borders = await page.evaluate(() => ({
    selected: getComputedStyle(document.querySelector('.stabs [aria-selected="true"]')).borderLeftColor,
    other: getComputedStyle(document.querySelector('.stabs [aria-selected="false"]')).borderLeftColor,
  }));
  expect(borders.selected, 'the selected tab\'s border differs from an unselected one\'s').not.toBe(borders.other);
});
