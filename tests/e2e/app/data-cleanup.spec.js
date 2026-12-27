// Settings > Data > Stored files (v1.7.3, items 1 to 3; roadmap sections 4.5, 4.8 "Old orphans", D4): the files that wait for deferred deletion, and the look for
// the files that nothing uses. Real mode at `/`, no WebGL (`noWebGL`), the console guard with no allowance. Desktop only but SC1, which is `@smoke`.
//
// The rig is `tiles-tabs.spec.js`' one: a migrated profile (`hw.schema` '2' and this build's keys, so the first load makes no `pre2`) with a daily backup dated today
// that holds no file, and a clock installed at `T0`. What a step wrote is proved by `tests/helpers/snapshot.js` (every storage entry): no store write stands in
// the 5 s before the first snapshot (else `clock.runFor(6000)` and `storeIdle`: the `shadow`'s rewrite), and none is made between the two but the step's own.
// A look that writes also moves `mp.lockGen`.
//
// Playwright's WebKit cannot store a Blob in IndexedDB, and on a migrated profile its store is writable: SC1's WebKit branch seeds an unmigrated profile, where
// the failed `pre2` leaves the store read-only (`first-load`), and checks the section, the button's reason and nothing else (`untestable`).
//
// Mutations SC1 must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   cleanup.js' age check left out (the 47 h record is counted); `addedAt` not passed through by `seed.js` (the same); no holder read by `heldIds` (here a
//   file is often held twice, by the `shadow` copy too: each holder alone is core-cleanup's case); the waiting ids counted as unused; the look writing
//   another key; the Delete button enabled before the 24 h; the reason's sentence not in the row; the focus left on the hidden Find button.
//
// SC2 to SC8 (Part 3). SC2 is the whole life and the control of SC4 and SC6: without it "the file stays" would pass for a processor that deletes nothing.
// SC6 is the roadmap's case, a cleanup racing a slow classic import. The import's file put is held with `holdComplete: 'files'`, and classic's put deadline
// fails it 6 s of page clock later: so A opens its Settings and its question BEFORE B imports, and releases at once after its press. **The clock is the
// context's** (an open page's 20-minute tick would empty the queue), so A and B are closed before a jump of 25 hours, and no jump is made while a put is held.
//
// Mutations SC2 to SC8 fail on (shown once in a scratch copy, never committed; the progress Log names them): the press deleting the files itself (SC2, SC3,
// SC6a, SC6b) or queueing nothing (SC3); the processor reading no holder (SC6a, SC6b) or deleting nothing (SC2, both apps, and SC6d); the press not reading
// the holders again (SC4, SC6c); Cancel taken as yes, or a closed Settings ignored (SC3); row 1 counting a held file (SC3); the stops left out of `viewStop`
// (SC5's row of each) and the store's own reason left out of the row (SC5's unreadable list and newer schema); a press with no stop check (SC5's open
// question); the press leaving the key, or no repaint after a refused press (SC7); no outdated gate in the row (SC8).

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL, REAL_URL, SEED_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { snapshot } from '../../helpers/snapshot.js';
import { isolationDiff } from '../../helpers/isolation-diff.js';
import { readOnlyText } from '../../../src/ui/list-model.js';
import { DATA_WORDS, backupWhen } from '../../../src/ui/data-model.js';
import { waitForLoaded } from '../classic/store-support.js';
import { answerDialogs } from '../classic/tasks-support.js';
import { fakes, heldCount, releaseHeld } from '../classic/inline-support.js';
import {
  defaultIconGroup, noWebGL, noneTile, openData, openSettingsDialog, plainItem, realRecordIds, seedBackup, seedList, seedTiles, stampOf, storeIdle, storedList,
  untestable, waitBooted,
} from './support.js';
import { openClassic, openV2 } from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const HOUR = 3_600_000;
/** Fri 2026-12-25 14:05, local: every page of a test runs on this clock (installed by `openRig`). */
const T0 = new Date(2026, 11, 25, 14, 5, 0).getTime();
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load), so only the section and its reason are checked";
const INTRO = 'Unused files: files left behind by older versions, that no task, saved tile, default icon or backup uses.';

const migrated = () => ({ 'hw.schema': '2', 'mp.lastBackupBuild': stampOf().build, 'mp.lastBackupVersion': stampOf().version });
/** A file of `size` bytes in `seed()`'s form; `addedAt` only when given (classic's records have none). */
const file = (id, size, addedAt) => ({ id, name: `${id}.txt`, type: 'text/plain', text: 'x'.repeat(size), ...(addedAt === undefined ? {} : { addedAt }) });
const daily = () => ({ kind: 'daily', createdAt: new Date(2026, 11, 25, 8, 0, 0).getTime(), app: stampOf().version, tasks: [plainItem('t_old', 'Old')] });

const localOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const waitingLine = (dialog) => dialog.locator('[data-row="waiting"]');
const unusedLine = (dialog) => dialog.locator('[data-row="unused"]');
const findButton = (dialog) => dialog.getByRole('button', { name: 'Find unused files', exact: true });
const deleteButton = (dialog) => dialog.getByRole('button', { name: 'Delete unused files', exact: true });

/** `button` is disabled with `reason`: `aria-disabled`, the `title` and the accessible description, never the `disabled` attribute. */
async function expectDisabled(button, reason) {
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveAttribute('title', reason);
  await expect(button).toHaveAccessibleDescription(reason);
  await expect(button).not.toHaveAttribute('disabled', /.*/);
}

/**
 * Seed `list` with the records `files`, the saved tiles and default icon (`tiles`, `seedTiles`' form), the extra `local` keys, the daily backup of the day that
 * holds no file and the backups `backups`, and open `/` at `T0` on an installed clock. Resolves `{ blobs }`. A profile with `migratedProfile: false` has not run
 * this build before, so its first load makes a `pre2` (WebKit's read-only branch).
 */
async function openRig(page, { list, files = [], tiles = null, local = {}, backups = [], migratedProfile = true } = {}) {
  await seedList(page, list, { local: { ...(migratedProfile ? migrated() : {}), ...local }, files });
  if (tiles !== null) await seedTiles(page, tiles);
  const { blobs } = await seedBackup(page, [daily(), ...backups]);
  await page.clock.install({ time: T0 });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  return { blobs };
}

test('SC1. the look finds what nothing uses, not what something holds or what waits, records it and writes nothing else @smoke', async ({ page, browserName }, testInfo) => {
  if (browserName === 'webkit') {
    untestable(testInfo, NO_BLOB);
    await openRig(page, { list: [plainItem('t_a', 'Alpha')], migratedProfile: false });
    const dialog = await openData(page, 'files');
    await expect(waitingLine(dialog)).toHaveText('Files waiting to be deleted: 0');
    await expectDisabled(findButton(dialog), readOnlyText('first-load'));
    await expect(unusedLine(dialog)).toHaveText(`${INTRO} ${readOnlyText('first-load')}`);
    await expect(deleteButton(dialog)).toBeHidden();
    return;
  }

  const { blobs } = await openRig(page, {
    list: [plainItem('t_a', 'Alpha', { iconId: 'f_task' })],
    files: [
      file('f_classic', 2048), // classic's: no `addedAt`
      file('f_old', 1024, T0 - 49 * HOUR),
      file('f_young', 700, T0 - 47 * HOUR), // the new app's, not yet 48 h old
      file('f_task', 10), file('f_tile', 10), file('f_default', 10), file('f_backup', 10), // one per holder
      file('f_waiting', 500),
    ],
    tiles: { icons: ['f_tile'], defaultIconId: 'f_default' },
    backups: [{ kind: 'preimport', createdAt: T0 - 24 * HOUR, app: stampOf().version, tasks: [plainItem('t_was', 'Was', { iconId: 'f_backup' })] }],
    local: { 'mp.pendingDeletes': [{ id: 'f_waiting', notBefore: T0 + 20 * HOUR }] },
  });
  expect(blobs, 'this engine stores a Blob').toBe(true);
  await page.clock.runFor(6000); // any write of the load that is still due (the `shadow`'s rewrite, 5 s after a write)
  await storeIdle(page);
  const before = await snapshot(page);

  const dialog = await openData(page, 'files');
  await expect(waitingLine(dialog)).toHaveText('Files waiting to be deleted: 1 (500 B). It goes after Dec 26, 2026, 10:05, unless something uses it again.');
  await expect(unusedLine(dialog)).toHaveText(INTRO);
  await expect(deleteButton(dialog)).toBeHidden();
  await findButton(dialog).click();

  await expect(page.locator('.toast').first()).toHaveText('Found 2 unused files (3 KB).');
  await expect(deleteButton(dialog)).toBeVisible();
  await expect(findButton(dialog)).toBeHidden();
  await expect(dialog.locator('h3#data-files')).toBeFocused(); // the pressed button went away
  // v2.0.0 (U24-1): Tab goes on from the heading, not to the dialog's ✕; Shift+Tab goes back to the control before it
  await page.keyboard.press('Tab');
  await expect(deleteButton(dialog), 'the next control after the heading').toBeFocused();
  await dialog.locator('h3#data-files').focus();
  await page.keyboard.press('Shift+Tab');
  expect(await dialog.locator('h3#data-files').evaluate((h) => {
    const active = document.activeElement;
    const before = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const between = [...h.closest('dialog').querySelectorAll('button, [href], input, select, textarea')].filter((el) => el.getClientRects().length > 0 && !el.disabled && before(active, el) && before(el, h));
    return { dialog: h.closest('dialog').contains(active), before: before(active, h), between: between.length, close: active.getAttribute('aria-label') === 'Close' };
  }), 'Shift+Tab takes the control just before the heading').toEqual({ dialog: true, before: true, between: 0, close: false });
  const look = JSON.parse(await localOf(page, 'mp.cleanupCandidates'));
  expect({ ids: look.ids, bytes: look.bytes }).toEqual({ ids: ['f_classic', 'f_old'], bytes: 3072 });
  expect(look.scannedAt).toBeGreaterThanOrEqual(T0);
  expect(look.scannedAt).toBeLessThan(T0 + HOUR);
  const wait = `You can delete them after ${backupWhen(look.scannedAt + 24 * HOUR)}.`;
  await expect(unusedLine(dialog)).toHaveText(`Unused files: 2 (3 KB), found ${backupWhen(look.scannedAt)}. ${wait}`);
  await expectDisabled(deleteButton(dialog), wait);

  // a click on the disabled button asks nothing
  await deleteButton(dialog).click({ force: true });
  await expect(page.getByRole('dialog', { name: /^Delete \d+ unused files\?$/ })).toHaveCount(0);

  await storeIdle(page);
  expect(isolationDiff(before, await snapshot(page)), 'only the look was written').toEqual([
    'localStorage key added: mp.cleanupCandidates',
    'localStorage key changed: mp.lockGen',
  ]);
});

