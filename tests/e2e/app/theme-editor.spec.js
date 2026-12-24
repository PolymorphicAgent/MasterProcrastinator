// The theme editor, Settings > Appearance (v1.6.0, items 6 to 9; TE1 to TE9 of the brief). Real-mode tests on seeded profiles that have dismissed the
// first-load dialogs, each after ready, with `guard()` and no allowance. Colors are typed into the native color inputs (Playwright's `fill`, which
// dispatches `input` as a picker does); Playwright gives a color input the role `textbox`.
//
// TE1 to TE6 run in the three Chromium projects, TE1 also in Firefox and WebKit (@smoke: its profile is empty, so WebKit's store is writable). TE7, TE8
// and TE9 run in desktop only, each with its reason. Tabs and classic side by side are theme-tabs.spec.js'; the particle field is particles.spec's Q15.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   TE1  `edit()` without `theme.preview` (the page does not follow the color)
//   TE2  the shadow picker's arrow keys without `preventDefault` (the panel scrolls)
//   TE3  `dispose()` without `theme.preview(null)` (a closed editor leaves its look on the page)
//   TE4  an overwrite built without the fresh entry's own fields (the unknown fields are lost)
//   TE5  the focus after a rebuild looked for on the tile only, not on its × (the focus is lost after a delete by ×)
//   TE6  `themeFile` without the shadow (the imported theme looks different)
//   TE7  a preview's repaint taken for a load (`applied` without the `cur === handled` check: the first color is lost)
//   TE8  the sample card not `inert` (its buttons are Tab stops)
//   TE9  Enter in the name made to save

import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { snapshot } from '../../helpers/snapshot.js';
import { LOADED, openClassic } from '../classic/store-support.js';
import { PRESETS } from '../../../src/theme/presets.js';
import { THEME_NOT_SAVED } from '../../../src/theme/engine.js';
import { THEME_VARS } from '../../../src/core/themeschema.js';
import { THEME_WORDS } from '../../../src/ui/settings/theme-model.js';
import { readOnlyText } from '../../../src/ui/list-model.js';
import { noWebGL, openAppearance, seedFixtureLocal, seedKeys, storeIdle, themeState, waitBooted } from './support.js';

// No WebGL (tests/unit/app-webgl.test.js): the particle field is Q15's subject, not this spec's.
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const ACTIVE = 'hw.mp_active_theme_v1';
const THEMES = 'hw.mp_custom_themes_v1';
const MIDNIGHT = PRESETS.find((p) => p.id === 'midnight');
const FIXTURE = JSON.parse(fs.readFileSync(new URL('../../fixtures/v2-themes.json', import.meta.url), 'utf8')).local;
const [TH1, TH2, TH3] = FIXTURE[THEMES];

/** F3's labels, by variable, in the order of the editor's inputs. */
const COLOR_NAMES = Object.freeze({
  '--bg': 'Background', '--surface': 'Surface', '--surface-2': 'Surface 2', '--border': 'Border', '--text': 'Text', '--muted': 'Muted', '--link': 'Links',
  '--primary': 'Primary', '--primary-500': 'Primary 500 (hover)', '--accent': 'Accent', '--ring': 'Ring',
});

/** A custom theme in classic's shape, with every variable. */
const customTheme = (id, name, extra = {}) => ({
  id, name, description: 'Custom theme', isPreset: false, vars: { ...MIDNIGHT.vars }, particles: { ...MIDNIGHT.particles }, ...extra,
});

// ----- helpers -----

async function openReal(page, local = {}) {
  await seedKeys(page, local);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

/** Open Settings on Appearance; resolves the dialog and the editor in it. */
async function openEditor(page) {
  const dialog = await openAppearance(page);
  const editor = dialog.locator('.theme-editor');
  await expect(editor).toBeVisible();
  return { dialog, editor };
}

const color = (editor, name) => editor.getByRole('textbox', { name, exact: true });
const nameInput = (editor) => editor.getByRole('textbox', { name: THEME_WORDS.nameLabel, exact: true });
const button = (editor, name) => editor.getByRole('button', { name, exact: true });
const saveButton = (editor) => button(editor, THEME_WORDS.save);
const opacity = (editor) => editor.getByRole('slider', { name: THEME_WORDS.particleOpacity, exact: true });
const circle = (editor) => editor.getByRole('application', { name: THEME_WORDS.shadowDirection, exact: true });
const tileOf = (scope, id) => scope.locator(`.theme-tile[data-theme-id="${id}"]`);
const tileNamed = (scope, name) => scope.locator('.theme-tile').filter({ has: scope.page().getByText(name, { exact: true }) });
/** A custom tile's ×, shown: the pointer goes over its tile first (without hover it is out of sight). */
async function crossOf(dialog, theme) {
  await tileOf(dialog, theme.id).hover();
  return dialog.getByRole('button', { name: THEME_WORDS.remove(theme.name), exact: true });
}
const toast = (page) => page.locator('.toast .toast-text');
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const question = (page, name) => page.getByRole('dialog', { name: THEME_WORDS.replaceTitle(name), exact: true });

/** An inline property of `<html>`, '' when it is not set. */
const prop = (page, name) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name);
/** What `<html>` wears: its whole inline style and its mode. */
const htmlLook = (page) => page.evaluate(() => ({ style: document.documentElement.getAttribute('style'), mode: document.documentElement.getAttribute('data-theme') }));

