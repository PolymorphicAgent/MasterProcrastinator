// Backups in the new app's real mode (v1.3.8, items 12, 13, 14 and 18; roadmap section 4.9; owner decisions D3 and D31): Settings › Data lists every backup (label, date, version,
// count, size), restores one through the restore dialog with a safety backup first and an Undo, exports one as an import-ready file (or its raw data), deletes one after a question
// with its files queued for 24 hours, and the backup-failed notice opens this list. Real mode at `/`, backups seeded as raw `b_` records (`seedBackup`) on a migrated
// profile (`hw.schema` `'2'` and this build, so the first load adds none of its own but the automatic `shadow` copy; a seeded `daily` is dated today so that no new one is due), clock fixed at NOW, no WebGL, the console guard with no allowance.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: no backup can be seeded there and the store opens read-only (`first-load`); B1 runs its read side there and the rest skip (`NO_BLOB`).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   B1  `backupLabel` giving `prerelease` the running version; `backupMadeBy` not from the record; the row of a record that can't be read not drawn
//   B2  the restore dialog's boxes ticked by default; `applyRestore` writing no `prerestore` backup; Undo's record dropped
//   B2  (v1.4.4) the tiles group of a restore not written
//   B3  `exportBackup` never making the raw file
//   B4  `deleteBackup` run without the question's answer; the 24-hour queue dropped (`notBefore: now`); the `pre2` sentence dropped
//   B5  Delete enabled under `schema-newer`; Restore not gated under `schema-newer`; Delete gated in `unreadable`
//   B6  the backup gate skipped in `applyRestore`; Export now not shown
//   B7b `openData` without the focus; the tab not selected when Settings was last on General
//   B7  `noticeView` switching on the notice's `kind` again (the store's `backup-failed:<kind>` notices carry the backup's kind there: none was drawn before v1.3.8's fix loop 1)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { fakes, fakeLog, setFake } from '../classic/inline-support.js';
import { readOnlyText } from '../../../src/ui/list-model.js';
import { backupWhen } from '../../../src/ui/data-model.js';
import { sizeOf } from '../../../src/ui/task-model.js';
import {
  colorTile, downloadOf, iconTile, noWebGL, openData, realRecordIds, seedApp, seedBackup, seedFixtureLocal, stampOf, storedList, storeIdle, taskDialog, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: no backup can be seeded and the store is read-only (first-load)";
const NOW = new Date(2026, 11, 20, 12, 0, 0);
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute, 0).getTime();
const TODAY = '2026-12-20';
const FIXTURE = 'v1-classic-shared-files';

