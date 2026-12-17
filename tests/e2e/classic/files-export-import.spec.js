// Characterization of classic's export and import (v1.1.0): the file Export writes, the round trip through Import, the
// overwrite confirmation, and the ways an import fails.
//
// Which icon fields classic removes, and when: a save with a chosen icon deletes `iconDataURL`, `iconName` and `iconType`
// (an item that holds an unmoved inline icon is read-only, v1.1.3); an import deletes all three (and `iconOmitted`); the load
// deletes them only when it moves an inline icon into IndexedDB.
//
// What the historical export shapes and hostile files do on import is files-fixtures.spec.js. Not asserted here, because other
// parts own them: the files an overwriting import frees (queued since v1.1.3: bugs-b08.spec.js), the legacy inline load (B24).
//
// Project choice: desktop, tablet and mobile run everything.
// @nowebgl: the export, wipe, import round trip (the whole file path: IndexedDB, data URLs, the download and the file chooser).
// Not @forcedark: Force Dark changes how pixels are painted, and every assertion here reads the DOM, storage, files or
// text, never anything that depends on painting.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { KNOWN, boot, bytesOfDataURL, card, dialogs, exportJson, fixture, png, storedFiles, storedTasks, task } from './files-support.js';
import { waitForLoaded } from './ready.js';

guard();

const RED = png(8, 8, [220, 38, 38]);
const BLUE = png(12, 6, [37, 99, 235]);
const NOTES = Buffer.from('remember the chain rule\n');
const BIN = Buffer.from([0, 1, 2, 253, 254, 255]);
const OVERWRITE = 'Importing will OVERWRITE your current tasks. This is not reversible. Continue?';

/** Four tasks and their files, as classic would have stored them: one with everything, a completed one, its duplicate, a bare one. */
function sample() {
  const files = [
    { id: 'f_icon0001', name: 'red.png', type: 'image/png', bytes: RED },
    { id: 'f_att00001', name: 'notes.txt', type: 'text/plain', bytes: NOTES },
    { id: 'f_att00002', name: 'blue.png', type: 'image/png', bytes: BLUE },
    { id: 'f_att00003', name: 'data.bin', type: 'application/octet-stream', bytes: BIN },
  ];
  const tasks = [
    task('t_one', 'One: icon and two files', {
      due: '2025-12-24', description: 'Plain text', color: '#10b981', createdAt: 1757450000001, iconId: 'f_icon0001',
      attachments: [{ id: 'f_att00001', name: 'notes.txt', type: 'text/plain' }, { id: 'f_att00002', name: 'blue.png', type: 'image/png' }],
    }),
    task('t_two', 'Two: completed, extra field', {
      completed: true, createdAt: 1757450000002, priority: 'high',
      attachments: [{ id: 'f_att00003', name: 'data.bin', type: 'application/octet-stream' }],
    }),
    task('t_three', 'Two: completed, extra field (copy)', {
      createdAt: 1757450000002, priority: 'high',
      attachments: [{ id: 'f_att00003', name: 'data.bin', type: 'application/octet-stream' }],
    }),
    task('t_four', 'Four: nothing attached', { createdAt: 1757450000004, color: '#f59e0b' }),
  ];
  return { files, tasks };
}

/** Set the import file the way the Import button's file chooser would (the input is hidden). */
const importFile = (page, payload) => page.setInputFiles('#importFile', payload);

const asPayload = (obj, name = 'todo-list.json') => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8') });

/** A browser with nothing stored (the same page, storage wiped and classic booted again). */
async function emptyClassic(page, base) {
  await seed(page, { local: KNOWN });
  await page.goto(base);
  await waitForLoaded(page);
}