// ---------------------------------------------------------------------------------------------------------------------
// SC2 to SC8: desktop only (a file's life, a gate and two tabs don't depend on the width)
// ---------------------------------------------------------------------------------------------------------------------

const desktopOnly = (testInfo) => test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief): a file\'s life does not depend on the viewport');

const LOOK = 'mp.cleanupCandidates';
const QUEUE = 'mp.pendingDeletes';
const clockOf = (page) => page.evaluate(() => Date.now());
const jsonOf = async (page, key) => JSON.parse((await localOf(page, key)) ?? 'null');
const queueOf = async (page) => (await jsonOf(page, QUEUE)) ?? [];
const queuedIds = async (page) => (await queueOf(page)).map((entry) => entry.id).sort();
const fileRecords = async (page) => (await realRecordIds(page)).filter((id) => id.startsWith('f_'));
const sorted = (ids) => [...ids].sort();
const toastOf = (page, text) => page.locator('.toast').filter({ hasText: text });
const dataOf = (dialog) => ({ waiting: waitingLine(dialog), unused: unusedLine(dialog), find: findButton(dialog), remove: deleteButton(dialog) });

/** A look `age` old at `T0` that recorded `ids`, as `seed()`'s `local` (a press is allowed from 24 h). */
const lookOf = (ids, bytes, age = 25 * HOUR) => ({ [LOOK]: { scannedAt: T0 - age, bytes, ids } });

const closeSettings = async (dialog) => {
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toHaveCount(0);
};

/** The press's question (`Delete N unused files?`), opened from the row. Resolves its locator. */
async function askDelete(page, dialog, count) {
  await deleteButton(dialog).click();
  const question = page.getByRole('dialog', { name: `Delete ${count === 1 ? '1 unused file' : `${count} unused files`}?`, exact: true });
  await expect(question).toBeVisible();
  return question;
}
const confirmDelete = (question) => question.getByRole('button', { name: DATA_WORDS.delete, exact: true }).click();

/** A day later (and a minute): the timers that are due fire once, so each open page's 20-minute tick runs once. */
async function aDayLater(page) {
  await page.clock.fastForward(24 * HOUR + 60_000);
  await storeIdle(page);
}

