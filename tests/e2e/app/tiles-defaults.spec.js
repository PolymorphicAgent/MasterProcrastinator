// The default task color and default icon of the new app (v1.4.4, items 10 and 11; tests DF1 to DF7): set in Settings › General, taken by every new task
// (＋ New, `N`, ＋ New task here) and, the color only, by ＋ Event; not by Edit, Duplicate or an import; left out of one task by Remove icon and Use theme
// color; cleared and brought back with its tile; and never a write by looking. Real mode at `/`, the three Chromium projects.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   DF1  an event's Save writing the staged icon; the insert line's New without the defaults; Use theme color leaving `colorTouched`; no focus on Upload…
//   DF2  the defaults applied to Edit
//   DF3  General's focus not moved to the color input when Use theme color hides; None not writing
//   DF4  core/tiles.js' removal leaving the default; General's Undo, or the dialog's, without `focusValue`
//   DF5  the dialog keeping a default icon whose file is not there
//   DF6  General drawn without the `loose` tile
//   DF7  General writing the shown color when it is built

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import {
  cardOfApp, colorTile, defaultColorGroup, defaultIconGroup, iconTile, insertButtonOf, noWebGL, noneTile, openCardMenu, openData, openEdit, openSettingsDialog, realRecordIds,
  savedIcons, seedFixtureLocal, seedList, seedTiles, storeIdle, storedList, storedSettings, taskDialog, tilesOf, useThemeColorButton, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const THEME_INPUT = '#7c3aed'; // what a New's color input shows while the task follows the theme

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const png = (id, name) => ({ id, name, type: 'image/png', base64: PNG });
/** Both defaults: a color that is a saved tile and an icon that is one. */
const BOTH = () => ({ colors: ['#123456'], icons: ['f_cat'], defaultColor: '#123456', defaultIconId: 'f_cat', files: [png('f_cat', 'cat.png')] });

const toastOf = (page) => page.locator('.toast').first();
const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const tilesStored = async (page) => ({ colors: [], icons: [], ...JSON.parse((await rawOf(page, 'mp.tiles')) ?? '{}') });
const fileIds = async (page) => (await realRecordIds(page)).filter((id) => id.startsWith('f_'));
const titled = async (page, title) => (await storedList(page)).find((t) => t !== null && t.title === title);
const newButton = (page) => page.getByRole('button', { name: 'New task', exact: true });
const newEventButton = (page) => page.getByRole('button', { name: 'New event', exact: true });
const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  color: dialog.locator('input[type="color"]'),
  note: dialog.locator('.task-color-note'),
  caption: dialog.locator('.task-icon-caption'),
  picture: dialog.locator('img.task-icon'),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
  cancel: dialog.getByRole('button', { name: 'Cancel', exact: true }),
  task: dialog.getByRole('button', { name: 'Task', exact: true }),
  removeIcon: dialog.getByRole('button', { name: TASK_WORDS.removeIcon, exact: true }),
  upload: dialog.getByRole('button', { name: TASK_WORDS.upload, exact: true }),
});