/** A migrated profile: the schema is 2 and this build is the last one that took a backup, so the first load takes none but the `shadow` copy. */
const migrated = () => ({ 'hw.schema': '2', 'mp.lastBackupBuild': stampOf().build, 'mp.lastBackupVersion': stampOf().version });

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const settingsDialog = (page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const dialogOf = (page, cls) => page.locator(`dialog.${cls}`);
const alertOf = (dialog) => dialog.locator('p[role="alert"]');
const action = (dialog, name) => dialog.locator('.dlg-actions').getByRole('button', { name, exact: true });
const rowOf = (dialog, label) => dialog.locator('.backup-row').filter({ has: dialog.page().locator('.backup-label', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const idsOfKind = async (page, kind) => (await realRecordIds(page)).filter((id) => id.startsWith(`b_${kind}_`));
const aria = (verb, label, ms) => `${verb} ${label}, ${backupWhen(ms)}`;

/**
 * Seed `fixture` on a migrated profile with `backups` (`seedBackup`'s records) and open `/` at NOW; `config` turns on `fakes()`. Resolves `{ list, blobs }`.
 * Without a Blob (WebKit) the backups are not seeded.
 */
async function open(page, fixture, { backups = [], local = {}, files = [], config = null } = {}) {
  const seeded = await seedApp(page, fixture, { local: { ...migrated(), ...local }, files });
  const { blobs } = await seedBackup(page, backups);
  if (config !== null) await fakes(page, config);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return { list: seeded.list, blobs };
}

/** The shared-files fixture's list as it is at some earlier moment: the first task as it is, the second under an older title, and one task that is gone now. */
function olderList(list) {
  return [list[0], { ...list[1], title: 'Shares icon and attachment (older)' }, { ...list[0], id: 't_b_gone', title: 'Gone since', iconId: null, attachments: [] }];
}

test('B1. the list shows each backup with its label, date, version, count and size, and a record that can not be read with Delete only @smoke', async ({ page, browserName }, testInfo) => {
  if (browserName === 'webkit') {
    // no backup can be seeded and the store is read-only: the Backups section is there and says there are none
    await open(page, FIXTURE);
    untestable(testInfo, NO_BLOB);
    const dialog = await openData(page, 'backups');
    await expect(dialog.locator('#data-backups ~ .backup-list')).toContainText('No backups yet. One is saved before each update, import and restore, and once a day.');
    await expect(dialog.locator('.backup-row')).toHaveCount(0);
    return;
  }
  const base = await seedApp(page, FIXTURE, { local: migrated() });
  const list = base.list;
  const pre2 = { kind: 'pre2', createdAt: at(10, 10, 5), app: '1.3.0', tasks: list.slice(0, 1) };
  const prerelease = { kind: 'prerelease', createdAt: at(15, 9, 30), app: '1.3.6', tasks: list.slice(0, 2) };
  const daily = { kind: 'daily', createdAt: at(20, 8, 15), app: stampOf().version, tasks: list };
  const { ids } = await seedBackup(page, [pre2, prerelease, daily, { raw: { id: 'b_daily_1790000000000', note: 'not a backup record' } }]);
  expect(ids).toHaveLength(4);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openData(page, 'backups');

  // newest first: the automatic copy this load made, the daily, the prerelease, the pre2
  await expect(dialog.locator('.backup-row .backup-label')).toHaveText(['Latest automatic copy', 'Daily', 'Before 1.3.6', 'Before the new version', "A backup that can't be read"]);
  const sizeOfRecord = async (id) => (await readFiles(page)).find((f) => f.id === id).size;
  for (const [rec, label, count] of [[daily, 'Daily', 3], [prerelease, 'Before 1.3.6', 2], [pre2, 'Before the new version', 1]]) {
    const row = rowOf(dialog, label);
    const size = await sizeOfRecord(`b_${rec.kind}_${rec.createdAt}`);
    await expect(row.locator('.backup-meta')).toHaveText(`${backupWhen(rec.createdAt)} · made by ${rec.app} · ${count} ${count === 1 ? 'task' : 'tasks'} · ${sizeOf(size)}`);
    for (const verb of ['Restore', 'Export', 'Delete']) await expect(row.getByRole('button', { name: aria(verb, label, rec.createdAt), exact: true })).toBeVisible();
  }
  // the automatic copy has a count too
  await expect(rowOf(dialog, 'Latest automatic copy').locator('.backup-count')).toHaveText('3 tasks');

  // the record that can't be read: no count, no date, Delete only
  const broken = rowOf(dialog, "A backup that can't be read");
  await expect(broken.getByRole('button')).toHaveCount(1);
  await expect(broken.getByRole('button', { name: "Delete a backup that can't be read", exact: true })).toBeVisible();
  // nothing was written by looking
  expect(await idsOfKind(page, 'daily')).toEqual([`b_daily_${daily.createdAt}`, 'b_daily_1790000000000'].sort());
  expect(await idsOfKind(page, 'pre2')).toEqual([`b_pre2_${pre2.createdAt}`]);
});

test('B2. Restore of a copy: the dialog counts what changed since, ticks no group, saves a safety backup, and Undo gives the list back byte for byte', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const base = await seedApp(page, FIXTURE, { local: migrated() });
  const older = olderList(base.list);
  const daily = {
    kind: 'daily', createdAt: at(20, 8, 0), app: '1.3.6', tasks: older,
    keys: { 'mp.settings': { view: 'calendar' }, 'mp.tiles': { colors: ['#123456'], icons: ['f_sharedico'] }, 'hw.mp_custom_themes_v1': [{ id: 'custom_b2', name: 'Backup theme', description: 'd', isPreset: false, vars: { '--bg': '#101820', '--text': '#eeeeee' } }] },
  };
  await seedBackup(page, [daily]);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const seededRaw = await rawOf(page, 'hw.tasks');
  const settingsBefore = await rawOf(page, 'mp.settings');
  const dialog = await openData(page, 'backups');

  await rowOf(dialog, 'Daily').getByRole('button', { name: aria('Restore', 'Daily', daily.createdAt), exact: true }).click();
  const restore = dialogOf(page, 'mp-restore');
  await expect(restore.getByRole('heading', { name: `Restore Daily, ${backupWhen(daily.createdAt)}`, exact: true })).toBeVisible();
  await expect(restore).toContainText(`Daily, ${backupWhen(daily.createdAt)}.`);
  await expect(restore).toContainText('3 tasks in this copy.');
  await expect(restore).toContainText('2 tasks changed since this copy will go back to how they were.'); // the second task differs, the third is not in the copy
  for (const label of ['Themes', 'Tiles and defaults', 'Settings']) {
    await expect(restore.getByRole('checkbox', { name: label, exact: true })).not.toBeChecked();
    await expect(restore.getByRole('checkbox', { name: label, exact: true })).toBeEnabled();
  }
  expect(await idsOfKind(page, 'prerestore'), 'the dialog wrote nothing').toEqual([]);

  await action(restore, 'Restore').click();
  await expect(restore).toHaveCount(0);
  await expect(toastOf(page)).toContainText(`Restored Daily, ${backupWhen(daily.createdAt)}. Undo discards changes made since.`);
  expect((await storedList(page)).map((t) => t.id)).toEqual(older.map((t) => t.id));
  expect((await storedList(page)).find((t) => t.id === base.list[1].id).title).toBe('Shares icon and attachment (older)');
  expect(await idsOfKind(page, 'prerestore')).toHaveLength(1);
  expect(await rawOf(page, 'mp.settings'), 'Settings was not ticked').toBe(settingsBefore);
  await expect(rowOf(dialog, 'Before a restore')).toHaveCount(1); // the safety backup is in the list now

  await undoButton(page).click();
  await expect(toastOf(page)).toHaveText('Undone.');
  expect(await rawOf(page, 'hw.tasks')).toBe(seededRaw);

  // Changes on purpose in v1.4.4: restored again with "Tiles and defaults" ticked, the copy's color and icon are tiles in the New dialog
  await page.clock.setFixedTime(new Date(NOW.getTime() + 60_000)); // a second safety backup, with its own time
  await rowOf(dialog, 'Daily').getByRole('button', { name: aria('Restore', 'Daily', daily.createdAt), exact: true }).click();
  await restore.getByRole('checkbox', { name: 'Tiles and defaults', exact: true }).check();
  await action(restore, 'Restore').click();
  await expect(restore).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  const made = taskDialog(page);
  await expect(colorTile(made, '#123456')).toBeVisible();
  await expect(iconTile(made, 1, 'dot.png')).toBeVisible();
});

test('B2c. a restore with Themes ticked shows the copy\'s themes in Appearance at once (FX8-13)', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const base = await seedApp(page, FIXTURE, { local: migrated() });
  const daily = {
    kind: 'daily', createdAt: at(20, 8, 0), app: '1.3.6', tasks: olderList(base.list),
    keys: { 'hw.mp_custom_themes_v1': [{ id: 'custom_b2c', name: 'Restored theme', description: 'd', isPreset: false, vars: { '--bg': '#101820', '--text': '#eeeeee' } }] },
  };
  await seedBackup(page, [daily]);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openData(page, 'backups');
  await rowOf(dialog, 'Daily').getByRole('button', { name: aria('Restore', 'Daily', daily.createdAt), exact: true }).click();
  const restore = dialogOf(page, 'mp-restore');
  await restore.getByRole('checkbox', { name: 'Themes', exact: true }).check();
  await action(restore, 'Restore').click();
  await expect(restore).toHaveCount(0);
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  await expect(dialog.getByText('Restored theme', { exact: true }).first()).toBeVisible();
});

test('B2b. a double click on a backup\'s Restore opens one restore dialog (FX8-10)', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const base = await seedApp(page, FIXTURE, { local: migrated() });
  const daily = { kind: 'daily', createdAt: at(20, 8, 0), app: '1.3.6', tasks: olderList(base.list) };
  await seedBackup(page, [daily]);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openData(page, 'backups');
  await rowOf(dialog, 'Daily').getByRole('button', { name: aria('Restore', 'Daily', daily.createdAt), exact: true }).dblclick();
  const restore = dialogOf(page, 'mp-restore');
  await expect(restore.getByRole('heading', { name: `Restore Daily, ${backupWhen(daily.createdAt)}`, exact: true })).toBeVisible();
  await expect(page.locator('dialog.mp-restore')).toHaveCount(1);
  await action(restore, 'Cancel').click();
  await expect(page.locator('dialog.mp-restore')).toHaveCount(0);
});

test('B3. Export of a backup downloads a file that imports as an export; a backup whose tasks can not be read exports its raw data and can not be restored', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const base = await seedApp(page, FIXTURE, { local: migrated() });
  const daily = { kind: 'daily', createdAt: at(20, 7, 45), app: '1.3.6', tasks: base.list };
  const brokenRaw = '[{"id":"t_cut","title":"cut off';
  const broken = { kind: 'prerelease', createdAt: at(17, 7, 45), app: '1.3.5', keys: { 'hw.tasks': brokenRaw } };
  await seedBackup(page, [daily, broken]);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openData(page, 'backups');

  // the standard export: named by the backup's kind and date, an export v2 of its tasks with their files
  const got = await downloadOf(page, () => rowOf(dialog, 'Daily').getByRole('button', { name: aria('Export', 'Daily', daily.createdAt), exact: true }).click());
  expect(got.name).toBe(`todo-backup-daily-${TODAY}.json`);
  const file = JSON.parse(got.text);
  expect(file.format).toBe('master-procrastinator');
  expect(file.version).toBe(2);
  expect(file.tasks.map((t) => t.id)).toEqual(base.list.map((t) => t.id));
  expect(file.tasks[0].attachments.map((a) => a.dataURL)).toEqual(['data:text/plain;base64,c2hhcmVkIGJ5dGVz', 'data:text/plain;base64,c29sbyBieXRlcw==']);
  await expect(toastOf(page)).toHaveText(`Exported todo-backup-daily-${TODAY}.json`);

  // that file is something the import's preview takes as an export (Cancel: nothing is imported)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dialog.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles({ name: got.name, mimeType: 'application/json', buffer: Buffer.from(got.text, 'utf8') });
  const imp = dialogOf(page, 'mp-import');
  await expect(imp.getByRole('heading', { name: `Import ${got.name}`, exact: true })).toBeVisible();
  await expect(imp).toContainText(`by version ${stampOf().version}.`);
  await expect(imp).toContainText('Merge: 3 unchanged.');
  await action(imp, 'Cancel').click();
  await expect(imp).toHaveCount(0);

  // the backup whose tasks can't be read: its export is the raw file (§4.12), and a restore says it can't
  const raw = await downloadOf(page, () => rowOf(dialog, 'Before 1.3.5').getByRole('button', { name: aria('Export', 'Before 1.3.5', broken.createdAt), exact: true }).click());
  expect(raw.name).toBe(`master-procrastinator-raw-${NOW.toISOString().slice(0, 10)}.json`);
  const rawFile = JSON.parse(raw.text);
  expect(rawFile.rawExport).toBe(1);
  expect(rawFile.keys).toEqual({ 'hw.tasks': brokenRaw });
  await rowOf(dialog, 'Before 1.3.5').getByRole('button', { name: aria('Restore', 'Before 1.3.5', broken.createdAt), exact: true }).click();
  await expect(toastOf(page).locator('.toast-text')).toHaveText("This backup's tasks can't be read. Export it to keep its raw data."); // Changes on purpose in v1.9.0: Report this
  await expect(dialogOf(page, 'mp-restore')).toHaveCount(0);
  expect(await idsOfKind(page, 'prerestore')).toEqual([]);
});

