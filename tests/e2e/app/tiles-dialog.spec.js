// The saved tiles in the new app's task dialog (v1.4.4, items 6 to 9 and 12; tests TL1 to TL9): save a color or an icon, apply it, remove it and undo the
// removal, the focus, a hostile file as a tile, file storage down, a narrow and a forced-colors page, and the saved colors in the Set color menus. Real mode
// at `/`, the three Chromium projects; TL1 is `@smoke` (Firefox too; WebKit cannot store a Blob, so its store is read-only and TL1 skips with the reason).
//
// The whole file runs with tracing off: TL5 draws a hostile picture, and the trace recorder reports a `connect-src` violation for the `blob:` URL of an image
// that fails to load (tests/helpers/README.md, "Tracing"); nothing is allowed in the guard.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   TL1  tiles.js' keydown removing on a repeat too (a held Delete empties the row)
//   TL2  core/tiles.js cleaning up the put file when the tile was written (the tile's file is gone)
//   TL3  core/tiles.js' `addIconTile` with no decide-first check and `tilePatch` adding a present value (two tiles)
//   TL4  tiles.js' `draw` without the focus move; the dialog's Undo without `focusValue`; task.css' × over the tile's centre
//   TL5  tiles.js showing an icon without `rasterize: true`
//   TL6  the dialog's icon row never `blocked`
//   TL7  the dialog built with tile rows in View
//   TL8  task.css' rows not wrapping; the × reaching a neighbouring tile; no border of its own for a pressed tile in forced colors
//   TL9  the card menu, or the bulk menu, listing the swatches only

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { fakes } from '../classic/inline-support.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import {
  blobTypes, bulk, cardOfApp, colorCross, colorTile, iconTile, noWebGL, openCardMenu, openEdit, pickFiles, realRecordIds, saveCurrentColorButton, saveCurrentIconButton,
  savedColors, savedIcons, seedList, seedTiles, selectCard, selectMode, storeIdle, storedList, taskDialog, tilesOf, untestable, waitBooted, watchBlobTypes,
} from './support.js';

test.use({ trace: 'off' });

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const SMOKE = { tag: '@smoke' };
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load), so no tile can be saved";
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PLACEHOLDER = 'img/placeholder.png';

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const png = (id, name) => ({ id, name, type: 'image/png', base64: PNG });
const upload = (name) => ({ name, mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });

const toastOf = (page) => page.locator('.toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
/** Take the shown toast away, so that the next one asserted is a new one. */
const clearToasts = (page) => page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
/** `mp.tiles` with both fields (a write adds only the field it changes). */
const tilesStored = async (page) => ({ colors: [], icons: [], ...JSON.parse((await rawOf(page, 'mp.tiles')) ?? '{}') });
const fileIds = async (page) => (await realRecordIds(page)).filter((id) => id.startsWith('f_'));
const titled = async (page, title) => (await storedList(page)).find((t) => t !== null && t.title === title);
const newButton = (page) => page.getByRole('button', { name: 'New task', exact: true });
const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  color: dialog.getByLabel('Task color', { exact: true }),
  note: dialog.locator('.task-color-note'),
  caption: dialog.locator('.task-icon-caption'),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
  cancel: dialog.getByRole('button', { name: 'Cancel', exact: true }),
});

/** Seed `list`, then the tiles of `tiles` (`seedTiles`' form), add the fakes of `config`, open `/` and wait until it is ready. Resolves `{ blobs }`. */
async function open(page, list, { tiles = null, config = null } = {}) {
  const { blobs } = await seedList(page, list);
  if (tiles !== null) await seedTiles(page, tiles);
  if (config !== null) await fakes(page, config);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  return { blobs };
}