characterize((base) => {
  test.describe('Export', () => {
    test('writes todo-list.json: { version, exportedAt, tasks } with files inlined as data URLs and the icon fields added', async ({ page }) => {
      const { files, tasks } = sample();
      await boot(page, { base, tasks, files });
      const before = { tasks: await storedTasks(page), files: await storedFiles(page) };
      const t0 = Date.now();
      const { name, text, json } = await exportJson(page);

      expect(name).toBe('todo-list.json');
      // Pretty-printed with two spaces.
      expect(text.startsWith('{\n  "version": 1,\n  "exportedAt": "')).toBe(true);
      expect(text).toBe(JSON.stringify(json, null, 2));
      expect(Object.keys(json)).toEqual(['version', 'exportedAt', 'tasks']);
      expect(json.version).toBe(1);
      expect(json.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(Math.abs(Date.parse(json.exportedAt) - t0)).toBeLessThan(60_000);

      // All four tasks, in the stored order, completed ones included.
      expect(json.tasks.map((t) => t.id)).toEqual(['t_one', 't_two', 't_three', 't_four']);
      const [one, two, three, four] = json.tasks;

      // A task with an icon: everything it had, iconId still there, plus iconDataURL/iconName/iconType.
      expect(Object.keys(one).sort()).toEqual(['attachments', 'color', 'completed', 'createdAt', 'description', 'due', 'iconDataURL', 'iconId', 'iconName', 'iconType', 'id', 'title']);
      expect(one).toMatchObject({ title: 'One: icon and two files', due: '2025-12-24', description: 'Plain text', color: '#10b981', completed: false, createdAt: 1757450000001, iconId: 'f_icon0001', iconName: 'red.png', iconType: 'image/png' });
      expect(one.iconDataURL).toBe(`data:image/png;base64,${RED.toString('base64')}`);
      // Attachments lose their ids and gain the bytes: { name, type, dataURL }.
      expect(one.attachments).toEqual([
        { name: 'notes.txt', type: 'text/plain', dataURL: `data:text/plain;base64,${NOTES.toString('base64')}` },
        { name: 'blue.png', type: 'image/png', dataURL: `data:image/png;base64,${BLUE.toString('base64')}` },
      ]);
      // Unknown fields of a task are exported as they are.
      expect(two).toMatchObject({ completed: true, priority: 'high' });
      expect(bytesOfDataURL(two.attachments[0].dataURL).equals(BIN)).toBe(true);
      // A duplicate sharing its file with the original gets its own inlined copy.
      expect(three.attachments).toEqual(two.attachments);
      // A task without files: iconId null, no icon fields, attachments [].
      expect(four).toEqual({ id: 't_four', title: 'Four: nothing attached', due: '', description: '', color: '#f59e0b', iconId: null, attachments: [], completed: false, createdAt: 1757450000004 });

      // Exporting reads, it doesn't change anything.
      expect(await storedTasks(page)).toEqual(before.tasks);
      expect(await storedFiles(page)).toEqual(before.files);
    });

    test('an empty list exports { version: 1, tasks: [] }', async ({ page }) => {
      await boot(page, { base });
      const { json } = await exportJson(page);
      expect(json.version).toBe(1);
      expect(json.tasks).toEqual([]);
    });

    test('a task whose icon and attachment files are missing exports with attachments [], its iconId kept and no icon fields', async ({ page }) => {
      // Classic 1.1 keeps this: the attachment is silently dropped from the file and the dangling iconId stays. The new app's
      // export handles missing files its own way (roadmap §4.12).
      const dangling = task('t_dang', 'Files are gone', {
        iconId: 'f_gone0001',
        attachments: [{ id: 'f_gone0002', name: 'gone.txt', type: 'text/plain' }],
      });
      await boot(page, { base, tasks: [dangling] }); // no files seeded: both records are missing
      expect(await storedFiles(page)).toEqual([]);
      const { json } = await exportJson(page);
      expect(json.tasks).toEqual([{ ...dangling, attachments: [] }]);
      expect(json.tasks[0].iconId).toBe('f_gone0001');
      for (const k of ['iconDataURL', 'iconName', 'iconType']) expect(json.tasks[0]).not.toHaveProperty(k);
      // and the export changed nothing in storage
      expect(await storedTasks(page)).toEqual([dangling]);
    });

    test('a real export has the keys of the 9b0bbe2 fixture (the shape the live code writes)', async ({ page }) => {
      const { files, tasks } = sample();
      await boot(page, { base, tasks, files });
      const { json } = await exportJson(page);
      const head = fixture('v1-export-9b0bbe2-head.json');
      const keysOf = (t) => Object.keys(t).sort();
      const withIcon = head.tasks.find((t) => t.iconDataURL);
      const bare = head.tasks.find((t) => !t.iconDataURL);
      expect(Object.keys(head).filter((k) => !k.startsWith('_'))).toEqual(Object.keys(json));
      expect(keysOf(json.tasks[0])).toEqual(keysOf(withIcon));
      expect(keysOf(json.tasks[3])).toEqual(keysOf(bare));
      expect(Object.keys(json.tasks[0].attachments[0])).toEqual(Object.keys(withIcon.attachments[0]));
    });
  });

  test.describe('Round trip', () => {
    // Changes on purpose in v1.1.3 (B21): pills of types outside the safe list no longer have a blob: href (they download as octet-stream).
    test('export, wipe, import: the same tasks come back, with new stored files and clean hw.tasks', { tag: '@nowebgl' }, async ({ page }) => {
      const { files, tasks } = sample();
      await boot(page, { base, tasks, files });
      const first = await exportJson(page);
      const originalFiles = await storedFiles(page);

      await emptyClassic(page, base);
      expect(await storedTasks(page)).toBeNull(); // v1.1.2: a load of nothing writes nothing (it used to write '[]'): absent, not '[]'
      expect(await readFiles(page)).toEqual([]);
      const d = dialogs(page);
      await importFile(page, asPayload(first.text));
      await expect(page.locator('.todo-item')).toHaveCount(4);
      expect(d.seen).toEqual([]); // nothing to overwrite, nothing asked, nothing failed

      // The tasks: same ids, order and fields; the files are new records.
      const stored = await storedTasks(page);
      expect(stored.map((t) => t.id)).toEqual(['t_one', 't_two', 't_three', 't_four']);
      const FILE_ID = /^f_[a-z0-9]{8,}$/;
      expect(stored[0]).toEqual({
        id: 't_one', title: 'One: icon and two files', due: '2025-12-24', description: 'Plain text', color: '#10b981', completed: false, createdAt: 1757450000001,
        iconId: expect.stringMatching(FILE_ID),
        attachments: [{ id: expect.stringMatching(FILE_ID), name: 'notes.txt', type: 'text/plain' }, { id: expect.stringMatching(FILE_ID), name: 'blue.png', type: 'image/png' }],
      });
      expect(stored[1]).toMatchObject({ id: 't_two', completed: true, priority: 'high', iconId: null });
      expect(stored[3]).toEqual(tasks[3]);
      // The icon fields of the export (iconDataURL, iconName, iconType) are gone from the stored task: the import deletes them.
      for (const t of stored) for (const k of ['iconDataURL', 'iconName', 'iconType']) expect(t).not.toHaveProperty(k);
      expect(JSON.stringify(stored)).not.toContain('dataURL');

      // The bytes, names and types are the same as before.
      const after = await storedFiles(page);
      const asTuple = (f) => [f.name, f.type, f.base64];
      expect(after.map(asTuple).sort()).toEqual(originalFiles.filter((f) => f.id !== 'f_att00003').map(asTuple).concat(
        // the two tasks that shared data.bin each get their own copy
        [['data.bin', 'application/octet-stream', BIN.toString('base64')], ['data.bin', 'application/octet-stream', BIN.toString('base64')]],
      ).sort());
      const byId = Object.fromEntries(after.map((f) => [f.id, f]));
      expect(byId[stored[0].iconId]).toMatchObject({ name: 'red.png', type: 'image/png', base64: RED.toString('base64') });
      expect(byId[stored[0].attachments[1].id]).toMatchObject({ name: 'blue.png', base64: BLUE.toString('base64') });
      expect(stored[1].attachments[0].id).not.toBe(stored[2].attachments[0].id); // no longer shared

      // The cards show the files, and a reload keeps them.
      const c = card(page, 'One: icon and two files');
      await expect(c.locator('.icon')).toHaveAttribute('src', /^blob:/);
      expect(await c.locator('.icon').evaluate((i) => i.naturalWidth)).toBe(8);
      await expect(c.locator('.attachment-pill span')).toHaveText(['notes.txt', 'blue.png']);
      await page.reload();
      await expect(page.locator('.todo-item')).toHaveCount(4);
      await expect(card(page, 'One: icon and two files').locator('.attachment-pill').first()).toHaveAttribute('href', /^blob:/);
      expect(await storedTasks(page)).toEqual(stored);
    });

    test('exporting what was imported gives the same file apart from exportedAt and the stale iconId', async ({ page }) => {
      const { files, tasks } = sample();
      await boot(page, { base, tasks, files });
      const first = await exportJson(page);

      await emptyClassic(page, base);
      await importFile(page, asPayload(first.text));
      await expect(page.locator('.todo-item')).toHaveCount(4);
      const second = await exportJson(page);

      const normalize = (j) => ({ ...j, exportedAt: 'x', tasks: j.tasks.map(({ iconId, ...rest }) => ({ ...rest, hadIcon: iconId !== null })) });
      expect(normalize(second.json)).toEqual(normalize(first.json));
    });

    test('the Import button opens a file chooser for .json files; the chosen file is imported', async ({ page }) => {
      const { files, tasks } = sample();
      await boot(page, { base, tasks, files });
      const first = await exportJson(page);
      await emptyClassic(page, base);

      await expect(page.locator('#importFile')).toHaveAttribute('accept', '.json');
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#importBtn').click()]);
      expect(chooser.isMultiple()).toBe(false);
      await chooser.setFiles(asPayload(first.text));
      await expect(page.locator('.todo-item')).toHaveCount(4);
      // The input is cleared afterwards, so the same file can be chosen again.
      await expect.poll(() => page.locator('#importFile').evaluate((i) => i.value)).toBe('');
    });
  });

  test.describe('Importing over existing tasks', () => {
    test('asks first; "Cancel" changes nothing, "OK" replaces every task; the same file can then be chosen again', async ({ page }) => {
      const { files, tasks } = sample();
      await boot(page, { base, tasks, files });
      const first = await exportJson(page);
      // Replace the data with something else, so a successful import is visible.
      await boot(page, { base, tasks: [task('t_old', 'Old task')] });

      const d = dialogs(page, [false, true]);
      // Dismissed.
      await importFile(page, asPayload(first.text));
      await expect.poll(() => d.seen.length).toBe(1);
      expect(d.seen[0]).toEqual({ type: 'confirm', message: OVERWRITE });
      await expect.poll(() => page.locator('#importFile').evaluate((i) => i.value)).toBe('');
      await expect(page.locator('.todo-item .title')).toHaveText(['Old task']);
      expect((await storedTasks(page)).map((t) => t.id)).toEqual(['t_old']);
      expect(await readFiles(page)).toEqual([]);

      // Accepted: the same file again, and now it goes through. The old task is gone.
      await importFile(page, asPayload(first.text));
      await expect(page.locator('.todo-item')).toHaveCount(4);
      expect(d.seen).toHaveLength(2);
      await expect(page.locator('.todo-item .title')).toHaveText(['One: icon and two files', 'Two: completed, extra field (copy)', 'Four: nothing attached', 'Two: completed, extra field']); // active list, then completed
      expect((await storedTasks(page)).map((t) => t.id)).toEqual(['t_one', 't_two', 't_three', 't_four']);
    });

    test('importing a file with an empty task list asks, then empties the list', async ({ page }) => {
      const d = dialogs(page);
      await boot(page, { base, tasks: [task('t_a', 'A'), task('t_b', 'B')] });
      await importFile(page, asPayload({ version: 1, exportedAt: '2026-01-01T00:00:00.000Z', tasks: [] }));
      await expect(page.locator('.todo-item')).toHaveCount(0);
      expect(d.seen.map((x) => x.message)).toEqual([OVERWRITE]);
      expect(await storedTasks(page)).toEqual([]);
    });
  });

  test.describe('An import that fails', () => {
    const failures = [
      ['text that is not JSON', 'this is not json', /^Import failed: /],
      ['an empty file', '', /^Import failed: /],
      ['JSON without a tasks array', { version: 1, items: [] }, 'Import failed: Invalid file.'],
      ['tasks that is not an array', { version: 1, tasks: 'nope' }, 'Import failed: Invalid file.'],
      ['a bare array instead of an object', [{ id: 't_x', title: 'bare array' }], 'Import failed: Invalid file.'],
      ['a data URL that is not valid base64', { tasks: [{ id: 't_a', title: 'A', attachments: [{ name: 'bad.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,@@@@' }] }] }, /^Import failed: /],
      // an earlier item's put succeeded, a later item's data URL is bad: the import fails and the first item's record is deleted again
      ['a later item that throws after an earlier put', { tasks: [{ id: 't_a', title: 'A', attachments: [{ name: 'ok.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,aGk=' }] }, { id: 't_b', title: 'B', attachments: [{ name: 'bad.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,@@@@' }] }] }, /^Import failed: /],
    ];
    for (const [label, content, message] of failures) {
      test(`${label}: an alert, and the current tasks stay`, async ({ page }) => {
        const d = dialogs(page);
        await boot(page, { base, tasks: [task('t_keep', 'Keep me')] });
        const before = await storedTasks(page);
        await importFile(page, asPayload(content));
        await expect.poll(() => d.seen.length).toBe(2); // the overwrite question, then the alert
        expect(d.seen[0].message).toBe(OVERWRITE);
        expect(d.seen[1].type).toBe('alert');
        if (typeof message === 'string') expect(d.seen[1].message).toBe(message);
        else expect(d.seen[1].message).toMatch(message);
        await expect(page.locator('.todo-item .title')).toHaveText(['Keep me']);
        expect(await storedTasks(page)).toEqual(before);
        expect((await readFiles(page)).map((f) => f.id)).toEqual([]); // every record the attempt wrote is deleted again
        await expect.poll(() => page.locator('#importFile').evaluate((i) => i.value)).toBe('');
      });
    }

    // Changes on purpose in v1.1.3 (item 4): a non-object entry in `tasks` is skipped (Export skips one too), so a null entry is no failure.
    test('a null entry in tasks is skipped: the other task is imported and there is no alert', async ({ page }) => {
      const d = dialogs(page);
      await boot(page, { base, tasks: [task('t_keep', 'Keep me')] });
      await importFile(page, asPayload({ tasks: [{ id: 't_a', title: 'A' }, null, 7, 'x'] }));
      await expect(page.locator('.todo-item .title')).toHaveText(['A']);
      expect(d.seen.map((x) => x.type)).toEqual(['confirm']); // only the overwrite question
      expect((await storedTasks(page)).map((t) => t.id)).toEqual(['t_a']);
    });

    test('with nothing to overwrite there is no question, only the alert', async ({ page }) => {
      const d = dialogs(page);
      await boot(page, { base });
      await importFile(page, asPayload({ nothing: true }));
      await expect.poll(() => d.seen.length).toBe(1);
      expect(d.seen[0]).toEqual({ type: 'alert', message: 'Import failed: Invalid file.' });
      expect(await storedTasks(page)).toBeNull(); // v1.1.2: nothing was ever written: absent, not '[]'
    });
  });
});
