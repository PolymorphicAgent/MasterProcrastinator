// tests/unit/core-io-export.test.js (v1.2.5, part 4, brief items 14 to 16): `createIO`'s `exportData`, `exportBackup` and `backupSummary`
// in src/core/io.js, over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), `mock.timers` driving every timer.
//
// The expectations are written out here (the shape of §4.13's export v2, classic's `buildExportTasks` rows, §4.12's frozen raw export),
// never read back from what the code did. A fixture with no file records is seeded with its four records (`f_cefile01` to `03`,
// `f_ceicon01`) as `storeWorld` makes them: a Blob of the id's own text, named for the id, typed `text/plain`.
//
// Mutations this file must fail on (shown once in a scratch copy of src/core/io.js, never committed; the Log names them): `defaultIconId`
// left in `settings`; `includeAttachments` ignored; the files-down case exporting without markers; a malformed group exported as `[]`;
// the unreadable check made on `tasks().raw` alone (the load-unreadable case exports an empty list); the files refusal made with files
// off (the `includeAttachments: false` case is refused); the way-out backup refused (the raw case fails).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { DB_LAYOUTS, LOCK_GEN_KEY, PREVIEW_DB, createPreviewCopyAdapter } from '../../src/core/adapters.js';
import { openPreviewCopy } from '../../src/core/db.js';
import { createIO } from '../../src/core/io.js';
import { createFirstLoad } from '../../src/core/migrate.js';
import { createStorageInfo } from '../../src/core/storage.js';

const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const APP = '1.3.0';
const BUILD = 'build-io';
const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures');
const fixture = (name) => JSON.parse(fs.readFileSync(`${FIXTURES}/${name}`, 'utf8'));
const asStored = (local) => Object.fromEntries(Object.entries(local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const CE = fixture('v2-classic-edited.json');
const CE_LOCAL = asStored(CE.local);
const CE_FILES = ['f_cefile01', 'f_cefile02', 'f_cefile03', 'f_ceicon01'];

const stores = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // nothing more to wait for
  }
  mock.timers.reset();
});

/** A tab with the first-load hooks and its `createIO`; `load()` waits until the store is idle. */
function boot(w, label = 'A', { app = APP, build = BUILD, hooks = true, tabOptions = {}, io: ioOptions = {} } = {}) {
  const t = w.tab(label, { app, build, ...tabOptions });
  stores.push(t.store);
  const fl = createFirstLoad({ app, build });
  const io = createIO({ store: t.store, local: t.local, app, build, ...ioOptions });
  return {
    ...t,
    io,
    fl,
    async load(advanceMs = 400) {
      const st = await finish(t.store.load(hooks ? { backups: fl.backups, migrate: fl.migrate } : {}), advanceMs);
      await finish(t.store.idle(), 6000);
      return st;
    },
  };
}

const MARKED_ATTACHMENTS = [{ name: 'notes.txt', type: 'text/plain', omitted: true }, { name: 'plan.pdf', type: 'application/pdf', omitted: true }];
const b64 = (s) => Buffer.from(s).toString('base64');
/** The data URL of a seeded record `storeWorld` makes: a Blob of the id's text with no type, so the encode types it octet-stream. */
const urlOfRecord = (id) => `data:application/octet-stream;base64,${b64(id)}`;
const textOf = (blob) => blob.text();
const parsed = async (result) => JSON.parse(await textOf(result.blob));
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const snapshot = (w) => ({ keys: Object.fromEntries(w.origin.map), records: w.records().map(([k]) => k).sort() });

