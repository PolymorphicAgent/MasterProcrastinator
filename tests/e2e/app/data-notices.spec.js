// The notices under the toolbar in the new app's real mode (v1.3.8, items 14 and 21; roadmap sections 4.4, 4.9, 4.11, 4.12; owner decisions O3, D30, D31): one notice per state
// the store reports (files that never moved, a read-only store, a saved group that can't be read, a newer schema, a failed write, the old-tab and marker notices) with the
// buttons that act on it. Real mode at `/` with fixture data, no WebGL (`noWebGL`), the console guard with no allowance; the clock is fixed at NOW where a date is read.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the `pre2` fails and the store is read-only (`first-load`), so every test here skips there (`NO_BLOB`); no test is `@smoke`,
// so Firefox and WebKit run none of them.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   N1  the inline notice's Export not wired; Manage backups opening Data on its first section; the `files` notice not drawn
//   N2  the raw export with every key, or in another key order; Restore a backup or Import and replace opening nothing
//   N3  Reset without the `prerestore` backup; Reset without its question; a Reset that also writes the other groups; Export raw data holding a readable key
//   N4  the schema-newer notice without Reload, or Reload not reloading
//   N5  the first-load notice without its backup rows; a first-load Delete without the question; the row kept after the delete
//   N6  the write-failed notice without Export now; Dismiss not removing it
//   N7  the marker notice without its two dates; the sentence of a seal mismatch with no copy naming one; Manage backups offered with no copy
//   N8  the inline Delete question's Export closing it, or the focus not on Keep
//   N9  `#notices` above the toolbar (the recorded boxes move when it appears)
//   N10 `noticeView` switching on the notice's `kind` again (the store's `backup-failed:<kind>` notices carry the backup's kind there, so none was drawn)

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { openClassic, spiedWrites, spyWrites } from '../classic/store-support.js';
import { fakes, setFake, switchOff } from '../classic/inline-support.js';
import { backupWhen } from '../../../src/ui/data-model.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { RAW_EXPORT_KEYS } from '../../../src/core/store.js';
import {
  RECORDED_BOXES, downloadOf, movesOf, noWebGL, openCardMenu, realRecordIds, recordMoves, seedApp, seedBackup, seedFixtureLocal, seedKeys, stampOf, storedList, storeIdle, untestable, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const NOW = new Date(2026, 11, 20, 12, 0, 0);
const TODAY = '2026-12-20';
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute, 0).getTime();
const FIXTURE = 'v1-classic-shared-files';
const INLINE = 'v1-classic-legacy-inline';

const fixtureJSON = (name) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `${name}.json`), 'utf8'));
/** A migrated profile: the schema is 2 and this build is the last one that took a backup, so the first load takes none but the `shadow` copy. */
const migrated = () => ({ 'hw.schema': '2', 'mp.lastBackupBuild': stampOf().build, 'mp.lastBackupVersion': stampOf().version });