const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const storedThemes = async (page) => JSON.parse((await rawOf(page, THEMES)) ?? '[]');
const themeNamed = async (page, name) => (await storedThemes(page)).find((t) => t.name === name);
const themeKeys = (page) => readLocal(page, [THEMES, ACTIVE]);

/** Save the editor's draft under `name` and wait for the toast. */
async function saveAs(page, editor, name) {
  await nameInput(editor).fill(name);
  await saveButton(editor).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.saved(name));
}

/** Press "Export theme" and read the download: its name, its text and that parsed. */
async function exportTheme(page, editor) {
  const [download] = await Promise.all([page.waitForEvent('download'), button(editor, THEME_WORDS.exportTheme).click()]);
  const text = fs.readFileSync(await download.path(), 'utf8');
  return { name: download.suggestedFilename(), text, data: JSON.parse(text) };
}

/** Press "Import theme…" and hand the chooser one file. */
async function importText(page, editor, text, name = 'theme.json') {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(editor, THEME_WORDS.importTheme).click()]);
  await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
}

/** Drag from the circle's center to (x, y) of the viewport. `dy` is measured from the center. */
async function dragCircle(page, editor, toX, dy = 0) {
  const svg = circle(editor);
  await svg.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = await svg.boundingBox();
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move((center.x + toX) / 2, center.y + dy / 2);
  await page.mouse.move(toX, center.y + dy);
  await page.mouse.up();
}

/** The scroll of the shown Settings panel. */
const panelScroll = (dialog) => dialog.locator('.spanel:not([hidden])').evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));

// ----- TE1 -----

test('TE1. a color shows on the whole page and is not stored; Save stores classic\'s shape, picks it, and a reload shows it @smoke', async ({ page }) => {
  await openReal(page);
  expect((await themeState(page)).id).toBe('midnight');
  const { dialog, editor } = await openEditor(page);
  await expect(editor.getByText(THEME_WORDS.hintPreset('Midnight'), { exact: true })).toBeVisible();

  await color(editor, 'Primary').fill('#ff8800');
  expect(await prop(page, '--primary'), 'the page follows the input').toBe('#ff8800');
  await storeIdle(page);
  expect(await themeKeys(page), 'a preview stores nothing').toEqual({});

  await saveAs(page, editor, 'My theme');
  const list = await storedThemes(page);
  expect(list).toHaveLength(1);
  const [entry] = list;
  expect(Object.keys(entry)).toEqual(['id', 'name', 'description', 'isPreset', 'vars', 'particles']);
  expect(entry).toMatchObject({ name: 'My theme', description: 'Custom theme', isPreset: false, particles: MIDNIGHT.particles });
  expect(entry.id).toMatch(/^custom_/);
  expect(entry.vars).toEqual({ ...MIDNIGHT.vars, '--primary': '#ff8800' });
  await expect.poll(() => rawOf(page, ACTIVE), 'the save picks what it stored').toBe(entry.id);
  await expect(tileOf(dialog, entry.id)).toHaveAttribute('aria-pressed', 'true');
  await expect(tileNamed(dialog, 'My theme')).toHaveCount(1);
  await expect(editor.getByText(THEME_WORDS.hintCustom('My theme'), { exact: true })).toBeVisible();

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  const after = await themeState(page);
  expect(after.id).toBe(entry.id);
  expect(after.source).toBe('stored');
  expect(after.props['--primary']).toBe('#ff8800');
});

// ----- TE2 -----

