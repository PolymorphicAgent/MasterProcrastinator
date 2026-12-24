// Force Dark resistance at `/` (v1.6.1, the brief's FD1 to FD8; roadmap section 7 v1.6.1 and section 5 "Force Dark"). The `forcedark` project is Chromium
// with its Force Dark flag, under Playwright's default light preference: the browser repaints the page, so the app notices and wears a dark theme in
// place of a light one, corrects user colors and button texts, and says so. FD1 to FD6 and FD8 are tagged `@forcedark`; all but FD1 skip outside that
// project (FD1 also runs in desktop, tablet and mobile, without forcing). FD7 (`@smoke`) runs everywhere but the forcedark project.
//
// "Painted" is a screenshot pixel and always stands beside the computed value: a computed value alone doesn't show that the browser repaints, a pixel
// alone doesn't show which branch of the app ran. These pixels are also the alarm for a later Chromium with other thresholds. Playwright's pages are
// always visible and focused, so `focus` and `visibilitychange` are dispatched; CDP's `Emulation.setAutoDarkModeOverride` switches forcing live.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   FD1  the fallback stored through `pick`; the look painting before the current theme is set (a light first paint); the active key written back
//   FD2  `applyUserColor` not using `fdBg`; `--on-c` by `textOn` while forcing; a caller of the helper's value given `fdBg(hex)` and storing it
//   FD3  the `focus` listener left out; the `prefers-color-scheme` listener left out; 🌗 toggling after forcing stopped unnoticed
//   FD4  swatches not corrected; a light preview shown while forcing; the editor's hint not following `forced()`
//   FD5  the probe with `color-scheme: light`
//   FD6  `--knob-on` left out; `--day-ring` left out; `fdText` left out; `--on-primary` left out
//   FD7  the forced-colors check and one of the probe's two answers left out
//   FD8  `refresh` picking the fallback while forcing
// The pixel assertions were shown to fail alone too, by a paint-only rule that leaves every computed value they stand beside: `filter: brightness()` on
// the strip, the color tiles and the swatches, `-webkit-text-fill-color` on the month, the "+ New" text and the completed text.

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { isolationDiff } from '../../helpers/isolation-diff.js';
import { snapshot } from '../../helpers/snapshot.js';
import { REAL_URL } from '../../helpers/urls.js';
import { STORAGE_SPY, openClassic, spyLog, waitForLoaded } from '../classic/store-support.js';
import { THEME_FORCED } from '../../../src/theme/engine.js';
import { SWATCHES } from '../../../src/theme/presets.js';
import { THEME_WORDS } from '../../../src/ui/settings/theme-model.js';
import { CALENDAR_WORDS } from '../../../src/ui/calendar/model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import {
  brightestIn, cardOfApp, chipOf, colorTile, completedSummary, createdSwitch, darkestIn, moreOf, noWebGL, openAppearance, openEdit, openSettingsDialog,
  pixelAt, rail, scrollToTop, seedKeys, seedList, seedTiles, showCalendar, showWeek, storeIdle, storedList, storedSettings, taskDialog, themeState, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const PROJECT = 'forcedark';
const ONLY_FORCED = "needs Chromium's Force Dark: the forcedark project only";
const ACTIVE = 'hw.mp_active_theme_v1';
const THEMES = 'hw.mp_custom_themes_v1';
const SETTINGS = 'mp.settings';
const THEME_KEYS = [ACTIVE, THEMES, SETTINGS];
const NOW = new Date(2026, 11, 23, 10, 0, 0); // a Wednesday

// The page backgrounds as painted (dark ones are left as they are, and Soft Light's is painted only without forcing).
const BG = { 'soft-light': [246, 247, 251], midnight: [11, 18, 32], 'solar-warm': [15, 23, 32] };
/** What the browser paints a text color of `#00fa00` as. */
const PAINTED_BLACK = [0, 75, 0];

/**
 * The nine colors of FD2: the raw value, `--c` while forcing (`fdBg`), `--on-c` while forcing (`fdFg`: forced black is `#00fa00`) and `--on-c` without
 * forcing (`textOn`). Only the two very light ones change their color.
 */
