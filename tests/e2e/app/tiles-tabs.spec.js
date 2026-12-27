// A saved tile's and the default icon's file beside classic 1.1 and beside a second tab of the new app (v1.4.4, items 2 to 4 and 7; roadmap section 4.8; tests TT1 to TT6):
// classic deletes the last task with an icon and queues its file for 24 hours, and the file stays while a saved tile or the default icon names it. Real mode at `/`, classic at
// `/v1/`, the three Chromium projects; TT1b, TT1d, TT3, TT4, TT4b and TT6 in desktop only (a file's life doesn't depend on the viewport). Not `@smoke`.
//
// The rig is `select-tabs.spec.js`' BT9 way: a migrated profile (`hw.schema` '2' and this build's keys, so the first load makes no `pre2`) with a daily backup dated today that
// holds no file (so no new daily is due and no backup but the page's own `shadow` holds the file), and a clock installed at `T0` on tab A. **The clock is the context's**:
// installing or moving it on one page moves every page's, so B (classic) needs no install of its own and is closed before any jump past 24 hours (its own 20-minute tick
// would run the queue). A due entry can be drained only once, so each processor (A's tick, classic's load) has a test of its own, from a fresh seed.
//
// TT1c and TT1d are the controls of TT1 and TT1b, with no tile: the file is deleted. Without them the pair proves nothing: the load's `shadow` backup holds the file until it
// is rewritten without the task, so a record that stayed for that reason would pass TT1 with no tile at all (probe 2 of the brief).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   TT1c and TT1d  the shadow never rewritten (the load's copy keeps holding the file): the file stays
//   TT1 and TT1b   refs.js' `tilesHolders` naming no file
//   TT2            a removed tile's file not queued by the removal (the later delete can't show it, probe 5: the shadow's rewrite queues it too)
//   TT3            `restoreIconTile` leaving the tile out
//   TT4 and TT4b   refs.js' `settingsHolders` naming no file
//   TT5            the dialog not redrawing on the store's `change`, or General on neither `change` nor `state` (the rows never follow)
//   TT6            tasksave.js sending no `needFiles` for an icon named by id (the first Save writes a task that names a deleted file)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL, REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  cardTitles, colorTile, iconTile, noWebGL, openEdit, openSettingsDialog, pickFiles, plainItem, realRecordIds, saveCurrentColorButton, saveCurrentIconButton, savedColors,
  savedIcons, seedBackup, seedList, seedTiles, stampOf, storedList, storedSettings, storeIdle, taskDialog, tilesOf, waitBooted,
} from './support.js';
import { classicDelete, openClassic, openV2, retitle } from './tabs-support.js';
import { waitForLoaded } from '../classic/store-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const T0 = new Date(2026, 11, 19, 10, 0, 0).getTime();
const HOUR = 3_600_000;
const MIN = 60_000;
const ICON = 'f_icon';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const png = (id, name) => ({ id, name, type: 'image/png', base64: PNG });
const migrated = () => ({ 'hw.schema': '2', 'mp.lastBackupBuild': stampOf().build, 'mp.lastBackupVersion': stampOf().version });
/** `Alpha` holds the one reference to the icon; `Bravo` is what A writes afterwards (a write unrelated to the icon). */
const LIST = () => [plainItem('t_a', 'Alpha', { iconId: ICON }), plainItem('t_b', 'Bravo')];

const desktopOnly = (testInfo) => test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief): a file\'s life does not depend on the viewport');

const localOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const jsonOf = async (page, key, or) => JSON.parse((await localOf(page, key)) ?? or);
const queueOf = (page) => jsonOf(page, 'mp.pendingDeletes', '[]');
/** The queue's entries for the file `id`, in the order they were appended. */
const entriesFor = async (page, id = ICON) => (await queueOf(page)).filter((q) => q.id === id);
const protectedIs = (page, ids, message) => expect.poll(() => jsonOf(page, 'mp.protectedFiles', '[]'), { message }).toEqual(ids);
const fileRecords = async (page) => (await realRecordIds(page)).filter((id) => id.startsWith('f_'));
const clockOf = (page) => page.evaluate(() => Date.now());
/** Move the context's clock to `target` (ms): the timers that are due fire once (the 20-minute tick runs once in each open page). */
const advanceTo = async (page, target) => page.clock.fastForward(target - (await clockOf(page)));