/** Write `key` from another page of the origin that runs no app, so every open app page gets its `storage` event. */
async function writeElsewhere(context, key, value) {
  const other = await context.newPage();
  const pattern = `**${SEED_URL}`;
  await other.route(pattern, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>seed</title>' }));
  await other.goto(SEED_URL);
  await other.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
  await other.close();
}

const HELD = ['f_task', 'f_tile', 'f_default', 'f_backup'];
const UNUSED = ['f_classic', 'f_old'];
const EVERY = sorted([...HELD, ...UNUSED, 'f_young']);

/** SC1's files without the waiting one: two the look finds, a young one and one per holder. */
const lifeRig = (page) => openRig(page, {
  list: [plainItem('t_a', 'Alpha', { iconId: 'f_task' })],
  files: [file('f_classic', 2048), file('f_old', 1024, T0 - 49 * HOUR), file('f_young', 700, T0 - 47 * HOUR), ...HELD.map((id) => file(id, 10))],
  tiles: { icons: ['f_tile'], defaultIconId: 'f_default' },
  backups: [{ kind: 'preimport', createdAt: T0 - 24 * HOUR, app: stampOf().version, tasks: [plainItem('t_was', 'Was', { iconId: 'f_backup' })] }],
});

/** The first day of a file's life: look, a day, press. Resolves the dialog (still open) and the queue the press wrote. */
async function lookWaitPress(page) {
  let dialog = await openData(page, 'files');
  await findButton(dialog).click();
  await expect(toastOf(page, 'Found 2 unused files (3 KB).')).toBeVisible();
  await closeSettings(dialog);
  await aDayLater(page);
  dialog = await openData(page, 'files');
  const look = await jsonOf(page, LOOK);
  await expect(unusedLine(dialog)).toHaveText(`Unused files: 2 (3 KB), found ${backupWhen(look.scannedAt)}.`);
  await expect(deleteButton(dialog)).not.toHaveAttribute('aria-disabled', 'true');
  const question = await askDelete(page, dialog, 2);
  await expect(question).toContainText(`When they were found (${backupWhen(look.scannedAt)}), nothing in the app used these files (3 KB). Each one is checked again now.`);
  const at = await clockOf(page);
  await confirmDelete(question);
  await expect.poll(() => queuedIds(page)).toEqual(UNUSED);
  const queue = await queueOf(page);
  for (const entry of queue) {
    expect(entry.notBefore, 'no sooner than 24 h after the press').toBeGreaterThanOrEqual(at + 24 * HOUR);
    expect(entry.notBefore).toBeLessThan(at + 25 * HOUR);
  }
  await expect(toastOf(page, `2 files will be deleted after ${backupWhen(queue[0].notBefore)}.`)).toBeVisible();
  await storeIdle(page);
  expect(await localOf(page, LOOK), 'the look is gone').toBeNull();
  expect(await fileRecords(page), 'the press deleted nothing').toEqual(EVERY);
  return { dialog, queue };
}

test('SC2. the whole life: look, a day, press, a day and the tick: the unused files and only they are gone', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await lifeRig(page);
  const { dialog, queue } = await lookWaitPress(page);
  const row = dataOf(dialog);
  await expect(row.find, 'the row is back to no look').toBeVisible();
  await expect(row.remove).toBeHidden();
  await expect(row.unused).toHaveText(INTRO);
  await expect(dialog.locator('h3#data-files'), 'the pressed button went away').toBeFocused();
  await expect(row.waiting).toHaveText(`Files waiting to be deleted: 2 (3 KB). The last of them goes after ${backupWhen(queue[0].notBefore)}, unless something uses them again.`);
  await closeSettings(dialog);

  await aDayLater(page);
  await expect.poll(() => fileRecords(page), { message: 'the tick deleted the queued files' }).toEqual(EVERY.filter((id) => !UNUSED.includes(id)));
  await expect.poll(() => queueOf(page)).toEqual([]);
});

test('SC2. the same life where classic does the last step', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await lifeRig(page);
  await lookWaitPress(page);
  await page.close();
  await context.clock.fastForward(25 * HOUR);
  const classic = await openClassic(context);
  await expect.poll(() => fileRecords(classic), { message: 'classic\'s load deleted the queued files' }).toEqual(EVERY.filter((id) => !UNUSED.includes(id)));
  await expect.poll(() => queueOf(classic)).toEqual([]);
});

