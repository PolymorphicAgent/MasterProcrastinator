// Import in the new app's real mode (v1.3.8, items 16 and 11b; roadmap sections 4.4, 4.13; owner decisions D4-2, B21): "Import a file…" in Settings › Data previews the file, the
// dialog shows what Merge and Replace would do and which groups come along, and the apply writes through `io` only: a safety backup first, the tasks, the groups, an Undo.
// Real mode at `/` with fixture data, no WebGL (`noWebGL`), the console guard with no allowance.
//
// Changes on purpose in v1.4.4: the whole file runs with tracing off. An import of `v2-export-v2` now sets a default icon that the page draws (General's row and the
// New dialog), and that file's picture is a truncated GIF: the trace recorder reports a `connect-src` violation for an image that fails to load
// (tests/helpers/README.md, "Tracing"). Nothing is allowed in the guard.
//
// Playwright's WebKit cannot store a Blob in IndexedDB: the `pre2` backup fails there and the store opens read-only (`first-load`), so every test that writes skips there
// (`NO_BLOB`); I1, the WebKit smoke case, runs its read side: the Import button is disabled with the store's reason.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   I1   settings ticked by default (`importGroups`' `settings` default); Undo not restoring `hw.tasks` (the record dropped)
//   I1   (v1.4.4) the New dialog's tile rows drawn empty, or the defaults not applied to New
//   I2   the kept count of `replaceLine` dropped; the Replace toast without its warning
//   I3   a refusal opening the dialog; `previewProblem` showing a success sentence
//   I4   the `(imported)` copy rule of themes dropped; the settings box not applied
//   I5   a noop writing a backup (a second `b_preimport_` record)
//   I6   the backup gate skipped (the tasks written without it); Export now not shown
//   I7   Merge enabled for an unreadable list
//   I8   the malformed group not disabled in the dialog; the import writing `mp.tiles`
//   I9   no re-preview after a stale plan (`repreview: null`: the dialog stays unchanged)
//   I10  the partial result shown as a success; Export now not shown for a partial
//   I11  a released file deleted at once; its deferred deletion not queued
//   I12  `settingsView` back in the particle comparison (the changes line lists the particles)
//   I13  `makeFile` storing the label in place of `storedTypeOf(label, head)`; the dialog title with the raw name as HTML
//   I14  `DROPPED_KEYS` emptied (the reserved keys stored as own fields)
//
//   I15  a theme name put in with `innerHTML` (Trusted Types refuses it: a page error); no `theme.refresh()` after a write of the themes key (Appearance shows them only after a reload)
//   I16  an import commit that writes `hw.tasks` before its seal (classic then sees a list that no seal covers)

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { readFiles, readLocal } from '../../helpers/seed.js';
import { countQuestions, openClassic, questionsAsked } from '../classic/store-support.js';
import { fakeLog, fakes, setFake } from '../classic/inline-support.js';
import { readOnlyText } from '../../../src/ui/list-model.js';
import { backupWhen } from '../../../src/ui/data-model.js';
import { TILE_WORDS } from '../../../src/ui/tile-model.js';
import {
  addItem, colorTile, downloadOf, idsOf, noWebGL, openApp, openData, realRecordIds, savedColors, savedIcons, seedApp, seedFixtureLocal, seedKeys, storedList, storedSettings,
  storeIdle, taskDialog, tilesOf, titlesOf, untestable, waitBooted, watchBlobTypes,
} from './support.js';

test.use({ trace: 'off' });

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const SOURCE = 'v2-classic-edited'; // the local side `v2-export-v2.json` was built against: eight tasks, no id in common with the file
const FILE = 'v2-export-v2.json';

const fixtureText = (name) => fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `${name}.json`), 'utf8');
const fixtureJSON = (name) => JSON.parse(fixtureText(name));
const jsonFile = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
const fixtureFile = (fixture, name = `${fixture}.json`) => jsonFile(name, fixtureText(fixture));

/** A task as an export writes it. */
const exportTask = (id, title, extra = {}) => ({
  id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1700000000000, kind: 'task', ...extra,
});
/** An export v2 file's text holding `tasks` and the groups of `extra` (a file with no groups: every group box is disabled). */
const v2Text = (tasks, extra = {}) => JSON.stringify({ format: 'master-procrastinator', version: 2, app: '1.3.0', exportedAt: '2026-12-15T12:00:00.000Z', tasks, ...extra });

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const importDialog = (page) => page.locator('dialog.mp-import');
const action = (dialog, name) => dialog.getByRole('button', { name, exact: true });
const alertOf = (dialog) => dialog.locator('p[role="alert"]');
const groupRow = (dialog, label) => dialog.locator('.import-group').filter({ has: dialog.page().getByText(label, { exact: true }) });
const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const preimportIds = async (page) => (await realRecordIds(page)).filter((id) => id.startsWith('b_preimport_'));
/** The local keys that hold the app's data and its groups, as stored. */
const dataKeys = (page) => readLocal(page, ['hw.tasks', 'hw.tasksSeal', 'hw.mp_custom_themes_v1', 'mp.settings', 'mp.tiles']);