test('B4. Delete asks first, removes the record, queues the files only that copy held for 24 hours and keeps the shared ones', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const base = await seedApp(page, FIXTURE, { local: migrated(), files: [{ id: 'f_onlybackup', name: 'only.txt', type: 'text/plain', text: 'held by the backup alone' }] });
  const onlyTask = { ...base.list[0], id: 't_b4_only', title: 'Held by the backup', iconId: null, attachments: [{ id: 'f_onlybackup', name: 'only.txt', type: 'text/plain' }, { id: 'f_sharedatt', name: 'shared.txt', type: 'text/plain' }] };
  const pre2 = { kind: 'pre2', createdAt: at(10, 10, 5), app: '1.3.0', tasks: base.list.slice(0, 1) };
  const daily = { kind: 'daily', createdAt: at(20, 8, 0), app: '1.3.6', tasks: [...base.list, onlyTask] };
  await seedBackup(page, [pre2, daily]);
  await fakes(page, {});
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openData(page, 'backups');
  const dailyId = `b_daily_${daily.createdAt}`;
  const del = rowOf(dialog, 'Daily').getByRole('button', { name: aria('Delete', 'Daily', daily.createdAt), exact: true });

  // the question; Cancel changes nothing
  await del.click();
  const question = page.getByRole('dialog', { name: 'Delete this backup?', exact: true });
  await expect(question).toContainText(`Daily, ${backupWhen(daily.createdAt)}. Its files are kept for 24 hours, then removed if nothing else uses them.`);
  await expect(question).not.toContainText('never made again');
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(question).toHaveCount(0);
  expect(await realRecordIds(page)).toContain(dailyId);
  expect(await rawOf(page, 'mp.pendingDeletes')).toBeNull();

  // Delete: the record is gone, and the file only this copy held waits 24 hours
  await del.click();
  await question.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toastOf(page)).toHaveText('Backup deleted.');
  await expect(rowOf(dialog, 'Daily')).toHaveCount(0);
  await expect(dialog.locator('#data-backups')).toBeFocused();
  expect(await realRecordIds(page)).not.toContain(dailyId);
  await storeIdle(page);
  const queue = JSON.parse(await rawOf(page, 'mp.pendingDeletes'));
  expect(queue.map((q) => q.id), 'only the file nothing else uses is queued').toEqual(['f_onlybackup']);
  expect(queue[0].notBefore).toBeGreaterThanOrEqual(NOW.getTime() + 24 * 3600 * 1000);
  expect((await realRecordIds(page)).filter((id) => id.startsWith('f_'))).toEqual(['f_onlybackup', 'f_sharedatt', 'f_sharedico', 'f_solo0001']);
  expect((await fakeLog(page, 'deletes')).filter((key) => String(key).startsWith('f_')), 'no file record was deleted').toEqual([]);

  // the pre2 copy's question carries the extra sentence
  await rowOf(dialog, 'Before the new version').getByRole('button', { name: aria('Delete', 'Before the new version', pre2.createdAt), exact: true }).click();
  await expect(question).toContainText('This copy from before the new version first ran is never made again.');
  await question.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await realRecordIds(page)).toContain(`b_pre2_${pre2.createdAt}`);
});