const notices = (page) => page.locator('#notices');
const noticeOf = (page, id) => page.locator(`#notices [data-notice="${id}"]`);
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const settingsDialog = (page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const idsOfKind = async (page, kind) => (await realRecordIds(page)).filter((id) => id.startsWith(`b_${kind}_`));
const ready = async (page) => expect(await waitBooted(page)).toBe('ready');

/** Open the root at NOW and wait until it is booted (the store may be read-only: `ready` says the page is). */
async function openReal(page) {
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  await ready(page);
}

/** A notice button that opens Settings on the Data tab: the tab is selected and `#data-<section>` has the focus; then Esc closes Settings (a notice is inert under a modal). */
async function expectOpensData(page, scope, name, section) {
  await button(scope, name).click();
  const dialog = settingsDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.locator(`h3#data-${section}`)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
}

test('N1. files that never moved: the notice names the cause and offers Export, Manage backups and Storage; without file storage a second notice says so', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // 1. the move fails because storage is full (every put of a file throws): the three legacy tasks keep their inline data
  const { list } = await seedApp(page, INLINE);
  await fakes(page, { putFail: 'files' });
  await openReal(page);
  const inline = noticeOf(page, 'inline');
  await expect(inline).toBeVisible();
  const holders = list.filter((t) => (t.attachments ?? []).some((a) => a.dataURL !== undefined) || t.iconDataURL !== undefined).length;
  expect(holders).toBeGreaterThan(0);
  await expect(inline.locator('.notice-text')).toHaveText(`${holders} tasks hold files that aren't in storage yet, so they can't be changed until the move succeeds: storage is full.`);
  await expect(inline.getByRole('button')).toHaveText(['Export', 'Manage backups', 'Storage']);
  // under the toolbar and above the list, in one polite live region
  await expect(notices(page).locator('[role="status"][aria-live="polite"] [data-notice="inline"]')).toHaveCount(1);
  // Export: the page's one export; the inline data goes into the file as it is
  const got = await downloadOf(page, () => button(inline, 'Export').click());
  expect(got.name).toBe(`todo-list-${TODAY}.json`);
  const exported = JSON.parse(got.text);
  expect(exported.tasks.length).toBe(list.length);
  expect(JSON.stringify(exported.tasks), 'the inline files are in the export').toContain('data:');
  await expect(toastOf(page)).toContainText(`Exported todo-list-${TODAY}.json`);
  // Manage backups and Storage open Settings on their sections of the Data tab
  await expectOpensData(page, inline, 'Manage backups', 'backups');
  await expectOpensData(page, inline, 'Storage', 'storage');
  expect(await rawOf(page, 'hw.tasks'), 'looking wrote nothing').toBe(JSON.stringify(list));
  await page.close();

  // 2. no file storage at all (indexedDB.open fails) on a migrated profile: the inline notice names that cause and the files notice says files can't be shown
  const second = await context.newPage();
  await noWebGL(second);
  await seedApp(second, INLINE, { local: migrated() });
  await fakes(second, { openMode: 'fail' });
  await openReal(second);
  await expect(noticeOf(second, 'inline').locator('.notice-text')).toContainText("file storage isn't available");
  const files = noticeOf(second, 'files');
  await expect(files.locator('.notice-text')).toHaveText("File storage isn't available (storage didn't respond), so files can't be shown or added. Reload to try again.");
  await expect(files.getByRole('button')).toHaveText(['Dismiss']);
  await button(files, 'Dismiss').click();
  await expect(files).toHaveCount(0);
  await expect(noticeOf(second, 'inline')).toBeVisible(); // another notice stays
});

test('N2. a saved list that can not be read: the read-only notice, Export raw data as section 4.12 writes it, Restore a backup and Import and replace open their sections', async ({ context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const cases = fixtureJSON('v1-classic-corrupt-tasks').cases.filter((c) => c.raw !== '');
  expect(cases.length, 'five lists that do not parse to an array (the empty string is an empty list)').toBe(5);
  for (const c of cases) {
    const p = await context.newPage();
    await noWebGL(p);
    await seedKeys(p, { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 }, 'hw.tasks': c.raw });
    await openReal(p);
    const notice = noticeOf(p, 'read-only');
    await expect(notice.locator('.notice-text'), c.name).toHaveText("Your saved tasks can't be read, so nothing was changed. The list is read-only.");
    await expect(notice.getByRole('button'), c.name).toHaveText(['Export raw data', 'Restore a backup', 'Import and replace']);
    // Export raw data: the name, the frozen shape, and only the key that failed (here hw.tasks), its raw text as it is stored
    const got = await downloadOf(p, () => button(notice, 'Export raw data').click());
    expect(got.name, c.name).toBe(`master-procrastinator-raw-${TODAY}.json`);
    expect(got.text, `${c.name}: two-space indent`).toBe(JSON.stringify({ rawExport: 1, exportedAt: JSON.parse(got.text).exportedAt, keys: { 'hw.tasks': c.raw } }, null, 2));
    expect(JSON.parse(got.text).exportedAt).toBe(NOW.toISOString());
    expect(Object.keys(JSON.parse(got.text).keys), c.name).toEqual(['hw.tasks']);
    expect(await rawOf(p, 'hw.tasks'), `${c.name}: nothing was written`).toBe(c.raw);
    await expectOpensData(p, notice, 'Restore a backup', 'backups');
    await expectOpensData(p, notice, 'Import and replace', 'import');
    await p.close();
  }
});