test('TE2. all eleven colors, the particle opacity and color and the shadow, by drag and by arrow keys, reach the page and then the entry', async ({ page }) => {
  await openReal(page);
  const { dialog, editor } = await openEditor(page);

  const chosen = {};
  for (const [i, name] of THEME_VARS.entries()) {
    const hex = `#${(0x102030 + i * 0x0b1307).toString(16).padStart(6, '0')}`;
    chosen[name] = hex;
    await color(editor, COLOR_NAMES[name]).fill(hex);
    expect(await prop(page, name), name).toBe(hex);
  }
  await color(editor, THEME_WORDS.particleColor).fill('#ff0000');
  await opacity(editor).fill('40');
  await expect(opacity(editor)).toHaveAttribute('aria-valuetext', '40%');

  // a drag that ends far outside the circle: the dot stays at the rim (straight right: 92 units, 18 px, blur 21)
  await dragCircle(page, editor, page.viewportSize().width - 2);
  await expect(dialog, 'a drag out of the dialog leaves it open').toBeVisible();
  expect(await prop(page, '--card-shadow')).toBe('18px 0px 21px #00000044');
  await color(editor, THEME_WORDS.shadowColor).fill('#ff0000');
  expect(await prop(page, '--card-shadow')).toBe('18px 0px 21px #ff000044');

  // the arrow keys move the dot and never scroll the panel, at the rim either
  await circle(editor).focus();
  const before = await panelScroll(dialog);
  expect(before.top, 'the panel could scroll up').toBeGreaterThan(0);
  expect(before.top, 'the panel could scroll down').toBeLessThan(before.max);
  for (const [key, shadow] of [
    ['ArrowUp', '18px -1px 21px #ff000044'], ['ArrowLeft', '17px -1px 21px #ff000044'], ['ArrowDown', '17px 0px 21px #ff000044'],
    ['ArrowRight', '18px 0px 21px #ff000044'],
  ]) {
    await page.keyboard.press(key);
    expect(await prop(page, '--card-shadow'), key).toBe(shadow);
    await page.waitForTimeout(200); // a negative check: a keyboard scroll is animated, so give it time to happen
    expect((await panelScroll(dialog)).top, `${key}: the panel's scroll`).toBe(before.top);
  }

  // Default shadow takes it off; an arrow then moves from the default dot
  await button(editor, THEME_WORDS.defaultShadow).click();
  expect(await prop(page, '--card-shadow')).toBe('');
  await expect(circle(editor)).toHaveAccessibleDescription(THEME_WORDS.defaultShadow);
  await circle(editor).focus();
  await page.keyboard.press('ArrowDown');
  expect(await prop(page, '--card-shadow')).toBe('0px 5px 15px #00000044');
  await expect(circle(editor)).toHaveAccessibleDescription('5 px down, blur 15 px');

  await saveAs(page, editor, 'Everything');
  const entry = await themeNamed(page, 'Everything');
  expect(entry.vars).toEqual(chosen);
  expect(entry.particles).toEqual({ h: 0, s: 1, l: 0.5, opacity: 0.4 });
  expect(entry.shadow).toBe('0px 5px 15px #00000044');
  for (const name of THEME_VARS) expect(await prop(page, name), `${name} after the save`).toBe(chosen[name]);
  expect(await prop(page, '--card-shadow')).toBe('0px 5px 15px #00000044');
});

// ----- TE3 -----

test('TE3. a changed editor closed by Done, ✕ or Esc, or Reset, leaves the page and the whole storage as they were', async ({ page }) => {
  await openReal(page, { [THEMES]: [customTheme('custom_te3', 'Kept')] });
  await storeIdle(page);
  const look = await htmlLook(page);
  const stored = await snapshot(page);

  const change = async (editor) => {
    await color(editor, 'Primary').fill('#ff8800');
    await color(editor, 'Background').fill('#fafafa');
    await circle(editor).focus();
    await page.keyboard.press('ArrowRight');
    await nameInput(editor).fill('Not saved');
    expect(await prop(page, '--primary'), 'the change is on the page').toBe('#ff8800');
    expect(await htmlLook(page)).not.toEqual(look);
  };

  for (const [way, close] of [
    ['Done', (dialog) => dialog.getByRole('button', { name: 'Done', exact: true }).click()],
    ['✕', (dialog) => dialog.getByRole('button', { name: 'Close', exact: true }).click()],
    ['Esc', () => page.keyboard.press('Escape')],
  ]) {
    const { dialog, editor } = await openEditor(page);
    await change(editor);
    await close(dialog);
    await expect(dialog, way).toHaveCount(0);
    expect(await htmlLook(page), `${way}: the page is as before`).toEqual(look);
    await storeIdle(page);
    expect(await snapshot(page), `${way}: nothing was written`).toEqual(stored);
  }

  const { editor } = await openEditor(page);
  await expect(color(editor, 'Primary'), 'a new open starts from the current theme').toHaveValue(MIDNIGHT.vars['--primary']);
  await change(editor);
  await button(editor, THEME_WORDS.reset).click();
  expect(await htmlLook(page), 'Reset: the page is as before').toEqual(look);
  await expect(color(editor, 'Primary')).toHaveValue(MIDNIGHT.vars['--primary']);
  await expect(color(editor, 'Background')).toHaveValue(MIDNIGHT.vars['--bg']);
  await expect(nameInput(editor)).toHaveValue('');
  await storeIdle(page);
  expect(await snapshot(page), 'Reset: nothing was written').toEqual(stored);
});

