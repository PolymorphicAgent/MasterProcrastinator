// The Data tab on the preview page (v1.3.8; roadmap sections 4.10 and 5; brief CP-2a step 7): /next.html works on a COPY of the real profile and may write only its own database
// `mpPreview`. Everything the Data tab does there (export and Ctrl+S, import, Clear completed, restore, a backup's deletion) acts on the copy and nothing real; the preview-copy row
// and the copy's 30-day lifecycle belong to real mode and never run here; asking for persistent storage is the one origin-wide call a preview page may make, on a click.
// Every test runs under the isolation fixture (tests/helpers/isolation.js): `page` is the seed and snapshot page and stays at SEED_URL, each preview page is another page of the
// context, and the fixture's call spy and snapshots judge that no real storage was written (these tests also read `mpPreview` back by hand).
//
// The three Chromium projects (WebKit cannot store the Blob that the copy's `pre2` needs, so its preview store is read-only: `preview.spec.js` covers it).
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   DP1  Ctrl+S not wired; the copy row built in preview; the lifecycle's gate in src/main.js and its mode and lock checks in previewcopy.js removed (the copy's check then writes
//        `preview.deleteAfter` into `mpPreview`)
//   DP2  `persist()` called when the readout paints; the Request button never shown
//   DP3, DP4  the store built over `adapters.local` (the real adapter refuses in preview: the page never boots). What a Merge, a Clear completed, a restore and a deletion write is judged
//        by the fixture (every real key and record, and its call spy) and by the reads of `mpPreview` here

import fs from 'node:fs';
import path from 'node:path';
import { guard } from '../../helpers/guard.js';
import { test, expect } from '../../helpers/isolation.js';
import { PREVIEW_URL } from '../../helpers/urls.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { readLocal } from '../../helpers/seed.js';
import { task } from '../classic/store-support.js';
import {
  addItem, downloadOf, fakeStorage, flushPreview, noWebGL, openData, readPreview, seedApp, seedList, storageCalls, titlesOf, waitBooted,
} from './support.js';

test.beforeEach(async ({ context, browserName }) => {
  test.skip(browserName === 'webkit', "Playwright's WebKit cannot store a Blob in IndexedDB: the preview copy's pre2 fails and its store is read-only (preview.spec.js covers it)");
  await noWebGL(context);
});

guard();

const SOURCE = 'v2-classic-edited'; // eight tasks, no id in common with `v2-export-v2.json`
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const fixtureText = (name) => fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `${name}.json`), 'utf8');
const rawOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const REAL_KEYS = ['hw.tasks', 'hw.tasksSeal', 'mp.settings', 'hw.schema', 'mp.pendingDeletes', 'mp.tiles', 'hw.mp_custom_themes_v1'];

/** The copy's `hw.tasks` (parsed) once the page has written it back, and its backup record ids by kind. */
async function copy(p) {
  expect(await flushPreview(p)).not.toBe('failed');
  const read = await readPreview(p);
  return { read, list: JSON.parse(read.kv['hw.tasks']), kinds: (kind) => read.files.filter((f) => f.id.startsWith(`b_${kind}_`)).map((f) => f.id) };
}

async function openPreview(context, init) {
  const p = await context.newPage();
  if (init) await init(p);
  await p.goto(PREVIEW_URL);
  expect(await waitBooted(p)).toBe('ready');
  return p;
}

