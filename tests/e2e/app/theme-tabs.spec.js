// The theme editor beside `/v1/` tabs, over the one themes list both apps share (v1.6.0; TT1 to TT6 of the brief; roadmap sections 4.4 and 4.7).
// TT1 to TT4 are the roadmap's four classic cases and acceptance criteria. Classic 1.1 is driven by its real editor: its inputs, its name field, its
// Save button and its own dialogs (accepted). Real-mode pages of a known classic user that has dismissed the first-load dialogs, `guard()` and no
// allowance. "Stale" is a page that hears no `storage` event (`holdStale`), and each stale page is proved stale before it writes.
//
// TT1 to TT3 run in the three Chromium projects; TT4, TT5 and TT6 in desktop only (storage does not depend on the width).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   TT1  the shadow put inside `vars`; the shadow left out of the new entry; classic's merge without the spread of the fresh entry
//   TT2  the new app's save, and its delete, written from the engine's list (`theme.themes()`) instead of the fresh one
//   TT3  the Undo writing back the list as it was before the delete
//   TT4  an unreadable themes key written over as an empty list; the controls not marked while it is unreadable
//   TT5  a dirty editor loaded again from another tab's change; the question without "changed elsewhere"
//   TT6  a `#rgb` color stored as it is; a variable left out; an imported name not trimmed; hue 360 kept; a theme without `vars` stored (B39); a `description` that is not a string stored

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { PRESETS } from '../../../src/theme/presets.js';
import { THEME_VARS } from '../../../src/core/themeschema.js';
import { REASON_ID, THEME_WORDS } from '../../../src/ui/settings/theme-model.js';
import { noWebGL, openAppearance, openData, seedKeys, storeIdle, themeState, waitBooted } from './support.js';
import { LOADED, answer } from '../classic/store-support.js';
import { openA, openClassic, openV2, pageShown } from './tabs-support.js';

// No WebGL (tests/unit/app-webgl.test.js): the particle field is particles.spec's subject, not this spec's.
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const ACTIVE = 'hw.mp_active_theme_v1';
const THEMES = 'hw.mp_custom_themes_v1';
const MIDNIGHT = PRESETS.find((p) => p.id === 'midnight');
const CLASSIC_USER = Object.freeze({ noFirstVisit: 'true', lastLoadedVersion: LOADED });
const HEX6 = /^#[0-9a-f]{6}$/;
const desktopOnly = (testInfo) => test.skip(testInfo.project.name !== 'desktop', 'storage does not depend on the width');

/** A custom theme in classic's shape, with every variable. */
const customTheme = (id, name, extra = {}) => ({
  id, name, description: 'Custom theme', isPreset: false, vars: { ...MIDNIGHT.vars }, particles: { ...MIDNIGHT.particles }, ...extra,
});

// ----- the new app -----

/** Seed a classic user's profile with `local` and leave `page` at `/`, ready. */
async function openReal(page, local = {}) {
  await seedKeys(page, { ...CLASSIC_USER, ...local });
  await openA(page);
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

/** Delete a theme by its ×, and hold the toast open (a focused toast does not time out) while another tab is driven. */
async function deleteTheme(page, dialog, theme) {
  await (await crossOf(dialog, theme)).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.deleted(theme.name));
  await undoButton(page).focus();
}

/** Save the editor's draft under `name` and wait for the toast. */
async function saveAs(page, editor, name) {
  await nameInput(editor).fill(name);
  await saveButton(editor).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.saved(name));
  await storeIdle(page);
}

/** Press "Import theme…" and hand the chooser one file. */
async function importText(page, editor, text) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(editor, THEME_WORDS.importTheme).click()]);
  await chooser.setFiles({ name: 'theme.json', mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
}

/** A theme file's text. */
const themeFileText = (theme) => JSON.stringify({ version: 1, type: 'mp-theme', theme });

const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const storedThemes = async (page) => JSON.parse((await rawOf(page, THEMES)) ?? '[]');
const themeNamed = async (page, name) => (await storedThemes(page)).find((t) => t.name === name);
const namesOf = async (page) => (await storedThemes(page)).map((t) => t.name);

/** An inline property of `<html>`, '' when it is not set. */
const prop = (page, name) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), name);
/** The variables of the engine's current theme (not of a preview). */
const currentVars = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  return { ...(await boot).theme.current().theme.vars };
});
/** The names of the custom themes the page's engine holds: what a stale page still believes. */
const engineNames = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  return (await boot).theme.themes().customs.map((t) => t.name);
});