// ----- TE4 -----

test('TE4. an overwrite is asked first: Cancel changes nothing, Replace keeps unknown fields and the other entries; an unreadable value is named', async ({ page }) => {
  await seedFixtureLocal(page, 'v2-themes');
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const { dialog, editor } = await openEditor(page);
  const before = await rawOf(page, THEMES);

  // th2 is the active theme: the editor holds it
  await expect(nameInput(editor)).toHaveValue(TH2.name);
  await color(editor, 'Accent').fill('#00ff00');
  await saveButton(editor).click();
  const ask = question(page, TH2.name);
  await expect(ask).toContainText(THEME_WORDS.replaceText);
  await expect(ask).not.toContainText(THEME_WORDS.replaceChanged);
  await ask.getByRole('button', { name: THEME_WORDS.cancel, exact: true }).click();
  await expect(ask).toHaveCount(0);
  await storeIdle(page);
  expect(await rawOf(page, THEMES), 'Cancel: the bytes stay').toBe(before);
  expect(await prop(page, '--accent'), 'Cancel: the change stays in the editor').toBe('#00ff00');

  await saveButton(editor).click();
  await question(page, TH2.name).getByRole('button', { name: THEME_WORDS.replace, exact: true }).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.saved(TH2.name));
  const second = await rawOf(page, THEMES);
  const [a, b, c] = JSON.parse(second);
  expect(b.id).toBe(TH2.id);
  expect(b.v2, 'the unknown object stays').toEqual(TH2.v2);
  expect(b.shadow).toBe(TH2.shadow);
  expect(b.vars['--accent']).toBe('#00ff00');
  expect(Object.keys(b.vars).sort()).toEqual([...THEME_VARS].sort());
  expect(second, 'the other entries byte for byte').toContain(JSON.stringify(TH1));
  expect(second).toContain(JSON.stringify(TH3));
  expect([a, c]).toEqual([TH1, TH3]);

  // th3: an unknown top-level field and unknown variables
  await tileOf(dialog, TH3.id).click();
  await expect(nameInput(editor)).toHaveValue(TH3.name);
  await color(editor, 'Accent').fill('#ff00ff');
  await saveButton(editor).click();
  await question(page, TH3.name).getByRole('button', { name: THEME_WORDS.replace, exact: true }).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.saved(TH3.name));
  const third = await rawOf(page, THEMES);
  const after = JSON.parse(third);
  expect(after).toHaveLength(3);
  expect(after[2].futureTopLevel).toEqual(TH3.futureTopLevel);
  expect(after[2].vars).toMatchObject({ '--accent': '#ff00ff', '--future-var': '#123456', '--another-future': '12px' });
  expect(third).toContain(JSON.stringify(TH1));
  expect(third).toContain(JSON.stringify(b));

  // a value classic applies and this version can't read: the question says so, and Cancel leaves it
  const odd = customTheme('custom_te4', 'White one', { vars: { '--bg': 'white', '--text': '#111111', '--primary': '#2255aa' } });
  await openReal(page, { [THEMES]: [odd], [ACTIVE]: odd.id });
  const white = await openEditor(page);
  const whiteBytes = await rawOf(page, THEMES);
  await saveButton(white.editor).click();
  const askWhite = question(page, 'White one');
  await expect(askWhite).toContainText(THEME_WORDS.replaceUnreadable(1));
  await expect(askWhite).not.toContainText(THEME_WORDS.replaceChanged);
  await askWhite.getByRole('button', { name: THEME_WORDS.cancel, exact: true }).click();
  await expect(askWhite).toHaveCount(0);
  await storeIdle(page);
  expect(await rawOf(page, THEMES)).toBe(whiteBytes);
  expect(whiteBytes).toContain('"--bg":"white"');
});