test('N2b. two saved keys that can not be read: the raw export holds both, in section 4.12\'s key order, and nothing else', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const tasks = '[{"id":"t_trunc001","title":"cut off"';
  const tiles = '{"colors": ["#fff"';
  await seedKeys(page, { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 }, 'hw.tasks': tasks, 'mp.tiles': tiles, 'mp.reminders': '{"secret":true' });
  await openReal(page);
  const got = await downloadOf(page, () => button(noticeOf(page, 'read-only'), 'Export raw data').click());
  expect(Object.keys(JSON.parse(got.text).keys)).toEqual(['hw.tasks', 'mp.tiles']);
  expect(RAW_EXPORT_KEYS.indexOf('hw.tasks')).toBeLessThan(RAW_EXPORT_KEYS.indexOf('mp.tiles'));
  expect(JSON.parse(got.text).keys).toEqual({ 'hw.tasks': tasks, 'mp.tiles': tiles });
  expect(got.text).not.toContain('reminders');
  // the tiles group has its own notice beside the list's
  await expect(noticeOf(page, 'group:mp.tiles')).toBeVisible();
});

const GROUPS = [
  { key: 'hw.mp_custom_themes_v1', name: 'themes', raw: '[{"id":"custom_x","name":"cut', fine: '[]' },
  { key: 'mp.settings', name: 'settings', raw: '{"view":"list",', fine: '{"view":"list","futureSetting":{"a":1}}' },
  { key: 'mp.tiles', name: 'tiles', raw: '{"colors": ["#fff"', fine: '{"colors":["#123456"],"icons":[]}' },
];

for (const group of GROUPS) {
  test(`N3. a saved ${group.name} group that can not be read: its notice, Export raw data holds only it, Reset asks, saves a prerestore backup, removes the key and the notice goes`, async ({ page, context, browserName }) => {
    test.skip(browserName === 'webkit', NO_BLOB);
    // the group under test can't be read; the other two are fine and must come out of the Reset byte for byte
    const others = Object.fromEntries(GROUPS.filter((g) => g.key !== group.key).map((g) => [g.key, g.fine]));
    const seeded = await seedApp(page, FIXTURE, { local: { ...migrated(), ...others, [group.key]: group.raw } });
    const seededIds = seeded.list.map((t) => t.id);
    await openReal(page);
    const notice = noticeOf(page, `group:${group.key}`);
    await expect(notice.locator('.notice-text')).toHaveText(`Your saved ${group.name} can't be read, so changes to them aren't saved.`);
    await expect(notice.getByRole('button')).toHaveText(['Export raw data', 'Reset this group to defaults']);
    await expect(notices(page).locator('[data-notice^="group:"]')).toHaveCount(1); // the other two groups are fine

    const got = await downloadOf(page, () => button(notice, 'Export raw data').click());
    expect(JSON.parse(got.text).keys).toEqual({ [group.key]: group.raw });
    expect(got.name).toBe(`master-procrastinator-raw-${TODAY}.json`);
    expect(await rawOf(page, group.key), 'the export left the key as it was').toBe(group.raw);

    // a classic tab open beside: the Reset removes the key; classic writes no key and logs nothing (the guard watches every page of the context)
    const classic = await openClassic(context);
    await spyWrites(classic);
    const before = await idsOfKind(page, 'prerestore');
    expect(before).toEqual([]);

    // Cancel changes nothing
    await button(notice, 'Reset this group to defaults').click();
    const ask = page.getByRole('dialog', { name: `Reset ${group.name} to the defaults?`, exact: true });
    await expect(ask).toBeVisible();
    await expect(ask).toContainText('A safety backup of what is stored now is saved first.');
    await button(ask, 'Cancel').click();
    await expect(ask).toHaveCount(0);
    expect(await rawOf(page, group.key)).toBe(group.raw);
    expect(await idsOfKind(page, 'prerestore')).toEqual([]);

    await button(notice, 'Reset this group to defaults').click();
    await button(ask, 'Reset').click();
    await expect(toastOf(page)).toHaveText(`${group.name.charAt(0).toUpperCase()}${group.name.slice(1)} reset to defaults.`);
    await expect(noticeOf(page, `group:${group.key}`)).toHaveCount(0);
    await expect(notices(page)).toBeHidden();
    expect(await rawOf(page, group.key), 'the key is removed').toBeNull();
    // the backup holds what was stored, raw
    const ids = await idsOfKind(page, 'prerestore');
    expect(ids).toHaveLength(1);
    const record = (await readFiles(page)).find((f) => f.id === ids[0]);
    expect(JSON.parse(Buffer.from(record.base64, 'base64').toString('utf8')).keys[group.key]).toBe(group.raw);
    // nothing else changed: the list, and the other two groups' keys
    expect((await storedList(page)).map((t) => t.id)).toEqual(seededIds);
    for (const other of GROUPS.filter((g) => g.key !== group.key)) expect(await rawOf(page, other.key), other.key).toBe(other.fine);
    await storeIdle(page);
    expect(await spiedWrites(classic), 'classic wrote no key').toEqual([]);
    await expect(classic.locator('.todo-item').first()).toBeVisible();
  });
}