// ----- classic 1.1 -----

/** Classic in a new page, its browser dialogs accepted; `seen` lists them. */
async function classicTab(context, { stale = false } = {}) {
  const page = await openClassic(context, { stale });
  return { page, seen: answer(page, true) };
}

async function openClassicSettings(page) {
  if (!(await page.locator('#settingsModal').evaluate((d) => d.open))) await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
}

const classicTile = (page, id) => page.locator(`#theme-presets .theme-tile[data-theme-id="${id}"]`);
const classicInput = (page, name) => page.locator(`#theme-editor input[data-var="${name}"]`);
/** The names classic holds in memory: what a stale classic page still believes. */
const classicNames = (page) => page.evaluate(() => state.themeSystem.customThemes.map((t) => t.name));

/** Classic's own editor: fill `colors` (by variable) and the name, Save, accept what it asks, and wait for its success alert. */
async function classicSave({ page, seen }, name, colors = {}) {
  await openClassicSettings(page);
  for (const [variable, hex] of Object.entries(colors)) await classicInput(page, variable).fill(hex);
  await page.locator('#theme-name').fill(name);
  const saved = () => seen.filter((d) => d.message === `Theme "${name}" saved successfully!`).length;
  const before = saved();
  await page.locator('#save-theme').click();
  await expect.poll(saved, `classic saved "${name}"`).toBe(before + 1);
}

// ----- TT1 -----

test('TT1. a theme saved here with a shadow keeps it, byte for byte, when /v1/ saves it again by name, and its variables merge', async ({ page, context }) => {
  await openReal(page);
  const { editor } = await openEditor(page);
  await color(editor, 'Primary').fill('#ff8800');
  await circle(editor).focus();
  await page.keyboard.press('ArrowRight');
  await saveAs(page, editor, 'Shared');
  const { id } = await themeNamed(page, 'Shared');
  // a variable a later version would add: classic does not edit it
  await page.evaluate(([key, themeId]) => {
    const list = JSON.parse(localStorage.getItem(key));
    list.find((t) => t.id === themeId).vars['--future-var'] = '#123456';
    localStorage.setItem(key, JSON.stringify(list));
  }, [THEMES, id]);
  const before = await themeNamed(page, 'Shared');
  expect(before.shadow, 'the theme saved here has a shadow').toBe('1px 4px 14px #00000044');

  const classic = await classicTab(context);
  await openClassicSettings(classic.page);
  await classicTile(classic.page, id).click();
  await expect(classicInput(classic.page, '--primary')).toHaveValue('#ff8800');
  await expect(classic.page.locator('#theme-name')).toHaveValue('Shared');
  await classicSave(classic, 'Shared', { '--accent': '#123abc' });
  expect(classic.seen.map((d) => d.message), 'classic asked to overwrite').toContain('A theme named "Shared" already exists. Overwrite it?');

  const raw = await rawOf(page, THEMES);
  const list = JSON.parse(raw);
  expect(list, 'overwritten, not added').toHaveLength(1);
  expect(list[0].id).toBe(id);
  expect(raw, 'the shadow byte for byte').toContain(`"shadow":${JSON.stringify(before.shadow)}`);
  expect(list[0].vars).toEqual({ ...before.vars, '--accent': '#123abc' });
});

// ----- TT2 -----