const COLORS = [
  { name: 'Purple', raw: '#7c3aed', forced: '#7c3aed', on: '#ffffff', plain: '#ffffff' },
  { name: 'Mint', raw: '#6ee7b7', forced: '#6ee7b7', on: '#00fa00', plain: '#000000' },
  { name: 'Blue', raw: '#60a5fa', forced: '#60a5fa', on: '#00fa00', plain: '#000000' },
  { name: 'Amber', raw: '#f59e0b', forced: '#f59e0b', on: '#00fa00', plain: '#000000' },
  { name: 'Pink', raw: '#f472b6', forced: '#f472b6', on: '#00fa00', plain: '#000000' },
  { name: 'Red', raw: '#f87171', forced: '#f87171', on: '#00fa00', plain: '#000000' },
  { name: 'White', raw: '#ffffff', forced: '#cdcdcd', on: '#00fa00', plain: '#000000' },
  { name: 'Cream', raw: '#fef9c3', forced: '#d5d0a3', on: '#00fa00', plain: '#000000' },
  { name: 'Black', raw: '#000000', forced: '#000000', on: '#ffffff', plain: '#ffffff' },
];

// ----- helpers -----

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const event = (id, title, due, extra = {}) => item(id, title, { kind: 'event', due, ...extra });

const near = (pixel, want, tolerance = 3) => pixel.every((v, i) => Math.abs(v - want[i]) <= tolerance);
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgbText = (hex) => `rgb(${channels(hex).join(', ')})`;

/** WCAG contrast of two [r, g, b] pixels, the spec's own calculation. */
function contrast(a, b) {
  const lum = (c) => c.reduce((sum, v, i) => {
    const x = v / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  }, 0);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

async function openReal(page) {
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

const themeKeys = (page) => readLocal(page, THEME_KEYS);
const themeWrites = async (page) => (await spyLog(page)).filter((w) => THEME_KEYS.includes(w.key));
/** `--c` and `--on-c` as the element carries them inline. */
const pairOf = (locator) => locator.evaluate((el) => [el.style.getPropertyValue('--c'), el.style.getPropertyValue('--on-c')]);
/** The painted color of the bottom left corner, which is the page's background. */
async function corner(context, page) {
  const png = await page.screenshot({ animations: 'disabled' });
  return pixelAt(context, png, 2, page.viewportSize().height - 3);
}
/** A picture of the inside of an element, `x` and `y` px in from its sides: a rounded corner shows what is behind the element. */
async function inside(page, locator, x, y) {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  return page.screenshot({ animations: 'disabled', clip: { x: b.x + x, y: b.y + y, width: b.width - 2 * x, height: b.height - 2 * y } });
}
/** A picture of an element's own first text node and nothing else: a child's border in `currentColor` is painted dimmed, which is dark too. */
async function ownText(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  const clip = await locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el.firstChild);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { x, y, width, height };
  });
  return page.screenshot({ animations: 'disabled', clip });
}
const centerOf = async (locator) => {
  const b = await locator.boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
};
const settled = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  await (await boot).store.idle();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
});
const fire = (page, type) => page.evaluate((name) => {
  (name === 'focus' ? window : document).dispatchEvent(new Event(name));
}, type);
const forcingSwitch = async (context, page) => {
  const cdp = await context.newCDPSession(page);
  return (enabled) => cdp.send('Emulation.setAutoDarkModeOverride', { enabled });
};
const showList = (page) => page.getByRole('group', { name: CALENDAR_WORDS.view, exact: true }).getByRole('button', { name: CALENDAR_WORDS.list, exact: true }).click();
const tileOf = (page, id) => page.locator(`.theme-tile[data-theme-id="${id}"]`);
const toggleButton = (page) => page.getByRole('button', { name: 'Toggle light or dark theme', exact: true });
const closeDialog = async (page, dialog) => {
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
};

// ----- FD1 -----