test('N4. a newer schema wrote the data: the notice says nothing here is saved and Reload reloads the page', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedFixtureLocal(page, 'v2-future');
  await page.goto(REAL_URL);
  await ready(page);
  const notice = noticeOf(page, 'read-only');
  await expect(notice.locator('.notice-text')).toHaveText('A newer version of the app saved your tasks. Reload this page to update; until then nothing here is saved.');
  await expect(notice.getByRole('button')).toHaveText(['Reload']);
  await page.evaluate(() => { window.__beforeReload = true; });
  await Promise.all([page.waitForEvent('load'), button(notice, 'Reload').click()]);
  await ready(page);
  expect(await page.evaluate(() => window.__beforeReload), 'the page was reloaded').toBeUndefined();
  await expect(noticeOf(page, 'read-only')).toBeVisible(); // the data is still newer
});

test('N5. the safety backup of the first load could not be saved: the notice lists the backups that exist with Delete, a Delete asks first, and Reload tries again', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await seedApp(page, FIXTURE);
  const daily = { kind: 'daily', createdAt: at(18, 8, 0), app: '1.3.6', tasks: list };
  const prerelease = { kind: 'prerelease', createdAt: at(10, 9, 30), app: '1.3.5', tasks: list.slice(0, 1) };
  await seedBackup(page, [daily, prerelease]);
  await fakes(page, { putFail: 'all' });
  await openReal(page);
  const notice = noticeOf(page, 'read-only');
  await expect(notice.locator('.notice-text')).toHaveText("Couldn't save the safety backup the new version makes before its first change (storage is full), so nothing can be changed.");
  await expect(notice.locator('.notice-actions').getByRole('button')).toHaveText(['Export']);
  await expect(notice.getByRole('link', { name: 'Open the classic version', exact: true })).toHaveAttribute('href', 'v1/');
  await expect(notice.locator('.notice-note').first()).toHaveText('The backups that exist:');
  const rows = notice.locator('.notice-backup');
  await expect(rows.locator('.notice-backup-label')).toHaveText([`Daily, ${backupWhen(daily.createdAt)}`, `Before an update, ${backupWhen(prerelease.createdAt)}`]); // the hook's list holds ids, kinds and times only: no version to name
  await expect(rows.getByRole('button')).toHaveText(['Delete', 'Delete']);
  // nothing was written by the failed first load: no pre2 backup, the list as seeded
  const seeded = await rawOf(page, 'hw.tasks');
  expect(await idsOfKind(page, 'pre2')).toEqual([]);

  // Delete asks first; Cancel deletes nothing
  const ask = page.getByRole('dialog', { name: 'Delete this backup?', exact: true });
  await rows.first().getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(`Daily, ${backupWhen(daily.createdAt)}. Its files are kept for 24 hours, then removed if nothing else uses them.`);
  await button(ask, 'Cancel').click();
  await expect(ask).toHaveCount(0);
  expect(await idsOfKind(page, 'daily')).toEqual([`b_daily_${daily.createdAt}`]);
  await expect(rows).toHaveCount(2);

  // confirm: the record is gone, its row too, and the notice says to reload
  await rows.first().getByRole('button', { name: 'Delete', exact: true }).click();
  await button(ask, 'Delete').click();
  await expect(toastOf(page)).toHaveText('Backup deleted.');
  await expect(rows).toHaveCount(1);
  expect(await idsOfKind(page, 'daily')).toEqual([]);
  expect(await idsOfKind(page, 'prerelease')).toEqual([`b_prerelease_${prerelease.createdAt}`]);
  await expect(notice.locator('.notice-note').last()).toHaveText('Reload to try again.');

  // free the disk and reload: the backup is taken, the store opens writable and the notice is gone
  await switchOff(page);
  await Promise.all([page.waitForEvent('load'), button(notice, 'Reload').click()]);
  await ready(page);
  await expect(notices(page)).toBeHidden();
  expect((await idsOfKind(page, 'pre2')).length, 'the pre2 backup was saved this time').toBe(1);
  expect(await rawOf(page, 'hw.tasks')).toBe(seeded);
});