// ----- TE5 -----

test('TE5. delete by × and by key, with the focus and Undo; after Settings closed; the active theme keeps its key and comes back', async ({ page }) => {
  await seedFixtureLocal(page, 'v2-themes');
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  let dialog = await openAppearance(page);
  const before = await rawOf(page, THEMES);
  const ids = async () => (await storedThemes(page)).map((t) => t.id);

  // × with the mouse: the next tile takes the focus; Undo puts the theme back in its place and focuses it
  await (await crossOf(dialog, TH1)).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.deleted(TH1.name));
  await expect(tileOf(dialog, TH1.id)).toHaveCount(0);
  await expect(tileOf(dialog, TH2.id), 'the tile now at that place').toBeFocused();
  expect(await ids()).toEqual([TH2.id, TH3.id]);
  await undoButton(page).click();
  await expect(tileOf(dialog, TH1.id), 'the tile that is back').toBeFocused();
  expect(await rawOf(page, THEMES), 'Undo: the list is as it was').toBe(before);

  // by key: the last theme, so the focus goes to the last tile left; Ctrl+Z
  await tileOf(dialog, TH3.id).focus();
  await page.keyboard.press('Delete');
  await expect(toast(page)).toHaveText(THEME_WORDS.deleted(TH3.name));
  await expect(tileOf(dialog, TH2.id)).toBeFocused();
  expect(await ids()).toEqual([TH1.id, TH2.id]);
  await page.keyboard.press('Control+z');
  await expect(tileOf(dialog, TH3.id)).toBeFocused();
  expect(await rawOf(page, THEMES)).toBe(before);
  await tileOf(dialog, TH1.id).focus();
  await page.keyboard.press('Backspace');
  await expect(tileOf(dialog, TH2.id)).toBeFocused();

  // Undo after Settings closed
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await undoButton(page).click();
  await expect.poll(() => rawOf(page, THEMES)).toBe(before);
  dialog = await openAppearance(page);
  await expect(tileOf(dialog, TH1.id)).toBeVisible();

  // the active theme: its key stays, the page shows Midnight, and Undo brings the look back
  await (await crossOf(dialog, TH2)).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.deleted(TH2.name));
  await expect.poll(async () => (await themeState(page)).id).toBe('midnight');
  expect((await themeState(page)).source).toBe('fallback');
  await storeIdle(page);
  expect(await rawOf(page, ACTIVE), 'the active key is not written').toBe(TH2.id);
  await undoButton(page).click();
  await expect.poll(async () => (await themeState(page)).id).toBe(TH2.id);
  expect(await rawOf(page, THEMES)).toBe(before);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect((await themeState(page)).id).toBe(TH2.id);

  // deleted for good: after a reload, still Midnight and still the same key
  dialog = await openAppearance(page);
  await (await crossOf(dialog, TH2)).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.deleted(TH2.name));
  await storeIdle(page);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  const gone = await themeState(page);
  expect(gone.id).toBe('midnight');
  expect(gone.source).toBe('fallback');
  expect(await rawOf(page, ACTIVE)).toBe(TH2.id);
  expect(await ids()).toEqual([TH1.id, TH3.id]);
});

// ----- TE6 -----

