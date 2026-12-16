// tests/unit/core-io-import.test.js (v1.2.5, part 4, brief items 17, 18 and 21 for an import's record): `createIO`'s `previewImport`,
// `applyImport` and `undo` in src/core/io.js, over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), `mock.timers`
// driving every timer, and classic 1.1's own load (`classicLoad`, a vm over js/store.js) reading what the import wrote.
//
// A store is loaded with the first-load hooks (a real profile takes its `pre2` first). `v2-classic-edited.json` has no `files`: wherever
// it is a local side its four records (`f_cefile01` to `03`, `f_ceicon01`) are seeded, typed, unless the case says "unseeded". The
// expectations are written out here (classic's reference rules of js/triggers.js, §4.12's frozen rows, §4.13's Merge and Replace), never
// read back from what the code did.
//
// Mutations this file must fail on (shown once in a scratch copy of src/core/io.js, never committed; the Log names them): the backup
// taken after the puts (the put-failure case); no `noop` shortcut (a `b_preimport_*` appears in the twice case); no `R2`/`R` comparison
// (case (a)'s Replace writes and drops the classic edit); the settle read loop removed from Replace (case (b) finds no `b_foreign_*`);
// the groups written before the commit (`origin.log` order); the Undo without its compare-and-swap (the change-since case is
// overwritten); unused records kept on success; the malformed check made on every ticked group (the v1-file case is refused); no
// re-check of kept references (the stale-plan case writes a bare reference); the kept references not protected, or protected after the
// backup (the protection-order case fails); the put-back items not stamped (the second Merge replaces them); the absent-key Undo
// throwing or writing nothing (the `restoredAs: 'empty'` case fails).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicCommit, classicLoad, finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { classicPath } from '../helpers/paths.js';
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';
import { TASKS_SIZE_LIMIT, createIO } from '../../src/core/io.js';
import { createFirstLoad } from '../../src/core/migrate.js';
import { isObj, parseJSON } from '../../src/core/schema.js';