async function openNew(page) {
  await newButton(page).click();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeDialog(dialog) {
  await fieldsOf(dialog).cancel.click();
  await expect(dialog).toHaveCount(0);
}

// ---------- TL1 ----------

test('TL1. + Save current keeps a color over a reload; a pick is saved with the task; Delete removes the tile and Ctrl+Z brings it back; a held Delete removes one @smoke', SMOKE, async ({ page }, testInfo) => {
  const { blobs } = await open(page, [item('t_a', 'Alpha')]);
  if (!blobs) {
    untestable(testInfo, NO_BLOB);
    test.skip(true, NO_BLOB);
  }
  let dialog = await openNew(page);
  await expect(savedColors(dialog), 'no tile saved, no row').toHaveCount(0);
  await fieldsOf(dialog).color.fill('#12ab34');
  await saveCurrentColorButton(dialog).click();
  await expect(toastOf(page)).toHaveText(TILE_WORDS.colorSaved);
  await expect(colorTile(dialog, '#12ab34')).toHaveAttribute('aria-pressed', 'true');
  await closeDialog(dialog);
  expect(await tilesStored(page), 'saved at once: Cancel keeps the tile').toEqual({ colors: ['#12ab34'], icons: [] });

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  dialog = await openEdit(page, 'Alpha');
  await expect(fieldsOf(dialog).color).toHaveValue('#6d28d9');
  await expect(colorTile(dialog, '#12ab34')).toHaveAttribute('aria-pressed', 'false');
  await colorTile(dialog, '#12ab34').click();
  await expect(fieldsOf(dialog).color).toHaveValue('#12ab34');
  await expect(colorTile(dialog, '#12ab34')).toHaveAttribute('aria-pressed', 'true');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  expect((await titled(page, 'Alpha')).color).toBe('#12ab34');

  // Delete on the only tile: the row goes, the focus goes to + Save current, Ctrl+Z brings the tile back and focuses it
  dialog = await openEdit(page, 'Alpha');
  await colorTile(dialog, '#12ab34').focus();
  await page.keyboard.press('Delete');
  await expect(toastOf(page)).toHaveText(`${TILE_WORDS.colorRemoved}Undo`);
  await expect(savedColors(dialog)).toHaveCount(0);
  await expect(saveCurrentColorButton(dialog)).toBeFocused();
  expect((await tilesStored(page)).colors).toEqual([]);
  await page.keyboard.press('Control+z');
  await expect(colorTile(dialog, '#12ab34')).toBeFocused();
  expect((await tilesStored(page)).colors).toEqual(['#12ab34']);

  // two more, then Delete held down on the first of the three: one press removes one
  for (const color of ['#aa1100', '#0011aa']) {
    await fieldsOf(dialog).color.fill(color);
    await saveCurrentColorButton(dialog).click();
    await expect(colorTile(dialog, color)).toBeVisible();
    await storeIdle(page);
  }
  await expect(tilesOf(savedColors(dialog))).toHaveCount(3);
  await page.evaluate(() => {
    window.__repeats = [];
    document.addEventListener('keydown', (e) => { if (e.key === 'Delete') window.__repeats.push(e.repeat); }, true);
  });
  await colorTile(dialog, '#12ab34').focus();
  await page.keyboard.down('Delete');
  await expect(tilesOf(savedColors(dialog))).toHaveCount(2);
  await expect(colorTile(dialog, '#aa1100'), 'the focus moved to the next tile').toBeFocused();
  await storeIdle(page);
  for (let i = 0; i < 3; i += 1) await page.keyboard.down('Delete');
  await page.keyboard.up('Delete');
  await storeIdle(page);
  expect(await page.evaluate(() => window.__repeats), 'the key was held: the later presses are repeats').toEqual([false, true, true, true]);
  await expect(tilesOf(savedColors(dialog))).toHaveCount(2);
  expect((await tilesStored(page)).colors).toEqual(['#aa1100', '#0011aa']);
});

// ---------- TL2 ----------

test('TL2. An uploaded picture saved as a tile stays after Cancel; a new task that picks the tile takes its file: one record, no second copy', async ({ page }) => {
  await open(page, [item('t_a', 'Alpha')]);
  let dialog = await openNew(page);
  await pickFiles(page, TASK_WORDS.upload, upload('cat.png'));
  await expect(fieldsOf(dialog).caption).toHaveText('cat.png');
  await saveCurrentIconButton(dialog).click();
  await expect(toastOf(page)).toHaveText(TILE_WORDS.iconSaved);
  await expect(iconTile(dialog, 1, 'cat.png')).toHaveAttribute('aria-pressed', 'true');
  await closeDialog(dialog);
  const { icons } = await tilesStored(page);
  expect(icons).toHaveLength(1);
  await storeIdle(page);
  expect(await fileIds(page)).toEqual(icons);
  expect(await storedList(page), 'Cancel wrote no task').toHaveLength(1);

  dialog = await openNew(page);
  await iconTile(dialog, 1, 'cat.png').click();
  await expect(fieldsOf(dialog).caption).toHaveText(TILE_WORDS.savedIconCaption);
  await expect(iconTile(dialog, 1, 'cat.png')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('img.task-icon')).toHaveAttribute('src', /^blob:/);
  await fieldsOf(dialog).title.fill('With the tile');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  expect((await titled(page, 'With the tile')).iconId).toBe(icons[0]);
  await storeIdle(page);
  expect(await fileIds(page), 'still one record').toEqual(icons);
  expect(await tilesStored(page)).toEqual({ colors: [], icons });
});

// ---------- TL3 ----------

test('TL3. A task\'s stored icon is saved as a tile; the same icon or color again says Already saved and adds nothing', async ({ page }) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo', { iconId: 'f_bravo' })], { files: [png('f_bravo', 'bravo.png')] });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openEdit(page, 'Bravo');
  await expect(fieldsOf(dialog).caption).toHaveText(TASK_WORDS.currentIcon);
  await saveCurrentIconButton(dialog).click();
  await expect(toastOf(page)).toHaveText(TILE_WORDS.iconSaved);
  await expect(iconTile(dialog, 1, 'bravo.png')).toHaveAttribute('aria-pressed', 'true');
  expect((await tilesStored(page)).icons).toEqual(['f_bravo']);

  await clearToasts(page);
  const before = await rawOf(page, 'mp.tiles');
  await saveCurrentIconButton(dialog).click();
  await expect(toastOf(page)).toHaveText(TILE_WORDS.already);
  await storeIdle(page);
  expect(await rawOf(page, 'mp.tiles')).toBe(before);
  await expect(tilesOf(savedIcons(dialog))).toHaveCount(1);

  await fieldsOf(dialog).color.fill('#12ab34');
  await saveCurrentColorButton(dialog).click();
  await expect(toastOf(page)).toHaveText(TILE_WORDS.colorSaved);
  await clearToasts(page);
  await saveCurrentColorButton(dialog).click();
  await expect(toastOf(page)).toHaveText(TILE_WORDS.already);
  expect(await tilesStored(page)).toEqual({ colors: ['#12ab34'], icons: ['f_bravo'] });
  expect(await fileIds(page)).toEqual(['f_bravo']);
});