describe('exportData: the file of §4.13 (item 15)', () => {
  test('includeAttachments true over v2-classic-edited with its records: every member as the brief says, in key order', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const a = boot(w);
    await a.load();
    const before = snapshot(w);
    const r = await finish(a.io.exportData({ includeAttachments: true, now: NOW }));
    assert.equal(r.status, 'ok');
    assert.equal(r.name, 'todo-list-2026-12-15.json');
    assert.equal(r.blob.type, 'application/json');
    assert.deepEqual(r.unreadable, []);
    assert.equal(r.withoutFiles, false);
    assert.deepEqual(r.skipped, []);
    const text = await textOf(r.blob);
    const file = JSON.parse(text);
    assert.deepEqual(Object.keys(file), ['format', 'version', 'app', 'exportedAt', 'tasks', 'tiles', 'defaults', 'themes', 'settings']);
    assert.equal(file.format, 'master-procrastinator');
    assert.equal(file.version, 2);
    assert.equal(file.app, APP);
    assert.equal(file.exportedAt, new Date(NOW).toISOString());
    assert.equal(file.tasks.length, 8);
    const seeded = CE.local['hw.tasks'];
    const full = file.tasks.find((t) => t.id === 't_ce_full_task');
    const fullSeed = seeded.find((t) => t.id === 't_ce_full_task');
    // classic's rows (js/app.js buildExportTasks): iconId stays beside iconDataURL, iconName and iconType; each attachment is { name, type, dataURL } of the record
    assert.deepEqual(full, {
      ...fullSeed,
      iconDataURL: urlOfRecord('f_ceicon01'),
      iconName: 'f_ceicon01',
      iconType: 'text/plain',
      attachments: [
        { name: 'f_cefile01', type: 'text/plain', dataURL: urlOfRecord('f_cefile01') },
        { name: 'f_cefile02', type: 'text/plain', dataURL: urlOfRecord('f_cefile02') },
      ],
    });
    const event = file.tasks.find((t) => t.id === 't_ce_full_event');
    assert.deepEqual(event.attachments, [{ name: 'f_cefile03', type: 'text/plain', dataURL: urlOfRecord('f_cefile03') }]);
    for (const t of file.tasks) {
      if (t.id === 't_ce_full_task' || t.id === 't_ce_full_event') continue;
      assert.deepEqual(t, seeded.find((s) => s.id === t.id), `${t.id} is written as stored`);
    }
    assert.deepEqual(file.tiles, { colors: ['#6d28d9', '#10b981', '#f59e0b'], icons: [urlOfRecord('f_ceicon01')] });
    assert.deepEqual(file.defaults, { color: '#6d28d9', icon: urlOfRecord('f_ceicon01') });
    assert.deepEqual(file.themes, []);
    const { defaultColor, defaultIconId, ...otherSettings } = JSON.parse(CE_LOCAL['mp.settings']);
    assert.deepEqual(file.settings, otherSettings, 'every other field as stored, the two defaults travel in `defaults`');
    assert.equal('defaultIconId' in file.settings, false);
    assert.equal('defaultColor' in file.settings, false);
    // 2-space JSON, as JSON.stringify(file, null, 2) makes it
    assert.equal(text, JSON.stringify(file, null, 2));
    assert.deepEqual(snapshot(w), before, 'an export writes nothing');
  });

  test('exportData() with no option takes includeAttachments from the stored mp.settings (false here): markers, no tile icons, no default icon', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const a = boot(w);
    await a.load();
    const reads = () => w.fake.log.filter((e) => e.ops?.includes('get') && (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith('f_'))).length;
    const r = await finish(a.io.exportData({ now: NOW }));
    const file = await parsed(r);
    const full = file.tasks.find((t) => t.id === 't_ce_full_task');
    assert.equal(full.iconOmitted, true);
    for (const k of ['iconId', 'iconDataURL', 'iconName', 'iconType']) assert.equal(k in full, false, `${k} is gone beside the marker`);
    assert.deepEqual(full.attachments, MARKED_ATTACHMENTS);
    assert.deepEqual(file.tiles, { colors: ['#6d28d9', '#10b981', '#f59e0b'], icons: [] });
    assert.deepEqual(file.defaults, { color: '#6d28d9', icon: null });
    assert.equal(r.withoutFiles, false, 'with files off by choice nothing was asked and nothing is "without files"');
    assert.equal(reads(), 0, 'no record is read when attachments are off');
    // the explicit option wins over the stored one
    const on = await parsed(await finish(a.io.exportData({ includeAttachments: true, now: NOW })));
    assert.equal(on.tasks.find((t) => t.id === 't_ce_full_task').iconDataURL, urlOfRecord('f_ceicon01'));
  });

  test('files off with an inline item: the inline data passes through as stored, stored references become markers', async () => {
    const inline = item('t_inl', { attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: `data:text/plain;base64,${b64('hi')}` }], iconDataURL: 'data:image/png;base64,AAAA', iconName: 'x.png', iconType: 'image/png' });
    const stored = item('t_ref', { iconId: 'f_ceicon01', attachments: [{ id: 'f_cefile01', name: 'n.txt', type: 'text/plain' }] });
    const w = storeWorld({ initial: sealedLocal([inline, stored]), files: CE_FILES });
    const a = boot(w);
    await a.load();
    const file = await parsed(await finish(a.io.exportData({ includeAttachments: false, now: NOW })));
    assert.deepEqual(file.tasks[0], inline);
    const { iconId, ...rest } = stored;
    assert.deepEqual(file.tasks[1], { ...rest, attachments: [{ name: 'n.txt', type: 'text/plain', omitted: true }], iconOmitted: true });
  });

  test('argument checks: a TypeError naming exportData, never a value', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const a = boot(w);
    await a.load();
    for (const bad of [{ includeAttachments: 'yes' }, { withoutFiles: 1 }, { now: 'x' }, null, 5]) {
      await assert.rejects(() => a.io.exportData(bad), (e) => e instanceof TypeError && /^exportData: /.test(e.message) && !/yes/.test(e.message));
    }
  });
});