test('FD1. Soft Light under forced dark wears the remembered Solar Warm from the first paint, and no key is written @forcedark', async ({ page, context }, testInfo) => {
  const forced = testInfo.project.name === PROJECT;
  const list = [item('t_fd_white', 'White task', { color: '#ffffff' }), item('t_fd_mint', 'Mint task', { color: '#6ee7b7' })];
  await seedList(page, list, { local: { [ACTIVE]: 'soft-light', [SETTINGS]: { lastDarkTheme: 'solar-warm' } } });
  const seeded = await themeKeys(page);
  await page.addInitScript(STORAGE_SPY);
  // every value `data-theme` had: a light first paint would be an old value even if a dark one followed it at once
  await page.addInitScript(() => {
    window.__modes = [];
    new MutationObserver((records) => {
      for (const r of records) window.__modes.push(r.oldValue, r.target.dataset.theme);
    }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-theme'] });
  });
  await openReal(page);

  const t = await themeState(page);
  expect({ id: t.id, shown: t.shown, forced: t.forced, mode: t.mode }).toEqual(
    forced ? { id: 'soft-light', shown: 'solar-warm', forced: true, mode: 'dark' } : { id: 'soft-light', shown: 'soft-light', forced: false, mode: 'light' },
  );
  const modes = await page.evaluate(() => window.__modes);
  expect(modes.length, 'the observer saw the theme being applied').toBeGreaterThan(0);
  expect(modes.includes('light'), `the modes seen: ${modes}`).toBe(!forced);
  const pixel = await corner(context, page);
  expect(near(pixel, BG[forced ? 'solar-warm' : 'soft-light']), `the page is painted ${pixel}`).toBe(true);

  for (const [title, raw, to] of [['White task', '#ffffff', '#cdcdcd'], ['Mint task', '#6ee7b7', '#6ee7b7']]) {
    expect((await pairOf(cardOfApp(page, title)))[0], `--c of ${title}`).toBe(forced ? to : raw);
  }

  const before = await snapshot(page);
  await fire(page, 'focus');
  await fire(page, 'visibilitychange');
  if (forced) {
    const setForced = await forcingSwitch(context, page);
    await setForced(false);
    await fire(page, 'focus');
    await expect.poll(async () => (await themeState(page)).shown).toBe('soft-light');
    await setForced(true);
    await fire(page, 'focus');
    await expect.poll(async () => (await themeState(page)).shown).toBe('solar-warm');
  }
  await settled(page);
  expect(isolationDiff(before, await snapshot(page)).filter((line) => !line.includes('files/b_shadow_')), 'nothing written').toEqual([]);
  expect(await themeWrites(page), 'no theme key was set or removed from the load on').toEqual([]);
  expect(await themeKeys(page), 'the theme keys are as seeded').toEqual(seeded);
});

// ----- FD2 -----

const DAYS = ['2026-12-23', '2026-12-23', '2026-12-24', '2026-12-24', '2026-12-25', '2026-12-25', '2026-12-26', '2026-12-26', '2026-12-27'];

async function openColors(page) {
  const list = COLORS.map((c, i) => event(`t_fd_${i}`, c.name, DAYS[i], { color: c.raw }));
  await seedList(page, list);
  await seedTiles(page, { colors: COLORS.map((c) => c.raw) });
  await page.clock.setFixedTime(NOW);
  await openReal(page);
}

/** The label of a color in the Set color menu: a swatch's name, else the saved color. */
const menuLabel = (raw) => SWATCHES.find((s) => s.value === raw)?.name ?? TILE_WORDS.menuColor(raw);

test('FD2. user colors are painted as set or a little darker with readable texts, and what is stored is the raw color @forcedark', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== PROJECT, ONLY_FORCED);
  await openColors(page);
  expect((await themeState(page)).forced).toBe(true);
  const listBefore = await storedList(page);
  const tilesBefore = (await readLocal(page, ['mp.tiles']))['mp.tiles'];

  // the card's strip and the month of its date
  for (const c of COLORS) {
    const card = cardOfApp(page, c.name);
    expect(await pairOf(card), `the card of ${c.name}`).toEqual([c.forced, c.on]);
    await expect(card.locator('.datebadge b'), `the month of ${c.name}`).toHaveCSS('background-color', rgbText(c.forced));
    await expect(card.locator('.datebadge b'), `the month of ${c.name}`).toHaveCSS('color', rgbText(c.on));
  }
  await scrollToTop(page);
  const strips = [];
  for (const c of COLORS) strips.push(await centerOf(cardOfApp(page, c.name).locator('.strip')));
  const stripPixels = await pixelAt(context, await page.screenshot({ fullPage: true, animations: 'disabled' }), strips);
  COLORS.forEach((c, i) => expect(near(stripPixels[i], channels(c.forced)), `the strip of ${c.name} is painted ${stripPixels[i]}`).toBe(true));
  // the month's text on Mint: its darkest pixel is the forced black as painted (black text would be painted white)
  const month = await darkestIn(context, await inside(page, cardOfApp(page, 'Mint').locator('.datebadge b'), 6, 2));
  expect(near(month, PAINTED_BLACK, 20), `the darkest pixel of Mint's month is ${month}`).toBe(true);

  // the rail
  await rail(page);
  for (const c of COLORS) {
    const row = page.locator('.rail-body button.up').filter({ has: page.locator(`b:text-is(${JSON.stringify(c.name)})`) });
    expect(await pairOf(row), `the rail row of ${c.name}`).toEqual([c.forced, c.on]);
  }

  // the Set color menu
  await cardOfApp(page, 'Mint').hover();
  await moreOf(page, 'Mint').click();
  const menu = page.getByRole('menu', { name: 'More actions for Mint', exact: true });
  for (const c of COLORS) {
    expect(await pairOf(menu.getByRole('menuitemradio', { name: menuLabel(c.raw), exact: true })), `the menu's ${c.name}`).toEqual([c.forced, c.on]);
  }
  await closeDialog(page, menu);

  // a color tile in the task dialog
  await openEdit(page, 'Mint');
  const task = taskDialog(page);
  for (const c of COLORS) expect(await pairOf(colorTile(task, c.raw)), `the dialog's tile ${c.name}`).toEqual([c.forced, c.on]);
  const points = [];
  await colorTile(task, COLORS[0].raw).scrollIntoViewIfNeeded();
  for (const c of COLORS) {
    const box = await colorTile(task, c.raw).boundingBox();
    points.push([box.x + 6, box.y + box.height / 2]); // left of the pressed tile's check mark
  }
  const tilePixels = await pixelAt(context, await page.screenshot({ animations: 'disabled' }), points);
  COLORS.forEach((c, i) => expect(near(tilePixels[i], channels(c.forced)), `the tile ${c.name} is painted ${tilePixels[i]}`).toBe(true));
  await closeDialog(page, task);

  // a color tile in Settings
  const settings = await openSettingsDialog(page);
  for (const c of COLORS) expect(await pairOf(colorTile(settings, c.raw)), `Settings' tile ${c.name}`).toEqual([c.forced, c.on]);
  await closeDialog(page, settings);

  // a chip in Month and in Week
  await showCalendar(page);
  for (const c of COLORS) expect(await pairOf(chipOf(page.locator('#calendar td'), c.name)), `the month's chip ${c.name}`).toEqual([c.forced, c.on]);
  await showWeek(page);
  for (const c of COLORS) expect(await pairOf(chipOf(page.locator('#calendar ul.week'), c.name)), `the week's chip ${c.name}`).toEqual([c.forced, c.on]);

  // nothing above wrote an item or a tile
  expect(await storedList(page)).toEqual(listBefore);
  expect((await readLocal(page, ['mp.tiles']))['mp.tiles']).toBe(tilesBefore);

  // ----- what is stored is the raw color: Set color, a tile, a default color, a title edit -----
  await showList(page);
  const colorOf = async (title) => (await storedList(page)).find((x) => x.title === title).color;

  // Set color from the card's menu: the two colors that fdBg changes
  for (const [title, raw] of [['Mint', '#ffffff'], ['Blue', '#fef9c3']]) {
    await cardOfApp(page, title).hover();
    await moreOf(page, title).click();
    await page.getByRole('menu', { name: `More actions for ${title}`, exact: true }).getByRole('menuitemradio', { name: menuLabel(raw), exact: true }).click();
    await expect.poll(() => colorOf(title), `Set color on ${title}`).toBe(raw);
  }

  // a color tile picked and saved in the task dialog
  await openEdit(page, 'Amber');
  const amber = taskDialog(page);
  await colorTile(amber, '#fef9c3').click();
  await amber.getByRole('button', { name: TASK_WORDS.save, exact: true }).click();
  await expect(amber).toHaveCount(0);
  await expect.poll(() => colorOf('Amber'), 'a tile picked and saved').toBe('#fef9c3');

  // a default color picked in Settings
  const general = await openSettingsDialog(page);
  await colorTile(general, '#ffffff').click();
  await expect.poll(async () => (await storedSettings(page))?.defaultColor, 'the default color').toBe('#ffffff');
  await closeDialog(page, general);

  // a title edit of a white task leaves its color
  await openEdit(page, 'White');
  await taskDialog(page).getByRole('textbox', { name: 'Title', exact: true }).fill('White renamed');
  await taskDialog(page).getByRole('button', { name: TASK_WORDS.save, exact: true }).click();
  await expect(taskDialog(page)).toHaveCount(0);
  await expect.poll(async () => (await storedList(page)).find((x) => x.id === 't_fd_6')?.title).toBe('White renamed');
  expect(await colorOf('White renamed'), 'the title edit left the color').toBe('#ffffff');

  expect((await readLocal(page, ['mp.tiles']))['mp.tiles'], 'the saved colors are byte-equal').toBe(tilesBefore);
});