// ---------- TL4 ----------

test('TL4. × removes by mouse or tap; the focus goes to the next tile, and Undo (click or Ctrl+Z) to the restored one, first, middle and last; a tap on a tile\'s centre applies it', async ({ page }, testInfo) => {
  const colors = ['#110000', '#002200', '#000033', '#443300'];
  await open(page, [item('t_a', 'Alpha')], { tiles: { colors } });
  const dialog = await openNew(page);
  const row = tilesOf(savedColors(dialog));
  const touch = testInfo.project.use.hasTouch === true;
  await expect(row).toHaveCount(4);

  // a tile's centre is the tile, never its ×: a click or tap there picks the color and removes nothing
  for (const color of colors) {
    const tile = colorTile(dialog, color);
    await tile.scrollIntoViewIfNeeded();
    const box = await tile.boundingBox();
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if (!touch) await page.mouse.move(at.x, at.y);
    expect(await tile.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), at), `the centre of ${color} is its tile`).toBe(true);
    if (touch) await page.touchscreen.tap(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
    await expect(fieldsOf(dialog).color).toHaveValue(color);
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    await expect(row).toHaveCount(4);
  }

  /** Remove `color` with its ×: by a tap on a touch screen, else by the mouse over the tile (the × shows on hover). */
  async function removeByCross(color) {
    if (touch) await colorCross(dialog, color).tap();
    else {
      await colorTile(dialog, color).hover();
      await colorCross(dialog, color).click();
    }
    await expect(colorTile(dialog, color)).toHaveCount(0);
    await expect(toastOf(page)).toHaveText(`${TILE_WORDS.colorRemoved}Undo`);
    await storeIdle(page);
  }
  async function restored(color) {
    await expect(row).toHaveCount(4);
    await expect(colorTile(dialog, color), `${color} is back and focused`).toBeFocused();
    await storeIdle(page);
    expect((await tilesStored(page)).colors, 'at its old place').toEqual(colors);
  }

  // middle: the focus goes to the tile now at its place
  await removeByCross(colors[1]);
  await expect(colorTile(dialog, colors[2])).toBeFocused();
  await undoButton(page).click();
  await restored(colors[1]);
  // first, undone by Ctrl+Z
  await removeByCross(colors[0]);
  await expect(colorTile(dialog, colors[1])).toBeFocused();
  await page.keyboard.press('Control+z');
  await restored(colors[0]);
  // last: the focus goes to the new last one
  await removeByCross(colors[3]);
  await expect(colorTile(dialog, colors[2])).toBeFocused();
  await undoButton(page).click();
  await restored(colors[3]);
  await removeByCross(colors[3]);
  await page.keyboard.press('Control+z');
  await restored(colors[3]);
});