/**
 * Runs `fn` with `globalThis.Blob` replaced by a Proxy of itself that records the parts and options of every `new Blob(...)` (instanceof
 * and every Blob method still work: the proxy has the real Blob as target). Returns the recorded constructions.
 */
async function recordingBlobs(fn) {
  const Real = globalThis.Blob;
  const made = [];
  globalThis.Blob = new Proxy(Real, {
    construct(target, args, newTarget) {
      made.push({ parts: Array.isArray(args[0]) ? [...args[0]] : args[0], options: args[1] });
      return Reflect.construct(target, args, newTarget === globalThis.Blob ? target : newTarget);
    },
  });
  try {
    await fn();
  } finally {
    globalThis.Blob = Real;
  }
  return made;
}

describe('exportData builds its file from parts (item 15; review fix loop 1, FX5-10)', () => {
  // Mutations this describe must fail on (shown once in a scratch copy of src/core/io.js, never committed; the Log names them):
  // `buildExportFile` calling `exportItems` with `hold: null` (every task file and the task icons inline in one string);
  // `exportOneFile` returning its data URL with no `hold.hold` (the tile icons and the default icon inline).
  test('the export Blob is made of one string part per stretch of JSON and one Blob part per stored file: task icon, task attachments, tile icon, default icon', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const a = boot(w);
    await a.load();
    let result;
    const made = await recordingBlobs(async () => {
      result = await finish(a.io.exportData({ includeAttachments: true, now: NOW }));
    });
    assert.equal(result.status, 'ok');
    const exports = made.filter((m) => m.options?.type === 'application/json');
    assert.equal(exports.length, 1, 'one Blob is made for the file');
    const parts = exports[0].parts;
    const blobParts = parts.filter((p) => typeof p !== 'string');
    const stringParts = parts.filter((p) => typeof p === 'string');
    assert.equal(parts.length, blobParts.length + stringParts.length, 'a part is a string or a Blob');
    // v2-classic-edited: t_ce_full_task's icon and two attachments, t_ce_full_event's attachment, the tile icon and the default icon
    // (each is its own stored file here, `f_ceicon01` twice: the tile and the default are the same record, read twice)
    const texts = await Promise.all(blobParts.map((p) => p.text()));
    assert.deepEqual(texts.slice().sort(), [
      JSON.stringify(urlOfRecord('f_ceicon01')), // the task's icon
      JSON.stringify(urlOfRecord('f_cefile01')),
      JSON.stringify(urlOfRecord('f_cefile02')),
      JSON.stringify(urlOfRecord('f_cefile03')),
      JSON.stringify(urlOfRecord('f_ceicon01')), // the tile
      JSON.stringify(urlOfRecord('f_ceicon01')), // the default icon
    ].sort(), 'every stored file is its own part, quoted as a JSON string');
    for (const id of CE_FILES) {
      const b64id = b64(id);
      assert.equal(stringParts.some((p) => p.includes(b64id)), false, `${id}'s data is in no string part`);
    }
    assert.ok(stringParts.length >= 2, 'the JSON around the files is in string parts');
  });

  test('with attachments off no file is read and the export is one string part (nothing to hold)', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const a = boot(w);
    await a.load();
    const made = await recordingBlobs(async () => {
      await finish(a.io.exportData({ includeAttachments: false, now: NOW }));
    });
    const exports = made.filter((m) => m.options?.type === 'application/json');
    assert.equal(exports.length, 1);
    assert.equal(exports[0].parts.length, 1);
    assert.equal(typeof exports[0].parts[0], 'string');
  });
});