// ----- FD3 -----

/** The theme on the page, a card, a chip of the (hidden) calendar and a tile of the open dialog, for a white event. */
async function expectFollows(page, forced, label) {
  const color = forced ? '#cdcdcd' : '#ffffff';
  await expect.poll(async () => (await themeState(page)).shown, label).toBe(forced ? 'solar-warm' : 'soft-light');
  await expect(page.locator('html'), label).toHaveAttribute('data-theme', forced ? 'dark' : 'light');
  expect((await pairOf(cardOfApp(page, 'White')))[0], `${label}: the card`).toBe(color);
  expect((await pairOf(chipOf(page.locator('#calendar td'), 'White')))[0], `${label}: the chip`).toBe(color);
  expect((await pairOf(colorTile(taskDialog(page), '#ffffff')))[0], `${label}: the tile`).toBe(color);
}

test('FD3. forced dark starting and stopping is noticed at a change of preference, a focus and a visibility change, and 🌗 after an unnoticed stop only shows the theme @forcedark', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== PROJECT, ONLY_FORCED);
  await seedList(page, [event('t_fd_w', 'White', '2026-12-24', { color: '#ffffff' })], { local: { [ACTIVE]: 'soft-light', [SETTINGS]: { lastDarkTheme: 'solar-warm' } } });
  await seedTiles(page, { colors: ['#ffffff'] });
  const seeded = await themeKeys(page);
  await page.addInitScript(STORAGE_SPY);
  await page.clock.setFixedTime(NOW);
  await openReal(page);
  await showCalendar(page);
  await showList(page);
  await openEdit(page, 'White');
  await expectFollows(page, true, 'at the start');
  // the view switch above stored the view in mp.settings: from here on nothing writes a theme key or mp.settings
  await settled(page);
  const from = (await spyLog(page)).length;

  // the system preference goes dark (Chromium then leaves the page alone) and light again
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectFollows(page, false, 'the preference turns dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expectFollows(page, true, 'the preference turns light');

  // forcing turned off and on with no event of its own, noticed at a focus, then at a visibility change
  const setForced = await forcingSwitch(context, page);
  for (const type of ['focus', 'visibilitychange']) {
    await setForced(false);
    await fire(page, type);
    await expectFollows(page, false, `off, then ${type}`);
    await setForced(true);
    await fire(page, type);
    await expectFollows(page, true, `on, then ${type}`);
  }
  await closeDialog(page, taskDialog(page));

  // forcing stops unnoticed: the page still wears the fallback, and 🌗 only brings the user's light theme back
  await setForced(false);
  expect((await themeState(page)).shown).toBe('solar-warm');
  await toggleButton(page).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const t = await themeState(page);
  expect({ id: t.id, shown: t.shown, forced: t.forced }).toEqual({ id: 'soft-light', shown: 'soft-light', forced: false });
  await settled(page);
  expect(await page.locator('.toast').count(), 'no toast').toBe(0);
  expect((await spyLog(page)).slice(from).filter((w) => THEME_KEYS.includes(w.key)), 'no theme key and no mp.settings was written').toEqual([]);
  expect((await themeKeys(page))[ACTIVE]).toBe(seeded[ACTIVE]);
  expect((await themeKeys(page))[THEMES]).toBe(seeded[THEMES]);
  expect((await storedSettings(page)).lastDarkTheme).toBe('solar-warm');
  expect((await storedSettings(page)).lastLightTheme).toBeUndefined();
});