/** Seed `fixture` (its list and files) and open `/`; with `config`, the `fakes()` of inline-support.js are on. */
async function open(page, fixture, { local = {}, config = null, files = [], clock = null } = {}) {
  const seeded = await seedApp(page, fixture, { local, files });
  if (config !== null) await fakes(page, config);
  if (clock !== null) await page.clock.setFixedTime(clock);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return seeded;
}

/** Open Settings › Data, click "Import a file…" and choose `file` (a Playwright file payload). Resolves `{ settings, dialog }`: the open import dialog, shown. */
async function pick(page, file) {
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  const panel = (await settings.count()) === 0 ? await openData(page, 'import') : settings;
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), panel.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles(file);
  const dialog = importDialog(page);
  await expect(dialog).toBeVisible();
  return { settings: panel, dialog };
}

/** Choose a file that is refused from the open Settings: the sentence is an error toast and no dialog opens. */
async function pickRefused(page, panel, file, sentence) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), panel.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles(file);
  await expect(toastOf(page).locator('.toast-text')).toHaveText(sentence); // Changes on purpose in v1.9.0: Report this
  await expect(importDialog(page)).toHaveCount(0);
}

test('I1. Merge adds the file\'s tasks over the list, saves a safety backup, ticks no settings, and Undo gives the list back byte for byte @smoke', async ({ page, browserName }, testInfo) => {
  const { list } = await open(page, SOURCE);
  if (browserName === 'webkit') {
    // the store is read-only (first-load): the read side shows the button disabled with the store's reason, and no dialog can open
    untestable(testInfo, NO_BLOB);
    const panel = await openData(page, 'import');
    const button = panel.getByRole('button', { name: 'Import a file…', exact: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('title', readOnlyText('first-load'));
    return;
  }
  const seededRaw = await rawOf(page, 'hw.tasks');
  const before = await dataKeys(page);
  expect(await preimportIds(page)).toEqual([]);
  const file = fixtureJSON('v2-export-v2');

  const { dialog } = await pick(page, fixtureFile('v2-export-v2'));
  await expect(dialog.getByRole('heading', { name: `Import ${FILE}`, exact: true })).toBeVisible();
  await expect(dialog).toContainText(`Exported ${backupWhen(Date.parse(file.exportedAt))} by version 1.3.0.`);
  await expect(dialog).toContainText("Merge: 6 new. Tasks you deleted here come back if they're in the file.");
  await expect(dialog).toContainText(`Replace: your ${list.length} tasks become the file's 6.`);
  // the groups: tiles and themes on, settings off (§4.13)
  await expect(dialog.getByRole('checkbox', { name: 'Themes', exact: true })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Tiles and default color and icon', exact: true })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Settings', exact: true })).not.toBeChecked();
  expect(await dataKeys(page), 'the preview wrote nothing').toEqual(before);
  expect(await preimportIds(page)).toEqual([]);

  await action(dialog, 'Merge').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported: 6 new, themes and tiles.');
  await expect(undoButton(page)).toBeVisible();

  // the list is the local one with the file's tasks added; the local items are as they were
  const stored = await storedList(page);
  expect(stored.map((t) => t.id).sort()).toEqual([...list.map((t) => t.id), ...file.tasks.map((t) => t.id)].sort());
  for (const item of list) expect(stored.find((t) => t.id === item.id), `${item.id} is unchanged`).toEqual(item);
  expect(await titlesOf(page)).toEqual(stored.map((t) => t.title));
  // one safety backup, taken before the write; it is in the Backups list now
  expect(await preimportIds(page)).toHaveLength(1);
  await expect(page.locator('#data-backups ~ .backup-list .backup-row').filter({ hasText: 'Before an import' })).toHaveCount(1);
  // the tiles came along (their defaults live in the settings group), the settings box was off: no `sort` or particle change of the file's
  const settings = await storedSettings(page);
  expect(settings.defaultColor).toBe(file.defaults.color);
  expect(settings.sort).toBeUndefined();
  expect(settings.particles?.count).not.toBe(10000);
  expect(JSON.parse(await rawOf(page, 'mp.tiles')).colors.map((c) => c.toLowerCase())).toEqual(expect.arrayContaining(file.tiles.colors.map((c) => c.toLowerCase())));
  expect(await rawOf(page, 'hw.mp_custom_themes_v1')).not.toBe(before['hw.mp_custom_themes_v1']);

  // Undo: the list is the seed's, byte for byte, and the groups are as they were
  await undoButton(page).click();
  await expect(toastOf(page)).toHaveText('Undone.');
  expect(await rawOf(page, 'hw.tasks')).toBe(seededRaw);
  expect(await rawOf(page, 'hw.tasksSeal')).toBe(before['hw.tasksSeal']);
  // a group that was absent comes back as its empty value (the same view; the key is not removed)
  const viewOf = (raw, empty) => (raw === null ? empty : JSON.parse(raw));
  const nowKeys = await dataKeys(page);
  expect(viewOf(nowKeys['hw.mp_custom_themes_v1'] ?? null, [])).toEqual(viewOf(before['hw.mp_custom_themes_v1'] ?? null, []));
  expect(viewOf(nowKeys['mp.settings'] ?? null, {})).toEqual(viewOf(before['mp.settings'] ?? null, {}));
  expect(viewOf(nowKeys['mp.tiles'] ?? null, {})).toEqual(viewOf(before['mp.tiles'] ?? null, {}));

  // Changes on purpose in v1.4.4: merged again, the file's tiles and defaults show in the New dialog
  const again = await pick(page, fixtureFile('v2-export-v2'));
  await action(again.dialog, 'Merge').click();
  await expect(again.dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported: 6 new, themes and tiles.');
  await page.keyboard.press('Escape');
  await expect(again.settings).toHaveCount(0);
  await page.getByRole('button', { name: 'New task', exact: true }).click();
  const made = taskDialog(page);
  for (const color of file.tiles.colors) await expect(colorTile(made, color.toLowerCase())).toBeVisible();
  await expect(tilesOf(savedColors(made))).toHaveCount(file.tiles.colors.length);
  await expect(tilesOf(savedIcons(made))).toHaveCount(file.tiles.icons.length);
  for (const img of await tilesOf(savedIcons(made)).locator('img').all()) await expect(img).toHaveAttribute('src', /^blob:/);
  await expect(made.getByLabel('Task color', { exact: true })).toHaveValue(file.defaults.color);
  await expect(made.locator('.task-icon-caption')).toHaveText(TILE_WORDS.defaultIconCaption);
});

test('I2. Replace keeps the tasks whose files are not in storage yet, says how many, and its Undo toast warns that later changes are discarded', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  // the legacy fixture holds inline files; with every file put failing they stay inline (read-only items)
  const { list } = await open(page, 'v1-classic-legacy-inline', { config: { putFail: 'files' } });
  const inline = list.filter((t) => t.iconDataURL !== undefined || (t.attachments ?? []).some((a) => a.dataURL !== undefined && a.id === undefined));
  expect(inline.length, 'the fixture has inline tasks').toBeGreaterThan(0);
  const seededRaw = await rawOf(page, 'hw.tasks');
  const fileTasks = [exportTask('t_i2_a', 'From the file A'), exportTask('t_i2_b', 'From the file B')];

  const { dialog } = await pick(page, jsonFile('replace.json', v2Text(fileTasks)));
  await expect(dialog).toContainText(`Replace: your ${list.length} tasks become the file's 2. ${inline.length} of yours whose files aren't in storage yet are kept.`);
  await action(dialog, 'Replace').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`Replaced your tasks with the file's (2). Undo discards changes made since.Undo`);

  // the list: the file's tasks and the kept inline ones, nothing else
  const stored = await storedList(page);
  expect(stored.map((t) => t.id).sort()).toEqual([...fileTasks.map((t) => t.id), ...inline.map((t) => t.id)].sort());
  expect(await preimportIds(page)).toHaveLength(1);

  await undoButton(page).click();
  await expect(toastOf(page)).toHaveText('Undone.');
  expect(await rawOf(page, 'hw.tasks')).toBe(seededRaw);
});