test('TT2. a stale /v1/ tab saves beside ours; a stale new-app tab saves and deletes beside what /v1/ saved, byte for byte', async ({ page, context }) => {
  await openReal(page);
  const classic = await classicTab(context, { stale: true });
  const { editor } = await openEditor(page);
  await color(editor, 'Primary').fill('#ff8800');
  await saveAs(page, editor, 'From the new app');
  const mine = await themeNamed(page, 'From the new app');

  // the /v1/ tab heard nothing: it still holds no theme, and saves another one
  expect(await classicNames(classic.page), 'the /v1/ tab is stale').toEqual([]);
  await classicSave(classic, 'From classic', { '--accent': '#00ff00' });
  expect(await namesOf(page)).toEqual(['From the new app', 'From classic']);
  expect(await rawOf(page, THEMES), 'ours, byte for byte').toContain(JSON.stringify(mine));

  // the reverse: a new-app tab that hears nothing, and a /v1/ tab that saves before each of its two writes
  const tab = await openV2(context, { stale: true });
  const stale = await openEditor(tab);
  await classicSave(classic, 'Classic one', { '--accent': '#111111' });
  expect(await engineNames(tab), 'the new-app tab is stale').not.toContain('Classic one');
  await expect(tileNamed(stale.dialog, 'Classic one')).toHaveCount(0);
  const beforeSave = JSON.parse(await rawOf(tab, THEMES));
  await color(stale.editor, 'Primary').fill('#2288ff');
  await saveAs(tab, stale.editor, 'Stale tab');
  const added = await themeNamed(tab, 'Stale tab');
  expect(await rawOf(tab, THEMES), 'the save: every other theme byte for byte').toBe(JSON.stringify([...beforeSave, added]));

  await classicSave(classic, 'Classic two', { '--accent': '#222222' });
  expect(await engineNames(tab), 'the new-app tab is stale again').not.toContain('Classic two');
  await expect(tileNamed(stale.dialog, 'Classic two')).toHaveCount(0);
  const beforeDelete = JSON.parse(await rawOf(tab, THEMES));
  expect(beforeDelete.map((t) => t.name)).toContain('Classic two');
  await deleteTheme(tab, stale.dialog, added);
  expect(await rawOf(tab, THEMES), 'the delete: every other theme byte for byte').toBe(JSON.stringify(beforeDelete.filter((t) => t.id !== added.id)));
});

// ----- TT3 -----

test('TT3. a delete here and its Undo keep what /v1/ saves before, between and after; a stale /v1/ save of the deleted one stays beside it', async ({ page, context }) => {
  const mine = customTheme('custom_tt3', 'Mine', { shadow: '1px 4px 14px #00000044' });
  await openReal(page, { [THEMES]: [mine], [ACTIVE]: mine.id });
  const stale = await classicTab(context, { stale: true });
  const live = await classicTab(context);
  const { dialog } = await openEditor(page);
  const bytes = JSON.stringify(mine);

  await classicSave(live, 'Before', { '--accent': '#111111' });
  await expect(tileNamed(dialog, 'Before')).toHaveCount(1);
  await deleteTheme(page, dialog, mine);
  expect(await namesOf(page)).toEqual(['Before']);
  await classicSave(live, 'Between', { '--accent': '#222222' });
  await expect(tileNamed(dialog, 'Between')).toHaveCount(1);
  await undoButton(page).click();
  await expect.poll(() => namesOf(page), 'the Undo keeps what /v1/ saved').toEqual(['Mine', 'Before', 'Between']);
  expect(await rawOf(page, THEMES)).toContain(bytes);
  await classicSave(live, 'After', { '--accent': '#333333' });
  expect(await namesOf(page)).toEqual(['Mine', 'Before', 'Between', 'After']);

  // the stale /v1/ tab still believes there is only Mine, and saves it again while it is deleted here
  await expect(tileNamed(dialog, 'After')).toHaveCount(1);
  await deleteTheme(page, dialog, mine);
  const others = (await storedThemes(page)).map((t) => JSON.stringify(t));
  expect(await classicNames(stale.page), 'the /v1/ tab is stale').toEqual(['Mine']);
  await classicSave(stale, 'Mine', { '--accent': '#444444' });
  const fresh = await themeNamed(page, 'Mine');
  expect(fresh.id, 'classic made a new entry').not.toBe(mine.id);
  await expect(tileOf(dialog, fresh.id)).toHaveCount(1);
  await undoButton(page).click();
  await expect.poll(async () => (await storedThemes(page)).length).toBe(others.length + 2);
  const raw = await rawOf(page, THEMES);
  for (const entry of [...others, bytes, JSON.stringify(fresh)]) expect(raw).toContain(entry);
  expect((await namesOf(page)).filter((n) => n === 'Mine'), 'two themes of one name, nothing lost').toHaveLength(2);
  await expect(tileNamed(dialog, 'Mine')).toHaveCount(2);
});

// ----- TT4 -----