// ----- FD4 -----

test('FD4. Appearance says what is shown, a light tile still picks, 🌗 stores nothing, and a light draft keeps its true colors @forcedark', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== PROJECT, ONLY_FORCED);
  await seedList(page, [item('t_fd4', 'A task')], { local: { [ACTIVE]: 'soft-light' } });
  await page.addInitScript(STORAGE_SPY);
  await openReal(page);
  let dialog = await openAppearance(page);
  const note = page.locator('#mp-themes-forced');
  await expect(note).toHaveText(THEME_WORDS.forced + THEME_WORDS.forcedKept('Soft Light', 'Midnight'));
  await expect(tileOf(page, 'soft-light')).toHaveAccessibleDescription(THEME_WORDS.forced + THEME_WORDS.forcedKept('Soft Light', 'Midnight'));

  // a light theme's tile is painted light
  const swatches = tileOf(page, 'soft-light').locator('.sw4 i');
  const wanted = ['#ccccd0', '#cdcdcd', '#6d28d9', '#047857'];
  for (const [i, hex] of wanted.entries()) await expect(swatches.nth(i)).toHaveCSS('background-color', rgbText(hex));
  await tileOf(page, 'soft-light').scrollIntoViewIfNeeded();
  const points = [];
  for (let i = 0; i < wanted.length; i++) points.push(await centerOf(swatches.nth(i)));
  const pixels = await pixelAt(context, await page.screenshot({ animations: 'disabled' }), points);
  wanted.forEach((hex, i) => expect(near(pixels[i], channels(hex)), `swatch ${i} is painted ${pixels[i]}`).toBe(true));

  // a light tile's click stores the active key and lastLightTheme only; the page stays, the note names both
  await tileOf(page, 'arctic-frost').click();
  await expect.poll(async () => (await themeKeys(page))[ACTIVE]).toBe('arctic-frost');
  await settled(page);
  const settings = await storedSettings(page);
  expect(settings.lastLightTheme).toBe('arctic-frost');
  expect(Object.hasOwn(settings, 'lastDarkTheme'), 'no lastDarkTheme was stored').toBe(false);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect((await themeState(page)).shown).toBe('midnight');
  const kept = THEME_WORDS.forced + THEME_WORDS.forcedKept('Arctic Frost', 'Midnight');
  await expect(note).toHaveText(kept);
  await expect(tileOf(page, 'arctic-frost')).toHaveAccessibleDescription(kept);
  await expect(tileOf(page, 'midnight')).not.toHaveAttribute('aria-describedby');
  await closeDialog(page, dialog);

  // 🌗 says why and stores nothing
  const before = await themeKeys(page);
  await toggleButton(page).click();
  await expect(page.locator('.toast')).toHaveText(THEME_FORCED);
  await settled(page);
  expect(await themeKeys(page), 'no theme key was written').toEqual(before);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // a light draft: the page stays, the hint says so, and Save stores the colors as typed
  dialog = await openAppearance(page);
  const editor = dialog.locator('.theme-editor');
  const accent = editor.getByRole('group', { name: 'Brand', exact: true }).getByLabel('Accent', { exact: true });
  await accent.fill('#fef9c3');
  await expect(editor.locator('p.hint-line').first()).toHaveText(THEME_WORDS.hintForced('Arctic Frost', false));
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect((await themeState(page)).shown, 'the draft is not shown').toBe('midnight');
  await editor.getByRole('button', { name: THEME_WORDS.save, exact: true }).click();
  await expect.poll(async () => (await readLocal(page, [THEMES]))[THEMES] !== undefined, 'the theme was saved').toBe(true);
  const [saved] = JSON.parse((await readLocal(page, [THEMES]))[THEMES]);
  expect([saved.vars['--accent'], saved.vars['--surface'], saved.vars['--bg']]).toEqual(['#fef9c3', '#ffffff', '#f0f9ff']);
  await expect.poll(async () => (await themeKeys(page))[ACTIVE]).toBe(saved.id);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