test('I3. a file that is not an export is refused with its sentence: no dialog, nothing written, no backup added', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, SOURCE);
  const before = await dataKeys(page);
  const records = await realRecordIds(page);
  const cases = [
    [jsonFile('notes.json', 'this is not json'), "This file isn't an export of Master Procrastinator."],
    [jsonFile('theme.json', JSON.stringify({ type: 'mp-theme', theme: {} })), 'This is a theme file. Import it in Settings › Appearance.'],
    [jsonFile('raw.json', JSON.stringify({ rawExport: 1, keys: { 'hw.tasks': '[' } })), "This is a raw data export. It can't be imported; it holds data the app couldn't read."],
    [jsonFile('future.json', JSON.stringify({ format: 'master-procrastinator', version: 99, tasks: [] })), 'This file was exported by a newer version of the app. Reload to update, then try again.'],
    [jsonFile('backup.json', JSON.stringify({ format: 'mp-backup', version: 1, keys: {} })), 'This is an internal backup file. In Settings › Data, export a backup to get a file you can import.'],
    [jsonFile('empty.json', '{"hello": 1}'), "This file isn't an export of Master Procrastinator."],
  ];
  const panel = await openData(page, 'import');
  for (const [file, sentence] of cases) {
    await pickRefused(page, panel, file, sentence);
    expect(await dataKeys(page), `${file.name} wrote nothing`).toEqual(before);
    expect(await realRecordIds(page), `${file.name} added no backup`).toEqual(records);
  }
});