/** Choose a file through the Data tab's Import button; resolves the open import dialog. */
async function pick(p, name, text) {
  const settings = await openData(p, 'import');
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), button(settings, 'Import a file…').click()]);
  await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
  const dialog = p.locator('dialog.mp-import');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('DP1. export and Ctrl+S download the copy\'s list, there is no preview-copy row, and the copy\'s 30-day date is never written', async ({ page, context, isolation }) => {
  const seeded = await seedApp(page, SOURCE);
  const realBefore = await readLocal(page, REAL_KEYS);
  await isolation.begin(page);
  const p = await openPreview(context);
  await addItem(p, 'Added in the preview'); // only the copy has it
  expect((await copy(p)).list.map((t) => t.title)).toContain('Added in the preview');

  const dialog = await openData(p);
  await expect(dialog.locator('h3#data-copy')).toHaveCount(0); // the row is built in real mode only
  await expect(dialog.getByRole('button', { name: 'Delete now', exact: true })).toHaveCount(0);
  const got = await downloadOf(p, () => dialog.getByRole('button', { name: /^Export all tasks/ }).click());
  expect(got.name).toMatch(/^todo-list-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(got.text);
  expect(exported.tasks.map((t) => t.title)).toEqual([...seeded.list.map((t) => t.title), 'Added in the preview']);
  await p.keyboard.press('Escape');
  // Ctrl+S from the page: the same list
  const byKey = await downloadOf(p, () => p.keyboard.press('ControlOrMeta+s'));
  expect(JSON.parse(byKey.text).tasks.map((t) => t.title)).toContain('Added in the preview');
  expect(await titlesOf(p)).toContain('Added in the preview');
  await expect(toastOf(p)).toContainText('Exported todo-list-');

  // the lifecycle belongs to real mode: nothing of it in the copy, however long the page runs
  const after = (await copy(p)).read;
  expect(Object.keys(after.kv).filter((k) => k.startsWith('preview.'))).toEqual(['preview.copiedAt']);
  expect(await readLocal(page, REAL_KEYS)).toEqual(realBefore); // the real storage is as it was (the fixture checks every key and record too)
});

test('DP2. persistent storage can be requested from the preview, once, on a click', async ({ page, context, isolation }) => {
  await seedApp(page, SOURCE);
  await isolation.begin(page);
  const p = await openPreview(context, (q) => fakeStorage(q, { usage: 3_000_000, quota: 500_000_000, persisted: false, persist: true }));
  const dialog = await openData(p, 'storage');
  await expect(dialog).toContainText('Used on this device: 2.9 MB of 476.8 MB');
  await expect(dialog).toContainText('Persistent storage: not granted');
  expect(await storageCalls(p)).toEqual({ estimate: 1, persisted: 1, persist: 0 });
  await button(dialog, 'Request').click();
  await expect(dialog).toContainText('Persistent storage: granted');
  expect((await storageCalls(p)).persist).toBe(1);
});

test('DP3. a Merge import, Clear completed and their Undo change the copy and nothing real', async ({ page, context, isolation }) => {
  const list = [task('t_dp_a', 'Active in the copy'), task('t_dp_b', 'Done in the copy', { completed: true, completedAt: 1700000100000 }), task('t_dp_c', 'Also done', { completed: true, completedAt: 1700000200000 })];
  await seedList(page, list);
  await isolation.begin(page);
  const p = await openPreview(context);
  const copyBefore = (await copy(p)).list.map((t) => t.id);

  // Merge: the file's tasks join the copy, a safety backup goes to mpPreview
  const dialog = await pick(p, 'v2-export-v2.json', fixtureText('v2-export-v2'));
  await button(dialog, 'Merge').click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(p)).toContainText('Imported');
  const merged = await copy(p);
  const fileIds = JSON.parse(fixtureText('v2-export-v2')).tasks.map((t) => t.id);
  expect(merged.list.map((t) => t.id)).toEqual(expect.arrayContaining([...copyBefore, ...fileIds]));
  expect(merged.kinds('preimport')).toHaveLength(1);
  await undoButton(p).click();
  await expect(toastOf(p)).toHaveText('Undone.');
  expect((await copy(p)).list.map((t) => t.id)).toEqual(copyBefore);

  // Clear completed, then Undo
  const settings = p.getByRole('dialog', { name: 'Settings', exact: true }); // still open behind the import dialog
  await button(settings, 'Clear completed').click();
  await expect(toastOf(p)).toContainText('Cleared 2 completed tasks');
  expect((await copy(p)).list.map((t) => t.id)).toEqual(['t_dp_a']);
  await undoButton(p).click();
  await expect.poll(async () => (await copy(p)).list.map((t) => t.id)).toEqual(copyBefore);
});

test('DP4. a restore of the preview\'s own backup and a backup\'s deletion change mpPreview only', async ({ page, context, isolation }) => {
  const seeded = await seedApp(page, SOURCE);
  const realBefore = await readLocal(page, REAL_KEYS);
  await isolation.begin(page);
  const p = await openPreview(context);
  await addItem(p, 'Only after the first backup');
  const withAdded = await copy(p);
  expect(withAdded.list).toHaveLength(seeded.list.length + 1);
  const pre2 = withAdded.kinds('pre2');
  expect(pre2, 'the copy saved its own pre2').toHaveLength(1);

  // Restore "Before the new version": the added task goes, a prerestore backup is saved in mpPreview, Undo puts it back
  const dialog = await openData(p, 'backups');
  const row = dialog.locator('.backup-row').filter({ has: p.locator('.backup-label', { hasText: /^Before the new version$/ }) });
  await row.getByRole('button', { name: /^Restore Before the new version/ }).click();
  const restore = p.locator('dialog.mp-restore');
  await expect(restore).toBeVisible();
  await restore.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(restore).toHaveCount(0);
  await expect(toastOf(p)).toContainText('Restored Before the new version');
  const restored = await copy(p);
  expect(restored.list.map((t) => t.id)).toEqual(seeded.list.map((t) => t.id));
  expect(restored.kinds('prerestore')).toHaveLength(1);
  await undoButton(p).click();
  await expect(toastOf(p)).toHaveText('Undone.');
  expect((await copy(p)).list.map((t) => t.title)).toContain('Only after the first backup');

  // delete the preview's own backup: its record leaves mpPreview (the question first)
  const again = p.getByRole('dialog', { name: 'Settings', exact: true });
  const target = again.locator('.backup-row').filter({ has: p.locator('.backup-label', { hasText: /^Before a restore$/ }) });
  await target.getByRole('button', { name: /^Delete Before a restore/ }).click();
  await button(p.getByRole('dialog', { name: 'Delete this backup?', exact: true }), 'Delete').click();
  await expect(toastOf(p)).toHaveText('Backup deleted.');
  await expect.poll(async () => (await copy(p)).kinds('prerestore')).toEqual([]);
  expect((await copy(p)).kinds('pre2'), 'the other backup stays').toHaveLength(1);
  expect(await readLocal(page, REAL_KEYS)).toEqual(realBefore);
  expect(await rawOf(page, 'hw.tasks')).toBe(JSON.stringify(seeded.list));
});