const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const DAY = 24 * 3600 * 1000;
const APP = '1.3.0';
const BUILD = 'build-io';
const FIXTURES = classicPath('tests', 'fixtures');
const fixtureText = (name) => fs.readFileSync(`${FIXTURES}/${name}`, 'utf8');
const fixture = (name) => JSON.parse(fixtureText(name));
const asStored = (local) => Object.fromEntries(Object.entries(local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const CE = fixture('v2-classic-edited.json');
const CE_LOCAL = asStored(CE.local);
const CE_IDS = ['f_cefile01', 'f_cefile02', 'f_cefile03', 'f_ceicon01'];
const THEMES = fixture('v2-themes.json');
const SAFE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'application/pdf', 'text/plain', 'application/octet-stream'];

/** Typed records (a Blob of the id's text, the record's type on the Blob too), seeded as raw records: the way a classic profile holds files. */
const typedFiles = (ids, type = 'text/plain') => ids.map((id) => ({ id, blob: new Blob([id], { type }), name: id, type }));
const CE_RECORDS = () => typedFiles(CE_IDS);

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

/** A world over `local`, with typed records for `files` (ids) seeded as raw records. */
const world = (local, files = [], extra = {}) => storeWorld({ initial: local, backups: typedFiles(files), ...extra });
const ceWorld = (extra = {}) => world(CE_LOCAL, CE_IDS, extra);

function boot(w, label = 'A', { app = APP, build = BUILD, tabOptions = {}, io: ioOptions = {} } = {}) {
  const t = w.tab(label, { app, build, ...tabOptions });
  stores.push(t.store);
  const fl = createFirstLoad({ app, build });
  const io = createIO({ store: t.store, local: t.local, app, build, ...ioOptions });
  return {
    ...t,
    io,
    async load(advanceMs = 400) {
      const st = await finish(t.store.load({ backups: fl.backups, migrate: fl.migrate }), advanceMs);
      await finish(t.store.idle(), 6000);
      return st;
    },
  };
}

const preview = async (a, text) => finish(a.io.previewImport(text));
async function apply(a, plan, opts, advanceMs = 400) {
  return finish(a.io.applyImport(plan, opts), advanceMs);
}
/** Preview and apply; both must work. */
async function run(a, text, opts, advanceMs = 400) {
  const p = await preview(a, text);
  assert.equal(p.status, 'ok', JSON.stringify(p));
  return { p, r: await apply(a, p.plan, opts, advanceMs) };
}

const snapshot = (w) => ({ keys: Object.fromEntries(w.origin.map), records: w.records().map(([k]) => k).sort() });
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const keysOfKind = (w, kind) => w.backupKeys().filter((k) => k.startsWith(`b_${kind}_`));
const fKeys = (w) => w.records().map(([k]) => k).filter((k) => k.startsWith('f_')).sort();
const readJSON = (w, key) => JSON.parse(w.read(key));
const b64 = (s) => Buffer.from(s).toString('base64');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const textURL = (s, type = 'text/plain') => `data:${type};base64,${b64(s)}`;
const exportText = (tasks, extra = {}) => JSON.stringify({ version: 1, exportedAt: '2026-12-01T00:00:00.000Z', tasks, ...extra });
const v2Text = (members) => JSON.stringify({ format: 'master-procrastinator', version: 2, app: '1.3.0', exportedAt: '2026-12-01T00:00:00.000Z', ...members });

/** Classic 1.1's own load over the world's storage: it must accept the seal, write no `hw.tasks` and ask no question. */
async function classicAccepts(w, why = '') {
  const s = await classicLoad(w);
  const writes = s.log.filter((e) => !e.failed && (e.key === 'hw.tasks' || e.key === 'hw.tasksSealBroken'));
  assert.deepEqual(writes, [], `classic wrote ${writes.map((e) => e.key)} ${why}`);
  assert.equal(s.questions.length, 0, `classic asked a question ${why}`);
}

/** §4.12 for what an import stored: no marker, no inline data, every reference a file id whose record exists with a stored type. */
function assertStoredShape(w, before = new Set()) {
  const list = readJSON(w, 'hw.tasks');
  const ids = new Set(w.records().map(([k]) => k));
  for (const t of list) {
    if (!isObj(t)) continue;
    for (const k of ['iconOmitted', 'iconDataURL', 'iconName', 'iconType']) assert.equal(k in t, false, `${t.id}: stored ${k}`);
    if (typeof t.iconId === 'string' && t.iconId) assert.ok(ids.has(t.iconId), `${t.id}: iconId ${t.iconId} has a record`);
    for (const a of t.attachments ?? []) {
      assert.equal('omitted' in a, false, `${t.id}: stored omitted`);
      assert.equal('dataURL' in a, false, `${t.id}: inline data left`);
      if (a.id) assert.ok(ids.has(a.id), `${t.id}: attachment ${a.id} has a record`);
    }
  }
  for (const [id, rec] of w.records()) {
    if (before.has(id) || !id.startsWith('f_')) continue;
    assert.ok(SAFE_TYPES.includes(rec.type), `${id}: stored type ${rec.type}`);
    assert.equal(rec.blob.type, rec.type, `${id}: the Blob carries the stored type`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe('every accepted fixture, Replace into an empty profile and Merge into v2-classic-edited (item 18)', () => {
  const ACCEPTED = [
    'v1-bug-b08-import.json', 'v1-export-0fdc3ed-edits.json', 'v1-export-4ec1bc9-newest-first.json', 'v1-export-9b0bbe2-head.json',
    'v1-export-fb25c75-initial.json', 'v1-export-markers.json', 'v1-export-unknown-fields.json', 'v1-hostile-files.json', 'v1-hostile-proto.json',
    'v2-classic11-export.json', 'v2-export-v2.json',
  ];
  for (const file of ACCEPTED) {
    for (const mode of ['replace', 'merge']) {
      test(`${file}: ${mode}`, async () => {
        const w = mode === 'replace' ? world({}) : ceWorld();
        const a = boot(w);
        await a.load();
        const recordsBefore = new Set(w.records().map(([k]) => k));
        const localCount = mode === 'merge' ? CE.local['hw.tasks'].length : 0;
        const { p, r } = await run(a, fixtureText(file), { mode });
        assert.equal(r.status, 'written', JSON.stringify(r));
        assert.equal(r.mode, mode);
        assert.equal(keysOfKind(w, 'preimport').length, 1);
        assert.equal(r.backupId, keysOfKind(w, 'preimport')[0]);
        assertStoredShape(w, recordsBefore);
        const list = readJSON(w, 'hw.tasks');
        if (mode === 'replace') assert.equal(list.length, p.preview.replace.count + p.preview.replace.keptInline);
        else assert.equal(list.length, localCount + p.preview.merge.counts.new + p.preview.merge.counts.conflicts);
        assert.equal(a.store.tasks().raw, w.read('hw.tasks'), 'the list shown equals storage');
        assert.deepEqual(r.failed, []);
        await classicAccepts(w);
      });
    }
  }
});

describe('v2-classic11-export.json over v2-classic-edited.json (§7: Merge follows updatedAt)', () => {
  const FILE = fixture('v2-classic11-export.json').tasks;
  const fileItem = (id) => FILE.find((t) => t.id === id);

  test('Merge, records seeded: the local newer item kept, the newer file item replaces, the equal one is copied, four inserted', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const local = CE.local['hw.tasks'];
    const { p, r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'merge' });
    assert.deepEqual(p.preview.merge.counts, { new: 4, updated: 1, conflicts: 1, unchanged: 0, keptNewer: 1, skippedInline: 0, filesKept: 0, filesDropped: 0 });
    assert.equal(r.status, 'written');
    const stored = readJSON(w, 'hw.tasks');
    const byId = (id) => stored.find((t) => t.id === id);
    assert.deepEqual(byId('t_ce_full_task'), local.find((t) => t.id === 't_ce_full_task'), 'pair 1: the local item is newer and stays');
    const ev = byId('t_ce_full_event');
    assert.equal(ev.title, 'Pair 2: the export is newer');
    assert.deepEqual(ev.attachments, [{ id: 'f_cefile03', name: 'tickets.txt', type: 'text/plain' }], 'its reference is kept: the record exists');
    assert.equal(stored.indexOf(ev), local.findIndex((t) => t.id === 't_ce_full_event'), 'a winner stays in its place');
    const copies = stored.filter((t) => t.importedFrom === 't_ce_title_by_10');
    assert.equal(copies.length, 1);
    assert.equal(copies[0].title, 'Pair 3: the same updatedAt, another title (imported)');
    assert.match(copies[0].id, /^t_[a-z0-9]{12}$/);
    assert.notEqual(copies[0].id, 't_ce_title_by_10');
    assert.equal(byId('t_ce_title_by_10').title, local.find((t) => t.id === 't_ce_title_by_10').title);
    for (const id of ['t_ex_event_nodate', 't_ex_icon_both', 't_ex_unknown', 't_ex_no_updated']) assert.ok(byId(id), `${id} is inserted`);
    const both = byId('t_ex_icon_both');
    assert.notEqual(both.iconId, 'f_exicon01', 'the stale iconId is replaced by the new record');
    assert.match(both.iconId, /^f_[a-z0-9]+$/);
    assert.equal(await w.record(both.iconId).blob.text().then((t) => t.length > 0), true);
    assert.equal(both.attachments.length, 1, 'the inline attachment is stored; stored.txt has no record and is dropped');
    assert.equal(both.attachments[0].name, 'inline.txt');
    assert.notEqual(both.attachments[0].id, undefined);
    assert.equal(await w.record(both.attachments[0].id).blob.text(), 'inline body\n');
    assert.equal(w.record(both.iconId).type, 'image/png');
    const sw = storeWrites(w);
    assert.ok(sw.some((e) => e.key === 'hw.tasks'));
    assertStoredShape(w, new Set(w.records().map(([k]) => k).filter((k) => CE_IDS.includes(k) || k.startsWith('b_'))));
  });

  test('Merge, the record of the winner\'s reference unseeded: the reference is dropped (item 9)', async () => {
    const w = world(CE_LOCAL, ['f_cefile01', 'f_cefile02', 'f_ceicon01']);
    const a = boot(w);
    await a.load();
    await run(a, fixtureText('v2-classic11-export.json'), { mode: 'merge' });
    const ev = readJSON(w, 'hw.tasks').find((t) => t.id === 't_ce_full_event');
    assert.deepEqual(ev.attachments, []);
  });

  test('Replace keeps every field, unknown ones included: each stored item is its file item with item 9\'s changes only', async () => {
    const w = world({});
    const a = boot(w);
    await a.load();
    const { r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'replace' });
    assert.equal(r.status, 'written');
    const stored = readJSON(w, 'hw.tasks');
    assert.deepEqual(stored.map((t) => t.id), FILE.map((t) => t.id));
    // written out per item: the references have no record here, so the bare ones go; the inline ones become records
    const expected = (id, changes) => ({ ...fileItem(id), ...changes });
    assert.deepEqual(stored[0], expected('t_ex_event_nodate', {}));
    const both = stored[1];
    const { iconDataURL, iconName, iconType, ...bothRest } = fileItem('t_ex_icon_both');
    assert.deepEqual(Object.keys(both), Object.keys(bothRest));
    assert.deepEqual({ ...both, iconId: 0, attachments: 0 }, { ...bothRest, iconId: 0, attachments: 0 });
    assert.equal(both.attachments.length, 1);
    assert.deepEqual(Object.keys(both.attachments[0]), ['id', 'name', 'type']);
    assert.deepEqual(stored[2], expected('t_ex_unknown', { attachments: [] }), 'futureItemField kept; the attachment (and its futureAtt) has no record and goes');
    assert.deepEqual(stored[3], expected('t_ex_no_updated', {}), 'no stamp is added');
    for (const id of ['t_ce_full_task', 't_ce_full_event', 't_ce_title_by_10']) {
      const want = fileItem(id);
      const got = stored.find((t) => t.id === id);
      const { attachments: wa, iconId: wi, ...wrest } = want;
      const { attachments: ga, iconId: gi, ...grest } = got;
      assert.deepEqual(grest, wrest, `${id}: every other field as in the file (importedFrom, completedAt, updatedAt, createdAt included)`);
      assert.deepEqual(ga, [], `${id}: no record, no reference`);
      assert.equal(Object.hasOwn(got, 'iconId'), wi === null, `${id}: a bare iconId without its record goes (null stays null)`);
      assert.equal(gi, wi === null ? null : undefined);
    }
  });

  test('Replace over the seeded profile keeps the references whose records exist', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    await run(a, fixtureText('v2-classic11-export.json'), { mode: 'replace' });
    const stored = readJSON(w, 'hw.tasks');
    const full = stored.find((t) => t.id === 't_ce_full_task');
    assert.equal(full.iconId, 'f_ceicon01');
    assert.deepEqual(full.attachments, [{ id: 'f_cefile01', name: 'notes.txt', type: 'text/plain' }, { id: 'f_cefile02', name: 'plan.pdf', type: 'application/pdf' }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('importing the same file twice adds nothing (§4.13), and a noop writes nothing', () => {
  const FILES = [
    'v1-bug-b08-import.json', 'v1-export-0fdc3ed-edits.json', 'v1-export-4ec1bc9-newest-first.json', 'v1-export-9b0bbe2-head.json',
    'v1-export-fb25c75-initial.json', 'v1-export-markers.json', 'v1-export-unknown-fields.json', 'v1-hostile-files.json', 'v1-hostile-proto.json',
    'v2-classic11-export.json',
  ];
  // OPEN ISSUE (brief item 10 against this test): a file item that holds a marker is stored without the file it stood for, and the same
  // file merged again compares "marker" against "no icon", which item 10 (and core-io-format) pins as different content, so the second
  // Merge makes a conflict copy and the third another. The brief's twice case names every accepted fixture; these two hold markers.
  const MARKER_FILES = new Set(['v1-export-markers.json']);
  for (const file of FILES) {
    test(`${file}: Merge into v2-classic-edited twice`, { todo: MARKER_FILES.has(file) ? 'brief item 10 pins a marker against no icon as different: see the progress file' : false }, async () => {
      const w = ceWorld();
      const a = boot(w);
      await a.load();
      const text = fixtureText(file);
      const first = await run(a, text, { mode: 'merge' });
      assert.ok(['written', 'noop'].includes(first.r.status), first.r.status);
      const second = await preview(a, text);
      assert.equal(second.status, 'ok');
      const c = second.preview.merge.counts;
      assert.deepEqual([c.new, c.updated, c.conflicts], [0, 0, 0], `${file}: ${JSON.stringify(c)}`);
      const preimports = keysOfKind(w, 'preimport').length;
      const before = snapshot(w);
      const r2 = await apply(a, second.plan, { mode: 'merge' });
      assert.equal(r2.status, 'noop');
      assert.equal(keysOfKind(w, 'preimport').length, preimports, 'a noop takes no backup');
      assert.deepEqual(snapshot(w), before, 'every key and record byte for byte');
    });
  }

  for (const markers of [true, false]) {
    test(`v2-export-v2.json${markers ? '' : ' without its marker item'} with tiles, themes and settings ticked, twice (the settings change is applied once)`, { todo: markers ? 'brief item 10 pins a marker against no icon as different: see the progress file' : false }, async () => {
    const w = world({ ...CE_LOCAL, 'hw.mp_custom_themes_v1': JSON.stringify(THEMES.local['hw.mp_custom_themes_v1']) }, CE_IDS);
    const a = boot(w);
    await a.load();
    const whole = fixture('v2-export-v2.json');
    if (!markers) whole.tasks = whole.tasks.filter((t) => t.id !== 't_ev2_marker');
    const text = JSON.stringify(whole);
    const first = await run(a, text, { mode: 'merge', tiles: true, themes: true, settings: true });
    assert.equal(first.r.status, 'written');
    const second = await preview(a, text);
    const c = second.preview.merge.counts;
    assert.deepEqual([c.new, c.updated, c.conflicts], [0, 0, 0]);
    const before = snapshot(w);
    const r2 = await apply(a, second.plan, { mode: 'merge', tiles: true, themes: true, settings: true });
    assert.equal(r2.status, 'noop', JSON.stringify(r2));
    assert.deepEqual(snapshot(w), before);
    });
  }

  for (const withFiles of [false, true]) {
    test(`dangling references: an export of the unseeded profile (includeAttachments ${withFiles}) merged into it twice is a noop both times`, async () => {
      const w = world(CE_LOCAL, []); // every stored reference is dangling
      const a = boot(w);
      await a.load();
      const exported = await finish(a.io.exportData({ includeAttachments: withFiles, now: NOW }));
      const text = await exported.blob.text();
      for (let i = 0; i < 2; i++) {
        const p = await preview(a, text);
        const c = p.preview.merge.counts;
        assert.deepEqual([c.new, c.updated, c.conflicts], [0, 0, 0], `pass ${i}: ${JSON.stringify(c)}`);
        const before = snapshot(w);
        const r = await apply(a, p.plan, { mode: 'merge', tiles: false, themes: false });
        assert.equal(r.status, 'noop', `pass ${i}`);
        assert.deepEqual(snapshot(w), before);
      }
    });
  }
});

describe('markers keep the local files (item 11)', () => {
  test('a files-off export with a newer title merged back: the item is updated and keeps its local icon and attachments, nothing is queued or put', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const exported = JSON.parse(await (await finish(a.io.exportData({ includeAttachments: false, now: NOW }))).blob.text());
    const full = exported.tasks.find((t) => t.id === 't_ce_full_task');
    assert.equal(full.iconOmitted, true);
    full.title = 'Retitled in the file';
    full.updatedAt += 1000;
    const logBefore = w.fake.log.length;
    const { p, r } = await run(a, JSON.stringify(exported), { mode: 'merge', tiles: false, themes: false });
    assert.equal(p.preview.merge.counts.updated, 1);
    assert.equal(p.preview.merge.counts.filesKept, 3, 'the icon and both attachments');
    assert.equal(p.preview.merge.counts.filesDropped, 0);
    assert.equal(r.status, 'written');
    const stored = readJSON(w, 'hw.tasks').find((t) => t.id === 't_ce_full_task');
    const local = CE.local['hw.tasks'].find((t) => t.id === 't_ce_full_task');
    assert.equal(stored.title, 'Retitled in the file');
    assert.equal(stored.iconId, local.iconId);
    assert.deepEqual(stored.attachments, local.attachments);
    assert.equal(w.read('mp.pendingDeletes'), null, 'nothing is queued');
    const f = w.fake.log.slice(logBefore).filter((e) => (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith('f_')) && (e.ops?.includes('put') || e.ops?.includes('delete')));
    assert.deepEqual(f, [], 'no f_ record is put or deleted');
    assert.equal(r.cleanups.started, 0);
  });
});

describe('themes, tiles, defaults and settings (item 12 through the apply)', () => {
  const bothSides = () => world({ ...CE_LOCAL, 'hw.mp_custom_themes_v1': JSON.stringify(THEMES.local['hw.mp_custom_themes_v1']), 'hw.mp_active_theme_v1': THEMES.local['hw.mp_active_theme_v1'] }, CE_IDS);

  test('v2-export-v2.json merged into the themes of v2-themes and the tiles of v2-classic-edited: the theme copies, the unchanged one skipped, tiles unioned', async () => {
    const w = bothSides();
    const a = boot(w);
    await a.load();
    const localThemes = THEMES.local['hw.mp_custom_themes_v1'];
    const { p, r } = await run(a, fixtureText('v2-export-v2.json'), { mode: 'merge', tiles: true, themes: true });
    assert.deepEqual(p.preview.groups.themes, { inFile: true, state: 'ok', added: 1, copies: 2, unchanged: 1, invalid: 0 });
    assert.equal(r.status, 'written', JSON.stringify(r));
    const themes = readJSON(w, 'hw.mp_custom_themes_v1');
    assert.equal(themes.length, 6);
    assert.deepEqual(themes.slice(0, 3), localThemes, 'the local themes stay as stored');
    const copy1 = themes[3];
    assert.equal(copy1.name, 'Classic only (imported)');
    assert.match(copy1.id, /^custom_\d+_[a-z0-9]{6}$/);
    assert.equal(copy1.vars['--bg'], '#0b1b2b');
    const added = themes[4];
    assert.equal(added.id, 'custom_1797200000000_new1');
    assert.deepEqual(added.vars, { '--text': '#ffffff', '--future-ok': '#123456' }, 'the url() value is gone, the valid unknown var stays');
    assert.equal(added.shadow, '0 4px 12px #00000044');
    assert.deepEqual(added.v2, { appearance: 'dark' });
    const presetCopy = themes[5];
    assert.notEqual(presetCopy.id, 'midnight');
    assert.equal(presetCopy.name, 'A custom theme with a preset id (imported)');
    assert.equal(w.read('hw.mp_active_theme_v1'), THEMES.local['hw.mp_active_theme_v1'], 'an import never writes the active theme');
    // tiles: the union
    const tiles = readJSON(w, 'mp.tiles');
    assert.deepEqual(tiles.colors, ['#6d28d9', '#10b981', '#f59e0b', '#ef4444'], 'one color is the local one in another letter case');
    assert.equal(tiles.icons.length, 3);
    assert.equal(tiles.icons[0], 'f_ceicon01');
    const stored = readJSON(w, 'hw.tasks');
    const iconTask = stored.find((t) => t.id === 't_ev2_icon');
    assert.equal(tiles.icons[1], iconTask.iconId, 'the tile icon equal to a task icon is that task\'s record: one record');
    assert.notEqual(tiles.icons[2], tiles.icons[1]);
    const settings = readJSON(w, 'mp.settings');
    assert.equal(settings.defaultColor, '#10b981');
    assert.match(settings.defaultIconId, /^f_[a-z0-9]+$/);
    assert.notEqual(settings.defaultIconId, 'f_ceicon01');
    assert.equal(w.record(settings.defaultIconId).type, 'image/gif');
    assert.equal(settings.view, 'calendar', 'the settings box is off: nothing but the defaults changes');
    assert.equal(settings.sort, 'dueAsc');
    // the order of the writes (§4.4): the list, then themes, mp.tiles, mp.settings; and every new icon id protected before it is referenced
    const log = storeWrites(w);
    const lastIndex = (key) => log.map((e) => e.key).lastIndexOf(key);
    assert.ok(lastIndex('hw.tasks') < lastIndex('hw.mp_custom_themes_v1'));
    assert.ok(lastIndex('hw.mp_custom_themes_v1') < lastIndex('mp.tiles'));
    assert.ok(lastIndex('mp.tiles') < lastIndex('mp.settings'));
    const protectedAt = (id) => log.findIndex((e) => e.key === 'mp.protectedFiles' && JSON.parse(e.value).includes(id));
    for (const id of [tiles.icons[2], settings.defaultIconId]) {
      assert.ok(protectedAt(id) >= 0, `${id} is protected`);
      assert.ok(protectedAt(id) < log.findIndex((e) => e.key === (id === settings.defaultIconId ? 'mp.settings' : 'mp.tiles') && e.value.includes(id)), `${id} is protected before it is referenced`);
    }
    assertStoredShape(w, new Set(w.records().map(([k]) => k).filter((k) => CE_IDS.includes(k) || k.startsWith('b_'))));
    await classicAccepts(w);
  });

  test('settings box: view and sort taken, the count clamped to the local max, the max above it ignored, invalid and unknown fields not taken', async () => {
    const w = bothSides();
    const a = boot(w);
    await a.load();
    const p = await preview(a, fixtureText('v2-export-v2.json'));
    const g = p.preview.groups.settings;
    assert.deepEqual(g.changes, [{ field: 'view', value: 'list' }, { field: 'particles.count', value: 9000 }, { field: 'sort', value: 'title' }]);
    assert.deepEqual(g.ignored, ['particles.max']);
    assert.deepEqual(g.invalid, ['toolbarSearch']);
    const r = await apply(a, p.plan, { mode: 'merge', tiles: false, themes: false, settings: true });
    assert.equal(r.status, 'written');
    const settings = readJSON(w, 'mp.settings');
    assert.equal(settings.view, 'list');
    assert.equal(settings.sort, 'title');
    assert.deepEqual(settings.particles, { on: true, count: 9000, max: 9000 });
    assert.equal(settings.toolbarSearch, true, 'the invalid value is not taken');
    assert.equal('futureSetting' in settings, false, 'an unknown field is never imported');
    assert.equal(settings.defaultColor, '#6d28d9', 'the tiles box is off: the defaults are untouched');
    assert.equal(r.groups.settings.status, 'written');
    assert.equal(r.groups.tiles.status, 'off');
  });

  for (const [rawMax, fileMax, expectMax, taken] of [['2000', 8000, 2000, false], ['50000', 30000, 30000, true]]) {
    test(`the user's max with no mp.settings: hw.particlesMax ${rawMax} and a file max of ${fileMax} (${taken ? 'taken' : 'ignored'})`, async () => {
      const w = world({ ...sealedLocal([item('t_a')]), 'hw.particlesMax': rawMax });
      const a = boot(w);
      await a.load();
      const text = v2Text({ tasks: [], settings: { particles: { max: fileMax, count: 40000 } } });
      const p = await preview(a, text);
      assert.deepEqual(p.preview.groups.settings.ignored, taken ? [] : ['particles.max']);
      const r = await apply(a, p.plan, { mode: 'merge', tiles: false, themes: false, settings: true });
      assert.equal(r.status, 'written');
      const settings = readJSON(w, 'mp.settings');
      assert.equal(settings.particles.max, taken ? fileMax : undefined);
      assert.equal(settings.particles.count, Math.min(40000, expectMax), 'the count is clamped to the max that results');
    });
  }
});

describe('what changes nothing, and what is refused', () => {
  for (const seeded of [true, false]) {
    test(`includeTitles: true and a reminders block change nothing (${seeded ? 'seeded' : 'unseeded'}): a noop, every key byte for byte, no mp.reminders, no backup`, async () => {
      const w = seeded ? ceWorld() : world(CE_LOCAL, []);
      const a = boot(w);
      await a.load();
      const exported = JSON.parse(await (await finish(a.io.exportData({ includeAttachments: seeded, now: NOW }))).blob.text());
      exported.settings.includeTitles = true;
      exported.reminders = { enabled: true, includeTitles: true };
      const before = snapshot(w);
      const p = await preview(a, JSON.stringify(exported));
      assert.equal(p.status, 'ok');
      assert.deepEqual(p.preview.groups.settings.changes, []);
      assert.deepEqual(p.preview.groups.settings.invalid, []);
      const r = await apply(a, p.plan, { mode: 'merge', tiles: true, themes: true, settings: true });
      assert.equal(r.status, 'noop', JSON.stringify(r));
      assert.deepEqual(snapshot(w), before);
      assert.equal(w.read('mp.reminders'), null);
      assert.equal(keysOfKind(w, 'preimport').length, 0);
    });
  }

  test('an mp-backup file (holding mp.reminders, mp.classic and hw.schema 9), an mp-theme file and a raw export are refused and change nothing', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const before = snapshot(w);
    const texts = {
      'mp-backup': JSON.stringify({ format: 'mp-backup', version: 1, keys: { 'mp.reminders': '{"on":true}', 'mp.classic': '1', 'hw.schema': '9', 'hw.tasks': '[]' } }),
      'mp-theme': JSON.stringify({ type: 'mp-theme', version: 1, theme: { id: 'x' } }),
      'raw-export': JSON.stringify({ rawExport: 1, exportedAt: 'x', keys: { 'hw.tasks': '[1' } }),
      'not-json': '{oops',
      'newer-version': JSON.stringify({ format: 'master-procrastinator', version: 3, tasks: [] }),
      'unknown-format': '[]',
    };
    for (const [reason, text] of Object.entries(texts)) {
      assert.deepEqual(await preview(a, text), { status: 'refused', reason }, reason);
    }
    assert.deepEqual(snapshot(w), before);
    assert.deepEqual(await preview(a, exportText([{ id: 't_x', iconDataURL: 'no-comma' }, 5, { id: 't_y', attachments: [{ dataURL: 'data:text/plain;base64,@@' }] }])), { status: 'refused', reason: 'unreadable-file', at: [0, 2] });
    await assert.rejects(() => a.io.previewImport(5), (e) => e instanceof TypeError && /^previewImport: /.test(e.message));
  });

  test('a file storage that is unavailable: the preview is refused "files" (every import needs the preimport backup)', async () => {
    const w = ceWorld();
    w.fake.onOpen = () => ({ kind: 'never' });
    const a = boot(w, 'A', { tabOptions: { openTimeoutMs: 5000 } });
    await a.load(6000);
    const p = await preview(a, fixtureText('v2-classic11-export.json'));
    assert.equal(p.status, 'refused');
    assert.equal(p.reason, 'files');
  });

  test('phases: not-loaded and closed are refused at the preview', async () => {
    const w = ceWorld();
    const a = boot(w);
    assert.deepEqual(await preview(a, exportText([])), { status: 'refused', reason: 'not-loaded' });
    await a.load();
    await a.store.close();
    assert.deepEqual(await preview(a, exportText([])), { status: 'refused', reason: 'closed' });
  });

  test('"Include attachments" off, imported by v2: no marker stored, no reference kept (Replace and Merge into an empty profile)', async () => {
    for (const mode of ['replace', 'merge']) {
      const src = ceWorld();
      const a = boot(src);
      await a.load();
      const text = await (await finish(a.io.exportData({ includeAttachments: false, now: NOW }))).blob.text();
      const w = world({});
      const b = boot(w, 'B');
      await b.load();
      const { r } = await run(b, text, { mode });
      assert.equal(r.status, 'written', mode);
      const stored = readJSON(w, 'hw.tasks');
      assert.equal(stored.length, 8);
      const raw = w.read('hw.tasks');
      assert.equal(/iconOmitted|"omitted"/.test(raw), false, mode);
      for (const t of stored) {
        assert.equal(t.iconId ?? null, null, `${t.id}: no icon reference`);
        assert.deepEqual(t.attachments, [], `${t.id}: no attachment reference`);
      }
      assert.deepEqual(fKeys(w), [], 'no record was put');
      await classicAccepts(w);
    }
  });

  test('an exported backup imports with its files: the records\' bytes equal (Replace into a second profile)', async () => {
    const shared = fixture('v1-classic-shared-files.json');
    const w1 = world(asStored(shared.local), shared.files.map((f) => f.id));
    const a = boot(w1);
    await a.load();
    const id = keysOfKind(w1, 'pre2')[0];
    const exported = await finish(a.io.exportBackup(id));
    const text = await exported.blob.text();
    const originals = (await Promise.all(shared.files.map((f) => w1.record(f.id).blob.text()))).sort();
    const w2 = world({});
    const b = boot(w2, 'B');
    await b.load();
    const { r } = await run(b, text, { mode: 'replace' });
    assert.equal(r.status, 'written');
    const copies = (await Promise.all(fKeys(w2).map((k) => w2.record(k).blob.text()))).sort();
    assert.deepEqual(copies, originals, 'three records, one per distinct file (the shared icon is one record)');
    const stored = readJSON(w2, 'hw.tasks');
    assert.equal(stored[0].iconId, stored[1].iconId, 'the shared icon stays shared');
    assertStoredShape(w2, new Set());
  });
});