test('TE6. export and import: the same look under a free name; classic\'s file; a hostile, a large and a wrong file say why and write nothing', async ({ page, context }) => {
  await openReal(page, { noFirstVisit: 'true', lastLoadedVersion: LOADED });
  const { dialog, editor } = await openEditor(page);
  await color(editor, 'Primary').fill('#ff8800');
  await color(editor, 'Background').fill('#20242c');
  await color(editor, THEME_WORDS.particleColor).fill('#00ff00');
  await opacity(editor).fill('55');
  await circle(editor).focus();
  await page.keyboard.press('ArrowRight');
  await nameInput(editor).fill('My look');

  // Export: what the editor shows, saved or not
  const file = await exportTheme(page, editor);
  expect(file.name).toBe('theme-my-look.json');
  expect(file.data).toMatchObject({ version: 1, type: 'mp-theme', theme: { name: 'My look' } });
  expect(Object.keys(file.data.theme.vars).sort()).toEqual([...THEME_VARS].sort());
  expect(await themeKeys(page), 'an export writes nothing').toEqual({});

  await saveAs(page, editor, 'My look');
  const saved = await themeNamed(page, 'My look');
  const look = await htmlLook(page);
  await tileOf(dialog, 'midnight').click();
  await expect.poll(() => rawOf(page, ACTIVE)).toBe('midnight');

  await importText(page, editor, file.text, file.name);
  await expect(toast(page)).toHaveText(THEME_WORDS.imported('My look (imported)', 0));
  const copy = await themeNamed(page, 'My look (imported)');
  expect(copy.id).not.toBe(saved.id);
  expect({ vars: copy.vars, particles: copy.particles, shadow: copy.shadow }).toEqual({ vars: saved.vars, particles: saved.particles, shadow: saved.shadow });
  await expect.poll(() => rawOf(page, ACTIVE), 'an import picks what it stored').toBe(copy.id);
  await expect(tileOf(dialog, copy.id)).toHaveAttribute('aria-pressed', 'true');
  expect(await htmlLook(page), 'the same look').toEqual(look);
  await expect(nameInput(editor)).toHaveValue('My look (imported)');

  // a file that classic 1.1 exports itself
  const classic = await openClassic(context);
  const [download] = await Promise.all([
    classic.waitForEvent('download'),
    classic.evaluate(() => {
      resetEditorToCurrentTheme();
      document.getElementById('theme-name').value = 'From classic';
      document.querySelector('#theme-editor input[data-var="--accent"]').value = '#123456';
      exportCurrentTheme();
    }),
  ]);
  const classicText = fs.readFileSync(await download.path(), 'utf8');
  await classic.close();
  const classicTheme = JSON.parse(classicText).theme;
  expect(classicTheme.name).toBe('From classic');
  await importText(page, editor, classicText, download.suggestedFilename());
  await expect(toast(page)).toHaveText(THEME_WORDS.imported('From classic', 0));
  const fromClassic = await themeNamed(page, 'From classic');
  expect(fromClassic.vars).toEqual(classicTheme.vars);
  expect(fromClassic.vars['--accent']).toBe('#123456');
  expect(fromClassic.particles).toEqual(classicTheme.particles);
  expect(await prop(page, '--accent')).toBe('#123456');

  // refused: nothing is written, and the toast says why
  const wrapped = (theme, version = 1) => JSON.stringify({ version, type: 'mp-theme', theme });
  const kept = await themeKeys(page);
  const look2 = await htmlLook(page);
  for (const [label, text, why] of [
    ['a theme that is markup', wrapped(['<img src=x onerror=alert(1)>']), THEME_WORDS.notTheme],
    ['a large file', wrapped({ name: 'Big', vars: {}, pad: 'x'.repeat(70000) }), THEME_WORDS.fileTooLarge],
    ['not JSON', '<script>alert(1)</script>', THEME_WORDS.notTheme],
    ['an export of tasks', JSON.stringify({ version: 1, exportedAt: '2026-01-01T00:00:00.000Z', tasks: [] }), THEME_WORDS.fullExport],
    ['a newer version', wrapped({ name: 'Later' }, 2), THEME_WORDS.newer],
  ]) {
    await importText(page, editor, text);
    await expect(toast(page), label).toHaveText(why);
    expect(await themeKeys(page), `${label}: nothing is written`).toEqual(kept);
    expect(await htmlLook(page), label).toEqual(look2);
    await page.locator('.toast').evaluate((el) => el.remove()); // two cases share a sentence: each waits for its own toast
  }

  // hostile values in a theme file: only validated values are stored and shown, and the name is text
  const hostile = '<img src=x onerror=alert(1)>';
  await importText(page, editor, wrapped({
    name: hostile, vars: { '--bg': 'url(https://evil.example/x)', '--text': 'red; } body { display: none', '--primary': '#abcdef' },
    particles: { h: 1e9, s: 'x', l: 0.1, opacity: 0.2 }, shadow: '0 0 0 url(https://evil.example/y)',
  }));
  await expect(toast(page)).toContainText('replaced or left out.');
  const taken = await themeNamed(page, hostile);
  for (const name of THEME_VARS) expect(taken.vars[name], name).toMatch(/^#[0-9a-f]{6}$/);
  expect(taken.vars['--primary']).toBe('#abcdef');
  expect(taken.shadow).toBeUndefined();
  expect(await rawOf(page, THEMES)).not.toContain('evil.example');
  await expect(tileNamed(dialog, hostile)).toHaveCount(1);
  expect(await dialog.locator('img[src="x"]').count(), 'the name is text').toBe(0);
});

// ----- TE7 -----

test('TE7. a read-only and a full store: a picked theme can still be edited on the page; the reasons show, ×\'s included, and nothing is stored', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'storage does not depend on the width');
  const mine = customTheme('custom_te7', 'Mine');

  // read-only
  await openReal(page, { 'hw.schema': '3', [THEMES]: [mine] });
  const why = await page.evaluate(async () => (await (await import('/src/main.js')).boot).store.state().readOnly);
  const reason = readOnlyText(why);
  const stored = await themeKeys(page);
  let { dialog, editor } = await openEditor(page);
  const line = dialog.locator('#mp-themes-reason');
  await expect(line).toHaveText(reason);
  await tileOf(dialog, 'solar-warm').click();
  await expect(toast(page)).toHaveText(THEME_NOT_SAVED);
  await color(editor, 'Primary').fill('#ff8800');
  await color(editor, 'Accent').fill('#00ff00');
  expect(await prop(page, '--primary'), 'the first change stays').toBe('#ff8800');
  expect(await prop(page, '--accent')).toBe('#00ff00');
  await expect(color(editor, 'Primary')).toHaveValue('#ff8800');

  const importing = button(editor, THEME_WORDS.importTheme);
  for (const control of [saveButton(editor), importing, await crossOf(dialog, mine)]) {
    await expect(control).toHaveAttribute('aria-disabled', 'true');
    await expect(control).toHaveAttribute('aria-describedby', 'mp-themes-reason');
  }
  await expect(await crossOf(dialog, mine)).toHaveAttribute('title', reason);
  // a blocked Save and Import look disabled, in forced colors too; Reset does not
  for (const control of [saveButton(editor), importing]) {
    await expect(control).toHaveCSS('opacity', '0.5');
    await expect(control).toHaveCSS('cursor', 'not-allowed');
  }
  await expect(button(editor, THEME_WORDS.reset)).toHaveCSS('opacity', '1');
  await page.emulateMedia({ forcedColors: 'active' });
  const gray = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.color = 'GrayText';
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  });
  for (const control of [saveButton(editor), importing]) {
    await expect(control).toHaveCSS('color', gray);
    await expect(control).toHaveCSS('border-top-color', gray);
  }
  await expect(button(editor, THEME_WORDS.reset)).not.toHaveCSS('color', gray);
  await page.emulateMedia({ forcedColors: 'none' });
  for (const [label, press] of [
    ['Save', async () => { await saveButton(editor).focus(); await page.keyboard.press('Enter'); }],
    ['Import', async () => { await importing.focus(); await page.keyboard.press('Enter'); }],
    ['×', async () => (await crossOf(dialog, mine)).click({ force: true })], // Playwright takes aria-disabled for disabled
    ['the Delete key', async () => { await tileOf(dialog, mine.id).focus(); await page.keyboard.press('Delete'); }],
  ]) {
    await page.evaluate(() => document.querySelector('.toast')?.remove());
    await press();
    await expect(toast(page), label).toHaveText(reason);
  }
  await expect(dialog.locator('.theme-tile')).toHaveCount(PRESETS.length + 1);
  await storeIdle(page);
  expect(await themeKeys(page)).toEqual(stored);

  // a full store: the write of the themes list fails
  await openReal(page, { [THEMES]: [mine] });
  ({ dialog, editor } = await openEditor(page));
  await expect(dialog.locator('#mp-themes-reason')).toBeHidden();
  await tileOf(dialog, 'cyberpunk').click();
  await expect.poll(() => rawOf(page, ACTIVE)).toBe('cyberpunk');
  await color(editor, 'Primary').fill('#ff8800');
  expect(await prop(page, '--primary')).toBe('#ff8800');
  const full = await themeKeys(page);
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === key) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return original.call(this, k, v);
    };
  }, THEMES);
  await nameInput(editor).fill('No room');
  await saveButton(editor).click();
  await expect(toast(page)).toHaveText('The theme wasn\'t saved: storage is full.');
  await (await crossOf(dialog, mine)).click();
  await expect(toast(page)).toHaveText('The theme wasn\'t deleted: storage is full.');
  await expect(dialog.locator('.theme-tile'), 'no tile that is not saved').toHaveCount(PRESETS.length + 1);
  await expect(tileOf(dialog, mine.id)).toBeVisible();
  expect(await prop(page, '--primary'), 'the change is still on the page').toBe('#ff8800');
  expect(await themeKeys(page)).toEqual(full);
});