test('SC3. Cancel, Esc and a closed Settings write nothing; the press writes the queue, row 1 grows, and Clear completed adds to it unless undone', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page, {
    list: [plainItem('t_a', 'Alpha'), plainItem('t_done', 'Done', { completed: true, attachments: [{ id: 'f_done', name: 'done.txt', type: 'text/plain' }] })],
    files: [file('f_one', 2048), file('f_two', 1024), file('f_done', 1024)],
    local: lookOf(['f_one', 'f_two'], 3072),
  });
  await page.clock.runFor(6000);
  await storeIdle(page);
  const before = await snapshot(page);
  const unchanged = async (what) => {
    await storeIdle(page);
    expect(isolationDiff(before, await snapshot(page)), what).toEqual([]);
  };

  let dialog = await openData(page, 'files');
  await expect(waitingLine(dialog)).toHaveText('Files waiting to be deleted: 0');
  let question = await askDelete(page, dialog, 2);
  await question.getByRole('button', { name: DATA_WORDS.cancel, exact: true }).click();
  await expect(question).toHaveCount(0);
  await unchanged('Cancel writes nothing');

  question = await askDelete(page, dialog, 2);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await unchanged('Esc writes nothing');

  // Settings closed under its question (no control of the page does it; the dialog element is closed): a Delete after it does nothing
  question = await askDelete(page, dialog, 2);
  await page.locator('dialog.mp-settings').evaluate((el) => el.close());
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toHaveCount(0);
  await confirmDelete(question);
  await expect(question).toHaveCount(0);
  await unchanged('a closed Settings writes nothing');
  await expect(page.locator('.toast'), 'and says nothing').toHaveCount(0);

  dialog = await openData(page, 'files');
  question = await askDelete(page, dialog, 2);
  const at = await clockOf(page);
  await confirmDelete(question);
  await expect.poll(() => queuedIds(page)).toEqual(['f_one', 'f_two']);
  await storeIdle(page);
  for (const entry of await queueOf(page)) {
    expect(entry.notBefore).toBeGreaterThanOrEqual(at + 24 * HOUR);
    expect(entry.notBefore).toBeLessThan(at + 25 * HOUR);
  }
  expect(isolationDiff(before, await snapshot(page)), 'the queue written, the look removed').toEqual([
    'localStorage key removed: mp.cleanupCandidates',
    'localStorage key changed: mp.lockGen',
    'localStorage key added: mp.pendingDeletes',
  ]);
  await expect(waitingLine(dialog)).toContainText('Files waiting to be deleted: 2 (3 KB).');
  expect(await fileRecords(page)).toEqual(['f_done', 'f_one', 'f_two']);

  // Clear completed, undone before the shadow copy is rewritten: row 1 has not grown
  const clear = dialog.getByRole('button', { name: DATA_WORDS.clearCompleted, exact: true });
  const clearAndSee = async () => {
    await clear.click();
    await expect.poll(async () => (await storedList(page)).map((t) => t.id)).toEqual(['t_a']);
  };
  const reopened = async () => {
    await closeSettings(dialog);
    await page.clock.runFor(6000); // the shadow copy is rewritten without (or with) the task
    await storeIdle(page);
    dialog = await openData(page, 'files');
    await expect(waitingLine(dialog)).toBeVisible();
  };
  await clearAndSee();
  await page.locator('.toast').getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await storedList(page)).map((t) => t.id)).toEqual(['t_a', 't_done']);
  await reopened();
  await expect(waitingLine(dialog)).toContainText('Files waiting to be deleted: 2 (3 KB).');

  await clearAndSee();
  await reopened();
  await expect(waitingLine(dialog)).toContainText('Files waiting to be deleted: 3 (4 KB).');
});

test('SC4. taken up between the look and the press: by a classic tab\'s task, a tile, the default icon and a new backup, each stays; the untouched one is queued', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const all = ['f_bybackup', 'f_bydefault', 'f_bytask', 'f_bytile', 'f_free'];
  await openRig(page, { list: [plainItem('t_a', 'Alpha')], files: all.map((id) => file(id, 100)) });
  let dialog = await openData(page, 'files');
  await findButton(dialog).click();
  await expect(toastOf(page, 'Found 5 unused files (500 B).')).toBeVisible();
  expect((await jsonOf(page, LOOK)).ids).toEqual(all);
  await closeSettings(dialog);

  // a task of a /v1/ tab: classic's own import keeps a bare id whose record exists
  const classic = await openClassic(context);
  const dialogs = answerDialogs(classic, true);
  const payload = { version: 1, tasks: [plainItem('t_a', 'Alpha'), plainItem('t_new', 'Imported', { attachments: [{ id: 'f_bytask', name: 'a.txt', type: 'text/plain' }] })] };
  await classic.setInputFiles('#importFile', { name: 'i.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
  await expect.poll(async () => (await storedList(page)).map((t) => t.id)).toEqual(['t_a', 't_new']);
  expect(dialogs.map((d) => d.type), 'the overwrite question alone').toEqual(['confirm']);
  await classic.close();
  // a saved tile and the default icon
  const written = await page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const { saveIconTile, setDefaultIcon } = await import('/src/core/tiles.js');
    const { store } = await boot;
    return [(await saveIconTile(store, { id: 'f_bytile' })).status, (await setDefaultIcon(store, 'f_bydefault')).status];
  });
  expect(written).toEqual(['written', 'written']);
  // a new backup
  const seedPage = await context.newPage();
  await seedBackup(seedPage, [{ kind: 'preimport', createdAt: T0 + HOUR, app: stampOf().version, tasks: [plainItem('t_was', 'Was', { iconId: 'f_bybackup' })] }]);
  await seedPage.close();

  await aDayLater(page);
  dialog = await openData(page, 'files');
  const question = await askDelete(page, dialog, 5);
  await confirmDelete(question);
  await expect.poll(() => queuedIds(page)).toEqual(['f_free']);
  const [entry] = await queueOf(page);
  await expect(toastOf(page, `1 file will be deleted after ${backupWhen(entry.notBefore)}. 4 are in use again and stay.`)).toBeVisible();
  await storeIdle(page);
  expect(await localOf(page, LOOK)).toBeNull();
  expect(await fileRecords(page)).toEqual(all);
  await closeSettings(dialog);

  await aDayLater(page);
  await expect.poll(() => fileRecords(page)).toEqual(all.filter((id) => id !== 'f_free'));
});