/**
 * Seed `list` with the records `files` (and `tiles`, `seedTiles`' form), the daily backup of the day that holds no file, and open tab A at `T0` on an installed clock.
 */
async function openRig(page, { list = LIST(), files = [png(ICON, 'dot.png')], tiles = null } = {}) {
  await seedList(page, list, { local: migrated(), files });
  if (tiles !== null) await seedTiles(page, tiles);
  const { blobs } = await seedBackup(page, [{ kind: 'daily', createdAt: new Date(2026, 11, 19, 8, 0, 0).getTime(), app: stampOf().version, tasks: [plainItem('t_old', 'Old')] }]);
  expect(blobs, 'Chromium stores a Blob').toBe(true);
  await page.clock.install({ time: T0 });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

/**
 * What A does with Alpha's icon before classic deletes the task: nothing but a look (`none`), the dialog's + Save current (`tile`), or making it the default icon
 * with no tile (`default`; no control of the page sets a default that is no tile, so it is `core/tiles.js`' `setDefaultIcon`, General's own setter, over the page's store).
 */
const HOLDERS = {
  none: async (page) => {
    const dialog = await openEdit(page, 'Alpha');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await localOf(page, 'mp.tiles'), 'no tile').toBeNull();
  },
  tile: async (page) => {
    const dialog = await openEdit(page, 'Alpha');
    await saveCurrentIconButton(dialog).click();
    await expect(page.locator('.toast').first()).toHaveText(TILE_WORDS.iconSaved);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect((await jsonOf(page, 'mp.tiles', '{}')).icons).toEqual([ICON]);
  },
  default: async (page) => {
    const status = await page.evaluate(async (id) => {
      const { boot } = await import('/src/main.js');
      const { setDefaultIcon } = await import('/src/core/tiles.js');
      return (await setDefaultIcon((await boot).store, id)).status;
    }, ICON);
    expect(status).toBe('written');
    expect((await storedSettings(page)).defaultIconId).toBe(ICON);
    expect(await localOf(page, 'mp.tiles'), 'no tile').toBeNull();
  },
};

/**
 * Remove the icon tile by Delete in an open New dialog, with the page's clock stopped, so that no `shadow` rewrite can run between the removal and the look at the queue
 * (the rewrite queues the file too: probe 5). Resolves `{ dialog, at }` (the clock just before the key); the clock still stands.
 */
async function removeTileWithClockStopped(page) {
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  await expect(iconTile(dialog, 1, 'dot.png')).toBeVisible();
  await page.clock.pauseAt((await clockOf(page)) + 1000);
  expect(await entriesFor(page), 'the queue holds classic\'s entry alone').toHaveLength(1);
  const at = await clockOf(page);
  await iconTile(dialog, 1, 'dot.png').focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('.toast').first()).toHaveText(`${TILE_WORDS.iconRemoved}Undo`);
  await storeIdle(page);
  expect((await jsonOf(page, 'mp.tiles', '{}')).icons).toEqual([]);
  const entries = await entriesFor(page);
  expect(entries, 'the removal queued the file a second time').toHaveLength(2);
  expect(entries[1].notBefore, 'for at least 24 hours from the removal').toBeGreaterThanOrEqual(at + 24 * HOUR);
  expect(await fileRecords(page), 'nothing is deleted by the removal').toEqual([ICON]);
  return { dialog, at };
}

/**
 * Classic (tab B) deletes Alpha, the last task with the icon, and A, told of it, writes something unrelated and runs 6 s, so the `shadow` backup is rewritten without
 * Alpha and `mp.protectedFiles` recomputed. B is closed. `held`: the protected ids expected after that rewrite (`[ICON]` with a holder, `[]` with none). The protected set
 * is asserted at each step: after A's holder step and after B's delete it still lists the icon (the load's `shadow` holds it).
 */
async function deleteInClassic(page, context, held) {
  await protectedIs(page, [ICON], 'after A\'s step: the load\'s shadow and the task hold it');
  const b = await openClassic(context);
  await classicDelete(b, 'Alpha');
  await expect.poll(async () => (await entriesFor(page)).length, { message: 'classic queued the icon' }).toBeGreaterThan(0);
  await expect.poll(() => cardTitles(page), { message: 'A saw the delete' }).toEqual(['Bravo']);
  await storeIdle(page);
  await protectedIs(page, [ICON], 'classic\'s delete does not touch the protected set');
  expect(await retitle(page, 't_b', 'Bravo two')).toBe('written');
  await page.clock.runFor(6000); // the shadow copy is rewritten (5 s after the write)
  await storeIdle(page);
  await protectedIs(page, held, 'after the shadow was rewritten without the task');
  await b.close();
}