test('I4. the groups: Settings comes in only when ticked, a theme whose id is taken comes in as a copy, a file without groups disables the boxes', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedFixtureLocal(page, 'v2-themes');
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const localThemes = JSON.parse(await rawOf(page, 'hw.mp_custom_themes_v1'));
  const file = fixtureJSON('v2-export-v2');

  // 1. a file without groups: all three boxes unticked and disabled, "not in this file"
  const first = await pick(page, jsonFile('plain.json', v2Text([exportTask('t_i4_plain', 'Plain')])));
  for (const label of ['Themes', 'Tiles and default color and icon', 'Settings']) {
    await expect(first.dialog.getByRole('checkbox', { name: label, exact: true })).toBeDisabled();
    await expect(first.dialog.getByRole('checkbox', { name: label, exact: true })).not.toBeChecked();
    await expect(groupRow(first.dialog, label)).toContainText('not in this file');
  }
  await action(first.dialog, 'Cancel').click();
  await expect(first.dialog).toHaveCount(0);

  // 2. the file's groups with Settings ticked
  const { dialog } = await pick(page, fixtureFile('v2-export-v2'));
  const settingsBox = dialog.getByRole('checkbox', { name: 'Settings', exact: true });
  await expect(settingsBox).not.toBeChecked();
  await expect(groupRow(dialog, 'Themes')).toContainText('1 theme added, 2 as a copy; 1 already here');
  await expect(groupRow(dialog, 'Settings')).toContainText('Sort: Title');
  await expect(groupRow(dialog, 'Settings')).toContainText('Particle max above yours is ignored');
  await settingsBox.check();
  await action(dialog, 'Merge').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported: 6 new, themes, tiles and settings.');

  const settings = await storedSettings(page);
  expect(settings.sort).toBe('title');
  expect(settings.particles.max).not.toBe(50000); // the file's max is above the user's cap: ignored
  const themes = JSON.parse(await rawOf(page, 'hw.mp_custom_themes_v1'));
  expect(themes.length).toBe(localThemes.length + 3); // one added, two as copies
  // the file's `custom_1797152400000_th1` differs from the local theme of the same id: it came in as a copy with a new id and the name's suffix
  const names = themes.map((t) => t.name);
  expect(names).toContain('Classic only (imported)');
  expect(names).toContain('Classic only');
  expect(new Set(themes.map((t) => t.id)).size, 'every theme id is unique').toBe(themes.length);
  for (const theme of localThemes) expect(themes.find((t) => t.id === theme.id), `${theme.name} kept as it was`).toEqual(theme);
});

test('I5. the same file twice: the second import says there is nothing to import and saves no second backup', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, SOURCE);
  const text = v2Text([exportTask('t_i5_a', 'Twice A'), exportTask('t_i5_b', 'Twice B', { completed: true })]);
  const first = await pick(page, jsonFile('twice.json', text));
  await action(first.dialog, 'Merge').click();
  await expect(first.dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported: 2 new.');
  expect(await preimportIds(page)).toHaveLength(1);
  const after = await dataKeys(page);

  const second = await pick(page, jsonFile('twice.json', text));
  await expect(second.dialog).toContainText('Merge: 2 unchanged.');
  await action(second.dialog, 'Merge').click();
  await expect(second.dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText('Nothing to import: your tasks already match this file.');
  await expect(undoButton(page)).toHaveCount(0);
  expect(await preimportIds(page), 'a noop takes no backup').toHaveLength(1);
  expect(await dataKeys(page)).toEqual(after);
});