// ----- TE8 -----

test('TE8. at 390 and 320 px and in forced colors: nothing sideways, every control by Tab in order with its name, the sample card none', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'it sets its own widths');
  // the active theme is a custom one with a long unbroken name: the hint shows it, and it must not widen the editor
  const long = customTheme('custom_te8', 'W'.repeat(80));
  await openReal(page, { [THEMES]: [long], [ACTIVE]: long.id });
  const { dialog, editor } = await openEditor(page);
  await expect(editor.getByText(THEME_WORDS.hintCustom(long.name), { exact: true })).toBeVisible();

  /** The editor's controls, by role and name, in Tab order. */
  const ordered = [
    ...Object.values(COLOR_NAMES).map((name) => color(editor, name)),
    color(editor, THEME_WORDS.particleColor),
    opacity(editor),
    circle(editor),
    color(editor, THEME_WORDS.shadowColor),
    button(editor, THEME_WORDS.defaultShadow),
    nameInput(editor),
    saveButton(editor),
    button(editor, THEME_WORDS.reset),
    button(editor, THEME_WORDS.importTheme),
    button(editor, THEME_WORDS.exportTheme),
  ];

  for (const [label, width, forced] of [['390', 390, 'none'], ['320', 320, 'none'], ['390, forced colors', 390, 'active'], ['1440, forced colors', 1440, 'active']]) {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ forcedColors: forced });
    const sideways = await dialog.locator('.spanel:not([hidden])').evaluate((panel) => {
      const limit = panel.getBoundingClientRect().left + panel.clientWidth + 0.5;
      return {
        panel: panel.scrollWidth - panel.clientWidth,
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        out: [...panel.querySelectorAll('.theme-editor :is(input, button, svg, label, p, .egrp, .pv)')]
          .filter((el) => el.getBoundingClientRect().right > limit).map((el) => `${el.tagName} ${el.textContent}`),
      };
    });
    expect(sideways, `${label}: nothing sideways`).toEqual({ panel: 0, page: expect.any(Number), out: [] });
    expect(sideways.page, `${label}: the page`).toBeLessThanOrEqual(0);
    await ordered[0].focus();
    for (const [i, control] of ordered.entries()) {
      if (i > 0) await page.keyboard.press('Tab');
      await expect(control, `${label}: Tab stop ${i}`).toBeFocused();
    }
    for (const control of ordered.slice(0, 12)) await expect(control).toHaveAttribute('type', 'color'); // the eleven and the particles'
    await expect(color(editor, THEME_WORDS.shadowColor)).toHaveAttribute('type', 'color');
  }

  // the empty name field's hint line holds the name too
  await page.setViewportSize({ width: 320, height: 844 });
  await nameInput(editor).fill('');
  await expect(editor.getByText(THEME_WORDS.emptyName(long.name), { exact: true })).toBeVisible();
  expect(await dialog.locator('.spanel:not([hidden])').evaluate((panel) => panel.scrollWidth - panel.clientWidth), 'the empty name').toBe(0);
});