describe('exportData: files that are down, missing, unreadable, and a group that is malformed', () => {
  test('file storage unavailable: refused "files" when attachments are on and something references a file; withoutFiles gives the markers; off asks nothing', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    w.fake.onOpen = () => ({ kind: 'never' });
    const a = boot(w, 'A', { tabOptions: { openTimeoutMs: 5000 } });
    await a.load(6000);
    assert.equal(a.store.fileStore(), null);
    const refused = await finish(a.io.exportData({ includeAttachments: true, now: NOW }));
    assert.deepEqual(refused, { status: 'refused', reason: 'files' });
    const markers = await finish(a.io.exportData({ includeAttachments: true, withoutFiles: true, now: NOW }));
    assert.equal(markers.status, 'ok');
    assert.equal(markers.withoutFiles, true);
    const mf = await parsed(markers);
    assert.equal(mf.tasks.find((t) => t.id === 't_ce_full_task').iconOmitted, true);
    assert.deepEqual(mf.tasks.find((t) => t.id === 't_ce_full_task').attachments, MARKED_ATTACHMENTS, 'every stored reference is a marker, none is left out');
    assert.deepEqual(mf.tiles.icons, []);
    assert.equal(mf.defaults.icon, null);
    // attachments off: no question, the same file as with the store available
    const off = await finish(a.io.exportData({ includeAttachments: false, now: NOW }));
    assert.equal(off.status, 'ok');
    assert.equal(off.withoutFiles, false);
    const w2 = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const b = boot(w2);
    await b.load();
    const same = await finish(b.io.exportData({ includeAttachments: false, now: NOW }));
    assert.equal(await textOf(off.blob), await textOf(same.blob));
  });

  test('a record read that never settles: refused "files" after its 10 s deadline; withoutFiles then gives the markers', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const a = boot(w);
    await a.load();
    w.fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'never' } : undefined);
    const refused = await finish(a.io.exportData({ includeAttachments: true, now: NOW }), 11000);
    assert.deepEqual(refused, { status: 'refused', reason: 'files' });
    const markers = await finish(a.io.exportData({ includeAttachments: true, withoutFiles: true, now: NOW }), 11000);
    assert.equal(markers.status, 'ok');
    assert.equal(markers.withoutFiles, true);
    const file = await parsed(markers);
    assert.equal(file.tasks.find((t) => t.id === 't_ce_full_task').iconOmitted, true);
    assert.deepEqual(file.tasks.find((t) => t.id === 't_ce_full_task').attachments, MARKED_ATTACHMENTS);
    assert.equal(JSON.stringify(file).includes('iconDataURL'), false);
  });

  test('a missing record is left out with no marker; a record whose bytes cannot be read gets a marker and is named in `unreadable`', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: ['f_cefile01', 'f_ceicon01'] }); // 02 and 03 have no record
    const a = boot(w);
    await a.load();
    const r = await finish(a.io.exportData({ includeAttachments: true, now: NOW }));
    const file = await parsed(r);
    const full = file.tasks.find((t) => t.id === 't_ce_full_task');
    assert.deepEqual(full.attachments, [{ name: 'f_cefile01', type: 'text/plain', dataURL: urlOfRecord('f_cefile01') }], 'plan.pdf has no record: left out, no marker');
    assert.deepEqual(file.tasks.find((t) => t.id === 't_ce_full_event').attachments, []);
    assert.deepEqual(r.unreadable, []);
    // unreadable bytes: a record whose Blob rejects arrayBuffer
    const w2 = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const b = boot(w2);
    await b.load();
    const files = b.store.fileStore();
    const real = files.get;
    const bad = { ...(await real('f_cefile01')) };
    bad.blob = { size: 3, type: '', arrayBuffer: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotReadableError' })), slice: () => new Blob([]), text: () => Promise.resolve('') };
    Object.defineProperty(bad, 'blob', { value: Object.assign(new Blob(['abc']), { arrayBuffer: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotReadableError' })) }) });
    const io = createIO({ store: { ...b.store, fileStore: () => ({ ...files, get: (id) => (id === 'f_cefile01' ? Promise.resolve(bad) : real(id)) }) }, local: b.local, app: APP, build: BUILD });
    const r2 = await finish(io.exportData({ includeAttachments: true, now: NOW }));
    assert.equal(r2.status, 'ok');
    assert.deepEqual(r2.unreadable, ['f_cefile01']);
    const f2 = await parsed(r2);
    assert.deepEqual(f2.tasks.find((t) => t.id === 't_ce_full_task').attachments[0], { name: 'notes.txt', type: 'text/plain', omitted: true });
  });

  test('a malformed mp.tiles: the member is absent and the key is named in `skipped`; a malformed themes key likewise', async () => {
    const w = storeWorld({ initial: { ...CE_LOCAL, 'mp.tiles': '[1', 'hw.mp_custom_themes_v1': 'x' }, files: CE_FILES });
    const a = boot(w);
    await a.load();
    const r = await finish(a.io.exportData({ includeAttachments: false, now: NOW }));
    const file = await parsed(r);
    assert.equal('tiles' in file, false);
    assert.equal('themes' in file, false);
    assert.deepEqual(r.skipped, ['hw.mp_custom_themes_v1', 'mp.tiles']);
    assert.deepEqual(file.defaults, { color: '#6d28d9', icon: null }, 'the defaults come from mp.settings, which is fine');
    assert.ok(file.settings);
  });

  test('an unreadable hw.tasks at load: refused "unreadable", never a file with an empty list; one that became unreadable while open exports the list it shows', async () => {
    const corrupt = fixture('v1-classic-corrupt-tasks.json');
    const w = storeWorld({ initial: { ...asStored(corrupt.base), 'hw.tasks': corrupt.cases[0].raw } });
    const a = boot(w);
    await a.load();
    assert.equal(a.store.state().readOnly, 'unreadable');
    assert.equal(a.store.tasks().raw, null);
    assert.deepEqual(await finish(a.io.exportData({ includeAttachments: false, now: NOW })), { status: 'refused', reason: 'unreadable' });
    // a store that became unreadable while open
    const w2 = storeWorld({ initial: sealedLocal([item('t_open1'), item('t_open2')]) });
    const b = boot(w2);
    await b.load();
    w2.origin.write('hw.tasks', '{broken');
    await w2.settle(600);
    await finish(b.store.idle(), 6000);
    assert.equal(b.store.state().readOnly, 'unreadable', 'the old tab\'s write left the list unreadable');
    assert.equal(typeof b.store.tasks().raw, 'string');
    const r = await finish(b.io.exportData({ includeAttachments: false, now: NOW }));
    assert.equal(r.status, 'ok');
    const file = await parsed(r);
    assert.deepEqual(file.tasks.map((t) => t.id), ['t_open1', 't_open2']);
  });

  test('phases: a store that has not loaded refuses "not-loaded"; the call is counted as an export while it runs', async () => {
    const w = storeWorld({ initial: CE_LOCAL, files: CE_FILES });
    const a = boot(w);
    assert.deepEqual(await finish(a.io.exportData({ includeAttachments: false })), { status: 'refused', reason: 'not-loaded' });
    await a.load();
    const p = a.io.exportData({ includeAttachments: true, now: NOW });
    assert.equal(a.store.pending().export, 1);
    await finish(p);
    assert.equal(a.store.pending().export, 0);
    await a.store.close();
    assert.deepEqual(await finish(a.io.exportData({ includeAttachments: false })), { status: 'refused', reason: 'closed' });
  });
});

describe('exportBackup and backupSummary (item 16)', () => {
  const SHARED = fixture('v1-classic-shared-files.json');
  const sharedWorld = () => storeWorld({ initial: asStored(SHARED.local), files: SHARED.files.map((f) => f.id) });

  test('the pre2 of v1-classic-shared-files becomes an export v2 with its files inlined, named as the record is', async () => {
    const w = sharedWorld();
    const a = boot(w);
    await a.load();
    const id = w.backupKeys().find((k) => k.startsWith('b_pre2_'));
    assert.ok(id, 'the first load took a pre2');
    const before = snapshot(w);
    const r = await finish(a.io.exportBackup(id));
    assert.equal(r.status, 'ok');
    assert.equal(r.raw, false);
    assert.equal(r.name, w.record(id).name);
    assert.match(r.name, /^todo-backup-pre2-\d{4}-\d{2}-\d{2}\.json$/);
    assert.equal(r.blob.type, 'application/json');
    const file = await parsed(r);
    assert.deepEqual(Object.keys(file), ['format', 'version', 'app', 'exportedAt', 'tasks', 'tiles', 'defaults', 'themes', 'settings']);
    assert.equal(file.app, APP);
    const t1 = file.tasks.find((t) => t.id === 't_shared001');
    assert.equal(t1.iconDataURL, urlOfRecord('f_sharedico'));
    assert.deepEqual(t1.attachments.map((x) => x.dataURL), [urlOfRecord('f_sharedatt'), urlOfRecord('f_solo0001')]);
    assert.deepEqual(file.tiles, { colors: [], icons: [] });
    assert.deepEqual(file.themes, []);
    assert.deepEqual(file.settings, {});
    assert.deepEqual(snapshot(w), before, 'a backup export writes nothing');
    // the summary: the object items, no f_ record read
    const getsBefore = w.fake.log.length;
    const s = await finish(a.io.backupSummary(id));
    assert.deepEqual(s, { status: 'ok', count: 3, tasks: 'ok' });
    assert.equal(w.fake.log.slice(getsBefore).some((e) => (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith('f_'))), false, 'no file record is read');
    assert.deepEqual(snapshot(w), before);
  });

  test('refusals: a missing id, a record that is not an mp-backup, no file store, a file id (TypeError)', async () => {
    const w = sharedWorld();
    const a = boot(w);
    await a.load();
    assert.deepEqual(await finish(a.io.exportBackup('b_pre2_123')), { status: 'refused', reason: 'missing' });
    assert.deepEqual(await finish(a.io.backupSummary('b_pre2_123')), { status: 'refused', reason: 'missing' });
    // a record whose blob is JSON but not an mp-backup
    const files = a.store.fileStore();
    const id = w.backupKeys()[0];
    const real = w.record(id);
    for (const text of ['{"format":"other"}', 'not json', '{"format":"mp-backup","version":1,"keys":5}', '[]']) {
      const odd = { ...real, blob: new Blob([text]) };
      const io = createIO({ store: { ...a.store, fileStore: () => ({ ...files, get: () => Promise.resolve(odd) }) }, local: a.local, app: APP, build: BUILD });
      assert.deepEqual(await finish(io.exportBackup(id)), { status: 'refused', reason: 'unreadable-backup' }, text);
      assert.deepEqual(await finish(io.backupSummary(id)), { status: 'refused', reason: 'unreadable-backup' }, text);
    }
    const noStore = createIO({ store: { ...a.store, fileStore: () => null }, local: a.local, app: APP, build: BUILD });
    assert.deepEqual(await finish(noStore.exportBackup(id)), { status: 'refused', reason: 'files' });
    for (const bad of ['f_sharedico', 5, null, 'b_x']) {
      await assert.rejects(() => a.io.exportBackup(bad), (e) => e instanceof TypeError && /^exportBackup: /.test(e.message));
      await assert.rejects(() => a.io.backupSummary(bad), (e) => e instanceof TypeError && /^backupSummary: /.test(e.message));
    }
  });

  test('the way-out backup: the preimport kept over an unreadable list exports as §4.12\'s raw file, reads no file record, and its summary is "unreadable"', async () => {
    const corrupt = fixture('v1-classic-corrupt-tasks.json');
    const raw = corrupt.cases[0].raw;
    // a backup a Replace import took over an unreadable list: seeded as a raw record whose blob holds the string
    const w = storeWorld({ initial: { ...asStored(corrupt.base), 'hw.tasks': raw }, files: CE_FILES });
    const a = boot(w);
    await a.load();
    assert.equal(a.store.state().readOnly, 'unreadable');
    const files = a.store.fileStore();
    const backup = {
      id: 'b_preimport_1796000000000', kind: 'preimport', createdAt: 1796000000000, app: APP, build: BUILD, name: 'todo-backup-preimport-2026-12-01.json', type: 'application/json',
      blob: new Blob([JSON.stringify({ format: 'mp-backup', version: 1, kind: 'preimport', createdAt: 1796000000000, app: APP, build: BUILD, keys: { 'hw.tasks': raw, noFirstVisit: '1' } })]),
    };
    const io = createIO({ store: { ...a.store, fileStore: () => ({ ...files, get: (id) => (id === backup.id ? Promise.resolve(backup) : files.get(id)) }) }, local: a.local, app: APP, build: BUILD });
    const logBefore = w.fake.log.length;
    const r = await finish(io.exportBackup(backup.id));
    assert.equal(r.status, 'ok');
    assert.equal(r.raw, true);
    assert.equal(r.name, `master-procrastinator-raw-${new Date(NOW).toISOString().slice(0, 10)}.json`);
    assert.equal(r.blob.type, 'application/json');
    const text = await textOf(r.blob);
    assert.deepEqual(JSON.parse(text), { rawExport: 1, exportedAt: new Date(NOW).toISOString(), keys: { 'hw.tasks': raw } });
    assert.deepEqual(Object.keys(JSON.parse(text)), ['rawExport', 'exportedAt', 'keys']);
    assert.equal(text, JSON.stringify({ rawExport: 1, exportedAt: new Date(NOW).toISOString(), keys: { 'hw.tasks': raw } }, null, 2));
    assert.equal(w.fake.log.slice(logBefore).some((e) => (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith('f_'))), false);
    assert.deepEqual(await finish(io.backupSummary(backup.id)), { status: 'ok', count: null, tasks: 'unreadable' });
  });

  test('a backup with no hw.tasks counts 0 items', async () => {
    const w = storeWorld({ initial: {}, files: [] });
    const a = boot(w);
    await a.load();
    const files = a.store.fileStore();
    const empty = {
      id: 'b_daily_1796000000000', kind: 'daily', createdAt: 1796000000000, app: APP, build: BUILD, name: 'x.json', type: 'application/json',
      blob: new Blob([JSON.stringify({ format: 'mp-backup', version: 1, kind: 'daily', createdAt: 1796000000000, app: APP, build: BUILD, keys: { noFirstVisit: '1' } })]),
    };
    const io = createIO({ store: { ...a.store, fileStore: () => ({ ...files, get: () => Promise.resolve(empty) }) }, local: a.local, app: APP, build: BUILD });
    assert.deepEqual(await finish(io.backupSummary(empty.id)), { status: 'ok', count: 0, tasks: 'ok' });
    const r = await finish(io.exportBackup(empty.id));
    assert.equal(r.status, 'ok');
    assert.equal(r.name, `todo-backup-daily-${new Date(1796000000000).getFullYear()}-${String(new Date(1796000000000).getMonth() + 1).padStart(2, '0')}-${String(new Date(1796000000000).getDate()).padStart(2, '0')}.json`);
    assert.deepEqual((await parsed(r)).tasks, []);
  });
});

describe('createIO argument checks (item 14)', () => {
  // Changes on purpose in v1.3.8 (item 3): `exportPreviewCopy` joins the actions (nine functions).
  test('a TypeError naming createIO for each bad option; a frozen result with the nine functions', () => {
    const w = storeWorld({ initial: {} });
    const t = w.tab('A', { app: APP, build: BUILD });
    stores.push(t.store);
    const good = { store: t.store, local: t.local, app: APP, build: BUILD };
    for (const bad of [null, {}, { ...good, store: {} }, { ...good, local: {} }, { ...good, app: 'x' }, { ...good, build: '' }, { ...good, storage: {} }, { ...good, newFileId: 1 }, { ...good, newTaskId: 1 }, { ...good, newThemeId: 1 }]) {
      assert.throws(() => createIO(bad), (e) => e instanceof TypeError && /^createIO: /.test(e.message));
    }
    const io = createIO({ ...good, storage: createStorageInfo({ storage: null }) });
    assert.equal(Object.isFrozen(io), true);
    assert.deepEqual(Object.keys(io).sort(), ['applyImport', 'applyRestore', 'backupSummary', 'exportBackup', 'exportData', 'exportPreviewCopy', 'previewImport', 'previewRestore', 'undo']);
  });
});

describe('storage failures are results (items 15, 16 and 17)', () => {
  test('a backup whose record read rejects: a failed result with the cause; exportBackup is counted as an export while it runs', async () => {
    const w = storeWorld({ initial: asStored(fixture('v1-classic-shared-files.json').local) });
    const a = boot(w);
    await a.load();
    const files = a.store.fileStore();
    const id = w.backupKeys()[0];
    for (const [name, cause] of [['QuotaExceededError', 'full'], ['TimeoutError', 'timeout'], ['UnknownError', 'unavailable']]) {
      const io = createIO({ store: { ...a.store, fileStore: () => ({ ...files, get: () => Promise.reject(Object.assign(new Error('x'), { name })) }) }, local: a.local, app: APP, build: BUILD });
      assert.deepEqual(await finish(io.exportBackup(id)), { status: 'failed', cause }, name);
      assert.deepEqual(await finish(io.backupSummary(id)), { status: 'failed', cause }, name);
    }
    const p = a.io.exportBackup(id);
    assert.equal(a.store.pending().export, 1);
    await finish(p);
    assert.equal(a.store.pending().export, 0);
  });
});

// v1.3.8 (item 3): the preview copy's export, exactly exportBackup's path over the copy's keys.
describe('exportPreviewCopy (v1.3.8, item 3)', () => {
  const pairs = (obj) => Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => Object.freeze([k, typeof v === 'string' ? v : JSON.stringify(v)]));
  /** A copy as db.js' openPreviewCopy gives it, over fixed keys and file records (`getLog` records the ids asked for). */
  const copyOf = (keys, records = {}) => {
    const getLog = [];
    return {
      getLog,
      entries: async () => pairs(keys),
      get: async (id) => { getLog.push(id); return records[id]; },
    };
  };
  const rec = (id, text = id) => ({ id, blob: new Blob([text]), name: `${id}.txt`, type: 'text/plain' });
  const UTC_DAY = '2026-12-15';

  test('the copy\'s tasks and three groups as an export v2, named todo-preview-copy-<date>.json, its files read through the copy\'s get, nothing written', async () => {
    const w = storeWorld({ initial: {}, files: ['f_realonly'] });
    const a = boot(w);
    await a.load();
    const before = snapshot(w);
    const copy = copyOf({
      'hw.tasks': [item('t_a', { iconId: 'f_copyicon', attachments: [{ id: 'f_copyfile', name: 'n.txt', type: 'text/plain' }] }), item('t_b')],
      'hw.mp_custom_themes_v1': [{ id: 'custom_1', name: 'Mine' }],
      'mp.tiles': { colors: ['#112233'], icons: [] },
      'mp.settings': { view: 'list', defaultColor: '#445566', includeAttachments: false },
    }, { f_copyicon: rec('f_copyicon', 'ICON'), f_copyfile: rec('f_copyfile', 'FILE') });
    const r = await finish(a.io.exportPreviewCopy(copy));
    assert.equal(r.status, 'ok');
    assert.equal(r.raw, false);
    assert.equal(r.name, `todo-preview-copy-${UTC_DAY}.json`);
    assert.equal(r.blob.type, 'application/json');
    assert.deepEqual(r.unreadable, []);
    assert.equal(r.withoutFiles, false);
    assert.deepEqual(r.skipped, []);
    const file = await parsed(r);
    assert.deepEqual(Object.keys(file), ['format', 'version', 'app', 'exportedAt', 'tasks', 'tiles', 'defaults', 'themes', 'settings']);
    assert.equal(file.exportedAt, new Date(NOW).toISOString());
    assert.deepEqual(file.tasks.map((t) => t.id), ['t_a', 't_b']);
    assert.equal(file.tasks[0].iconDataURL, `data:application/octet-stream;base64,${b64('ICON')}`);
    assert.equal(file.tasks[0].attachments[0].dataURL, `data:application/octet-stream;base64,${b64('FILE')}`);
    assert.deepEqual(file.themes, [{ id: 'custom_1', name: 'Mine' }]);
    assert.deepEqual(file.tiles, { colors: ['#112233'], icons: [] });
    assert.deepEqual(file.defaults, { color: '#445566', icon: null });
    assert.equal(file.settings.view, 'list');
    assert.deepEqual([...copy.getLog].sort(), ['f_copyfile', 'f_copyicon'], 'every file came through the copy\'s get, and the real store\'s files were not asked for');
    assert.equal(file.settings.includeAttachments, false, 'the copy\'s own setting is exported as it is; the preview copy always carries its files (as a backup does)');
    assert.deepEqual(snapshot(w), before, 'an export writes nothing');
  });

  test('over a real copy: a file the copy lacks is read from the real store (openPreviewCopy\'s get), the copy\'s own record first', async () => {
    const w = storeWorld({ initial: {}, files: ['f_realfile'] });
    const a = boot(w);
    await a.load();
    w.fake.seed(PREVIEW_DB, 1, DB_LAYOUTS[PREVIEW_DB], [
      ['kv', { key: 'hw.tasks', value: JSON.stringify([item('t_a', { attachments: [{ id: 'f_realfile', name: 'r', type: 'text/plain' }, { id: 'f_ownfile', name: 'o', type: 'text/plain' }] })]) }],
      ['files', rec('f_ownfile', 'OWN')],
    ]);
    const copy = await finish(openPreviewCopy(createPreviewCopyAdapter({ factory: w.fake.factory() }), { files: a.store.fileStore() }));
    const r = await finish(a.io.exportPreviewCopy(copy));
    copy.close();
    assert.equal(r.status, 'ok');
    const urls = (await parsed(r)).tasks[0].attachments.map((x) => x.dataURL);
    assert.deepEqual(urls, [urlOfRecord('f_realfile'), `data:application/octet-stream;base64,${b64('OWN')}`]);
  });

  test('a copy whose hw.tasks does not parse leaves as §4.12\'s raw export: master-procrastinator-raw-<date>.json, only the keys that failed', async () => {
    const w = storeWorld({ initial: {} });
    const a = boot(w);
    await a.load();
    const copy = copyOf({ 'hw.tasks': 'not json at all', 'mp.tiles': '[1', 'mp.settings': { view: 'list' }, 'hw.sort': 'manual' });
    const r = await finish(a.io.exportPreviewCopy(copy));
    assert.equal(r.status, 'ok');
    assert.equal(r.raw, true);
    assert.equal(r.name, `master-procrastinator-raw-${UTC_DAY}.json`);
    assert.deepEqual(JSON.parse(await textOf(r.blob)), { rawExport: 1, exportedAt: new Date(NOW).toISOString(), keys: { 'hw.tasks': 'not json at all', 'mp.tiles': '[1' } });
    assert.deepEqual(copy.getLog, [], 'no file read on the raw path');
  });

  test('a copy with no hw.tasks exports an empty list; a malformed group is left out and named in skipped', async () => {
    const w = storeWorld({ initial: {} });
    const a = boot(w);
    await a.load();
    const r = await finish(a.io.exportPreviewCopy(copyOf({ 'mp.settings': 'not json', 'hw.mp_custom_themes_v1': [] })));
    assert.equal(r.status, 'ok');
    assert.equal(r.raw, false);
    assert.deepEqual(r.skipped, ['mp.settings']);
    const file = await parsed(r);
    assert.deepEqual(file.tasks, []);
    assert.equal('settings' in file, false);
    assert.equal('defaults' in file, false);
  });

  test('failures are results with a cause: entries rejecting (full, timeout, other), a file read that is down; the call is counted as an export while it runs', async () => {
    const w = storeWorld({ initial: {} });
    const a = boot(w);
    await a.load();
    for (const [name, cause] of [['QuotaExceededError', 'full'], ['TimeoutError', 'timeout'], ['UnknownError', 'unavailable']]) {
      const copy = { entries: () => Promise.reject(Object.assign(new Error('x'), { name })), get: async () => undefined };
      assert.deepEqual(await finish(a.io.exportPreviewCopy(copy)), { status: 'failed', cause }, name);
    }
    const down = { entries: async () => pairs({ 'hw.tasks': [item('t_a', { iconId: 'f_x' })] }), get: () => Promise.reject(Object.assign(new Error('x'), { name: 'UnknownError' })) };
    assert.deepEqual(await finish(a.io.exportPreviewCopy(down)), { status: 'failed', cause: 'unavailable' });
    const p = a.io.exportPreviewCopy(copyOf({ 'hw.tasks': [] }));
    assert.equal(a.store.pending().export, 1);
    await finish(p);
    assert.equal(a.store.pending().export, 0);
  });

  test('a caller\'s mistake is a TypeError naming the function', async () => {
    const w = storeWorld({ initial: {} });
    const a = boot(w);
    await a.load();
    for (const bad of [undefined, null, {}, { entries() {} }, { get() {} }, 'copy']) {
      await assert.rejects(() => a.io.exportPreviewCopy(bad), (e) => e instanceof TypeError && /^exportPreviewCopy: /.test(e.message));
    }
  });
});