test('I6. a safety backup that can not be saved stops the import: the dialog says so, Export now downloads, nothing is written', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, SOURCE, { config: {} });
  const seededRaw = await rawOf(page, 'hw.tasks');
  const records = await realRecordIds(page);
  const before = await dataKeys(page);
  await setFake(page, { putFail: 'backups' }); // after the load: its own backups passed

  const { dialog } = await pick(page, jsonFile('blocked.json', v2Text([exportTask('t_i6', 'Never written')])));
  await action(dialog, 'Merge').click();
  await expect(alertOf(dialog)).toHaveText("Couldn't save a safety backup first (storage is full), so nothing was imported.");
  await expect(dialog).toBeVisible();
  await expect(action(dialog, 'Merge')).toBeVisible();
  const exportNow = action(dialog, 'Export now');
  await expect(exportNow).toBeVisible();
  const got = await downloadOf(page, () => exportNow.click());
  expect(got.name).toMatch(/^todo-list-\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(got.text).tasks.map((t) => t.id)).toEqual((await storedList(page)).map((t) => t.id));
  await expect(dialog).toBeVisible(); // Export now keeps the dialog open
  expect(await rawOf(page, 'hw.tasks')).toBe(seededRaw);
  expect(await dataKeys(page)).toEqual(before);
  expect(await realRecordIds(page)).toEqual(records);
});

test('I7. a saved list that can not be read: Merge is disabled with its reason, Replace writes the file\'s list and the backup holds the raw text', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const cases = fixtureJSON('v1-classic-corrupt-tasks').cases;
  const object = cases.find((c) => c.name === 'a JSON object');
  expect(object, 'the fixture has the not-an-array case').toBeTruthy();
  await seedKeys(page, { noFirstVisit: 'true', lastLoadedVersion: { major: 1, minor: 0, ver: 1 }, 'hw.tasks': object.raw });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#notices')).toContainText("Your saved tasks can't be read");
  expect(await rawOf(page, 'hw.tasks')).toBe(object.raw);

  const { dialog } = await pick(page, jsonFile('good.json', v2Text([exportTask('t_i7_a', 'Replaces the broken list')])));
  await expect(dialog).toContainText("Your saved tasks can't be read. Replace puts the file's tasks in their place; a safety backup keeps what is stored now.");
  await expect(dialog).not.toContainText('Merge:');
  await expect(dialog).toContainText("Replace: the file's 1 task takes its place.");
  await expect(dialog).not.toContainText('your 0 tasks'); // FX8-11
  const merge = action(dialog, 'Merge');
  await expect(merge).toHaveAttribute('aria-disabled', 'true');
  await expect(merge).toHaveAttribute('title', "Your saved tasks can't be read, so they can't be merged. Replace puts the file's tasks in their place.");
  await merge.click({ force: true });
  await expect(dialog).toBeVisible(); // a click on a disabled action does nothing
  expect(await rawOf(page, 'hw.tasks')).toBe(object.raw);

  await action(dialog, 'Replace').click();
  await expect(dialog).toHaveCount(0);
  expect((await storedList(page)).map((t) => t.id)).toEqual(['t_i7_a']);
  const ids = await preimportIds(page);
  expect(ids).toHaveLength(1);
  const record = (await readFiles(page)).find((f) => f.id === ids[0]);
  const backup = JSON.parse(Buffer.from(record.base64, 'base64').toString('utf8'));
  expect(backup.keys['hw.tasks'], 'the safety backup holds the unreadable list as the raw string').toBe(object.raw);

  // Undo can't put an unreadable list back: it says so and names the backup, and never "Undone." (FX8-1)
  const afterReplace = await rawOf(page, 'hw.tasks');
  await undoButton(page).click();
  await expect(page.locator('.toast').last()).toContainText("Couldn't undo your tasks");
  await expect(page.locator('.toast').last()).toContainText("The 'Before an import' backup in Settings › Data holds it.");
  await expect(page.locator('.toast').filter({ hasText: 'Undone.' })).toHaveCount(0);
  expect(await rawOf(page, 'hw.tasks'), 'nothing was changed by the Undo').toBe(afterReplace);
});

test('I8. a saved group that can not be read keeps its box unticked and disabled, and the import leaves it as it is', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const brokenTiles = '{"colors": ["#fff"';
  await open(page, SOURCE, { local: { 'mp.tiles': brokenTiles } });
  const { dialog } = await pick(page, fixtureFile('v2-export-v2'));
  const tiles = dialog.getByRole('checkbox', { name: 'Tiles and default color and icon', exact: true });
  await expect(tiles).toBeDisabled();
  await expect(tiles).not.toBeChecked();
  await expect(groupRow(dialog, 'Tiles and default color and icon')).toContainText("your saved tiles can't be read");
  await expect(dialog.getByRole('checkbox', { name: 'Themes', exact: true })).toBeChecked();
  await action(dialog, 'Merge').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported: 6 new, themes.');
  expect(await rawOf(page, 'mp.tiles')).toBe(brokenTiles);
  expect((await storedList(page)).length).toBe(8 + 6);
});