test('N6. a change that could not be saved: the notice says why, Export now downloads the list, Manage backups when storage is full, and Dismiss removes it', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await seedApp(page, FIXTURE, { local: migrated() });
  await fakes(page, {});
  await openReal(page);
  await expect(notices(page)).toBeHidden();
  await setFake(page, { lsFail: ['hw.tasks'] });
  const title = list.find((t) => !t.completed).title;
  await page.getByRole('checkbox', { name: `Mark complete: ${title}`, exact: true }).click();
  const notice = noticeOf(page, 'write-failed');
  await expect(notice.locator('.notice-text')).toHaveText("Couldn't save your last change: storage is full. Nothing was changed.");
  await expect(notice).toHaveClass(/danger/);
  await expect(notice.getByRole('button')).toHaveText(['Export now', 'Manage backups', 'Dismiss']);
  expect(await rawOf(page, 'hw.tasks'), 'the list as it was').toBe(JSON.stringify(list));
  const got = await downloadOf(page, () => button(notice, 'Export now').click());
  expect(got.name).toBe(`todo-list-${TODAY}.json`);
  expect(JSON.parse(got.text).tasks.map((t) => t.id)).toEqual(list.map((t) => t.id));
  await expectOpensData(page, notice, 'Manage backups', 'backups');
  await button(notice, 'Dismiss').click();
  await expect(notice).toHaveCount(0);
  await expect(notices(page)).toBeHidden();
});