test('TT4. an unreadable themes key is never written by a save, an overwrite, a delete, an Undo or an import, and the controls say why', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  const alpha = customTheme('custom_tt4a', 'Alpha');
  const beta = customTheme('custom_tt4b', 'Beta', { vars: { ...MIDNIGHT.vars, '--primary': '#2255aa' } });

  /** A fresh load (a refusal blocks the page's controls), the editor open on Alpha. */
  const fresh = async () => {
    await openReal(page, { [THEMES]: [alpha, beta], [ACTIVE]: alpha.id });
    return openEditor(page);
  };
  /** Put a value in the key from this very page: no `storage` event, so its controls are still live. */
  const breakKey = (value) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [THEMES, value]);
  const refused = async (value, what) => {
    await expect(toast(page), what).toHaveText(THEME_WORDS.unreadable);
    await storeIdle(page);
    expect(await rawOf(page, THEMES), `${what}: the bytes stay`).toBe(value);
    expect(await rawOf(page, ACTIVE), `${what}: the active key stays`).toBe(alpha.id);
  };
  // Save and Import are marked, and the reason shows. There is no × to mark: once the store has seen the unreadable key, the engine lists no custom theme, so
  // their tiles (and every ×) are gone until the key reads again. A marked × is a read-only page's (theme-editor.spec's TE7).
  const blocked = async (dialog, editor, what) => {
    for (const control of [saveButton(editor), button(editor, THEME_WORDS.importTheme)]) {
      await expect(control, what).toHaveAttribute('aria-disabled', 'true');
      await expect(control, what).toHaveAttribute('aria-describedby', REASON_ID);
    }
    await expect(dialog.locator(`#${REASON_ID}`), what).toHaveText(THEME_WORDS.unreadable);
    await expect(dialog.locator(`#${REASON_ID}`)).toBeVisible();
    await expect(tileOf(dialog, alpha.id), what).toHaveCount(0);
    await expect(dialog.locator('.theme-tw .tx'), what).toHaveCount(0);
  };

  // a new theme against every malformed value
  for (const value of ['{', '{}', '5', '"x"', 'null']) {
    const { dialog, editor } = await fresh();
    await breakKey(value);
    await nameInput(editor).fill('New one');
    await saveButton(editor).click();
    await refused(value, `save over ${value}`);
    await blocked(dialog, editor, `after a save over ${value}`);
  }

  { // an overwrite
    const { dialog, editor } = await fresh();
    await expect(nameInput(editor)).toHaveValue('Alpha');
    await breakKey('{');
    await saveButton(editor).click();
    await refused('{', 'an overwrite');
    await expect(question(page, 'Alpha'), 'nothing to ask about').toHaveCount(0);
    await blocked(dialog, editor, 'after an overwrite');
  }

  { // a delete
    const { dialog, editor } = await fresh();
    await breakKey('{}');
    await (await crossOf(dialog, alpha)).click();
    await refused('{}', 'a delete');
    await blocked(dialog, editor, 'after a delete');
    await expect(undoButton(page), 'nothing was deleted').toHaveCount(0);
  }

  { // an import
    const { dialog, editor } = await fresh();
    await breakKey('"x"');
    await importText(page, editor, themeFileText({ name: 'Imported', vars: MIDNIGHT.vars, particles: MIDNIGHT.particles }));
    await refused('"x"', 'an import');
    await blocked(dialog, editor, 'after an import');
  }

  { // the Undo of an earlier delete: refused, then the toast's Undo again over the good list
    const { dialog, editor } = await fresh();
    const whole = await rawOf(page, THEMES);
    await deleteTheme(page, dialog, beta);
    const without = await rawOf(page, THEMES);
    await breakKey('5');
    await undoButton(page).click();
    await refused('5', 'an Undo');
    await undoButton(page).focus();
    await blocked(dialog, editor, 'after an Undo');
    await breakKey(without);
    await undoButton(page).click();
    await expect.poll(() => rawOf(page, THEMES), 'the theme is back in its place').toBe(whole);
    await expect(tileOf(dialog, beta.id)).toHaveCount(1);
    await expect(saveButton(editor), 'readable again').not.toHaveAttribute('aria-disabled', 'true');
  }
});

// ----- TT5 -----