/** A's own 20-minute tick, once the 24 hours are over, empties the queue. Resolves the file records left. */
async function runTickAfterDay(page) {
  await advanceTo(page, T0 + 24 * HOUR + 21 * MIN);
  await expect.poll(() => queueOf(page), { message: 'the tick ran the queue' }).toEqual([]);
  await storeIdle(page);
  return fileRecords(page);
}

/**
 * Classic alone runs the queue: what it asks before the jump (a due entry at T0 + 25 h, no item that references the icon), then A is closed and a new classic page at
 * T0 + 25 h empties the queue in its load. Resolves the file records left.
 */
async function runClassicAfterDay(page, context) {
  const entries = await entriesFor(page);
  expect(entries.length, 'the icon is queued').toBeGreaterThan(0);
  for (const q of entries) {
    expect(q.notBefore, 'queued for 24 hours').toBeGreaterThanOrEqual(T0 + 24 * HOUR);
    expect(q.notBefore, 'due at T0 + 25 h').toBeLessThanOrEqual(T0 + 25 * HOUR);
  }
  expect((await storedList(page)).filter((t) => t.iconId === ICON || t.attachments.some((a) => a.id === ICON)), 'no item references it').toEqual([]);
  await page.close();
  const c = await context.newPage();
  await c.clock.install({ time: T0 + 25 * HOUR });
  await c.goto(CLASSIC_URL);
  await waitForLoaded(c);
  await expect.poll(() => queueOf(c), { message: 'classic ran the due queue in its load' }).toEqual([]);
  return fileRecords(c);
}

// ---------- TT1c and TT1d, the controls: no tile, the file is deleted ----------

test('TT1c. Control of TT1: with no tile, the file of the icon whose last task classic deleted is deleted by A\'s tick', async ({ page, context }) => {
  await openRig(page);
  await HOLDERS.none(page);
  await deleteInClassic(page, context, []);
  expect(await runTickAfterDay(page)).toEqual([]);
});

test('TT1d. Control of TT1b: with no tile, classic itself deletes the file 25 hours later', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page);
  await HOLDERS.none(page);
  await deleteInClassic(page, context, []);
  expect(await runClassicAfterDay(page, context)).toEqual([]);
});

// ---------- TT1 and TT1b: a saved tile keeps the file ----------

test('TT1. The acceptance test: a saved icon tile keeps the file of the last task classic deleted, after A\'s tick runs the queue', async ({ page, context }) => {
  await openRig(page);
  await HOLDERS.tile(page);
  await deleteInClassic(page, context, [ICON]);
  expect(await runTickAfterDay(page)).toEqual([ICON]);
});

test('TT1b. The roadmap\'s row, by classic: classic itself keeps the file 25 hours later, since mp.protectedFiles names the saved tile', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page);
  await HOLDERS.tile(page);
  await deleteInClassic(page, context, [ICON]);
  expect(await runClassicAfterDay(page, context)).toEqual([ICON]);
});

// ---------- TT2 and TT3: the tile removed after classic's delete ----------

test('TT2. The tile removed after classic\'s delete: the removal queues the file for 24 hours; it is there at 23:59 and gone after 24:21', async ({ page, context }) => {
  await openRig(page);
  await HOLDERS.tile(page);
  await deleteInClassic(page, context, [ICON]);
  const { dialog } = await removeTileWithClockStopped(page);
  await page.clock.resume();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.clock.runFor(6000); // the shadow copy is rewritten without the tile
  await storeIdle(page);
  await protectedIs(page, [], 'nothing holds the file any more');
  await advanceTo(page, T0 + 23 * HOUR + 59 * MIN);
  await storeIdle(page);
  expect(await fileRecords(page), 'nothing is deleted before the 24 hours are over').toEqual([ICON]);
  expect((await entriesFor(page)).length, 'and the queue still holds it').toBeGreaterThan(0);
  expect(await runTickAfterDay(page)).toEqual([]);
});