test('N7. an older tab changed the list: the marker notice names both dates, a seal mismatch with no earlier copy says so and has Dismiss only', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // 1. a marker (classic 1.0 wrote the list since the last load) and a `shadow` copy: §4.4's sentence with both dates, a copy in Backups, the tasks changed since counted
  const markerAt = at(19, 16, 45);
  const base = await seedApp(page, FIXTURE, { local: { ...migrated(), 'hw.tasksSealBroken': String(markerAt) } });
  const shadow = { kind: 'shadow', createdAt: at(18, 9, 10), app: stampOf().version, tasks: [base.list[0]] };
  await seedBackup(page, [shadow]);
  await openReal(page);
  const marker = noticeOf(page, 'marker');
  await expect(marker.locator('.notice-text')).toHaveText(`Your tasks were changed by an older tab on ${backupWhen(markerAt)}. A copy from ${backupWhen(shadow.createdAt)} is in Settings › Data.`);
  await expect(marker.getByRole('button')).toHaveText(['Manage backups', 'Dismiss']);
  expect((await idsOfKind(page, 'foreign')).length, 'the marker became one foreign backup').toBe(1);
  await expectOpensData(page, marker, 'Manage backups', 'backups');
  await button(marker, 'Dismiss').click();
  await expect(marker).toHaveCount(0);
  await page.close();

  // 2. a load whose seal does not match the list (an old tab wrote it before this page opened) and no copy of the earlier list exists
  const second = await context.newPage();
  await noWebGL(second);
  await seedApp(second, FIXTURE, { local: { ...migrated(), 'hw.tasksSeal': '1:00000000' } });
  await openReal(second);
  const foreign = second.locator('#notices [data-notice^="foreign:"]');
  await expect(foreign.locator('.notice-text')).toHaveText('An older version changed your tasks before this page opened. There was no earlier copy to keep.');
  await expect(foreign.getByRole('button')).toHaveText(['Dismiss']);
  await expect(second.getByRole('button', { name: 'Manage backups', exact: true })).toHaveCount(0);
  await button(foreign, 'Dismiss').click();
  await expect(foreign).toHaveCount(0);
});

test('N8. the inline Delete question: Export downloads and the question stays, Keep holds the focus and Keep deletes nothing', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await seedApp(page, INLINE);
  await fakes(page, { putFail: 'files' });
  await openReal(page);
  const menu = await openCardMenu(page, 'Inline icon and two attachments');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  // Changes on purpose in v1.4.0 (told point 13): the item-level questions say "item" for both kinds
  const ask = page.getByRole('dialog', { name: WORDS.inlineDeleteTitle, exact: true });
  await expect(ask).toHaveAccessibleName('Delete this item?');
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Keep', exact: true })).toBeFocused();
  const got = await downloadOf(page, () => button(ask, 'Export').click());
  expect(got.name).toBe(`todo-list-${TODAY}.json`);
  expect(JSON.parse(got.text).tasks.length).toBe(list.length);
  await expect(ask, 'the question is still open').toBeVisible();
  await button(ask, 'Keep').click();
  await expect(ask).toHaveCount(0);
  expect(await rawOf(page, 'hw.tasks')).toBe(JSON.stringify(list));
  await expect(noticeOf(page, 'inline')).toBeVisible();
});

test('N9. a notice appears under the toolbar and moves nothing above it', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, INLINE);
  await fakes(page, { putFail: 'files' });
  await recordMoves(page);
  await page.clock.setFixedTime(NOW);
  await page.goto(REAL_URL);
  await ready(page);
  const inline = noticeOf(page, 'inline');
  await expect(inline).toBeVisible();
  const samples = await movesOf(page);
  expect(samples.length, 'the recorder took frames').toBeGreaterThanOrEqual(30);
  const first = samples[0];
  const lastBoxes = samples.at(-1).boxes;
  expect(first.boxes.length).toBe(lastBoxes.length);
  expect(RECORDED_BOXES).toContain('.b-toolbar');
  for (const sample of samples) {
    sample.boxes.forEach((box, i) => {
      for (let k = 2; k < 6; k += 1) expect(Math.abs(box[k] - first.boxes[i][k]), `${box[0]}[${box[1]}] moved at ${sample.t.toFixed(0)} ms`).toBeLessThanOrEqual(0.01);
    });
  }
  // under the toolbar, above the list
  const bar = await page.locator('.b-toolbar').boundingBox();
  const box = await inline.boundingBox();
  const list = await page.locator('#list').boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height - 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(list.y + 0.5);
});