test('B5. with the list unreadable Delete works and Restore asks and writes; under a newer schema both are disabled with the reason, Export is not', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // 1. the saved list can't be read (read-only `unreadable`)
  const base = await seedApp(page, FIXTURE, { local: { ...migrated(), 'hw.tasks': '[{"id":"t_trunc001","title":"cut off' } });
  const daily = { kind: 'daily', createdAt: at(20, 8, 0), app: '1.3.6', tasks: base.list };
  const old = { kind: 'prerelease', createdAt: at(12, 8, 0), app: '1.3.5', tasks: base.list.slice(0, 1) };
  await seedBackup(page, [daily, old]);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#notices')).toContainText("Your saved tasks can't be read");
  const dialog = await openData(page, 'backups');

  await rowOf(dialog, 'Before 1.3.5').getByRole('button', { name: aria('Delete', 'Before 1.3.5', old.createdAt), exact: true }).click();
  const question = page.getByRole('dialog', { name: 'Delete this backup?', exact: true });
  await question.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toastOf(page)).toHaveText('Backup deleted.');
  expect(await realRecordIds(page)).not.toContain(`b_prerelease_${old.createdAt}`);

  const restoreButton = rowOf(dialog, 'Daily').getByRole('button', { name: aria('Restore', 'Daily', daily.createdAt), exact: true });
  await expect(restoreButton).not.toHaveAttribute('aria-disabled', 'true');
  await restoreButton.click();
  const restore = dialogOf(page, 'mp-restore');
  await expect(restore).toContainText("Your saved tasks can't be read. The restore puts this copy's tasks in their place; a safety backup keeps what is stored now.");
  await action(restore, 'Restore').click();
  await expect(restore).toHaveCount(0);
  expect((await storedList(page)).map((t) => t.id)).toEqual(base.list.map((t) => t.id));
  expect(await idsOfKind(page, 'prerestore')).toHaveLength(1);
  await page.close();

  // 2. a newer schema wrote the data (D31): nothing here may write, an export may be made
  const second = await context.newPage();
  await noWebGL(second);
  await seedFixtureLocal(second, 'v2-future');
  const future = { kind: 'daily', createdAt: at(18, 8, 0), app: '1.3.6', tasks: JSON.parse((await readLocal(second, ['hw.tasks']))['hw.tasks']) };
  await seedBackup(second, [future]);
  await second.clock.setFixedTime(NOW);
  await second.goto(REAL_URL);
  expect(await waitBooted(second)).toBe('ready');
  const panel = await openData(second, 'backups');
  const row = rowOf(panel, 'Daily');
  for (const verb of ['Restore', 'Delete']) {
    const button = row.getByRole('button', { name: aria(verb, 'Daily', future.createdAt), exact: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('title', readOnlyText('schema-newer'));
    await expect(button).toHaveAccessibleDescription(readOnlyText('schema-newer'));
    await button.click({ force: true });
  }
  await expect(second.getByRole('dialog', { name: 'Delete this backup?', exact: true })).toHaveCount(0);
  await expect(dialogOf(second, 'mp-restore')).toHaveCount(0);
  await expect(row.getByRole('button', { name: aria('Export', 'Daily', future.createdAt), exact: true })).not.toHaveAttribute('aria-disabled', 'true');
  const got = await downloadOf(second, () => row.getByRole('button', { name: aria('Export', 'Daily', future.createdAt), exact: true }).click());
  expect(got.name).toBe('todo-backup-daily-2026-12-18.json');
  expect(await realRecordIds(second)).toContain(`b_daily_${future.createdAt}`);
});