test('TT5. a dirty editor stays over /v1/\'s pick, its save and a tab switch; Reset shows the new state; Save says it was changed elsewhere', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const shared = customTheme('custom_tt5', 'Shared');
  await openReal(page, { [THEMES]: [shared], [ACTIVE]: shared.id });
  const classic = await classicTab(context);
  const { editor } = await openEditor(page);
  await color(editor, 'Primary').fill('#ff8800');
  const kept = async (what) => {
    expect(await prop(page, '--primary'), `${what}: the preview`).toBe('#ff8800');
    expect(await prop(page, '--accent'), `${what}: the preview`).toBe(MIDNIGHT.vars['--accent']);
    await expect(color(editor, 'Primary'), `${what}: the draft`).toHaveValue('#ff8800');
    await expect(color(editor, 'Accent'), `${what}: the draft`).toHaveValue(MIDNIGHT.vars['--accent']);
    await expect(nameInput(editor)).toHaveValue('Shared');
  };

  // /v1/ picks another theme
  await openClassicSettings(classic.page);
  await classicTile(classic.page, 'soft-light').click();
  await expect.poll(async () => (await themeState(page)).id, 'this page heard the pick').toBe('soft-light');
  await kept('after a pick in /v1/');
  expect((await themeState(page)).mode, 'the preview is dark, the picked theme light').toBe('dark');

  // /v1/ saves the same theme
  await classicTile(classic.page, shared.id).click();
  await classicSave(classic, 'Shared', { '--accent': '#123456' });
  await expect.poll(async () => (await currentVars(page))['--accent'], 'this page heard the save').toBe('#123456');
  await kept('after a save in /v1/');

  // a tab switch
  await classic.page.bringToFront();
  await page.bringToFront();
  await pageShown(page);
  await storeIdle(page);
  await kept('after a tab switch');

  await button(editor, THEME_WORDS.reset).click();
  await expect(color(editor, 'Accent'), 'Reset shows what /v1/ saved').toHaveValue('#123456');
  await expect(color(editor, 'Primary')).toHaveValue(MIDNIGHT.vars['--primary']);
  expect(await prop(page, '--accent')).toBe('#123456');

  // dirty again, /v1/ saves it once more, and we save over it
  await color(editor, 'Primary').fill('#00ff00');
  await classicSave(classic, 'Shared', { '--accent': '#654321' });
  await expect.poll(async () => (await currentVars(page))['--accent']).toBe('#654321');
  const theirs = await rawOf(page, THEMES);
  await saveButton(editor).click();
  const ask = question(page, 'Shared');
  await expect(ask).toContainText(THEME_WORDS.replaceChanged);
  await ask.getByRole('button', { name: THEME_WORDS.cancel, exact: true }).click();
  await expect(ask).toHaveCount(0);
  await storeIdle(page);
  expect(await rawOf(page, THEMES), 'Cancel leaves what /v1/ saved').toBe(theirs);

  await saveButton(editor).click();
  await expect(ask).toContainText(THEME_WORDS.replaceChanged);
  await classicSave(classic, 'Third', { '--accent': '#abcdef' }); // while the question is open
  const third = await themeNamed(page, 'Third');
  await ask.getByRole('button', { name: THEME_WORDS.replace, exact: true }).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.saved('Shared'));
  await storeIdle(page);
  expect(await namesOf(page)).toEqual(['Shared', 'Third']);
  const written = await themeNamed(page, 'Shared');
  expect(written.vars['--primary'], 'Replace writes the draft').toBe('#00ff00');
  expect(written.vars['--accent']).toBe('#123456');
  expect(await rawOf(page, THEMES), 'the third theme stays').toContain(JSON.stringify(third));
});

// ----- TT6 -----