// SC5: every reason the cleanup refuses for, one at a time, over a look that is old enough to be pressed: only the reason keeps the button off. `local` and
// `backups` are seeded, `after` runs on the booted page (for what a load would repair or a seed can't hold); `sentence` is what the row must say.
const unreadable = (key, value) => (page) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
const SC5 = [
  { name: 'a backup record that can\'t be read', backups: [{ raw: { id: 'b_daily_1', blob: 'not a blob' } }], sentence: DATA_WORDS.cleanupBackups },
  { name: 'mp.tiles broken', local: { 'mp.tiles': '{"colors": ["#fff"' }, sentence: DATA_WORDS.cleanupTiles },
  { name: 'mp.settings broken', local: { 'mp.settings': '{' }, sentence: DATA_WORDS.cleanupSettings },
  { name: 'one bad saved icon', local: { 'mp.tiles': { icons: ['weird'] } }, sentence: DATA_WORDS.cleanupOneIcon },
  { name: 'a bad default icon', local: { 'mp.settings': { defaultIconId: 'weird' } }, sentence: DATA_WORDS.cleanupDefaultIcon },
  { name: 'mp.protectedFiles broken', after: unreadable('mp.protectedFiles', '{'), sentence: DATA_WORDS.cleanupProtected },
  { name: 'a fresh marker', local: { 'hw.tasksSealBroken': String(T0 - HOUR) }, sentence: DATA_WORDS.cleanupMarker },
  // the store itself refuses an unreadable list and a newer schema, and its sentence comes first
  { name: 'hw.tasks unreadable', local: { 'hw.tasks': 'nonsense', 'hw.tasksSeal': null }, sentence: readOnlyText('unreadable') },
  { name: 'no list', local: { 'hw.tasks': null, 'hw.tasksSeal': null }, sentence: DATA_WORDS.cleanupNoList },
  { name: 'a newer schema', local: { 'hw.schema': '3' }, sentence: readOnlyText('schema-newer') },
];

for (const row of SC5) {
  test(`SC5. refused: ${row.name}: the button is off with its sentence in the row, and nothing is written`, async ({ page }, testInfo) => {
    desktopOnly(testInfo);
    await openRig(page, {
      list: [plainItem('t_a', 'Alpha')], files: [file('f_one', 2048)], local: { ...lookOf(['f_one'], 2048), ...(row.local ?? {}) }, backups: row.backups ?? [],
    });
    if (row.after) await row.after(page);
    await page.clock.runFor(6000);
    await storeIdle(page);
    const before = await snapshot(page);

    const dialog = await openData(page, 'files');
    await expectDisabled(deleteButton(dialog), row.sentence);
    const look = JSON.parse(await localOf(page, LOOK));
    await expect(unusedLine(dialog)).toHaveText(`Unused files: 1 (2 KB), found ${backupWhen(look.scannedAt)}. ${row.sentence}`);
    await expect(unusedLine(dialog)).toBeVisible();
    await expect(findButton(dialog)).toBeHidden();
    await deleteButton(dialog).click({ force: true });
    await expect(page.getByRole('dialog', { name: /unused files?\?$/ })).toHaveCount(0);
    await closeSettings(dialog);
    await storeIdle(page);
    expect(isolationDiff(before, await snapshot(page))).toEqual([]);
    expect(await fileRecords(page)).toEqual(['f_one']);
  });
}

test('SC5. a bad default icon: None in General frees the button', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page, {
    list: [plainItem('t_a', 'Alpha')], files: [file('f_one', 2048)], local: { ...lookOf(['f_one'], 2048), 'mp.settings': { defaultIconId: 'weird' } },
  });
  let dialog = await openData(page, 'files');
  await expectDisabled(deleteButton(dialog), DATA_WORDS.cleanupDefaultIcon);
  await closeSettings(dialog);
  const settings = await openSettingsDialog(page);
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await noneTile(defaultIconGroup(settings)).click();
  await expect.poll(async () => (await jsonOf(page, 'mp.settings'))?.defaultIconId ?? null).toBeNull();
  await closeSettings(settings);
  await storeIdle(page);
  dialog = await openData(page, 'files');
  await expect(deleteButton(dialog)).not.toHaveAttribute('aria-disabled', 'true');
});