test('B6. a safety backup that can not be saved stops a restore: the dialog says so, Export now is offered, nothing is restored', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const base = await seedApp(page, FIXTURE, { local: migrated() });
  const daily = { kind: 'daily', createdAt: at(20, 8, 0), app: '1.3.6', tasks: olderList(base.list) };
  await seedBackup(page, [daily]);
  await fakes(page, {});
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const seededRaw = await rawOf(page, 'hw.tasks');
  const records = await realRecordIds(page);
  await setFake(page, { putFail: 'backups' }); // after the load: its own copies passed
  const dialog = await openData(page, 'backups');

  await rowOf(dialog, 'Daily').getByRole('button', { name: aria('Restore', 'Daily', daily.createdAt), exact: true }).click();
  const restore = dialogOf(page, 'mp-restore');
  await action(restore, 'Restore').click();
  await expect(alertOf(restore)).toHaveText("Couldn't save a safety backup first (storage is full), so nothing was restored.");
  await expect(restore).toBeVisible();
  const got = await downloadOf(page, () => action(restore, 'Export now').click());
  expect(got.name).toMatch(/^todo-list-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(got.text).tasks.map((t) => t.id)).toEqual(base.list.map((t) => t.id));
  expect(await rawOf(page, 'hw.tasks')).toBe(seededRaw);
  expect(await realRecordIds(page)).toEqual(records);
  await action(restore, 'Cancel').click();
  await expect(restore).toHaveCount(0);
});