test('TT6. /v1/ opens every kind of theme written here with no error, shows its colors, and saves an imported one again by name', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  // stored with short colors and most variables missing, then saved over here
  const short = customTheme('custom_tt6', 'Short', { vars: { '--bg': '#123', '--primary': '#abc', '--text': '#eee' } });
  await openReal(page, { [THEMES]: [short], [ACTIVE]: short.id });
  const { dialog, editor } = await openEditor(page);
  await saveButton(editor).click();
  await question(page, 'Short').getByRole('button', { name: THEME_WORDS.replace, exact: true }).click();
  await expect(toast(page)).toHaveText(THEME_WORDS.saved('Short'));
  await storeIdle(page);

  // new from a preset, without and with a shadow
  await tileOf(dialog, 'midnight').click();
  await color(editor, 'Primary').fill('#ff8800');
  await saveAs(page, editor, 'Plain');
  await circle(editor).focus();
  await page.keyboard.press('ArrowRight');
  await saveAs(page, editor, 'Shadowed');

  // theme files: other color forms and a missing variable; a padded name, hue 360 and a shadow
  await importText(page, editor, themeFileText({ name: 'Other forms', vars: { '--bg': '#fff', '--text': 'rgb(16, 32, 48)', '--primary': '#AABBCC80' } }));
  await expect(toast(page)).toContainText('Imported “Other forms”.');
  const shadow = '4px 4px 12px #00000044';
  await importText(page, editor, themeFileText({ name: '  Padded  ', vars: MIDNIGHT.vars, particles: { h: 360, s: 1, l: 0.5, opacity: 0.5 }, shadow }));
  await expect(toast(page)).toContainText('Imported “Padded”.');
  await storeIdle(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Data's import of a theme that has no vars and whose description is an object that no string can be made of (B39; classic makes it the tile's title)
  const bare = { id: 'custom_tt6_bare', name: 'No vars', description: { toString: 1, valueOf: 1 }, isPreset: false, particles: { ...MIDNIGHT.particles } };
  const settings = await openData(page, 'import');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), settings.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  const exportText = JSON.stringify({ format: 'master-procrastinator', version: 2, app: '1.3.0', exportedAt: '2026-12-15T12:00:00.000Z', tasks: [], themes: [bare] });
  await chooser.setFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(exportText, 'utf8') });
  const preview = page.locator('dialog.mp-import');
  await preview.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(preview).toHaveCount(0);
  await expect.poll(() => namesOf(page)).toContain('No vars');
  await storeIdle(page);

  const list = await storedThemes(page);
  expect(list.map((t) => t.name)).toEqual(['Short', 'Plain', 'Shadowed', 'Other forms', 'Padded', 'No vars']);
  const edited = list.filter((t) => t.name !== 'No vars');
  for (const theme of edited) {
    expect(Object.keys(theme.vars).sort(), theme.name).toEqual([...THEME_VARS].sort());
    for (const name of THEME_VARS) expect(theme.vars[name], `${theme.name} ${name}`).toMatch(HEX6);
  }

  const classic = await classicTab(context);
  const c = classic.page;
  await openClassicSettings(c);
  for (const theme of list) await expect(classicTile(c, theme.id), theme.name).toHaveCount(1);
  for (const theme of edited) {
    await classicTile(c, 'high-contrast').click(); // every color differs, so a variable classic did not set would show
    await classicTile(c, theme.id).click();
    for (const name of THEME_VARS) await expect(classicInput(c, name), `${theme.name} ${name}`).toHaveValue(theme.vars[name]);
    const particles = await c.evaluate(({ h, s, l }) => hslToHex(h, s, l), theme.particles);
    await expect(classicInput(c, 'PARTICLES'), theme.name).toHaveValue(particles);
    await expect(c.locator('#particleOpacitySlider')).toHaveValue(String(Math.round(theme.particles.opacity * 100)));
    await expect(c.locator('#theme-name')).toHaveValue(theme.name);
  }
  await classicTile(c, list[0].id).click();
  await expect(classicInput(c, '--bg'), 'the short color, in full').toHaveValue('#112233');
  await expect(classicInput(c, '--primary')).toHaveValue('#aabbcc');
  await classicTile(c, bare.id).click();
  await expect(c.locator('#theme-name')).toHaveValue('No vars');

  // the padded file with hue 360, saved again by name in /v1/
  const padded = list.find((t) => t.name === 'Padded');
  await classicTile(c, padded.id).click();
  await expect(classicInput(c, 'PARTICLES'), 'hue 360 is red, not black').toHaveValue('#ff0000');
  await classicSave(classic, 'Padded');
  const raw = await rawOf(page, THEMES);
  const after = JSON.parse(raw);
  expect(after, 'no second entry').toHaveLength(list.length);
  const again = after.find((t) => t.id === padded.id);
  expect(again.name).toBe('Padded');
  expect(raw, 'the shadow byte for byte').toContain(`"shadow":${JSON.stringify(shadow)}`);
  expect(again.shadow).toBe(shadow);
  expect(again.particles.l, 'the particles are not black').toBeGreaterThan(0);
});