test('I9. a file the preview counted on that is gone at the click: the dialog compares again, says so, and the next Merge keeps a change made meanwhile', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await open(page, 'v1-classic-shared-files');
  const other = await openApp(context, (p) => p.goto(REAL_URL));
  // the file's task points at a stored file by id (a bare reference): the plan keeps it, so the apply checks that it still exists
  const ref = exportTask('t_i9_ref', 'Points at a stored file', { attachments: [{ id: 'f_solo0001', name: 'solo.txt', type: 'text/plain' }] });
  const { dialog } = await pick(page, jsonFile('late.json', v2Text([ref, exportTask('t_i9_b', 'File B')])));
  await expect(dialog).toContainText(`Replace: your ${list.length} tasks become the file's 2.`);
  // meanwhile: another tab adds a task, and the stored file the plan keeps is removed
  expect(await addItem(other, 'Added meanwhile')).toBe('written');
  await storeIdle(other);
  await expect.poll(() => titlesOf(page), 'this page has heard about the added task (a `storage` event)').toContain('Added meanwhile');
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('masterProcrastinator');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').delete('f_solo0001');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
    open.onerror = () => reject(open.error);
  }));

  await action(dialog, 'Merge').click();
  await expect(alertOf(dialog)).toHaveText('Your tasks changed meanwhile; the numbers are new.');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`Replace: your ${list.length + 1} tasks become the file's 2.`); // the new numbers: the list has one more
  expect((await storedList(page)).map((t) => t.id), 'the re-preview applied nothing by itself').not.toContain('t_i9_b');
  expect(await preimportIds(page), 'the stale plan was refused before any backup').toEqual([]);

  await action(dialog, 'Merge').click();
  await expect(dialog).toHaveCount(0);
  const stored = await storedList(page);
  expect(stored.map((t) => t.title)).toEqual(expect.arrayContaining(['Added meanwhile', 'Points at a stored file', 'File B']));
  expect(stored).toHaveLength(list.length + 1 + 2);
  expect(await preimportIds(page)).toHaveLength(1);
});

test('I10. a group that can not be saved is a partial result: the sentence, Export now, Close, and the tasks are written with an Undo', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, SOURCE, { config: { lsFail: ['mp.tiles'] } });
  const file = fixtureJSON('v2-export-v2');
  const { dialog } = await pick(page, fixtureFile('v2-export-v2'));
  await expect(dialog.getByRole('checkbox', { name: 'Tiles and default color and icon', exact: true })).toBeChecked();
  await action(dialog, 'Merge').click();
  await expect(alertOf(dialog)).toHaveText("Tasks imported; tiles couldn't be saved: storage is full.");
  await expect(dialog).toBeVisible();
  await expect(action(dialog, 'Export now')).toBeVisible();
  await expect(action(dialog, 'Merge')).toBeHidden();
  await expect(action(dialog, 'Cancel')).toBeHidden();
  await expect(dialog.locator('.dlg-actions').getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  await expect(undoButton(page)).toBeVisible();
  const stored = await storedList(page);
  expect(stored.map((t) => t.id)).toEqual(expect.arrayContaining(file.tasks.map((t) => t.id)));
  expect(await rawOf(page, 'mp.tiles')).toBeNull();
  const got = await downloadOf(page, () => action(dialog, 'Export now').click());
  expect(JSON.parse(got.text).tasks.map((t) => t.id)).toEqual(stored.map((t) => t.id));
  await dialog.locator('.dlg-actions').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('I11. a Replace that drops a referenced file queues it for deletion 24 hours on and deletes no record', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const NOW = new Date(2026, 11, 19, 12, 0, 0);
  const { files } = await open(page, 'v1-classic-shared-files', { config: {}, clock: NOW });
  const fileIds = files.map((f) => f.id).sort();
  expect(fileIds).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']);
  const { dialog } = await pick(page, jsonFile('plain.json', v2Text([exportTask('t_i11', 'No files')])));
  await action(dialog, 'Replace').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText("Replaced your tasks with the file's (1).");
  await storeIdle(page);
  const queue = JSON.parse(await rawOf(page, 'mp.pendingDeletes'));
  expect(queue.map((q) => q.id).sort()).toEqual(fileIds);
  for (const entry of queue) expect(entry.notBefore, `${entry.id} waits 24 hours`).toBeGreaterThanOrEqual(NOW.getTime() + 24 * 3600 * 1000);
  expect((await fakeLog(page, 'deletes')).filter((key) => String(key).startsWith('f_')), 'no file record was deleted').toEqual([]);
  expect((await realRecordIds(page)).filter((id) => id.startsWith('f_'))).toEqual(fileIds);
});