// ----- FD5 -----

test.describe('FD5 with a dark system preference', () => {
  test.use({ colorScheme: 'dark' });

  test('FD5. under a dark preference the browser leaves the app alone, so light themes stay and colors are raw @forcedark', async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== PROJECT, ONLY_FORCED);
    await seedList(page, [item('t_fd5', 'White task', { color: '#ffffff' })], { local: { [ACTIVE]: 'soft-light' } });
    await openReal(page);

    for (const [id, mode] of [['soft-light', 'light'], ['midnight', 'dark']]) {
      if (id !== 'soft-light') {
        const dialog = await openAppearance(page);
        await tileOf(page, id).click();
        await closeDialog(page, dialog);
        await settled(page);
      }
      const t = await themeState(page);
      expect({ id: t.id, shown: t.shown, forced: t.forced, mode: t.mode }).toEqual({ id, shown: id, forced: false, mode });
      const pixel = await corner(context, page);
      expect(near(pixel, BG[id]), `${id} is painted ${pixel}`).toBe(true);
      expect(await pairOf(cardOfApp(page, 'White task'))).toEqual(['#ffffff', '#000000']);
    }
    await openAppearance(page);
    await expect(page.locator('#mp-themes-forced')).toBeHidden();
  });
});

// ----- FD6 -----