test('SC5. mp.tiles broken while the question is open: the press refuses and writes nothing', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page, { list: [plainItem('t_a', 'Alpha')], files: [file('f_one', 2048)], local: lookOf(['f_one'], 2048) });
  await page.clock.runFor(6000);
  await storeIdle(page);
  const dialog = await openData(page, 'files');
  const question = await askDelete(page, dialog, 1);
  await writeElsewhere(context, 'mp.tiles', '{"colors": ["#fff"');
  await expect.poll(() => page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    return (await boot).store.state().groups['mp.tiles'];
  })).toBe('malformed');
  const before = await snapshot(page);
  await confirmDelete(question);
  await expect(toastOf(page, DATA_WORDS.cleanupTiles)).toBeVisible();
  await expectDisabled(deleteButton(dialog), DATA_WORDS.cleanupTiles);
  await storeIdle(page);
  expect(isolationDiff(before, await snapshot(page)), 'no queue, the look kept').toEqual([]);
});

// SC6: a classic import that names the unused file by its bare id, with its other file's put held, so that nothing names the unused one yet.
const ORPHAN = 'f_orphan';
const bareEntry = { id: ORPHAN, name: 'old.txt', type: 'text/plain' };
const inlineEntry = { name: 'new.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,bmV3' };

const orphanRig = (page, local = {}) => openRig(page, { list: [plainItem('t_a', 'Alpha')], files: [file(ORPHAN, 100)], local });

/** A classic tab whose file puts deliver their `complete` only at `releaseHeld`; its dialogs are accepted and recorded. */
async function openHeldClassic(context) {
  const page = await context.newPage();
  await fakes(page, { holdComplete: 'files' });
  const dialogs = answerDialogs(page, true);
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  return { classic: page, dialogs };
}

/** Classic imports the list with a task whose attachments are `attachments`, and stops at its one file put. */
async function importAndHold(classic, attachments) {
  const payload = { version: 1, tasks: [plainItem('t_a', 'Alpha'), plainItem('t_new', 'Imported', { attachments })] };
  await classic.setInputFiles('#importFile', { name: 'i.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
  await expect.poll(() => heldCount(classic), { message: 'the inline file\'s put is held' }).toBe(1);
}

const importedFiles = async (page) => (await storedList(page)).find((t) => t.id === 't_new')?.attachments.map((a) => a.id) ?? null;

/** Release the held put and wait for the commit; no alert. Resolves the imported task's file ids. */
async function releaseImport(page, classic, dialogs) {
  await releaseHeld(classic);
  await expect.poll(async () => (await importedFiles(page)) !== null, { message: 'classic committed its import' }).toBe(true);
  expect(dialogs.filter((d) => d.type !== 'confirm'), 'classic showed no alert').toEqual([]);
  return importedFiles(page);
}

for (const order of [{ name: 'the bare id first', entries: [bareEntry, inlineEntry] }, { name: 'the inline file first', entries: [inlineEntry, bareEntry] }]) {
  test(`SC6 (${order.name === 'the bare id first' ? 'a' : 'b'}). a press during a slow classic import (${order.name}): the file is queued, and the load 25 h later keeps it`, async ({ page, context }, testInfo) => {
    desktopOnly(testInfo);
    await orphanRig(page, lookOf([ORPHAN], 100));
    const { classic, dialogs } = await openHeldClassic(context);
    const dialog = await openData(page, 'files');
    const question = await askDelete(page, dialog, 1); // A's question first: classic's put deadline runs from its put
    await importAndHold(classic, order.entries);
    await confirmDelete(question);
    await expect.poll(() => queuedIds(page), { message: 'the press queued the file' }).toEqual([ORPHAN]);
    const ids = await releaseImport(page, classic, dialogs);

    expect(ids, 'the imported task holds both files').toHaveLength(2);
    expect(ids).toContain(ORPHAN);
    const made = ids.find((id) => id !== ORPHAN);
    expect(await fileRecords(page)).toEqual(sorted([ORPHAN, made]));
    expect(await queuedIds(page)).toEqual([ORPHAN]);

    await classic.close();
    await page.close();
    await context.clock.fastForward(25 * HOUR);
    const later = await openV2(context);
    await expect.poll(() => queueOf(later), { message: 'the load\'s run took the due entry' }).toEqual([]);
    await storeIdle(later);
    expect(await fileRecords(later), 'the file is there').toEqual(sorted([ORPHAN, made]));
    expect(await importedFiles(later), 'and the task names it').toEqual(ids);
  });
}

test('SC6 (c). a look during a slow classic import finds the file; the press, a day later, keeps it as in use', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await orphanRig(page);
  const { classic, dialogs } = await openHeldClassic(context);
  let dialog = await openData(page, 'files');
  await importAndHold(classic, [bareEntry, inlineEntry]);
  await findButton(dialog).click();
  // classic's records have no `addedAt`: the file whose put is held is a record that nothing names yet, too
  await expect.poll(async () => (await jsonOf(page, LOOK))?.ids.length ?? 0, { message: 'the look found both records' }).toBe(2);
  const look = await jsonOf(page, LOOK);
  expect(look.ids).toContain(ORPHAN);
  const ids = await releaseImport(page, classic, dialogs);
  expect(sorted(ids)).toEqual(look.ids);
  await classic.close();

  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [LOOK, JSON.stringify({ ...look, scannedAt: look.scannedAt - 25 * HOUR })]);
  await closeSettings(dialog);
  dialog = await openData(page, 'files');
  await confirmDelete(await askDelete(page, dialog, 2));
  await expect(toastOf(page, 'Nothing to delete: those files are in use again.')).toBeVisible();
  await storeIdle(page);
  expect(await localOf(page, LOOK)).toBeNull();
  expect(await queueOf(page), 'nothing queued').toEqual([]);
  expect(await fileRecords(page)).toEqual(look.ids);
});