test('I12. classic\'s particle keys (off, 20,000) and a file that says the same list no settings change (D4-2)', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, SOURCE, { local: { 'hw.particles': '0', 'hw.particlesCount': '20000' } });
  expect(await rawOf(page, 'mp.settings')).toBeNull(); // the page shows classic's values and has written none of its own
  const text = v2Text([exportTask('t_i12', 'Same particles')], { settings: { particles: { on: false, count: 20000 } } });
  const { dialog } = await pick(page, jsonFile('particles.json', text));
  const row = groupRow(dialog, 'Settings');
  await expect(row).toContainText('No changes');
  await expect(row).not.toContainText('Particle');
  // and a file whose particles differ does list the change
  await action(dialog, 'Cancel').click();
  const other = await pick(page, jsonFile('particles2.json', v2Text([exportTask('t_i12', 'Same particles')], { settings: { particles: { on: true, count: 20000 } } })));
  await expect(groupRow(other.dialog, 'Settings')).toContainText('Particles: on');
});

test('I13. a hostile file is shown as text and stored by its bytes: no markup in the dialog, no script, no image over bytes that are not one (B21)', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, SOURCE);
  await watchBlobTypes(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const { dialog } = await pick(page, fixtureFile('v1-hostile-files'));
  await expect(dialog.getByRole('heading', { name: 'Import v1-hostile-files.json', exact: true })).toBeVisible();
  await expect(dialog.locator('img, script, a, svg, [onerror], [onload]')).toHaveCount(0);
  await action(dialog, 'Merge').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported: 5 new.');
  await page.keyboard.press('Escape'); // Settings
  await expect(page.locator('#list .card .title', { hasText: 'HTML attachment' })).toBeVisible();

  // every stored file's type comes from its bytes: the HTML, the SVGs and the PNG that is really HTML are octet-stream, a text file stays text
  const stored = (await readFiles(page)).filter((f) => f.id.startsWith('f_'));
  const typeOf = (name) => stored.find((f) => f.name === name)?.type;
  for (const name of ['page.html', 'icon.html', 'icon.svg', 'image.svg', 'looks-like-png.png', '..\\..\\Windows\\System32\\evil.html']) {
    expect(typeOf(name), `${name} is stored as octet-stream`).toBe('application/octet-stream');
  }
  expect(typeOf('<img src=x onerror="window.__pwned=\'name\'">.txt')).toBe('text/plain');

  // the list: no image from a blob over those bytes, no element built from a name or a title, no script ran
  await page.waitForFunction(() => document.querySelectorAll('#list .card').length >= 5);
  await expect(page.locator('#list img[src^="blob:"]')).toHaveCount(0);
  await expect(page.locator('#list [onerror], #list [onload], #list script')).toHaveCount(0);
  await expect(page.locator('#list .card .title', { hasText: '<b>bold?</b>' })).toHaveCount(1);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

test('I14. prototype keys in a file stay data: nothing is polluted and no item inherits from them', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, SOURCE);
  const keysBefore = await page.evaluate(() => Object.getOwnPropertyNames(Object.prototype).sort());
  const { dialog } = await pick(page, fixtureFile('v1-hostile-proto'));
  await action(dialog, 'Merge').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported:');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => ({}).polluted)).toBeUndefined();
  expect(await page.evaluate(() => Object.getOwnPropertyNames(Object.prototype).sort())).toEqual(keysBefore);
  const stored = JSON.parse(await rawOf(page, 'hw.tasks')); // JSON.parse: the stored text's own keys
  for (const item of stored) {
    if (item === null || typeof item !== 'object') continue;
    expect(item.polluted, `${item.id} inherits nothing`).toBeUndefined();
    expect(Object.getPrototypeOf(item)).toBe(Object.prototype);
  }
  // the three reserved keys are dropped on the way in (`DROPPED_KEYS`); other odd names are kept as plain data
  for (const item of stored) for (const key of ['__proto__', 'constructor', 'prototype']) expect(Object.hasOwn(item, key), `${item.id} has no own ${key}`).toBe(false);
  const protoItem = stored.find((t) => t.id === 't_p_item');
  expect(protoItem.completed).toBe(false);
  expect(protoItem.title).toBe('Item with __proto__');
  const ctorItem = stored.find((t) => t.id === 't_p_ctor');
  expect(Object.hasOwn(ctorItem, 'toString')).toBe(true);
  expect(ctorItem.toString).toBe('not a function');
  expect(ctorItem.hasOwnProperty).toBe(1);
  const titles = stored.map((t) => t.title);
  expect(titles).toEqual(expect.arrayContaining(['Item with __proto__', 'An id that is __proto__', 'constructor and prototype keys']));
  await expect(page.locator('#list .card .title', { hasText: 'Item with __proto__' })).toBeVisible();
  await expect(page.locator('#list .card .title', { hasText: 'An id that is __proto__' })).toBeVisible();
  expect(await titlesOf(page)).toEqual(stored.map((t) => t.title));
  expect(await idsOf(page)).toHaveLength(stored.length);
});