// ---------- TL5 ----------

test('TL5. A hostile SVG, an HTML "picture" and a hostile file name as tiles: rasterized or the placeholder, the name only as text, no script and no request', async ({ page }) => {
  const name = '"><img src=x onerror=window.__pwned=1>.png';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" onload="window.__pwned=1"><script>window.__pwned=1</script><rect width="10" height="10" fill="red"/></svg>';
  const html = '<!doctype html><script>window.__pwned=1</script><img src="x" onerror="window.__pwned=1">';
  await seedList(page, [item('t_a', 'Alpha')]);
  await seedTiles(page, {
    icons: ['f_svg', 'f_html', 'f_name'],
    files: [
      { id: 'f_svg', name: 'vector.svg', type: 'image/svg+xml', text: svg },
      { id: 'f_html', name: 'page.png', type: 'image/png', text: html },
      png('f_name', name),
    ],
  });
  await watchBlobTypes(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  const requests = [];
  page.on('request', (request) => { if (!request.url().startsWith('blob:')) requests.push(new URL(request.url()).pathname); });

  const dialog = await openNew(page);
  const tiles = tilesOf(savedIcons(dialog));
  await expect(tiles).toHaveCount(3);
  // the SVG is drawn to a PNG (a data URL); the HTML is no picture at all
  await expect(iconTile(dialog, 1, 'vector.svg').locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(iconTile(dialog, 2, 'page.png').locator('img')).toHaveAttribute('src', PLACEHOLDER);
  const third = iconTile(dialog, 3, name);
  await expect(third.locator('img')).toHaveAttribute('src', /^blob:/);
  await expect(third).toHaveAttribute('title', name);
  for (const tile of await tiles.all()) await tile.click(); // picking each shows it in the preview too
  await expect(dialog.locator('img.task-icon')).toHaveAttribute('src', /^blob:/);
  await expect(dialog.locator('img')).toHaveCount(4); // the preview and one picture per tile: no element came out of a name or a file
  // what the page's pictures hold: a PNG (drawn or stored) or the placeholder, never the file's own SVG or HTML (the rasterizer's off-screen image is not one)
  const types = await blobTypes(page);
  const shown = await dialog.locator('img').evaluateAll((els) => els.map((el) => el.getAttribute('src')));
  for (const src of shown) expect(src.startsWith('data:image/png;base64,') || src === PLACEHOLDER || types[src] === 'image/png', src.slice(0, 40)).toBe(true);
  expect(Object.values(types)).not.toContain('text/html');
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  // Changes on purpose in v1.7.0: the update check's /version.json is left out (Firefox fires a focus of its own, and the page looks again)
  expect(requests.filter((p) => p !== `/${PLACEHOLDER}` && p !== '/version.json'), 'no request but the placeholder').toEqual([]);
});

// ---------- TL6 ----------

test('TL6. With no icon to save it says so; with file storage down the icon tiles, their × and + Save current are refused with the reason, and nothing is written; colors work', async ({ page }) => {
  await open(page, [item('t_a', 'Alpha')], { tiles: { colors: ['#123456'], icons: ['f_cat'], files: [png('f_cat', 'cat.png')] } });
  const KEYS = ['hw.tasks', 'hw.tasksSeal', 'mp.tiles', 'mp.settings', 'mp.pendingDeletes', 'mp.protectedFiles'];
  /** The sentence that the control's `aria-describedby` names, when it is on the screen. */
  const describedBy = async (control) => page.locator(`[id="${await control.getAttribute('aria-describedby')}"]`);

  // file storage up, no icon chosen
  let dialog = await openNew(page);
  const save = saveCurrentIconButton(dialog);
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await expect(save).toHaveAttribute('title', TILE_WORDS.chooseIcon);
  await expect(await describedBy(save)).toHaveText(TASK_WORDS.noIcon);
  const tilesBefore = await rawOf(page, 'mp.tiles');
  await save.click({ force: true });
  await expect(toastOf(page)).toHaveText(TILE_WORDS.chooseIcon);
  await storeIdle(page);
  expect(await rawOf(page, 'mp.tiles')).toBe(tilesBefore);
  await closeDialog(dialog);

  // file storage down from the next load on
  await fakes(page, { openMode: 'fail' });
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  const before = await readLocal(page, KEYS);
  dialog = await openEdit(page, 'Alpha');
  const row = savedIcons(dialog);
  const tile = tilesOf(row).first();
  const hint = dialog.getByText(TILE_WORDS.iconsDown, { exact: true });
  await expect(hint).toBeVisible();
  for (const control of [tile, saveCurrentIconButton(dialog)]) {
    await expect(control).toHaveAttribute('aria-disabled', 'true');
    await expect(control).toHaveAttribute('title', TILE_WORDS.iconsDown);
    await expect(await describedBy(control)).toHaveText(TILE_WORDS.iconsDown);
    await expect(await describedBy(control)).toBeVisible();
  }
  /** `act`, then the reason as a new toast, the tile still there and nothing picked. */
  async function refused(act) {
    await clearToasts(page);
    await act();
    await expect(toastOf(page)).toHaveText(TILE_WORDS.iconsDown);
    await storeIdle(page);
    await expect(tilesOf(row)).toHaveCount(1);
    await expect(fieldsOf(dialog).caption).toHaveText(TASK_WORDS.noIcon);
    expect(await readLocal(page, KEYS), 'byte for byte').toEqual(before);
  }
  await refused(() => tile.click({ force: true }));
  await refused(async () => {
    await tile.focus();
    await page.keyboard.press('Delete');
  });
  await refused(async () => {
    await tile.hover();
    const cross = row.locator('button.tx');
    await expect(cross).toHaveAttribute('aria-disabled', 'true');
    await cross.click({ force: true });
  });
  await refused(() => saveCurrentIconButton(dialog).click({ force: true }));

  // a color tile still picks and is still removed
  await colorTile(dialog, '#123456').click();
  await expect(fieldsOf(dialog).color).toHaveValue('#123456');
  await colorTile(dialog, '#123456').focus();
  await page.keyboard.press('Delete');
  await expect(toastOf(page)).toHaveText(`${TILE_WORDS.colorRemoved}Undo`);
  expect((await tilesStored(page)).colors).toEqual([]);
});

// ---------- TL7 ----------

test('TL7. Enter on a tile picks it and saves nothing (Ctrl+Enter saves); an item that can\'t be changed shows no tile', async ({ page }) => {
  const { id, ...twin } = item('x', 'Twin');
  await open(page, [item('t_a', 'Alpha'), twin, { ...twin }], { tiles: { colors: ['#123456'], icons: ['f_cat'], files: [png('f_cat', 'cat.png')] } });
  const seeded = await rawOf(page, 'hw.tasks');
  let dialog = await openNew(page);
  await fieldsOf(dialog).title.fill('Typed');
  await colorTile(dialog, '#123456').focus();
  await page.keyboard.press('Enter');
  await expect(fieldsOf(dialog).color).toHaveValue('#123456');
  await iconTile(dialog, 1, 'cat.png').focus();
  await page.keyboard.press('Enter');
  await expect(fieldsOf(dialog).caption).toHaveText(TILE_WORDS.savedIconCaption);
  await storeIdle(page);
  await expect(dialog).toBeVisible();
  expect(await rawOf(page, 'hw.tasks'), 'Enter on a tile saved nothing').toBe(seeded);
  await page.keyboard.press('Control+Enter');
  await expect(dialog).toHaveCount(0);
  expect(await titled(page, 'Typed')).toMatchObject({ color: '#123456', iconId: 'f_cat' });

  dialog = await openEdit(page, 'Twin');
  await expect(dialog).toHaveAccessibleName(TASK_WORDS.viewTitle);
  await expect(savedColors(dialog)).toHaveCount(0);
  await expect(savedIcons(dialog)).toHaveCount(0);
  await expect(dialog.locator('.tiles, button.tile, button.tx')).toHaveCount(0);
  await expect(saveCurrentColorButton(dialog)).toHaveCount(0);
  await expect(saveCurrentIconButton(dialog)).toHaveCount(0);
  await expect(dialog.getByText(TILE_WORDS.hint, { exact: true })).toHaveCount(0);
});

// ---------- TL8 ----------

test('TL8. At 320 px the rows wrap and no × covers another tile or its own tile\'s centre; in forced colors a color tile keeps its color and the pressed one and the × show', async ({ page }) => {
  const colors = ['#110000', '#002200', '#000033', '#443300', '#550055', '#006666', '#777700', '#888888'];
  const icons = ['f_a', 'f_b', 'f_c', 'f_d', 'f_e', 'f_f'];
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, [item('t_a', 'Alpha')], { tiles: { colors, icons, files: icons.map((id) => png(id, `${id}.png`)) } });
  const dialog = await openNew(page);

  for (const [row, count] of [[savedColors(dialog), colors.length], [savedIcons(dialog), icons.length]]) {
    const tiles = tilesOf(row);
    await expect(tiles).toHaveCount(count); // every seeded tile is drawn, however many there are
    const tops = new Set();
    for (let i = 0; i < count; i += 1) {
      await tiles.nth(i).focus(); // focus-within shows the × of a tile (a touch screen shows every one)
      const boxes = await row.evaluate((el) => [...el.querySelectorAll('.tw')].map((tw) => {
        const box = (e) => (e === null || e.getClientRects().length === 0 ? null : e.getBoundingClientRect().toJSON());
        return { tile: box(tw.querySelector('.tile')), cross: box(tw.querySelector('.tx')) };
      }));
      const { tile, cross } = boxes[i];
      tops.add(Math.round(tile.top));
      expect(cross, `the × of tile ${i + 1} shows`).not.toBeNull();
      const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      boxes.forEach((other, j) => {
        if (j !== i) expect(meets(cross, other.tile), `the × of tile ${i + 1} is clear of tile ${j + 1}`).toBe(false);
      });
      const centre = { left: tile.left + tile.width / 2, top: tile.top + tile.height / 2 };
      expect(centre.left >= cross.left && centre.left <= cross.right && centre.top >= cross.top && centre.top <= cross.bottom, 'the centre is the tile\'s').toBe(false);
      for (const box of [tile, cross]) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(320);
      }
    }
    expect(tops.size, 'the row wraps').toBeGreaterThan(1);
  }
  expect(await dialog.evaluate((el) => [el, ...el.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX)).map((e) => e.className)), 'no sideways scroll').toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.emulateMedia({ forcedColors: 'active' });
  const picked = colorTile(dialog, '#006666');
  await picked.click();
  await page.mouse.move(0, 0); // a hovered color tile keeps its own border
  await picked.focus();
  await expect(picked).toHaveAttribute('aria-pressed', 'true');
  await expect(picked).toHaveCSS('background-color', 'rgb(0, 102, 102)');
  await expect(picked).toHaveCSS('border-top-width', '3px');
  await expect(colorTile(dialog, '#000033')).toHaveCSS('border-top-width', '2px');
  await expect(picked.locator('span')).toHaveText('✓');
  await expect(colorCross(dialog, '#006666')).toBeVisible();
  await expect(colorCross(dialog, '#006666')).toHaveCSS('border-top-style', 'solid');
});

// ---------- TL9 ----------

test('TL9. A saved color is in the card\'s Set color menu and in the bulk bar\'s, and colors the task', async ({ page }) => {
  await open(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')], { tiles: { colors: ['#123456'] } });
  const saved = TILE_WORDS.menuColor('#123456');
  const menu = await openCardMenu(page, 'Alpha');
  await menu.getByRole('menuitemradio', { name: saved, exact: true }).click();
  await expect.poll(async () => (await titled(page, 'Alpha')).color).toBe('#123456');
  await expect.poll(() => cardOfApp(page, 'Alpha').first().evaluate((el) => el.style.getPropertyValue('--c'))).toBe('#123456');

  await clearToasts(page);
  await selectMode(page, true);
  await selectCard(page, 'Bravo');
  await bulk(page, 'color', saved);
  await expect.poll(async () => (await titled(page, 'Bravo')).color).toBe('#123456');
});