/** The notice's "Manage backups" from closed Settings, then again after Settings was last on General: Data is selected and the Backups heading has the focus. */
async function manageBackupsLands(page, notice) {
  const manage = notice.getByRole('button', { name: 'Manage backups', exact: true });
  // 1. from closed Settings that was never opened
  await manage.click();
  await expect(settingsDialog(page)).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#data-backups')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toHaveCount(0);

  // 2. Settings was last on General: the notice still lands on Data
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'General', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toHaveCount(0);
  await manage.click();
  await expect(settingsDialog(page)).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'General', exact: true })).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('#data-backups')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toHaveCount(0);
}

test('B7. a safety backup that failed to save shows a notice whose Manage backups opens Settings on Data with the focus on Backups, also after Settings was last on General', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // a migrated profile whose last backed-up build is an older one: this load takes a `prerelease` and its put fails
  await seedApp(page, FIXTURE, { local: { 'hw.schema': '2', 'mp.lastBackupBuild': 'an-older-build', 'mp.lastBackupVersion': '1.3.0' } });
  await fakes(page, { putFail: 'backups' });
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const notice = page.locator('#notices .notice').filter({ hasText: "Couldn't save a safety backup: storage is full." });
  await expect(notice.first()).toBeVisible({ timeout: 2000 });
  await expect(notice.first().getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(notice.first().getByRole('button', { name: 'Dismiss', exact: true })).toBeVisible();
  await manageBackupsLands(page, notice.first());
  await notice.first().getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(notice).toHaveCount(2); // the prerelease's is gone; the daily's and the shadow's are still there
});