const DARK_CASES = [
  // theme, is its "+ New" text dark (and then judged), the color of its completed text as painted
  { id: 'high-contrast', newDark: true, completed: null },
  { id: 'solar-warm', newDark: true, completed: [250, 123, 34] },
  { id: 'coffee-house', newDark: false, completed: null },
];

test("FD6. the dark themes' hard places under forced dark: button text, the knob, the opened day's ring and accent text stay readable @forcedark", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== PROJECT, ONLY_FORCED);
  await page.clock.setFixedTime(NOW);
  for (const theme of DARK_CASES) {
    const list = [
      event('t_fd6_e', 'Team sync', '2026-12-24', { color: '#6d28d9' }),
      item('t_fd6_d', 'Done thing', { completed: true, completedAt: new Date(2026, 11, 22, 12, 0).getTime() }),
    ];
    await seedList(page, list, { local: { [ACTIVE]: theme.id, [SETTINGS]: { showCreated: true } } });
    await openReal(page);
    const state = await themeState(page);
    expect({ shown: state.shown, forced: state.forced }, theme.id).toEqual({ shown: theme.id, forced: true });

    // the primary button's text
    const newButton = page.locator('#new-button');
    if (theme.newDark) {
      await expect(newButton).toHaveCSS('color', 'rgb(0, 250, 0)');
      const darkest = await darkestIn(context, await ownText(page, newButton));
      expect(near(darkest, PAINTED_BLACK, 20), `${theme.id}: the darkest pixel of + New is ${darkest}`).toBe(true);
    }

    // the checked switch's knob
    const dialog = await openSettingsDialog(page);
    const knobSwitch = createdSwitch(dialog);
    await expect(knobSwitch).toBeChecked();
    await knobSwitch.scrollIntoViewIfNeeded();
    const box = await knobSwitch.boundingBox();
    const knobAt = [box.x + 29, box.y + 11]; // the knob's center: 1 px border, 2 px in, moved 18 px, 16 px wide
    const knob = await pixelAt(context, await page.screenshot({ animations: 'disabled' }), knobAt[0], knobAt[1]);
    expect(near(knob, [0, 0, 0]), `${theme.id}: the knob is painted ${knob}`).toBe(true);
    await closeDialog(page, dialog);

    if (theme.completed !== null) {
      await completedSummary(page).click();
      const text = cardOfApp(page, 'Done thing').locator('.metaline .completed');
      await expect(text).toHaveCSS('color', `rgb(${theme.completed.join(', ')})`);
      const brightest = await brightestIn(context, await text.screenshot({ animations: 'disabled' }));
      expect(near(brightest, theme.completed, 8), `the brightest pixel of the completed text is ${brightest}`).toBe(true);
    }

    // the ring of the day opened from the rail
    await rail(page);
    await page.locator('.rail-body button.mwd[data-date="2026-12-24"]').click();
    const day = page.locator('#calendar li.wday.hl');
    await expect(day).toHaveAttribute('data-date', '2026-12-24');
    await day.scrollIntoViewIfNeeded();
    const at = await day.boundingBox();
    const [ring, surface] = await pixelAt(context, await page.screenshot({ animations: 'disabled' }), [
      [at.x + 1, at.y + at.height * 0.75],
      [at.x + 5, at.y + at.height * 0.75],
    ]);
    expect(contrast(ring, surface), `${theme.id}: the ring ${ring} on the day ${surface}`).toBeGreaterThanOrEqual(3);
  }
});