test('TT3. The tile removed, then Undo: the file is still there at 25 hours', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page);
  await HOLDERS.tile(page);
  await deleteInClassic(page, context, [ICON]);
  const { dialog } = await removeTileWithClockStopped(page);
  await page.clock.resume();
  await page.locator('.toast').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(iconTile(dialog, 1, 'dot.png')).toBeVisible();
  await storeIdle(page);
  expect((await jsonOf(page, 'mp.tiles', '{}')).icons).toEqual([ICON]);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.clock.runFor(6000);
  await storeIdle(page);
  await protectedIs(page, [ICON], 'the tile holds it again');
  await advanceTo(page, T0 + 25 * HOUR);
  await expect.poll(() => queueOf(page), { message: 'the tick ran the queue' }).toEqual([]);
  await storeIdle(page);
  expect(await fileRecords(page)).toEqual([ICON]);
});

// ---------- TT4 and TT4b: the default icon alone keeps the file ----------

test('TT4. The default icon alone keeps the file after A\'s tick runs the queue', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page);
  await HOLDERS.default(page);
  await deleteInClassic(page, context, [ICON]);
  expect(await runTickAfterDay(page)).toEqual([ICON]);
});

test('TT4b. The default icon alone, by classic: classic keeps the file 25 hours later, since mp.protectedFiles names it', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page);
  await HOLDERS.default(page);
  await deleteInClassic(page, context, [ICON]);
  expect(await runClassicAfterDay(page, context)).toEqual([ICON]);
});

// ---------- TT5: the tile rows follow another tab of the new app ----------

/** Mark the element of `locator`; `isMarked` says whether the element found now is that same one (a row redraws by value and never rebuilds a tile). */
const mark = (locator) => locator.evaluate((el) => { el.__kept = true; });
const isMarked = (locator) => locator.evaluate((el) => el.__kept === true);

/** `locator` has the focus and is the element `mark` marked. */
async function keptFocus(locator, message) {
  await expect(locator, message).toBeFocused();
  expect(await isMarked(locator), `${message}: the same element`).toBe(true);
}

/** In `scope` (an open New dialog of `page`): put `color` in the color input and click + Save current; wait for its tile. */
async function addColor(page, scope, color) {
  await scope.getByLabel('Task color', { exact: true }).fill(color);
  await saveCurrentColorButton(scope).click();
  await expect(colorTile(scope, color)).toBeVisible();
  await storeIdle(page);
}