test('I15. a theme named with markup comes in as a name: text in Appearance, no script', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, SOURCE);
  const themes = fixtureJSON('v1-hostile-themes').markup;
  const { dialog } = await pick(page, jsonFile('themes.json', v2Text([exportTask('t_i15', 'With hostile themes')], { themes })));
  await expect(groupRow(dialog, 'Themes')).toContainText('2 themes added');
  await expect(dialog.getByRole('checkbox', { name: 'Themes', exact: true })).toBeChecked();
  await expect(dialog.locator('img, script, svg, [onerror]')).toHaveCount(0);
  await action(dialog, 'Merge').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toContainText('Imported: 1 new, themes.');
  const storedNames = JSON.parse(await rawOf(page, 'hw.mp_custom_themes_v1')).map((t) => t.name);
  expect(storedNames).toEqual(expect.arrayContaining(themes.map((t) => t.name)));

  // Appearance shows the imported themes at once: this tab's own import raises no `storage` event, so the page reads the themes key itself (FX8-13), with no reload
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true });
  for (const theme of themes) await expect(panel.getByText(theme.name, { exact: true }).first()).toBeVisible();
  await expect(panel.locator('img[onerror], svg[onload], script')).toHaveCount(0);
  expect(await page.evaluate(() => window.__themeXss)).toBeUndefined();
});

test('I16. beside a classic tab: a Replace import, its Undo, Clear completed and its Undo; classic shows the stored list each time and asks nothing', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await open(page, SOURCE);
  const classic = await openClassic(context);
  await countQuestions(classic);
  const titles = (p) => p.locator('.todo-item .title').allTextContents().then((t) => t.sort());
  const sorted = (list) => list.map((t) => t.title).sort();
  const seeded = await storedList(page);
  await expect.poll(() => titles(classic)).toEqual(sorted(seeded));
  const check = async (what) => {
    const stored = await storedList(page);
    await expect.poll(() => titles(classic), what).toEqual(sorted(stored));
    expect(await questionsAsked(classic), `${what}: classic asked no Put back question`).toBe(0);
    await expect(classic.locator('#putBackDialog')).toBeHidden();
    expect(await rawOf(page, 'hw.tasksSealBroken'), `${what}: no seal marker`).toBeNull();
    expect(await rawOf(classic, 'hw.tasksSealBroken')).toBeNull();
    return stored;
  };

  // a Replace import and its Undo
  const { dialog } = await pick(page, fixtureFile('v2-export-v2'));
  await action(dialog, 'Replace').click();
  await expect(dialog).toHaveCount(0);
  const replaced = await check('after the Replace');
  expect(replaced.map((t) => t.id).sort()).toEqual(fixtureJSON('v2-export-v2').tasks.map((t) => t.id).sort());
  await undoButton(page).click();
  await expect(toastOf(page)).toHaveText('Undone.');
  expect((await check('after the Undo of the Replace')).map((t) => t.id)).toEqual(seeded.map((t) => t.id));

  // Clear completed and its Undo (the Replace import brought a completed task back for it: import again first)
  const again = await pick(page, fixtureFile('v2-export-v2'));
  await action(again.dialog, 'Replace').click();
  await expect(again.dialog).toHaveCount(0);
  await check('after the second Replace');
  await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Clear completed', exact: true }).click();
  await expect(toastOf(page)).toContainText('Cleared 1 completed task');
  const cleared = await check('after Clear completed');
  expect(cleared.some((t) => t.completed === true)).toBe(false);
  await undoButton(page).click();
  await expect.poll(async () => (await storedList(page)).some((t) => t.completed === true), 'the Undo puts the completed task back').toBe(true);
  await check('after the Undo of Clear completed');
});