// ----- FD7 -----

test('FD7. without the flag, neither a color scheme nor forced colors is taken for forced dark @smoke', async ({ page }) => {
  await seedKeys(page, { [ACTIVE]: 'soft-light' });
  for (const colorScheme of ['light', 'dark']) {
    for (const forcedColors of ['none', 'active']) {
      await page.emulateMedia({ colorScheme, forcedColors });
      await page.goto(REAL_URL);
      expect(await waitBooted(page)).toBe('ready');
      const t = await themeState(page);
      expect({ forced: t.forced, shown: t.shown }, `${colorScheme}, forced colors ${forcedColors}`).toEqual({ forced: false, shown: 'soft-light' });
    }
  }
});

// ----- FD8 -----

test('FD8. side by side: classic and another tab change the theme while the forced page shows its fallback, and nothing is written back @forcedark', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== PROJECT, ONLY_FORCED);
  await seedList(page, [item('t_fd8', 'A task')], { local: { [ACTIVE]: 'solar-warm', [SETTINGS]: { lastDarkTheme: 'solar-warm' } } });
  await page.addInitScript(STORAGE_SPY);
  await openReal(page);
  const second = await context.newPage();
  await second.addInitScript(STORAGE_SPY);
  await openReal(second);
  const classic = await openClassic(context);
  await classic.addInitScript(STORAGE_SPY);
  await classic.reload();
  await waitForLoaded(classic);

  // classic picks a light theme: the forced page keeps its dark theme on show, and writes nothing
  await classic.evaluate(() => selectTheme('soft-light'));
  await expect.poll(async () => (await themeState(page)).id).toBe('soft-light');
  const t = await themeState(page);
  expect({ shown: t.shown, mode: t.mode, forced: t.forced }).toEqual({ shown: 'solar-warm', mode: 'dark', forced: true });
  const dialog = await openAppearance(page);
  await expect(page.locator('#mp-themes-forced')).toHaveText(THEME_WORDS.forced + THEME_WORDS.forcedKept('Soft Light', 'Solar Warm'));
  await settled(page);
  expect(await themeWrites(page), 'the forced page wrote no theme key').toEqual([]);

  // a light tile clicked here: the other tab follows with its own fallback and writes nothing, and classic has the picked theme active
  const classicWritesBefore = (await spyLog(classic)).length;
  await tileOf(page, 'arctic-frost').click();
  await expect.poll(async () => (await themeState(second)).id, 'the other tab follows').toBe('arctic-frost');
  const other = await themeState(second);
  expect({ shown: other.shown, mode: other.mode }).toEqual({ shown: 'solar-warm', mode: 'dark' });
  await expect.poll(() => classic.evaluate(() => state.themeSystem.activeThemeId), 'classic follows').toBe('arctic-frost');
  await settled(second);
  await settled(page);
  expect(await themeWrites(second), 'the other tab wrote no theme key').toEqual([]);
  expect((await spyLog(classic)).slice(classicWritesBefore).filter((w) => THEME_KEYS.includes(w.key)), 'classic wrote no theme key').toEqual([]);
  expect((await readLocal(page, [ACTIVE]))[ACTIVE]).toBe('arctic-frost');
  await closeDialog(page, dialog);
});