test('B7b. the Manage backups button of a notice that is drawn (files not in storage yet) opens Settings on Data with the focus on Backups, also after Settings was last on General', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, 'v1-classic-legacy-inline', { local: migrated() });
  await fakes(page, { putFail: 'files' });
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const notice = page.locator('#notices .notice').filter({ hasText: "hold files that aren't in storage yet" });
  await expect(notice).toBeVisible();
  await manageBackupsLands(page, notice);
});

// v2.0.0 (R1-8-2, R1-12-2): the list is rebuilt after an operation, so the focused button goes; the focus stays in the list and never falls to <body>
test('B8. a Restore by keyboard leaves the focus on the same backup\'s Restore, also when there is nothing to restore; a row that is gone hands it to Backups', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const base = await seedApp(page, FIXTURE, { local: migrated() });
  const daily = { kind: 'daily', createdAt: at(20, 8, 0), app: '1.3.6', tasks: olderList(base.list) };
  const prerelease = { kind: 'prerelease', createdAt: at(10, 9, 30), app: '1.3.5', tasks: base.list };
  await seedBackup(page, [daily, prerelease]);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const dialog = await openData(page, 'backups');
  const restoreOf = () => rowOf(dialog, 'Daily').getByRole('button', { name: aria('Restore', 'Daily', daily.createdAt), exact: true });
  const byKeyboard = async (button) => {
    await button.focus();
    await page.keyboard.press('Enter');
    const restore = dialogOf(page, 'mp-restore');
    await action(restore, 'Restore').focus();
    await page.keyboard.press('Enter');
    await expect(restore).toHaveCount(0);
  };

  await byKeyboard(restoreOf());
  await expect(rowOf(dialog, 'Before a restore'), 'the list was rebuilt').toHaveCount(1);
  await expect(restoreOf()).toBeFocused();

  // the same copy again: nothing to restore, the list is read again all the same
  await page.clock.setFixedTime(new Date(NOW.getTime() + 60_000));
  await byKeyboard(restoreOf());
  await expect(restoreOf()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(rowOf(dialog, 'Daily').getByRole('button', { name: aria('Export', 'Daily', daily.createdAt), exact: true }), 'Tab goes on from there').toBeFocused();

  // the record goes under the list's feet: Export says so, the list is read again without the row, and the focus is on its heading
  await page.evaluate((id) => new Promise((resolve, reject) => {
    const open = indexedDB.open('masterProcrastinator');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('files', 'readwrite');
      tx.objectStore('files').delete(id);
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  }), `b_prerelease_${prerelease.createdAt}`);
  await rowOf(dialog, 'Before 1.3.5').getByRole('button', { name: aria('Export', 'Before 1.3.5', prerelease.createdAt), exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(rowOf(dialog, 'Before 1.3.5')).toHaveCount(0);
  await expect(page.locator('#data-backups')).toBeFocused();
});