test('N10. a safety backup that could not be saved: the notice names the cause, Export downloads the list, Manage backups opens Data, and Dismiss removes only that notice (FX8-12)', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // a migrated profile whose last backed-up build is an older one: this load takes a `prerelease` (and the `shadow` copy), and every backup put fails
  const { list } = await seedApp(page, FIXTURE, { local: { 'hw.schema': '2', 'mp.lastBackupBuild': 'an-older-build', 'mp.lastBackupVersion': '1.3.0' } });
  await fakes(page, { putFail: 'backups' });
  await openReal(page);
  const notice = noticeOf(page, 'backup-failed:prerelease');
  await expect(notice).toBeVisible();
  await expect(notice.locator('.notice-text')).toHaveText("Couldn't save a safety backup: storage is full.");
  await expect(notice).not.toHaveClass(/danger/);
  await expect(notice.getByRole('button')).toHaveText(['Export', 'Manage backups', 'Dismiss']);
  const got = await downloadOf(page, () => button(notice, 'Export').click());
  expect(got.name).toBe(`todo-list-${TODAY}.json`);
  expect(JSON.parse(got.text).tasks.map((t) => t.id)).toEqual(list.map((t) => t.id));
  await expectOpensData(page, notice, 'Manage backups', 'backups');
  const others = await page.locator('#notices [data-notice^="backup-failed:"]').count();
  expect(others, 'the shadow copy failed to save too').toBeGreaterThanOrEqual(2);
  await button(notice, 'Dismiss').click();
  await expect(notice).toHaveCount(0);
  await expect(page.locator('#notices [data-notice^="backup-failed:"]')).toHaveCount(others - 1);
});

// v2.0.0 (R1-8-3): a live region that was display: none when its text arrived is not announced, so the empty area stays in the accessibility tree
test('N11. the empty notices area keeps its live region in the accessibility tree and takes no room; the first notice lands in that same region', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await seedApp(page, FIXTURE, { local: migrated() });
  await fakes(page, {});
  await openReal(page);
  const region = page.getByRole('region', { name: 'Notices', exact: true }).getByRole('status');
  await expect(region, 'the empty region is exposed').toHaveCount(1);
  await expect(notices(page), 'and has no box').toBeHidden();
  // under the toolbar: the list, and below 1200 px the rail's block before it
  const listTop = () => page.evaluate(() => document.querySelector('#list').getBoundingClientRect().top);
  const empty = await listTop();
  await page.locator('#notices').evaluate((el) => { el.style.display = 'none'; });
  expect(await listTop(), 'the empty area takes no room, not even a gap of the column').toBe(empty);
  await page.locator('#notices').evaluate((el) => { el.style.display = ''; });
  await region.evaluate((el) => { window.__live = el; });

  await setFake(page, { lsFail: ['hw.tasks'] });
  const title = list.find((t) => !t.completed).title;
  await page.getByRole('checkbox', { name: `Mark complete: ${title}`, exact: true }).click();
  await expect(noticeOf(page, 'write-failed')).toBeVisible();
  expect(await region.evaluate((el) => el === window.__live && el.querySelector('[data-notice="write-failed"]') !== null)).toBe(true);
  expect(await listTop(), 'a notice takes room').toBeGreaterThan(empty);
});

// v2.0.0 (R1-12-3): the dismissed row takes the focused button with it
for (const view of ['List', 'Calendar']) {
  test(`N12. Dismiss on the only notice, by keyboard, in the ${view} view: the focus goes to the ${view === 'List' ? 'list' : "calendar's title"}, not to the body`, async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', NO_BLOB);
    await seedApp(page, FIXTURE, { local: { ...migrated(), 'hw.tasksSeal': '1:00000000' } });
    await openReal(page);
    const foreign = page.locator('#notices [data-notice^="foreign:"]');
    await expect(foreign.getByRole('button')).toHaveText(['Dismiss']);
    if (view === 'Calendar') await page.getByRole('button', { name: view, exact: true }).click();
    await button(foreign, 'Dismiss').focus();
    await page.keyboard.press('Enter');
    await expect(foreign).toHaveCount(0);
    await expect(page.locator(view === 'List' ? '#list' : '#cal-title')).toBeFocused();
  });
}