/** Seed `list` and the tiles of `tiles` (`seedTiles`' form), open `/` with the Storage spy on and wait until it is ready. */
async function open(page, list, tiles = null) {
  await seedList(page, list);
  if (tiles !== null) await seedTiles(page, tiles);
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

/** Run `opener` and resolve the task dialog it opens. */
async function openBy(page, opener) {
  await opener();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function saveAs(dialog, title) {
  await fieldsOf(dialog).title.fill(title);
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
}

async function cancel(dialog) {
  await fieldsOf(dialog).cancel.click();
  await expect(dialog).toHaveCount(0);
}

async function closeSettings(settings) {
  await settings.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(settings).toHaveCount(0);
}

/** A New task that opened with the two defaults of `BOTH` (or of `color`). */
async function expectDefaults(dialog, color = '#123456') {
  const f = fieldsOf(dialog);
  await expect(f.color).toHaveValue(color);
  await expect(f.note).toBeHidden();
  await expect(f.caption).toHaveText(TILE_WORDS.defaultIconCaption);
  await expect(f.picture).toHaveAttribute('src', /^blob:/);
  await expect(useThemeColorButton(dialog)).toBeVisible();
}

// ---------- DF1 ----------

test('DF1. Both defaults set in General go to ＋ New, N and ＋ New task here, the color alone to ＋ Event; Remove icon and Use theme color drop one for one task', async ({ page }) => {
  await open(page, [item('t_a', 'Alpha')], { colors: ['#123456'], icons: ['f_cat'], files: [png('f_cat', 'cat.png')] });

  const settings = await openSettingsDialog(page);
  await defaultColorGroup(settings).locator('input[type="color"]').fill('#2563eb');
  await expect.poll(async () => (await storedSettings(page))?.defaultColor).toBe('#2563eb');
  await iconTile(defaultIconGroup(settings), 1, 'cat.png').click();
  await expect.poll(async () => (await storedSettings(page))?.defaultIconId).toBe('f_cat');
  await expect(iconTile(defaultIconGroup(settings), 1, 'cat.png')).toHaveAttribute('aria-pressed', 'true');
  await closeSettings(settings);

  // ＋ New
  let dialog = await openBy(page, () => newButton(page).click());
  await expectDefaults(dialog, '#2563eb');
  await expect(iconTile(dialog, 1, 'cat.png')).toHaveAttribute('aria-pressed', 'true');
  await saveAs(dialog, 'By the button');
  expect(await titled(page, 'By the button')).toMatchObject({ color: '#2563eb', iconId: 'f_cat' });

  // N
  dialog = await openBy(page, () => page.keyboard.press('n'));
  await expectDefaults(dialog, '#2563eb');
  await saveAs(dialog, 'By the key');
  expect(await titled(page, 'By the key')).toMatchObject({ color: '#2563eb', iconId: 'f_cat' });

  // ＋ New task here
  await cardOfApp(page, 'Alpha').first().locator('.ins').hover();
  dialog = await openBy(page, () => insertButtonOf(page, 'Alpha').click());
  await expectDefaults(dialog, '#2563eb');
  await saveAs(dialog, 'Under Alpha');
  expect(await titled(page, 'Under Alpha')).toMatchObject({ color: '#2563eb', iconId: 'f_cat' });

  // ＋ Event: the color, and no icon (the field is hidden)
  dialog = await openBy(page, () => newEventButton(page).click());
  await expect(fieldsOf(dialog).color).toHaveValue('#2563eb');
  await expect(fieldsOf(dialog).picture).toBeHidden();
  await saveAs(dialog, 'Party');
  expect(await titled(page, 'Party')).toMatchObject({ kind: 'event', color: '#2563eb', iconId: null });

  // ＋ Event, then Task: the icon was waiting
  dialog = await openBy(page, () => newEventButton(page).click());
  await fieldsOf(dialog).task.click();
  await expectDefaults(dialog, '#2563eb');
  await saveAs(dialog, 'A task after all');
  const turned = await titled(page, 'A task after all');
  expect(turned).toMatchObject({ color: '#2563eb', iconId: 'f_cat' });
  expect(turned.kind ?? 'task').toBe('task');

  // Remove icon drops the default icon for this one task; the focus goes to Upload…, as the button hides
  dialog = await openBy(page, () => newButton(page).click());
  await fieldsOf(dialog).removeIcon.click();
  await expect(fieldsOf(dialog).caption).toHaveText(TASK_WORDS.noIcon);
  await expect(fieldsOf(dialog).removeIcon).toBeHidden();
  await expect(fieldsOf(dialog).upload).toBeFocused();
  await saveAs(dialog, 'No icon');
  expect(await titled(page, 'No icon')).toMatchObject({ color: '#2563eb', iconId: null });

  // Use theme color drops the default color for this one task; the focus goes to the color input, as the button hides
  dialog = await openBy(page, () => newButton(page).click());
  await useThemeColorButton(dialog).click();
  await expect(fieldsOf(dialog).color).toHaveValue(THEME_INPUT);
  await expect(fieldsOf(dialog).color).toBeFocused();
  await expect(fieldsOf(dialog).note).toBeVisible();
  await expect(useThemeColorButton(dialog)).toBeHidden();
  await saveAs(dialog, 'Theme color');
  const themed = await titled(page, 'Theme color');
  expect(Object.hasOwn(themed, 'color'), 'no color is written: the card follows the theme').toBe(false);
  expect(themed.iconId).toBe('f_cat');

  await storeIdle(page);
  expect(await fileIds(page), 'every task shares the one record').toEqual(['f_cat']);
  expect(await storedSettings(page), 'the defaults stay').toMatchObject({ defaultColor: '#2563eb', defaultIconId: 'f_cat' });
});

// ---------- DF2 ----------

test('DF2. Edit, Duplicate and an import take no default', async ({ page }) => {
  const { color, ...plain } = item('t_a', 'Alpha');
  await open(page, [plain], BOTH());

  const dialog = await openEdit(page, 'Alpha');
  await expect(fieldsOf(dialog).color).toHaveValue(THEME_INPUT);
  await expect(fieldsOf(dialog).note).toBeVisible();
  await expect(fieldsOf(dialog).caption).toHaveText(TASK_WORDS.noIcon);
  await expect(useThemeColorButton(dialog)).toHaveCount(0);
  await expect(colorTile(dialog, '#123456')).toHaveAttribute('aria-pressed', 'false');
  await saveAs(dialog, 'Alpha, edited');
  const edited = await titled(page, 'Alpha, edited');
  expect(Object.hasOwn(edited, 'color')).toBe(false);
  expect(edited.iconId).toBeNull();

  const menu = await openCardMenu(page, 'Alpha, edited');
  await menu.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect.poll(async () => (await storedList(page)).length).toBe(2);
  for (const t of await storedList(page)) {
    expect(Object.hasOwn(t, 'color'), 'the copy has no color either').toBe(false);
    expect(t.iconId).toBeNull();
  }

  const file = JSON.stringify({
    format: 'master-procrastinator', version: 2, app: '1.3.0', exportedAt: '2026-12-15T12:00:00.000Z',
    tasks: [{ id: 't_imported', title: 'Imported', due: '', description: '', iconId: null, attachments: [], completed: false, createdAt: 1700000000000, kind: 'task' }],
  });
  const settings = await openData(page, 'import');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), settings.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles({ name: 'one.json', mimeType: 'application/json', buffer: Buffer.from(file, 'utf8') });
  await page.locator('dialog.mp-import').getByRole('button', { name: 'Merge', exact: true }).click();
  await expect.poll(async () => (await storedList(page)).length).toBe(3);
  const imported = await titled(page, 'Imported');
  expect(Object.hasOwn(imported, 'color')).toBe(false);
  expect(imported.iconId).toBeNull();
});

// ---------- DF3 ----------

test('DF3. In General, Use theme color clears the default color and moves the focus to the color input; None clears the default icon; a New then takes neither', async ({ page }) => {
  await open(page, [item('t_a', 'Alpha')], BOTH());
  const settings = await openSettingsDialog(page);
  const colorGroup = defaultColorGroup(settings);
  const input = colorGroup.locator('input[type="color"]');
  const note = colorGroup.getByText(TASK_WORDS.themeColor, { exact: true });
  await expect(input).toHaveValue('#123456');
  await expect(note).toBeHidden();
  await expect(colorTile(colorGroup, '#123456')).toHaveAttribute('aria-pressed', 'true');

  await useThemeColorButton(settings).click();
  await expect.poll(async () => (await storedSettings(page)).defaultColor).toBeNull();
  await expect(note).toBeVisible();
  await expect(useThemeColorButton(settings)).toBeHidden();
  await expect(input).toBeFocused();
  await expect(colorTile(colorGroup, '#123456')).toHaveAttribute('aria-pressed', 'false');

  const none = noneTile(defaultIconGroup(settings));
  await expect(none).toHaveAttribute('aria-pressed', 'false');
  await none.click();
  await expect.poll(async () => (await storedSettings(page)).defaultIconId).toBeNull();
  await expect(none).toHaveAttribute('aria-pressed', 'true');
  await expect(iconTile(defaultIconGroup(settings), 1, 'cat.png')).toHaveAttribute('aria-pressed', 'false');
  expect(await tilesStored(page), 'the tiles stay').toEqual({ colors: ['#123456'], icons: ['f_cat'] });
  await closeSettings(settings);

  const dialog = await openBy(page, () => newButton(page).click());
  await expect(fieldsOf(dialog).color).toHaveValue(THEME_INPUT);
  await expect(fieldsOf(dialog).note).toBeVisible();
  await expect(fieldsOf(dialog).caption).toHaveText(TASK_WORDS.noIcon);
  await expect(useThemeColorButton(dialog)).toHaveCount(0);
  await cancel(dialog);
});

// ---------- DF4 ----------

test('DF4. Removing the default icon\'s tile clears the default, and Undo brings both back and focuses the tile, in General and in the task dialog', async ({ page }) => {
  await open(page, [item('t_a', 'Alpha')], BOTH());
  const both = async () => ({ icons: (await tilesStored(page)).icons, icon: (await storedSettings(page)).defaultIconId });

  const settings = await openSettingsDialog(page);
  const group = defaultIconGroup(settings);
  const tile = iconTile(group, 1, 'cat.png');
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await tile.focus();
  await page.keyboard.press('Delete');
  await expect(toastOf(page)).toHaveText(`${TILE_WORDS.defaultRemoved}Undo`);
  await expect.poll(both).toEqual({ icons: [], icon: null });
  await expect(tilesOf(savedIcons(group)), 'None alone is left').toHaveCount(1);
  await expect(noneTile(group)).toHaveAttribute('aria-pressed', 'true');
  await expect(noneTile(group)).toBeFocused();
  await page.locator('.toast').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(tile).toBeFocused();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(both).toEqual({ icons: ['f_cat'], icon: 'f_cat' });
  await closeSettings(settings);

  const dialog = await openEdit(page, 'Alpha');
  await iconTile(dialog, 1, 'cat.png').focus();
  await page.keyboard.press('Delete');
  await expect(toastOf(page)).toHaveText(`${TILE_WORDS.defaultRemoved}Undo`);
  await expect.poll(both).toEqual({ icons: [], icon: null });
  await expect(savedIcons(dialog)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(iconTile(dialog, 1, 'cat.png')).toBeFocused();
  await expect.poll(both).toEqual({ icons: ['f_cat'], icon: 'f_cat' });
  await storeIdle(page);
  expect(await fileIds(page)).toEqual(['f_cat']);
});

// ---------- DF5 ----------

test('DF5. A default icon whose file is not stored (v2-classic-edited) is left out of a New, which saves with the default color', async ({ page }) => {
  await seedFixtureLocal(page, 'v2-classic-edited');
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  // Changes on purpose in v1.5.0: the fixture stores `view: 'calendar'`, so this page opens in the Calendar. It stays there: ＋ New and its default work in both views.
  // Changes on purpose in v1.5.1: the fixture stores `calendarMode: 'week'` too, so the Calendar opens in Week.
  await expect(page.locator('#app')).toHaveAttribute('data-view', 'calendar');
  const before = await readLocal(page, ['mp.tiles', 'mp.settings']);
  expect(JSON.parse(before['mp.settings']).defaultIconId, 'the fixture names a default icon').toBe('f_ceicon01');
  expect(await fileIds(page), 'and holds no record').toEqual([]);

  const dialog = await openBy(page, () => newButton(page).click());
  await expect(fieldsOf(dialog).color).toHaveValue('#6d28d9');
  await expect(fieldsOf(dialog).caption).toHaveText(TASK_WORDS.noIcon);
  await expect(savedIcons(dialog).getByRole('button', { name: TILE_WORDS.iconTileGone(1), exact: true })).toHaveAttribute('aria-pressed', 'false');
  await saveAs(dialog, 'Without the icon');
  await expect(toastOf(page)).toContainText(WORDS.added('Without the icon'));
  await expect(page.locator('.toast-error')).toHaveCount(0);
  expect(await titled(page, 'Without the icon')).toMatchObject({ color: '#6d28d9', iconId: null });
  expect(await readLocal(page, ['mp.tiles', 'mp.settings']), 'the tiles and the default are left as they were').toEqual(before);
});

// ---------- DF6 ----------

test('DF6. A default icon that is not a saved tile (an import can bring one) shows as a last tile with no ×; Delete does nothing on it; a New takes it', async ({ page }) => {
  await open(page, [item('t_a', 'Alpha')], { icons: ['f_cat'], defaultIconId: 'f_dog', files: [png('f_cat', 'cat.png'), png('f_dog', 'dog.png')] });
  const settings = await openSettingsDialog(page);
  const group = defaultIconGroup(settings);
  const tiles = tilesOf(savedIcons(group));
  await expect(tiles).toHaveCount(3); // None, the saved one, the loose one
  const loose = tiles.nth(2);
  await expect(loose).toHaveAccessibleName(TILE_WORDS.looseIcon);
  await expect(loose).toHaveAttribute('aria-pressed', 'true');
  await expect(loose.locator('img')).toHaveAttribute('src', /^blob:/);
  await expect(loose.locator('xpath=..').locator('button.tx')).toHaveCount(0);
  await expect(tiles.nth(1).locator('xpath=..').locator('button.tx')).toHaveCount(1);

  const before = await readLocal(page, ['mp.tiles', 'mp.settings']);
  for (const key of ['Delete', 'Backspace']) {
    await loose.focus();
    await page.keyboard.press(key);
  }
  await storeIdle(page);
  await expect(tiles).toHaveCount(3);
  await expect(page.locator('.toast')).toHaveCount(0);
  expect(await readLocal(page, ['mp.tiles', 'mp.settings'])).toEqual(before);
  await closeSettings(settings);

  const dialog = await openBy(page, () => newButton(page).click());
  await expect(fieldsOf(dialog).caption).toHaveText(TILE_WORDS.defaultIconCaption);
  await expect(fieldsOf(dialog).picture).toHaveAttribute('src', /^blob:/);
  await expect(iconTile(dialog, 1, 'cat.png')).toHaveAttribute('aria-pressed', 'false');
  await saveAs(dialog, 'With the loose one');
  expect((await titled(page, 'With the loose one')).iconId).toBe('f_dog');
});

// ---------- DF7 ----------

test('DF7. A visit, Settings opened and closed and a New opened and cancelled write nothing', async ({ page }) => {
  // no default color is stored: a General that wrote what its input shows would be seen
  await open(page, [item('t_a', 'Alpha')], { colors: ['#123456'], icons: ['f_cat', 'f_gone'], defaultIconId: 'f_cat', files: [png('f_cat', 'cat.png')] });
  const seeded = { 'mp.tiles': JSON.stringify({ colors: ['#123456'], icons: ['f_cat', 'f_gone'] }), 'mp.settings': JSON.stringify({ defaultIconId: 'f_cat' }) };
  expect(await readLocal(page, Object.keys(seeded)), 'the visit left them byte for byte').toEqual(seeded);
  expect((await spyLog(page)).filter((w) => Object.hasOwn(seeded, w.key))).toEqual([]);
  const storage = await readLocal(page);
  const records = await realRecordIds(page);
  const writes = (await spyLog(page)).length;

  const settings = await openSettingsDialog(page);
  await expect(iconTile(defaultIconGroup(settings), 1, 'cat.png').locator('img')).toHaveAttribute('src', /^blob:/);
  await expect(savedIcons(settings).getByRole('button', { name: TILE_WORDS.iconTileGone(2), exact: true })).toBeVisible();
  await closeSettings(settings);
  const dialog = await openBy(page, () => newButton(page).click());
  await expect(fieldsOf(dialog).caption).toHaveText(TILE_WORDS.defaultIconCaption);
  await expect(fieldsOf(dialog).picture).toHaveAttribute('src', /^blob:/);
  await cancel(dialog);
  await storeIdle(page);

  expect((await spyLog(page)).slice(writes), 'no write').toEqual([]);
  expect(await readLocal(page)).toEqual(storage);
  expect(await realRecordIds(page)).toEqual(records);
});