/** In `scope` (an open New dialog of `page`): upload a picture named `name` and click + Save current; wait for its tile at place `n`. */
async function addIcon(page, scope, name, n) {
  await pickFiles(page, TASK_WORDS.upload, { name, mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  await saveCurrentIconButton(scope).click();
  await expect(iconTile(scope, n, name)).toBeVisible();
  await storeIdle(page);
}

/** Remove the tile `locator` of `page` by Delete. */
async function removeTile(page, locator) {
  await locator.focus();
  await page.keyboard.press('Delete');
  await expect(locator).toHaveCount(0);
  await storeIdle(page);
}

test('TT5. A\'s New dialog, then its General, follow the tiles another tab adds and removes; the focused tile keeps the focus and passes it on when it goes', async ({ page, context }) => {
  await seedList(page, [plainItem('t_a', 'Alpha')]);
  await seedTiles(page, { colors: ['#111111', '#222222', '#333333'], icons: ['f_a'], files: [png('f_a', 'a.png')] });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  const c = await openV2(context);
  await storeIdle(c);
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  const a = taskDialog(page);
  await c.getByRole('button', { name: 'New task', exact: true }).click();
  const other = taskDialog(c);
  await expect(a).toBeVisible();
  await expect(other).toBeVisible();

  // the dialog's colors
  await colorTile(a, '#222222').focus();
  await mark(colorTile(a, '#222222'));
  await addColor(c, other, '#444444');
  await expect(tilesOf(savedColors(a))).toHaveCount(4);
  await expect(colorTile(a, '#444444')).toBeVisible();
  await keptFocus(colorTile(a, '#222222'), 'a color added elsewhere');
  await removeTile(c, colorTile(other, '#111111'));
  await expect(tilesOf(savedColors(a))).toHaveCount(3);
  await keptFocus(colorTile(a, '#222222'), 'a color removed before it');
  await removeTile(c, colorTile(other, '#222222'));
  await expect(colorTile(a, '#222222')).toHaveCount(0);
  await expect(colorTile(a, '#333333'), 'the tile now at its place').toBeFocused();

  // the dialog's icons
  await iconTile(a, 1, 'a.png').focus();
  await mark(iconTile(a, 1, 'a.png'));
  await addIcon(c, other, 'dog.png', 2);
  await expect(iconTile(a, 2, 'dog.png')).toBeVisible();
  await keptFocus(iconTile(a, 1, 'a.png'), 'an icon added elsewhere');
  await removeTile(c, iconTile(other, 1, 'a.png'));
  await expect(tilesOf(savedIcons(a))).toHaveCount(1);
  await expect(iconTile(a, 1, 'dog.png'), 'the tile now at its place').toBeFocused();
  await a.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(a).toHaveCount(0);

  // General's rows
  const general = await openSettingsDialog(page);
  await expect(tilesOf(savedColors(general))).toHaveCount(2);
  await colorTile(general, '#333333').focus();
  await mark(colorTile(general, '#333333'));
  await addColor(c, other, '#555555');
  await expect(tilesOf(savedColors(general))).toHaveCount(3);
  await keptFocus(colorTile(general, '#333333'), 'General: a color added elsewhere');
  await removeTile(c, colorTile(other, '#333333'));
  await expect(tilesOf(savedColors(general))).toHaveCount(2);
  await expect(colorTile(general, '#444444'), 'General: the tile now at its place').toBeFocused();

  await iconTile(general, 1, 'dog.png').focus();
  await mark(iconTile(general, 1, 'dog.png'));
  await addIcon(c, other, 'cat.png', 2);
  await expect(iconTile(general, 2, 'cat.png')).toBeVisible();
  await keptFocus(iconTile(general, 1, 'dog.png'), 'General: an icon added elsewhere');
  await removeTile(c, iconTile(other, 1, 'dog.png'));
  await expect(iconTile(general, 1, 'cat.png'), 'General: the tile now at its place').toBeFocused();
  await expect(iconTile(general, 2, 'dog.png')).toHaveCount(0);
});

// ---------- TT6: a tile removed while a dialog holds it staged ----------

test('TT6. A tile removed elsewhere while A\'s dialog holds it: once the file is deleted, Save says so and writes nothing; the next Save writes the task with no icon', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page, { list: [plainItem('t_a', 'Alpha')], files: [], tiles: { icons: ['f_x'], files: [png('f_x', 'x.png')] } });
  expect(await fileRecords(page)).toEqual(['f_x']);
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  const a = taskDialog(page);
  await a.getByRole('textbox', { name: 'Title', exact: true }).fill('Staged');
  await iconTile(a, 1, 'x.png').click();
  await expect(a.locator('.task-icon-caption')).toHaveText(TILE_WORDS.savedIconCaption);

  const c = await openV2(context);
  await storeIdle(c);
  await c.getByRole('button', { name: 'New task', exact: true }).click();
  const other = taskDialog(c);
  await removeTile(c, iconTile(other, 1, 'x.png'));
  await expect(tilesOf(savedIcons(a)), 'A followed the removal').toHaveCount(0);
  await expect(a.locator('.task-icon-caption'), 'A still holds the picture').toHaveText(TILE_WORDS.savedIconCaption);
  await page.clock.runFor(6000); // the shadow copy is rewritten without the tile
  await storeIdle(page);
  await storeIdle(c);
  await advanceTo(page, T0 + 24 * HOUR + 21 * MIN);
  await expect.poll(() => fileRecords(page), { message: 'one of the two ticks deleted the file' }).toEqual([]);
  await storeIdle(page);
  await storeIdle(c);

  const save = a.getByRole('button', { name: 'Save', exact: true });
  const before = await localOf(page, 'hw.tasks');
  await save.click();
  await expect(page.locator('.toast').first().locator('.toast-text')).toHaveText(WORDS.iconGone); // Changes on purpose in v1.9.0: Report this
  await expect(a).toBeVisible();
  await expect(a.locator('.task-icon-caption')).toHaveText(TASK_WORDS.noIcon);
  await storeIdle(page);
  expect(await localOf(page, 'hw.tasks'), 'hw.tasks is as before, byte for byte').toBe(before);
  await save.click();
  await expect(a).toHaveCount(0);
  const written = (await storedList(page)).find((t) => t.title === 'Staged');
  expect(written).toBeDefined();
  expect(written.iconId).toBeNull();
  expect(await fileRecords(page)).toEqual([]);
});