// ----- TE9 -----

test('TE9. B11, B1: Enter and Space on Save, Import and Export, and Enter in the name, leave Settings open; Enter in the name writes nothing', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keys and storage do not depend on the width');
  await openReal(page);
  const { dialog, editor } = await openEditor(page);

  await saveButton(editor).focus();
  await page.keyboard.press('Enter');
  await expect(toast(page)).toHaveText(THEME_WORDS.saved('Custom Midnight'));
  await expect(dialog).toBeVisible();

  // the saved theme is now the source: Space asks before it replaces it
  await saveButton(editor).focus();
  await page.keyboard.press('Space');
  const ask = question(page, 'Custom Midnight');
  await expect(ask).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(dialog).toBeVisible();

  for (const key of ['Enter', 'Space']) {
    await button(editor, THEME_WORDS.importTheme).focus();
    await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press(key)]);
    await expect(dialog, `Import by ${key}`).toBeVisible();
    await button(editor, THEME_WORDS.exportTheme).focus();
    await Promise.all([page.waitForEvent('download'), page.keyboard.press(key)]);
    await expect(dialog, `Export by ${key}`).toBeVisible();
  }

  await nameInput(editor).fill('Typed only');
  await storeIdle(page);
  const before = await snapshot(page);
  await page.evaluate(() => document.querySelector('.toast')?.remove());
  await nameInput(editor).press('Enter');
  await page.waitForTimeout(300); // a negative check: a save would have written and said so by now
  await storeIdle(page);
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('dialog'), 'no question').toHaveCount(1);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(await snapshot(page)).toEqual(before);
});