// SC6 (d) pins the KNOWN LIMIT of deferred deletion (roadmap section 4.8, probe 3), NOT a pass of the safety rule: classic takes no lock, so a queued file that
// falls due while a classic import is between its check of the bare id and its commit is deleted, and the imported task then names a file that is gone. It is
// true of every queued file since v1.1.3. A version that closes it changes this test on purpose.
test('SC6 (d). the known limit: the queued file falls due while the import is held, the processor deletes it, and the imported task names a gone file', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await orphanRig(page);
  const { classic, dialogs } = await openHeldClassic(context);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [QUEUE, JSON.stringify([{ id: ORPHAN, notBefore: T0 - 1 }])]);
  await importAndHold(classic, [bareEntry, inlineEntry]);
  await page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    await (await boot).store.maintain();
  });
  expect(await fileRecords(page), 'the processor deleted the file').not.toContain(ORPHAN);
  const ids = await releaseImport(page, classic, dialogs);
  expect(ids, 'the task names it all the same').toContain(ORPHAN);
  expect(await fileRecords(page)).toEqual(ids.filter((id) => id !== ORPHAN));
});

test('SC7. two tabs show one look: one presses, then the other is told it changed, its row repaints and the queue holds one entry per file', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openRig(page, { list: [plainItem('t_a', 'Alpha')], files: [file('f_one', 2048), file('f_two', 1024)], local: lookOf(['f_one', 'f_two'], 3072) });
  const b = await openV2(context);
  const first = await openData(page, 'files');
  const second = await openData(b, 'files');
  const shown = `Unused files: 2 (3 KB), found ${backupWhen(T0 - 25 * HOUR)}.`;
  await expect(unusedLine(first)).toHaveText(shown);
  await expect(unusedLine(second)).toHaveText(shown);

  await confirmDelete(await askDelete(page, first, 2));
  await expect.poll(() => queuedIds(page)).toEqual(['f_one', 'f_two']);
  await storeIdle(page);
  const queue = await localOf(page, QUEUE);

  await confirmDelete(await askDelete(b, second, 2));
  await expect(toastOf(b, DATA_WORDS.cleanupChanged)).toBeVisible();
  await expect(findButton(second), 'the row is back to no look').toBeVisible();
  await expect(deleteButton(second)).toBeHidden();
  await expect(unusedLine(second)).toHaveText(INTRO);
  await expect(waitingLine(second)).toContainText('Files waiting to be deleted: 2 (3 KB).');
  await storeIdle(b);
  expect(await localOf(b, QUEUE), 'the second press wrote no entry').toBe(queue);
});

test('SC8. an outdated tab: the button is off at once, and nothing is written', async ({ page }, testInfo) => {
  desktopOnly(testInfo);
  let answer = stampOf();
  await page.route((url) => url.pathname === '/version.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) }));
  await openRig(page, { list: [plainItem('t_a', 'Alpha')], files: [file('f_one', 2048)], local: lookOf(['f_one'], 2048) });
  const dialog = await openData(page, 'files');
  await expect(deleteButton(dialog)).not.toHaveAttribute('aria-disabled', 'true');
  await page.clock.runFor(61_000); // past the focus check's 60 s
  await storeIdle(page);
  const before = await snapshot(page);

  answer = { version: stampOf().version, build: 'a'.repeat(16) };
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expectDisabled(deleteButton(dialog), DATA_WORDS.cleanupOutdated);
  await expect(unusedLine(dialog)).toContainText(DATA_WORDS.cleanupOutdated);
  await deleteButton(dialog).click({ force: true });
  await expect(page.getByRole('dialog', { name: /unused files?\?$/ })).toHaveCount(0);
  await storeIdle(page);
  expect(isolationDiff(before, await snapshot(page))).toEqual([]);
});
