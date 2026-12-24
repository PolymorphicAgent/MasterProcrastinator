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
// v1.4.1 (item 1's core rows): a task's `dueTime` and `reminders` through the apply, Merge and Replace, from a v2 file and a v1-format file, the
// stored invalid values byte for byte. Mutations (scratch copy of src/core/io.js): a written item's `reminders` cleaned (sorted, de-duplicated)
// like `itemView` does; `reminders` left out of `exportItems`' copy (the unseeded export-and-merge rows).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicCommit, classicLoad, finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';
import { ALIGN_BUDGET_CELLS, TASKS_SIZE_LIMIT, WORK, createIO, resetWork } from '../../src/core/io.js';
import { createFirstLoad } from '../../src/core/migrate.js';
import { isObj, parseJSON } from '../../src/core/schema.js';

const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const DAY = 24 * 3600 * 1000;
const APP = '1.3.0';
const BUILD = 'build-io';
const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures');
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
    assert.deepEqual(p.preview.merge.counts, { new: 4, updated: 1, conflicts: 1, unchanged: 0, keptNewer: 1, skippedInline: 0, skippedUnprintable: 0, filesKept: 0, filesDropped: 0 });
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
  // A marker carries no file: item 9 drops it, so the first import stores no file for it, and the second pass compares it with nothing in
  // its place (item 10: a marker that matches nothing in its place stands for nothing). v1-export-markers.json and v2-export-v2.json hold markers.
  for (const file of FILES) {
    test(`${file}: Merge into v2-classic-edited twice`, async () => {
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
    test(`v2-export-v2.json${markers ? '' : ' without its marker item'} with tiles, themes and settings ticked, twice (the settings change is applied once)`, async () => {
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

describe('a task\'s dueTime and reminders through the apply (v1.4.1, item 1)', () => {
  const TASKS = [
    { id: 't_td1', title: 'Timed', due: '2026-12-24', dueTime: '09:30', reminders: [60, 1440], completed: false, updatedAt: NOW + 10 },
    { id: 't_td2', title: 'Odd list', due: '2026-12-24', dueTime: '9:30', reminders: [1440, 60, 60], completed: false, updatedAt: NOW + 10 },
    { id: 't_td3', title: 'At the time', due: '2026-12-24', dueTime: '09:00', reminders: [0], completed: false, updatedAt: NOW + 10 },
    { id: 't_td4', title: 'Undated, time kept', due: '', dueTime: '09:30', reminders: [60], completed: false, updatedAt: NOW + 10 },
  ];
  const FILES = { 'a v1-format file': exportText(TASKS), 'a v2 file': v2Text({ tasks: TASKS }) };
  const hold = (list) => list.map((t) => JSON.stringify({ dueTime: t.dueTime, reminders: t.reminders }));
  const LOCAL = [{ id: 't_loc', title: 'Local', completed: false, updatedAt: NOW - 1000, dueTime: '07:00', reminders: [5] }];

  for (const [name, text] of Object.entries(FILES)) {
    test(`${name}, Replace into an empty profile: both fields as the file holds them, and classic accepts the list`, async () => {
      const w = world({});
      const a = boot(w);
      await a.load();
      const { r } = await run(a, text, { mode: 'replace' });
      assert.equal(r.status, 'written', JSON.stringify(r));
      const list = readJSON(w, 'hw.tasks');
      assert.deepEqual(hold(list), hold(TASKS));
      assert.equal(JSON.stringify(list[1].reminders), '[1440,60,60]', 'the invalid list is not cleaned');
      assert.equal(list[1].dueTime, '9:30');
      await classicAccepts(w);
    });

    test(`${name}, Merge into a profile with a local timed task: the new tasks hold both fields, the local one is untouched`, async () => {
      const w = world({ ...sealedLocal(JSON.stringify(LOCAL)), noFirstVisit: 'true', 'hw.schema': '2' });
      const a = boot(w);
      await a.load();
      const { r } = await run(a, text, { mode: 'merge' });
      assert.equal(r.status, 'written', JSON.stringify(r));
      const list = readJSON(w, 'hw.tasks');
      assert.equal(list.length, 5);
      assert.deepEqual(list.find((t) => t.id === 't_loc'), LOCAL[0]);
      assert.deepEqual(hold(TASKS.map((t) => list.find((x) => x.id === t.id))), hold(TASKS));
      assert.equal(JSON.stringify(list.find((x) => x.id === 't_td2').reminders), '[1440,60,60]');
      await classicAccepts(w);
    });
  }

  test('Merge replaces a local item with an imported newer one, with the imported dueTime and reminders (cleared ones included)', async () => {
    const local = [{ id: 't_td1', title: 'Old', due: '2026-12-24', completed: false, updatedAt: NOW - 1000, dueTime: '07:00', reminders: [5] }];
    const w = world({ ...sealedLocal(JSON.stringify(local)), noFirstVisit: 'true', 'hw.schema': '2' });
    const a = boot(w);
    await a.load();
    const file = [{ ...TASKS[0], dueTime: '', reminders: [] }];
    const { r } = await run(a, v2Text({ tasks: file }), { mode: 'merge' });
    assert.equal(r.status, 'written', JSON.stringify(r));
    const it = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual([it.title, it.dueTime, it.reminders], ['Timed', '', []]);
  });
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

  // (fix loop 1, FX5-2) The marker is paired with the local entry by the alignment of item 10, never by the raw index: a dangling local
  // entry (its record is gone) before it must not shift the places. Mutation: `keptMarkers` pairing marker place i with local place i.
  test('a dangling local attachment before a marker does not shift it: the marker keeps the local file it names and its record is not queued', async () => {
    const X = item('t_x', {
      title: 'old', updatedAt: 1000,
      attachments: [{ id: 'f_gone0001', name: 'A.txt', type: 'text/plain' }, { id: 'f_bfile001', name: 'B.txt', type: 'text/plain' }],
    });
    const w = world(sealedLocal([X]), ['f_bfile001']);
    const a = boot(w);
    await a.load();
    // what a files-on export writes while B's bytes can't be read: A (missing) left out, B a marker
    const F = { ...item('t_x', { title: 'new', updatedAt: 2000 }), attachments: [{ name: 'B.txt', type: 'text/plain', omitted: true }] };
    const { p, r } = await run(a, exportText([F]), { mode: 'merge' });
    assert.equal(p.preview.merge.counts.updated, 1);
    assert.equal(p.preview.merge.counts.filesKept, 1);
    assert.equal(p.preview.merge.counts.filesDropped, 0);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.deepEqual(readJSON(w, 'hw.tasks')[0].attachments, [{ id: 'f_bfile001', name: 'B.txt', type: 'text/plain' }]);
    const queued = (w.read('mp.pendingDeletes') === null ? [] : readJSON(w, 'mp.pendingDeletes')).map((e) => e.id);
    assert.deepEqual(queued, ['f_gone0001'], 'only the dangling reference the item no longer holds is queued, never the kept file');
  });

  test('a marker that names the dangling entry takes that reference (its record need not exist), and the local file no marker names is replaced', async () => {
    const X = item('t_x', {
      title: 'old', updatedAt: 1000,
      attachments: [{ id: 'f_gone0001', name: 'A.txt', type: 'text/plain' }, { id: 'f_bfile001', name: 'B.txt', type: 'text/plain' }],
    });
    const w = world(sealedLocal([X]), ['f_bfile001']);
    const a = boot(w);
    await a.load();
    const F = { ...item('t_x', { title: 'new', updatedAt: 2000 }), attachments: [{ name: 'A.txt', type: 'text/plain', omitted: true }] };
    const { p, r } = await run(a, exportText([F]), { mode: 'merge' });
    assert.equal(p.preview.merge.counts.filesKept, 1);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.deepEqual(readJSON(w, 'hw.tasks')[0].attachments, [{ id: 'f_gone0001', name: 'A.txt', type: 'text/plain' }]);
  });

  // (fix loop 2, FX5-15) The fallback alignment (the lists differ, as they do for a newer file item) scores marker pairs only: a marker paired
  // with a local entry whose record is present weighs 2, with a missing one 1. Mutation: the old count of every pair, file pairs and missing
  // entries alike (the marker takes the earliest local entry of its name, here the dangling one, and the present file is unlinked).
  test('a marker prefers the present local file over a dangling entry of the same name and type, in a newer item that also adds a file', async () => {
    const X = item('t_x', {
      title: 'old', updatedAt: 1000,
      attachments: [{ id: 'f_gone0001', name: 'B.txt', type: 'text/plain' }, { id: 'f_bfile001', name: 'B.txt', type: 'text/plain' }],
    });
    const w = world(sealedLocal([X]), ['f_bfile001']);
    const a = boot(w);
    await a.load();
    const F = {
      ...item('t_x', { title: 'new', updatedAt: 2000 }),
      attachments: [{ name: 'q.txt', type: 'text/plain', dataURL: textURL('q') }, { name: 'B.txt', type: 'text/plain', omitted: true }],
    };
    const { p, r } = await run(a, exportText([F]), { mode: 'merge' });
    assert.equal(p.preview.merge.counts.updated, 1);
    assert.equal(p.preview.merge.counts.filesKept, 1);
    assert.equal(p.preview.merge.counts.filesDropped, 0);
    assert.equal(r.status, 'written', JSON.stringify(r));
    const atts = readJSON(w, 'hw.tasks')[0].attachments;
    assert.deepEqual(atts.map((x) => x.name), ['q.txt', 'B.txt']);
    assert.equal(atts[1].id, 'f_bfile001', 'the present file is kept');
    const queued = (w.read('mp.pendingDeletes') === null ? [] : readJSON(w, 'mp.pendingDeletes')).map((e) => e.id);
    assert.deepEqual(queued, ['f_gone0001'], 'only the dangling reference is queued');
  });

  // (fix loop 2, FX5-15) A crossing: the file lists [marker B, file A] and the local item [A, B]. The marker keeps B (it is not given up for a
  // file pair that crosses it); the file's A (the same bytes as the local A, which the crossing leaves unpaired) is stored again and the local A, which nothing names, is queued. Mutation: the old maximum of all pairs.
  test('a marker keeps its local file when a file entry of the same list crosses it', async () => {
    const X = item('t_x', {
      title: 'old', updatedAt: 1000,
      attachments: [{ id: 'f_afile001', name: 'A.txt', type: 'text/plain' }, { id: 'f_bfile001', name: 'B.txt', type: 'text/plain' }],
    });
    const rec = (id, name, text) => ({ id, blob: new Blob([text], { type: 'text/plain' }), name, type: 'text/plain' });
    const w = storeWorld({ initial: sealedLocal([X]), backups: [rec('f_afile001', 'A.txt', 'A'), rec('f_bfile001', 'B.txt', 'B')] });
    const a = boot(w);
    await a.load();
    // the file's A has the local A's name, type and bytes: a file pair that crosses the marker's
    const F = {
      ...item('t_x', { title: 'new', updatedAt: 2000 }),
      attachments: [{ name: 'B.txt', type: 'text/plain', omitted: true }, { name: 'A.txt', type: 'text/plain', dataURL: textURL('A') }],
    };
    const { p, r } = await run(a, exportText([F]), { mode: 'merge' });
    assert.equal(p.preview.merge.counts.updated, 1);
    assert.equal(p.preview.merge.counts.filesKept, 1);
    assert.equal(p.preview.merge.counts.filesDropped, 0);
    assert.equal(r.status, 'written', JSON.stringify(r));
    const atts = readJSON(w, 'hw.tasks')[0].attachments;
    assert.deepEqual(atts.map((x) => x.name), ['B.txt', 'A.txt']);
    assert.equal(atts[0].id, 'f_bfile001', 'the marker keeps B');
    const queued = (w.read('mp.pendingDeletes') === null ? [] : readJSON(w, 'mp.pendingDeletes')).map((e) => e.id);
    assert.deepEqual(queued, ['f_afile001'], 'only the replaced A is queued');
  });

  // (fix loop 2, FX5-19) The fallback alignment is lexicographic: one marker paired with a present local entry outweighs any number of
  // markers paired with dangling ones. Local [A (no record), B (no record), A (record)], the newer file item [file q, marker A, marker B]:
  // the A marker keeps the present A (the B marker crosses it and is given up; the dangling A and B pairs would tie with it at weights 1 and 2),
  // so the present file is not unlinked.
  // Mutation: weights present 2 and missing 1 (the recheck's tie: the dangling A and B win and the present file is queued).
  test('two dangling marker pairs never outweigh one present pair: the marker keeps the present local file and it is not queued', async () => {
    const X = item('t_x', {
      title: 'old', updatedAt: 1000,
      attachments: [
        { id: 'f_gonea001', name: 'A.txt', type: 'text/plain' },
        { id: 'f_goneb001', name: 'B.txt', type: 'text/plain' },
        { id: 'f_afile001', name: 'A.txt', type: 'text/plain' },
      ],
    });
    const w = world(sealedLocal([X]), ['f_afile001']);
    const a = boot(w);
    await a.load();
    const F = {
      ...item('t_x', { title: 'new', updatedAt: 2000 }),
      attachments: [
        { name: 'q.txt', type: 'text/plain', dataURL: textURL('q') },
        { name: 'A.txt', type: 'text/plain', omitted: true },
        { name: 'B.txt', type: 'text/plain', omitted: true },
      ],
    };
    const { p, r } = await run(a, exportText([F]), { mode: 'merge' });
    assert.equal(p.preview.merge.counts.updated, 1);
    assert.equal(p.preview.merge.counts.filesKept, 1);
    assert.equal(p.preview.merge.counts.filesDropped, 1);
    assert.equal(r.status, 'written', JSON.stringify(r));
    const atts = readJSON(w, 'hw.tasks')[0].attachments;
    assert.deepEqual(atts.map((x) => x.name), ['q.txt', 'A.txt']);
    assert.equal(atts[1].id, 'f_afile001', 'the A marker keeps the present file');
    const queued = (w.read('mp.pendingDeletes') === null ? [] : readJSON(w, 'mp.pendingDeletes')).map((e) => e.id);
    assert.deepEqual(queued, ['f_gonea001', 'f_goneb001'], 'only the two dangling references are queued (B crosses A), never the present file');
  });

  // (fix loop 2, FX5-19) File pairs weigh 0 and are never made. The file list [marker B, file A1, file A2, file q] against the local [A1, A2, B (no
  // record)]: the two file pairs would cross the marker's pair with the dangling B; if they weighed 1 each they would win (2 against 1) and the
  // marker would be given up (filesDropped 1). Mutation: file pairs weigh 1.
  test('file pairs weigh nothing: a marker keeps its dangling reference when two file entries of the list cross it', async () => {
    const X = item('t_x', {
      title: 'old', updatedAt: 1000,
      attachments: [
        { id: 'f_a1file001', name: 'A1.txt', type: 'text/plain' },
        { id: 'f_a2file001', name: 'A2.txt', type: 'text/plain' },
        { id: 'f_gonebb001', name: 'B.txt', type: 'text/plain' },
      ],
    });
    const rec = (id, name, text) => ({ id, blob: new Blob([text], { type: 'text/plain' }), name, type: 'text/plain' });
    const w = storeWorld({ initial: sealedLocal([X]), backups: [rec('f_a1file001', 'A1.txt', 'A1'), rec('f_a2file001', 'A2.txt', 'A2')] });
    const a = boot(w);
    await a.load();
    const F = {
      ...item('t_x', { title: 'new', updatedAt: 2000 }),
      attachments: [
        { name: 'B.txt', type: 'text/plain', omitted: true },
        { name: 'A1.txt', type: 'text/plain', dataURL: textURL('A1') },
        { name: 'A2.txt', type: 'text/plain', dataURL: textURL('A2') },
        { name: 'q.txt', type: 'text/plain', dataURL: textURL('q') }, // a file with no partner: the lists are not the same content
      ],
    };
    const { p, r } = await run(a, exportText([F]), { mode: 'merge' });
    assert.equal(p.preview.merge.counts.updated, 1);
    assert.equal(p.preview.merge.counts.filesKept, 1);
    assert.equal(p.preview.merge.counts.filesDropped, 0);
    assert.equal(r.status, 'written', JSON.stringify(r));
    const atts = readJSON(w, 'hw.tasks')[0].attachments;
    assert.equal(atts[0].id, 'f_gonebb001', 'the marker keeps the reference it names');
    const queued = (w.read('mp.pendingDeletes') === null ? [] : readJSON(w, 'mp.pendingDeletes')).map((e) => e.id);
    assert.deepEqual(queued, ['f_a1file001', 'f_a2file001'], 'the replaced A files are queued, the kept reference is not');
  });

  // (fix loop 2, FX5-16) One local item with 990 attachments (dangling references: no record to read) and a file of 40 items with 990 markers
  // each: every item has the local item's plain part, so each is compared with it. One cell budget serves the whole preview and again the whole
  // apply (`ALIGN_BUDGET_CELLS`: four tables of this size), so each finishes in a bounded time (the old cost was about 200 ms a comparison) and
  // the result is the documented one: four compare equal (unchanged), the other 36 count as different content (new items, never merged away).
  // Mutation: the budget not spent (`spendCells` always true): 40 tables each, not 4. The work is counted (`WORK`), not timed.
  test('a local item with 990 attachments against 40 file items with 990 markers each: preview and apply are bounded and give the documented counts', async () => {
    const N = 990;
    const X = item('t_big', { title: 'Big', updatedAt: 100 });
    X.attachments = Array.from({ length: N }, (_, i) => ({ id: `f_gone${String(i).padStart(5, '0')}`, name: `s${i}.png`, type: 'image/png' }));
    const w = world(sealedLocal([X]));
    const a = boot(w);
    await a.load();
    const markers = Array.from({ length: N }, (_, i) => ({ name: `other${i}.png`, type: 'image/png', omitted: true }));
    const { id: _id, updatedAt: _u, attachments: _a, ...samePlain } = X;
    const items = Array.from({ length: 40 }, () => ({ ...samePlain, attachments: markers }));
    resetWork();
    const p = await preview(a, exportText(items));
    // The work is counted, not timed (fix loop 1, FX0-2): the preview is one decision, so one budget, four tables of 991 x 991 cells.
    assert.equal(WORK.alignTables, 4, 'the budget buys four tables: the 36 other comparisons are refused, not computed');
    assert.ok(WORK.alignCells <= ALIGN_BUDGET_CELLS, `the preview computed ${WORK.alignCells} cells, over one budget of ${ALIGN_BUDGET_CELLS}`);
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.deepEqual([p.preview.merge.counts.unchanged, p.preview.merge.counts.new], [4, 36]);
    resetWork();
    const r = await apply(a, p.plan, { mode: 'merge' }, 600);
    // The apply decides twice (the outcome for its counts, then inside the lock on the fresh list), each with a fresh budget of its own.
    assert.equal(WORK.alignTables, 8, 'two decisions, four tables each');
    assert.ok(WORK.alignCells <= 2 * ALIGN_BUDGET_CELLS, `the apply computed ${WORK.alignCells} cells, over two budgets`);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.tasks.counts.unchanged, 4);
    assert.equal(r.tasks.counts.new, 36);
    assert.equal(readJSON(w, 'hw.tasks').length, 37);
  });

  // (fix loop 1, FX5-4) A marker names a file by its label (classic keeps `image/svg+xml`, v2's import stores the sniffed
  // `application/octet-stream`), so one profile's marker must match the same file in the other, in both directions. Mutation: the literal
  // type compare in `markerMatches` (no stored-type comparison under the record's bytes).
  for (const [localType, markerType, what] of [
    ['application/octet-stream', 'image/svg+xml', 'a classic-labelled marker over a v2-stored entry'],
    ['image/svg+xml', 'application/octet-stream', 'a v2-stored marker over a classic-labelled entry'],
  ]) {
    test(`${what}: a newer file item keeps the local file, and an equal-stamp Merge makes no copy`, async () => {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
      const rec = { id: 'f_svg000001', blob: new Blob([svg], { type: localType }), name: 'logo.svg', type: localType };
      const X = item('t_x', { title: 'old', updatedAt: 10, attachments: [{ id: 'f_svg000001', name: 'logo.svg', type: localType }] });
      const w = storeWorld({ initial: sealedLocal([X]), backups: [rec] });
      const a = boot(w);
      await a.load();
      const marked = { ...item('t_x', { title: 'new', updatedAt: 20 }), attachments: [{ name: 'logo.svg', type: markerType, omitted: true }] };
      const { p, r } = await run(a, exportText([marked]), { mode: 'merge' });
      assert.equal(p.preview.merge.counts.updated, 1);
      assert.equal(p.preview.merge.counts.filesKept, 1);
      assert.equal(p.preview.merge.counts.filesDropped, 0);
      assert.equal(r.status, 'written', JSON.stringify(r));
      assert.deepEqual(readJSON(w, 'hw.tasks')[0].attachments, [{ id: 'f_svg000001', name: 'logo.svg', type: localType }]);
      assert.equal(w.read('mp.pendingDeletes'), null, 'the file is not queued');
      // the same file again with an equal stamp (no usable newer side): the content is the same, so no conflict copy
      const same = { ...marked, updatedAt: 20, title: 'new' };
      const again = await preview(a, exportText([same]));
      assert.deepEqual([again.preview.merge.counts.new, again.preview.merge.counts.updated, again.preview.merge.counts.conflicts], [0, 0, 0], JSON.stringify(again.preview.merge.counts));
    });
  }

  // (fix loop 1, FX5-2) Two markers of one name before a file of that name: the first import stores [the file], and the second and third
  // Merge find the same content (the old walk looked one entry ahead and made a conflict copy). Mutation: the greedy walk of 635634a.
  test('a file with two markers of one name before a file of that name merged three times adds one item, and nothing after the first', async () => {
    const w = world(sealedLocal([item('t_other')]), []);
    const a = boot(w);
    await a.load();
    const text = exportText([{
      ...item('t_x', { title: 'shots' }),
      attachments: [
        { name: 'image.png', type: 'image/png', omitted: true },
        { name: 'image.png', type: 'image/png', omitted: true },
        { name: 'image.png', type: 'image/png', dataURL: PNG },
      ],
    }]);
    const first = await run(a, text, { mode: 'merge' });
    assert.equal(first.r.status, 'written', JSON.stringify(first.r));
    assert.equal(first.p.preview.merge.counts.new, 1);
    for (const n of [2, 3]) {
      const second = await preview(a, text);
      const c = second.preview.merge.counts;
      assert.deepEqual([c.new, c.updated, c.conflicts], [0, 0, 0], `merge ${n}: ${JSON.stringify(c)}`);
      const r = await apply(a, second.plan, { mode: 'merge' });
      assert.equal(r.status, 'noop', `merge ${n}: ${JSON.stringify(r)}`);
      assert.equal(readJSON(w, 'hw.tasks').length, 2);
    }
  });
});

describe('themes, tiles, defaults and settings (item 12 through the apply)', () => {
  const bothSides = () => world({ ...CE_LOCAL, 'hw.mp_custom_themes_v1': JSON.stringify(THEMES.local['hw.mp_custom_themes_v1']), 'hw.mp_active_theme_v1': THEMES.local['hw.mp_active_theme_v1'] }, CE_IDS);

  // (v1.6.0, B39) classic reads `theme.vars['--bg']` of every stored theme at each load, so an import stores no theme without `vars`.
  test('a theme that has no vars is stored with an empty vars (B39); the same file again is unchanged', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const text = v2Text({ tasks: [], themes: [{ id: 'custom_novars', name: 'No colors' }] });
    const first = await run(a, text, { mode: 'merge', themes: true });
    assert.equal(first.r.status, 'written', JSON.stringify(first.r));
    assert.deepEqual(readJSON(w, 'hw.mp_custom_themes_v1'), [{ id: 'custom_novars', name: 'No colors', isPreset: false, vars: {} }]);
    const stored = w.read('hw.mp_custom_themes_v1');
    const second = await run(a, text, { mode: 'merge', themes: true });
    assert.deepEqual(second.p.preview.groups.themes, { inFile: true, state: 'ok', added: 0, copies: 0, unchanged: 1, invalid: 0 });
    assert.equal(w.read('hw.mp_custom_themes_v1'), stored);
  });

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
      // Changes on purpose in v1.3.8 (D4-2): the particle leaves are compared with what the page shows. With classic's max 2000 the page
      // shows count 2000 already (the seeded default 5000, clamped), so the file's count (40,000, clamped to 2,000) is no change at all.
      if (!taken) {
        assert.equal(r.status, 'noop');
        assert.equal(readJSON(w, 'mp.settings'), null);
        return;
      }
      assert.equal(r.status, 'written');
      const settings = readJSON(w, 'mp.settings');
      assert.equal(settings.particles.max, fileMax);
      assert.equal(settings.particles.count, Math.min(40000, expectMax), 'the count is clamped to the max that results');
    });
  }
});

// (fix loop 1, FX5-6) Item 18 step 3: the apply's read of classic's four keys that throws fails `unavailable` with nothing written (the
// preview's read counts a throw as absent). Mutation: `strict` removed from the apply's `classicRawsOf` call (the max falls back to 10,000
// and the file's 8,000 is imported over the user's real 2,000).
describe('classic\'s four keys in the apply (item 18 step 3)', () => {
  test('a read of hw.particlesMax that throws fails the apply unavailable and writes nothing', async () => {
    let armed = false;
    const wrap = (storage) => new Proxy(storage, {
      get(target, prop) {
        if (prop === 'getItem') {
          return (k) => {
            if (armed && k === 'hw.particlesMax') {
              armed = false; // only the apply's own read fails: the backup's later read of every key would otherwise fail the apply by itself
              throw new Error('the read fails');
            }
            return target.getItem(k);
          };
        }
        const v = target[prop];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const w = world({ ...sealedLocal([item('t_a')]), 'hw.particlesMax': '2000' });
    const a = boot(w, 'A', { tabOptions: { wrap } });
    await a.load();
    const p = await preview(a, v2Text({ tasks: [], settings: { particles: { max: 8000, count: 40000 } } }));
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.deepEqual(p.preview.groups.settings.ignored, ['particles.max'], 'the preview read the real 2,000');
    armed = true;
    const before = snapshot(w);
    const r = await apply(a, p.plan, { mode: 'merge', tiles: false, themes: false, settings: true });
    assert.equal(armed, false, 'the apply read the key');
    assert.deepEqual({ status: r.status, stage: r.stage, cause: r.cause }, { status: 'failed', stage: undefined, cause: 'unavailable' }, JSON.stringify(r));
    assert.deepEqual(snapshot(w), before, 'nothing written: every key and record as before, no backup');
    assert.equal(w.read('mp.settings'), null);
  });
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

// ---------------------------------------------------------------------------------------------------------------------------------
describe('undo (item 21 for an import\'s record)', () => {
  const bothSides = () => world({ ...CE_LOCAL, 'hw.mp_custom_themes_v1': JSON.stringify(THEMES.local['hw.mp_custom_themes_v1']) }, CE_IDS);
  const GROUP_KEYS = ['hw.mp_custom_themes_v1', 'mp.tiles', 'mp.settings'];

  test('after a Merge that wrote tasks, themes and tiles: all three revert byte for byte, the imported records are queued for 24 h, a second undo is refused', async () => {
    const w = bothSides();
    const a = boot(w);
    await a.load();
    const before = Object.fromEntries(['hw.tasks', ...GROUP_KEYS].map((k) => [k, w.read(k)]));
    const recordsBefore = new Set(fKeys(w));
    const { r } = await run(a, fixtureText('v2-export-v2.json'), { mode: 'merge', tiles: true, themes: true });
    assert.equal(r.status, 'written');
    assert.ok(r.undo);
    assert.equal(Object.isFrozen(r.undo), true);
    const imported = fKeys(w).filter((k) => !recordsBefore.has(k));
    assert.ok(imported.length >= 3);
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    for (const k of ['hw.tasks', ...GROUP_KEYS]) assert.equal(w.read(k), before[k], `${k} is as before the import`);
    assert.deepEqual(u.kept, []);
    assert.equal(u.groups.themes.status, 'written');
    assert.equal(u.groups.themes.restoredAs, 'value');
    const queued = w.queue();
    for (const id of imported) {
      const e = queued.find((x) => x.id === id);
      assert.ok(e, `${id} is queued`);
      assert.ok(e.notBefore >= NOW + DAY, `${id}: not before 24 h`);
    }
    assert.equal(a.store.tasks().raw, w.read('hw.tasks'));
    assert.deepEqual(await finish(a.io.undo(r.undo)), { status: 'refused', reason: 'done' });
    await assert.rejects(() => a.io.undo({ kind: 'import' }), (e) => e instanceof TypeError && /^undo: /.test(e.message));
    await classicAccepts(w);
  });

  test('the put-back item is stamped with the Undo\'s time, so the same Merge after the Undo does not replace it again', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const originalRaw = w.read('hw.tasks');
    const original = JSON.parse(originalRaw);
    const text = fixtureText('v2-classic11-export.json');
    const { r } = await run(a, text, { mode: 'merge' });
    assert.equal(r.tasks.counts.updated, 1);
    await w.settle(2000);
    const undoAt = Date.now();
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written');
    const after = readJSON(w, 'hw.tasks');
    assert.equal(after.length, original.length, 'the inserted items and the copy are gone');
    for (const t of after) {
      const was = original.find((o) => o.id === t.id);
      if (t.id === 't_ce_full_event') {
        assert.equal(t.updatedAt, undoAt, 'stamped with the Undo\'s now');
        assert.deepEqual({ ...t, updatedAt: 0 }, { ...was, updatedAt: 0 }, 'byte for byte the replaced item but for its stamp');
      } else {
        assert.deepEqual(t, was);
      }
    }
    const again = await preview(a, text);
    assert.equal(again.preview.merge.counts.updated, 0);
    assert.equal(again.preview.merge.counts.keptNewer, 2, 'the put-back item is newer than the file\'s: kept');
  });

  test('an absent group key: the Undo writes the empty value and says so (restoredAs "empty")', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    assert.equal(w.read('hw.mp_custom_themes_v1'), null);
    const { r } = await run(a, fixtureText('v2-export-v2.json'), { mode: 'merge', tiles: false, themes: true });
    assert.equal(r.groups.themes.status, 'written');
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written');
    assert.equal(w.read('hw.mp_custom_themes_v1'), '[]');
    assert.equal(u.groups.themes.restoredAs, 'empty');
  });

  test('changes since the import stay and are listed: an inserted item edited, a group changed', async () => {
    const w = bothSides();
    const a = boot(w);
    await a.load();
    const { r } = await run(a, fixtureText('v2-export-v2.json'), { mode: 'merge', tiles: true, themes: true });
    const edited = await finish(a.store.updateItem('t_ev2_event', { title: 'edited after the import' }));
    assert.equal(edited.status, 'written');
    const changed = await finish(a.store.mutateKey('mp.tiles', (v) => ({ ...v, colors: [...v.colors, '#abcdef'] })));
    assert.equal(changed.status, 'written');
    const tilesNow = w.read('mp.tiles');
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(stored.find((t) => t.id === 't_ev2_event').title, 'edited after the import', 'the edited item stays');
    assert.equal(stored.find((t) => t.id === 't_ev2_icon'), undefined, 'an untouched inserted item goes');
    assert.deepEqual(u.kept.filter((k) => k.id !== undefined), [{ id: 't_ev2_event', why: 'changed' }]);
    assert.deepEqual(u.kept.filter((k) => k.key === 'mp.tiles'), [{ group: 'tiles', key: 'mp.tiles', why: 'changed' }]);
    assert.equal(w.read('mp.tiles'), tilesNow, 'the group changed since is not overwritten');
    assert.equal(w.read('hw.mp_custom_themes_v1'), JSON.stringify(THEMES.local['hw.mp_custom_themes_v1']));
  });

  test('after a Replace: the list as it was before comes back whole (changes since are discarded)', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const before = w.read('hw.tasks');
    const { r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'replace' });
    assert.equal(r.status, 'written');
    await finish(a.store.updateItem('t_ex_unknown', { title: 'edited after' }));
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written');
    assert.equal(w.read('hw.tasks'), before);
    assert.equal(u.tasks.status, 'written');
    assert.equal(a.store.tasks().raw, before);
  });

  // FX5-12 (review C5-3). Mutations these cases must fail on (shown once in a scratch copy of io.js, never committed): (a) the replaced
  // item's `printable(X) !== rep.after` compare-and-swap made `if (false)`; (c) `await tx.patchTasks(() => null)` in `undoReplacedTasks`
  // (the Undo's read loop) replaced by a stub (the line in undoReplacedTasks only: the same text is in Replace and in the restore): case (d2),
  // because `store.run` already runs one read loop before the callback, so only a write that lands between that read and the Undo's own
  // (a storage write is another process's, so it can land between two synchronous reads) reaches the second loop.
  test('FX5-12 (a): a Merge that replaced an item, the item edited after it: the Undo keeps the edit and lists it { id, why: "changed" }', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const { r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'merge' });
    assert.equal(r.tasks.counts.updated, 1);
    const replacedId = 't_ce_full_event';
    const edited = await finish(a.store.updateItem(replacedId, { title: 'edited after the Merge' }));
    assert.equal(edited.status, 'written');
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.deepEqual(u.kept.filter((k) => k.id === replacedId), [{ id: replacedId, why: 'changed' }]);
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(stored.find((t) => t.id === replacedId).title, 'edited after the Merge', 'the edit stays: the item before the Merge is not put back over it');
  });

  test('FX5-12 (b): the active theme chosen after an import: the Undo never touches the key (an import writes none) and lists nothing for it', async () => {
    const w = world({ ...CE_LOCAL, 'hw.mp_active_theme_v1': 'midnight' }, CE_IDS);
    const a = boot(w);
    await a.load();
    const { r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'merge' });
    assert.equal(r.status, 'written');
    assert.equal(r.undo.activeTheme, null);
    w.origin.write('hw.mp_active_theme_v1', 'soft-light'); // another tab chooses a theme
    await settle(300);
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.equal(w.read('hw.mp_active_theme_v1'), 'soft-light', 'the key is untouched');
    assert.equal(u.groups.activeTheme, undefined);
    assert.deepEqual(u.kept.filter((k) => k.key === 'hw.mp_active_theme_v1'), []);
  });

  test('FX5-12 (d1): an old tab\'s unsealed write before the Undo of a Replace: the store\'s read loop takes its foreign backup first, then the Undo puts the list back whole', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const before = w.read('hw.tasks');
    const { r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'replace' });
    assert.equal(r.status, 'written');
    const afterReplace = w.read('hw.tasks');
    w.origin.delivery = 'hold'; // the old tab's storage event does not reach this tab: only the Undo's own read can find the write
    const oldList = readJSON(w, 'hw.tasks');
    oldList.push(item('t_from_old_tab'));
    const oldRaw = JSON.stringify(oldList);
    w.origin.write('hw.tasks', oldRaw); // no seal: classic 1.0
    assert.equal(keysOfKind(w, 'foreign').length, 0);
    const u = await finish(a.io.undo(r.undo), 1000);
    assert.equal(u.status, 'written', JSON.stringify(u));
    const foreign = keysOfKind(w, 'foreign');
    assert.equal(foreign.length, 1, 'the foreign backup of the old tab\'s state was taken by the Undo\'s read loop');
    assert.equal((await w.blobKeys(foreign[0]))['hw.tasks'], afterReplace, 'and it holds this tab\'s state before it adopted the old tab\'s write (the store\'s foreign rule)');
    assert.notEqual(oldRaw, afterReplace);
    assert.equal(w.read('hw.tasks'), before, 'then the list as it was before the Replace is back, whole');
  });

  test('FX5-12 (d2): an old tab\'s write that lands between the run\'s read and the Undo\'s own read loop: the loop finds it and takes the foreign backup before the list is replaced', async () => {
    let armed = false;
    let reads = 0;
    let land = () => {};
    const wrap = (storage) => new Proxy(storage, {
      get(target, prop) {
        if (prop === 'getItem') {
          return (k) => {
            if (armed && k === 'hw.tasks' && ++reads === 2) land();
            return target.getItem(k);
          };
        }
        const v = target[prop];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    const w = ceWorld({ delivery: 'hold' });
    const a = boot(w, 'A', { tabOptions: { wrap } });
    await a.load();
    const { r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'replace' });
    assert.equal(r.status, 'written');
    const afterReplace = w.read('hw.tasks');
    const oldList = readJSON(w, 'hw.tasks');
    oldList.push(item('t_from_old_tab'));
    land = () => { land = () => {}; w.origin.write('hw.tasks', JSON.stringify(oldList)); }; // no seal: classic 1.0
    armed = true;
    const u = await finish(a.io.undo(r.undo), 1000);
    armed = false;
    assert.ok(reads >= 2, 'the write did land inside the Undo');
    assert.equal(keysOfKind(w, 'foreign').length, 1, 'the Undo\'s read loop took the foreign backup of the state before it adopted the old tab\'s write');
    assert.equal((await w.blobKeys(keysOfKind(w, 'foreign')[0]))['hw.tasks'], afterReplace);
    assert.equal(u.status, 'written', JSON.stringify(u));
  });

  test('a record that wrote nothing is not spent: a refused undo (a store closed meanwhile) can be tried again', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const { r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'merge' });
    const b = boot(w, 'B');
    await b.load();
    const other = createIO({ store: b.store, local: b.local, app: APP, build: BUILD });
    await assert.rejects(() => other.undo(r.undo), (e) => e instanceof TypeError, 'another createIO\'s record is refused');
    await a.store.close();
    const closed = await finish(a.io.undo(r.undo));
    assert.equal(closed.status, 'refused');
    assert.equal(closed.reason, 'closed');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('inline data is never lost: Merge skips and keeps it, Replace keeps it (item 11 through the apply)', () => {
  const LEG = fixture('v1-classic-legacy-inline.json');
  const legWorld = () => world(asStored(LEG.local), []);

  test('Merge over unmoved inline items: written (never refused "inline"), skippedInline counted, each inline item byte for byte; the Undo keeps them', async () => {
    const w = legWorld();
    const a = boot(w);
    await a.load();
    const items = readJSON(w, 'hw.tasks');
    assert.equal(a.store.state().inline.count, 2);
    const inlineJson = items.slice(0, 2).map((t) => JSON.stringify(t));
    const file = exportText([
      { ...items[0], title: 'retitled in the file', updatedAt: 9_999_999_999_999 },
      { id: 't_new_a', title: 'new one', attachments: [] },
      { id: 't_new_b', title: 'another new one' },
    ]);
    const { p, r } = await run(a, file, { mode: 'merge' });
    assert.equal(p.preview.merge.counts.skippedInline, 1);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.tasks.counts.skippedInline, 1);
    const stored = readJSON(w, 'hw.tasks');
    assert.deepEqual(stored.slice(0, 2).map((t) => JSON.stringify(t)), inlineJson);
    assert.ok(stored.find((t) => t.id === 't_new_a'));
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    const back = readJSON(w, 'hw.tasks');
    assert.deepEqual(back.map((t) => JSON.stringify(t)), items.map((t) => JSON.stringify(t)), 'the list is as it was: the inline items byte for byte');
  });

  test('Replace over local inline items keeps them at the end, byte for byte and counted; a file item with one of their ids is left out', async () => {
    const w = legWorld();
    const a = boot(w);
    await a.load();
    const items = readJSON(w, 'hw.tasks');
    const file = exportText([{ id: 't_r_new', title: 'replaces the rest' }, { ...items[1], title: 'a file item with a kept id' }, { id: 't_inline003', title: 'the plain one, replaced' }]);
    const { p, r } = await run(a, file, { mode: 'replace' });
    assert.equal(p.preview.replace.keptInline, 2);
    assert.equal(p.preview.replace.skippedInline, 1);
    assert.equal(r.status, 'written');
    const stored = readJSON(w, 'hw.tasks');
    assert.deepEqual(stored.map((t) => t.id), ['t_r_new', 't_inline003', 't_inline001', 't_inline002']);
    assert.equal(JSON.stringify(stored[2]), JSON.stringify(items[0]));
    assert.equal(JSON.stringify(stored[3]), JSON.stringify(items[1]));
    assert.deepEqual(r.tasks.counts, { written: 2, keptInline: 2, skippedInline: 1 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// (fix loop 1, FX5-3) A local item nested deeper than JSON.stringify goes loads 'ready' (parseJSON has no recursion). A Merge of a newer file
// item for it never replaces it (an Undo couldn't put it back): it is kept and counted under skippedUnprintable; a preview and an apply are a
// result, never a throw. Mutation: `printable(X)` in mergeList's replace branch back to a bare `JSON.stringify`.
describe('a local item too deeply nested to print (FX5-3)', () => {
  const DEPTH = 100000;
  const deepWorld = () => {
    const deep = '['.repeat(DEPTH) + ']'.repeat(DEPTH);
    const base = JSON.stringify(item('t_a', { title: 'old', updatedAt: 1 }));
    const raw = `[${base.slice(0, -1)},"deep":${deep}}]`;
    return { raw, w: storeWorld({ initial: { 'hw.tasks': raw, 'hw.tasksSeal': sealOf(raw) } }) };
  };

  test('a newer file item for it: the preview counts it skippedUnprintable, the apply writes nothing and does not throw', async () => {
    const { raw, w } = deepWorld();
    const a = boot(w);
    assert.equal((await a.load()).phase, 'ready');
    const text = exportText([item('t_a', { title: 'newer', updatedAt: 2 })]);
    let p;
    await assert.doesNotReject(async () => { p = await preview(a, text); });
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.deepEqual(p.preview.merge.counts, { new: 0, updated: 0, conflicts: 0, unchanged: 0, keptNewer: 0, skippedInline: 0, skippedUnprintable: 1, filesKept: 0, filesDropped: 0 });
    let r;
    await assert.doesNotReject(async () => { r = await apply(a, p.plan, { mode: 'merge' }); });
    assert.equal(r.status, 'noop', JSON.stringify(r));
    assert.equal(w.read('hw.tasks'), raw);
    assert.deepEqual(keysOfKind(w, 'preimport'), [], 'a noop takes no backup');
  });

  test('with other changes in the file the apply is a result too (the list it would print is refused "size"), and the local item stays byte for byte', async () => {
    const { raw, w } = deepWorld();
    const a = boot(w);
    await a.load();
    const text = exportText([item('t_a', { title: 'newer', updatedAt: 2 }), item('t_n', { title: 'brand new' })]);
    let p;
    await assert.doesNotReject(async () => { p = await preview(a, text); });
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.equal(p.preview.merge.counts.skippedUnprintable, 1);
    assert.equal(p.preview.merge.counts.new, 1);
    let r;
    await assert.doesNotReject(async () => { r = await apply(a, p.plan, { mode: 'merge' }); });
    assert.deepEqual({ status: r.status, reason: r.reason, what: r.what }, { status: 'refused', reason: 'size', what: 'tasks' }, JSON.stringify(r));
    assert.equal(w.read('hw.tasks'), raw, 'the unprintable item is never rewritten');
  });
});

describe('an unreadable local list (§4.4 "A way out for hw.tasks")', () => {
  const corrupt = fixture('v1-classic-corrupt-tasks.json');
  const unreadableWorld = () => world({ ...asStored(corrupt.base), 'hw.tasks': corrupt.cases[0].raw }, []);

  test('Replace is allowed: the preimport blob holds the raw string, the store leaves unreadable; its backup then exports as the raw file', async () => {
    const w = unreadableWorld();
    const a = boot(w);
    await a.load();
    assert.equal(a.store.state().readOnly, 'unreadable');
    const p = await preview(a, exportText([item('t_fresh', { title: 'fresh start' })]));
    assert.equal(p.status, 'ok');
    assert.deepEqual(p.preview.local, { readable: false, count: 0 });
    assert.equal(p.preview.merge, null);
    const r = await apply(a, p.plan, { mode: 'replace' });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(a.store.state().readOnly, null);
    assert.equal(a.store.state().phase, 'ready');
    const keys = await w.blobKeys(r.backupId);
    assert.equal(keys['hw.tasks'], corrupt.cases[0].raw, 'the backup holds the unreadable string');
    assert.deepEqual(readJSON(w, 'hw.tasks').map((t) => t.id), ['t_fresh']);
    // the way out: that backup leaves the browser as the raw export
    const out = await finish(a.io.exportBackup(r.backupId));
    assert.equal(out.raw, true);
    assert.equal(JSON.parse(await out.blob.text()).keys['hw.tasks'], corrupt.cases[0].raw);
    assert.deepEqual(await finish(a.io.backupSummary(r.backupId)), { status: 'ok', count: null, tasks: 'unreadable' });
    await classicAccepts(w);
  });

  test('Merge over it is refused read-only "unreadable"; nothing is written', async () => {
    const w = unreadableWorld();
    const a = boot(w);
    await a.load();
    const p = await preview(a, exportText([item('t_x')]));
    const before = snapshot(w);
    const r = await apply(a, p.plan, { mode: 'merge' });
    assert.equal(r.status, 'refused');
    assert.equal(r.reason, 'read-only');
    assert.equal(r.why, 'unreadable');
    assert.deepEqual(snapshot(w), before);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the size guard (item 17 step 7, item 18 step 3)', () => {
  const big = () => exportText([{ id: 't_big', title: 'big', description: 'x'.repeat(TASKS_SIZE_LIMIT + 100) }]);

  test('a Replace list over 4,500,000 code units: the preview says so, the apply refuses "size" (tasks), nothing is written, no backup', async () => {
    const w = world({});
    const a = boot(w);
    await a.load();
    const p = await preview(a, big());
    assert.equal(p.preview.replace.sizeOk, false);
    assert.equal(p.preview.merge.sizeOk, false);
    const before = snapshot(w);
    const r = await apply(a, p.plan, { mode: 'replace' });
    assert.deepEqual({ status: r.status, reason: r.reason, what: r.what }, { status: 'refused', reason: 'size', what: 'tasks' });
    assert.deepEqual(snapshot(w), before);
    assert.equal(keysOfKind(w, 'preimport').length, 0);
    const small = await preview(a, exportText([item('t_ok')]));
    assert.equal(small.preview.replace.sizeOk, true);
  });

  // (fix loop 1, FX5-9) A theme keeps its unknown fields as parsed, so the groups have their own limit: GROUP_SIZE_LIMIT (512 KiB) on the next
  // value of each group key, checked in the preview and again in the hold. Mutation: the apply's `overLimitGroup` return removed (the
  // 600,000-character theme is written and the user's later saves have less room).
  test('a theme with a 600,000-character unknown field: the preview says sizeOk false (groupsOk.themes), the apply refuses "size" (themes) with nothing written; with the box off the tasks import', async () => {
    const w = world({});
    const a = boot(w);
    await a.load();
    const text = exportText([item('t_ok', { title: 'fine' })], { themes: [{ id: 'custom_big', name: 'big', vars: { '--bg': '#101820' }, junk: 'J'.repeat(600000) }] });
    const p = await preview(a, text);
    assert.equal(p.status, 'ok', JSON.stringify(p));
    for (const mode of ['merge', 'replace']) {
      assert.equal(p.preview[mode].sizeOk, false, mode);
      assert.deepEqual(p.preview[mode].groupsOk, { themes: false, tiles: true, settings: true }, mode);
    }
    const before = snapshot(w);
    for (const mode of ['merge', 'replace']) {
      const r = await apply(a, p.plan, { mode, tiles: false, themes: true });
      assert.deepEqual({ status: r.status, reason: r.reason, what: r.what }, { status: 'refused', reason: 'size', what: 'themes' }, `${mode}: ${JSON.stringify(r)}`);
      assert.deepEqual(snapshot(w), before, `${mode}: nothing written, no backup`);
    }
    const off = await apply(a, p.plan, { mode: 'merge', tiles: false, themes: false });
    assert.equal(off.status, 'written', JSON.stringify(off));
    assert.equal(w.read('hw.mp_custom_themes_v1'), null);
    const small = await preview(a, exportText([item('t_ok2')], { themes: [{ id: 'custom_small', name: 'small', vars: { '--bg': '#101820' }, junk: 'J'.repeat(100000) }] }));
    assert.equal(small.preview.merge.sizeOk, true, 'under the limit');
  });

  test('a storage estimate that leaves less than the files\' bytes: refused "size" (files); an unavailable estimate skips the check', async () => {
    const text = exportText([{ id: 't_f', title: 'f', attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: textURL('x'.repeat(500)) }] }]);
    const tight = { estimate: async () => ({ status: 'ok', usage: 1000, quota: 1100 }) };
    const w = world({});
    const a = boot(w, 'A', { io: { storage: tight } });
    await a.load();
    const p = await preview(a, text);
    assert.equal(p.preview.replace.files.bytes, 500);
    assert.equal(p.preview.replace.sizeOk, false);
    const before = snapshot(w);
    const r = await apply(a, p.plan, { mode: 'replace' });
    assert.deepEqual({ status: r.status, reason: r.reason, what: r.what }, { status: 'refused', reason: 'size', what: 'files' });
    assert.deepEqual(snapshot(w), before);
    const w2 = world({});
    const b = boot(w2, 'B', { io: { storage: { estimate: async () => ({ status: 'unavailable', cause: 'missing' }) } } });
    await b.load();
    const p2 = await preview(b, text);
    assert.equal(p2.preview.replace.sizeOk, true);
    assert.equal((await apply(b, p2.plan, { mode: 'replace' })).status, 'written');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('failures before the commit change nothing and leave no record (§4.4)', () => {
  const quota = { kind: 'error', name: 'QuotaExceededError' };
  const twoFiles = () => exportText([
    { id: 't_two', title: 'two files', attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: textURL('aaa') }, { name: 'b.txt', type: 'text/plain', dataURL: textURL('bbb') }] },
  ]);

  for (const mode of ['merge', 'replace']) {
    test(`${mode}: a quota fault on the first f_ put: stage put, cause full, the preimport is there, hw.tasks byte for byte, no f_ record of the attempt`, async () => {
      const w = ceWorld();
      const a = boot(w);
      await a.load();
      const p = await preview(a, twoFiles());
      const before = snapshot(w);
      const fBefore = fKeys(w);
      w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') ? quota : undefined);
      const r = await apply(a, p.plan, { mode });
      w.fake.onRequest = undefined;
      assert.equal(r.status, 'failed');
      assert.equal(r.stage, 'put');
      assert.equal(r.cause, 'full');
      assert.equal(keysOfKind(w, 'preimport').length, 1, 'the backup was taken first');
      assert.equal(r.backupId, keysOfKind(w, 'preimport')[0]);
      assert.equal(w.read('hw.tasks'), before.keys['hw.tasks']);
      assert.equal(a.store.tasks().raw, before.keys['hw.tasks']);
      assert.deepEqual(fKeys(w), fBefore);
      for (const k of ['hw.mp_custom_themes_v1', 'mp.tiles', 'mp.settings']) assert.equal(w.read(k), before.keys[k] ?? null);
    });
  }

  test('the second put fails: the first record is cleaned up too', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const p = await preview(a, twoFiles());
    const fBefore = fKeys(w);
    let n = 0;
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') && ++n === 2 ? quota : undefined);
    const r = await apply(a, p.plan, { mode: 'merge' });
    w.fake.onRequest = undefined;
    assert.equal(r.stage, 'put');
    assert.equal(r.cleanups.started >= 2, true);
    assert.deepEqual(fKeys(w), fBefore);
  });

  test('a preimport put that fails or never settles: stage backup, nothing else written, no f_ put attempted', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const p = await preview(a, twoFiles());
    const before = snapshot(w);
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('b_preimport_') ? quota : undefined);
    const logFrom = w.fake.log.length;
    const r = await apply(a, p.plan, { mode: 'merge' });
    w.fake.onRequest = undefined;
    assert.deepEqual({ status: r.status, stage: r.stage, cause: r.cause }, { status: 'failed', stage: 'backup', cause: 'full' });
    assert.equal(w.fake.log.slice(logFrom).some((e) => e.ops?.includes('put') && (e.keys ?? []).some((k) => String(k).startsWith('f_'))), false);
    assert.equal(w.read('hw.tasks'), before.keys['hw.tasks']);
    assert.deepEqual(fKeys(w), before.records.filter((k) => k.startsWith('f_')));
    // never settles: its deadline, then cause timeout
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('b_preimport_') ? { kind: 'never' } : undefined);
    const r2 = await apply(a, p.plan, { mode: 'merge' }, 11000);
    w.fake.onRequest = undefined;
    assert.deepEqual({ status: r2.status, stage: r2.stage, cause: r2.cause }, { status: 'failed', stage: 'backup', cause: 'timeout' });
    assert.equal(w.read('hw.tasks'), before.keys['hw.tasks']);
  });

  test('a put that never settles: stage put after its deadline, the clean-up of its pre-chosen id is started', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const p = await preview(a, twoFiles());
    const fBefore = fKeys(w);
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') ? { kind: 'never' } : undefined);
    const r = await apply(a, p.plan, { mode: 'merge' }, 11000);
    w.fake.onRequest = undefined;
    assert.equal(r.status, 'failed');
    assert.equal(r.stage, 'put');
    assert.equal(r.cause, 'unavailable');
    assert.equal(r.cleanups.started >= 1, true);
    assert.deepEqual(fKeys(w), fBefore);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a group that cannot be written is refused before anything (item 18 step 3)', () => {
  test('a ticked malformed mp.tiles with a file that holds tiles: refused "malformed" with the key, no backup; unticked, the import runs', async () => {
    const w = world({ ...CE_LOCAL, 'mp.tiles': '[1' }, CE_IDS);
    const a = boot(w);
    await a.load();
    assert.equal(a.store.state().groups['mp.tiles'], 'malformed');
    const p = await preview(a, fixtureText('v2-export-v2.json'));
    assert.equal(p.preview.groups.tiles.state, 'malformed');
    const before = snapshot(w);
    const refused = await apply(a, p.plan, { mode: 'merge', tiles: true, themes: false });
    assert.deepEqual({ status: refused.status, reason: refused.reason, key: refused.key }, { status: 'refused', reason: 'malformed', key: 'mp.tiles' });
    assert.deepEqual(snapshot(w), before);
    assert.equal(keysOfKind(w, 'preimport').length, 0);
    const ok = await apply(a, p.plan, { mode: 'merge', tiles: false, themes: false });
    assert.equal(ok.status, 'written');
    assert.equal(w.read('mp.tiles'), '[1', 'a malformed key is never overwritten');
  });

  test('a v1 file over the same profile with the default boxes (tiles and themes ticked) is written: the tiles group is "not-in-file", mp.tiles byte for byte', async () => {
    const w = world({ ...CE_LOCAL, 'mp.tiles': '[1', 'hw.mp_custom_themes_v1': 'x' }, CE_IDS);
    const a = boot(w);
    await a.load();
    const { r } = await run(a, fixtureText('v2-classic11-export.json'), { mode: 'merge' });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.groups.tiles.status, 'not-in-file');
    assert.equal(r.groups.themes.status, 'not-in-file');
    assert.equal(w.read('mp.tiles'), '[1');
    assert.equal(w.read('hw.mp_custom_themes_v1'), 'x');
  });

  test('odd stored tiles (a duplicate, an 8-digit color): no throw, colors byte for byte and listed in `kept`, the new icons written', async () => {
    const oddTiles = '{"colors":["#11223344","#6d28d9","#6d28d9"],"icons":[]}';
    const w = world({ ...CE_LOCAL, 'mp.tiles': oddTiles }, CE_IDS);
    const a = boot(w);
    await a.load();
    const p = await preview(a, fixtureText('v2-export-v2.json'));
    assert.deepEqual(p.preview.groups.tiles.kept, ['colors']);
    const r = await apply(a, p.plan, { mode: 'merge', tiles: true, themes: false });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.deepEqual(r.groups.tiles.kept, ['colors']);
    const tiles = readJSON(w, 'mp.tiles');
    assert.deepEqual(tiles.colors, ['#11223344', '#6d28d9', '#6d28d9']);
    assert.equal(tiles.icons.length, 2);
  });
});

describe('the kept references (item 18 step 3)', () => {
  const bare = (id) => exportText([{ id: 't_bare', title: 'bare reference', iconId: id, attachments: [{ id: 'f_cefile01', name: 'notes.txt', type: 'text/plain' }] }]);

  test('a kept reference deleted between the preview and the apply: refused "stale-plan" with its id, no backup, nothing written but the protection', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const p = await preview(a, bare('f_ceicon01'));
    assert.equal(p.status, 'ok');
    await finish(a.store.fileStore().delete('f_ceicon01'));
    const before = snapshot(w);
    const r = await apply(a, p.plan, { mode: 'merge' });
    assert.deepEqual({ status: r.status, reason: r.reason, ids: r.ids }, { status: 'refused', reason: 'stale-plan', ids: ['f_ceicon01'] });
    assert.equal(keysOfKind(w, 'preimport').length, 0);
    const after = snapshot(w);
    const { 'mp.protectedFiles': protectedBefore, [LOCK_GEN_KEY]: lockBefore, ...restBefore } = before.keys;
    const { 'mp.protectedFiles': protectedAfter, [LOCK_GEN_KEY]: lockAfter, ...restAfter } = after.keys;
    assert.deepEqual(restAfter, restBefore);
    assert.deepEqual(after.records, before.records);
    assert.ok(JSON.parse(protectedAfter).includes('f_ceicon01') && JSON.parse(protectedAfter).includes('f_cefile01'), 'only the protection may have changed');
    // a new preview drops the reference (item 9)
    const p2 = await preview(a, bare('f_ceicon01'));
    const r2 = await apply(a, p2.plan, { mode: 'merge' });
    assert.equal(r2.status, 'written');
    assert.equal(readJSON(w, 'hw.tasks').find((t) => t.id === 't_bare').iconId, undefined);
  });

  test('the kept references are protected before the preimport put starts, and the apply writes the reference with its record intact', async () => {
    const queueId = 'f_keepme01';
    const w = world(sealedLocal([item('t_local')]), [queueId]);
    const a = boot(w);
    await a.load();
    const p = await preview(a, exportText([{ id: 't_bare', title: 'bare', iconId: queueId }]));
    assert.equal(p.status, 'ok');
    // a due queue entry names the record (something dropped it long ago and nothing references it): a processor's tick would delete it
    w.origin.write('mp.pendingDeletes', JSON.stringify([{ id: queueId, notBefore: NOW - 1000 }]));
    let protectedAtPut = null;
    w.fake.onRequest = ({ op, key }) => {
      if (op === 'put' && typeof key === 'string' && key.startsWith('b_preimport_')) protectedAtPut = w.read('mp.protectedFiles');
      return undefined;
    };
    const r = await apply(a, p.plan, { mode: 'merge' });
    w.fake.onRequest = undefined;
    assert.equal(r.status, 'written');
    assert.ok(protectedAtPut !== null && JSON.parse(protectedAtPut).includes(queueId), `the id is protected when the backup put starts (${protectedAtPut})`);
    assert.equal(readJSON(w, 'hw.tasks').find((t) => t.id === 't_bare').iconId, queueId);
    assert.ok(w.record(queueId), 'its record exists');
  });
});

describe('another tab writes during the puts (item 18 step 6)', () => {
  const twoFiles = (id = 't_two') => exportText([
    { id, title: 'two files', attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: textURL('aaa') }, { name: 'b.txt', type: 'text/plain', dataURL: textURL('bbb') }] },
  ]);
  const CLASSIC_ADD = `(list) => { list.push({ id: 't_from_classic', title: 'written by classic 1.1', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 1 }); return list; }`;
  const holdSecondPut = (w) => {
    let n = 0;
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') && ++n === 2 ? { kind: 'late', afterMs: 3000 } : undefined);
  };

  test('(a) a classic 1.1 commit: Merge decides on the fresh list and keeps it; Replace is refused "changed", the preimport stays, no f_ record is left', async () => {
    for (const mode of ['merge', 'replace']) {
      const w = ceWorld();
      const a = boot(w);
      await a.load();
      const p = await preview(a, twoFiles());
      const fBefore = fKeys(w);
      holdSecondPut(w);
      const pending = a.io.applyImport(p.plan, { mode });
      await settle(200);
      await classicCommit(w, CLASSIC_ADD);
      const classicRaw = w.read('hw.tasks');
      assert.ok(classicRaw.includes('t_from_classic'));
      const r = await finish(pending, 4000);
      w.fake.onRequest = undefined;
      if (mode === 'merge') {
        assert.equal(r.status, 'written', JSON.stringify(r));
        const ids = readJSON(w, 'hw.tasks').map((t) => t.id);
        assert.ok(ids.includes('t_from_classic') && ids.includes('t_two'), 'both the classic edit and the imported item');
      } else {
        assert.equal(r.status, 'refused', JSON.stringify(r));
        assert.deepEqual({ reason: r.reason, stage: r.stage }, { reason: 'changed', stage: 'commit' });
        assert.equal(w.read('hw.tasks'), classicRaw, 'storage is the classic write, untouched');
        assert.equal(keysOfKind(w, 'preimport').length, 1, 'the preimport is kept');
        assert.deepEqual(fKeys(w), fBefore, 'no f_ record of the attempt is left once the clean-ups ran');
        // a second attempt writes; its backup holds the classic write; its Undo puts that write back
        const p2 = await preview(a, twoFiles());
        const r2 = await apply(a, p2.plan, { mode: 'replace' });
        assert.equal(r2.status, 'written', JSON.stringify(r2));
        assert.equal((await w.blobKeys(r2.backupId))['hw.tasks'], classicRaw);
        const u = await finish(a.io.undo(r2.undo));
        assert.equal(u.status, 'written');
        assert.equal(w.read('hw.tasks'), classicRaw);
      }
      await a.store.close();
    }
  });

  test('(b) an old tab\'s unsealed write: Replace\'s read loop runs the store\'s decision first (its foreign backup), then the Replace is refused', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const p = await preview(a, twoFiles());
    holdSecondPut(w);
    const pending = a.io.applyImport(p.plan, { mode: 'replace' });
    let foreignWhenResolved = -1;
    pending.then(() => { foreignWhenResolved = keysOfKind(w, 'foreign').length; }, () => {});
    await settle(200);
    const oldList = JSON.parse(w.read('hw.tasks'));
    oldList.push(item('t_from_old_tab'));
    w.origin.write('hw.tasks', JSON.stringify(oldList)); // no seal: classic 1.0
    await settle(300);
    const r = await finish(pending, 4000);
    w.fake.onRequest = undefined;
    assert.equal(r.status, 'refused', JSON.stringify(r));
    assert.ok(['changed', 'foreign-pending'].includes(r.reason), r.reason);
    // the decision ran inside the Replace's own hold (its read loop), so the backup exists when the Replace answers; without the
    // read loop the store's own event path would decide after the lock is free
    assert.equal(foreignWhenResolved, 1, 'the store kept a foreign backup of the state before adopting the old tab\'s write, before the Replace answered');
    assert.ok(w.read('hw.tasks').includes('t_from_old_tab'), 'the old tab\'s write is not overwritten');
  });

  test('a record put for an item the commit no longer writes is deleted at once, also when the import itself is written', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const text = exportText([
      { id: 't_race', title: 'raced', updatedAt: 5, attachments: [{ name: 'r.txt', type: 'text/plain', dataURL: textURL('race') }] },
      { id: 't_fine', title: 'fine', attachments: [{ name: 'f.txt', type: 'text/plain', dataURL: textURL('fine') }] },
    ]);
    const p = await preview(a, text);
    const fBefore = fKeys(w);
    holdSecondPut(w);
    const pending = a.io.applyImport(p.plan, { mode: 'merge' });
    await settle(200);
    // another tab adds t_race with a newer stamp while the puts run
    await classicCommit(w, `(list) => { list.push({ id: 't_race', title: 'local newer', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 99 }); return list; }`);
    const r = await finish(pending, 4000);
    w.fake.onRequest = undefined;
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.tasks.counts.keptNewer, 1);
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(stored.find((t) => t.id === 't_race').title, 'local newer');
    const fine = stored.find((t) => t.id === 't_fine');
    assert.deepEqual(fKeys(w), [...fBefore, fine.attachments[0].id].sort(), 'only the record that the written list references remains');
    assert.equal(r.cleanups.started, 1);
    assert.equal(r.cleanups.failed, 0);
  });

  // FX5-14 (review C5-5). `isHeld(tx.held)` cannot go false inside the callback (the token lives until `fn` returns), so the real way a hold
  // ends early is `store.close()`: `tx.*` then answers `{ failed, cause: 'closed' }`. Mutation: the clean-up of the put ids dropped from the
  // commit's failure branches (the late put's record is left behind).
  test('FX5-14: the store is closed while a put is held: Merge and Replace end failed at the commit with nothing written, no f_ record is left, no record the list references is deleted, the preimport is kept', async () => {
    for (const mode of ['merge', 'replace']) {
      const w = ceWorld();
      const a = boot(w);
      await a.load();
      const p = await preview(a, twoFiles());
      const fBefore = fKeys(w);
      const tasksBefore = w.read('hw.tasks');
      holdSecondPut(w);
      const pending = a.io.applyImport(p.plan, { mode });
      await settle(200);
      const closing = a.store.close();
      const r = await finish(pending, 4000);
      await finish(closing, 4000);
      w.fake.onRequest = undefined;
      await settle(500);
      assert.equal(r.status, 'failed', `${mode}: ${JSON.stringify(r)}`);
      assert.equal(r.stage, 'commit', mode);
      assert.equal(r.cause, 'closed', mode);
      assert.equal(w.read('hw.tasks'), tasksBefore, `${mode}: hw.tasks is as it was`);
      assert.deepEqual(fKeys(w), fBefore, `${mode}: no f_ record of the attempt is left`);
      assert.equal(keysOfKind(w, 'preimport').length, 1, `${mode}: the preimport is kept`);
      const have = new Set(w.records().map(([k]) => k));
      for (const t of readJSON(w, 'hw.tasks')) {
        for (const id of [t.iconId, ...(t.attachments ?? []).map((x) => x.id)]) if (typeof id === 'string' && id) assert.ok(have.has(id), `${mode}: ${id} is referenced and has its record`);
      }
    }
  });

  // FX5-11 (review C5-2). Mutation this case must fail on (shown once in a scratch copy of io.js): `lacking.add(file);` removed from the
  // merge's `fileId` (the item whose file was not put is then written with a reference `f_0` to a record that does not exist).
  test('FX5-11: a Merge item that needs a file nobody put (its local copy was deleted during the puts) is skipped: skippedChanged 1, no reference to a missing record, no f_0', async () => {
    const localRace = item('t_race', { title: 'local newer', updatedAt: 99 });
    const w = world({ ...CE_LOCAL, ...sealedLocal([...JSON.parse(CE_LOCAL['hw.tasks']), localRace]) }, CE_IDS);
    const a = boot(w);
    await a.load();
    const text = exportText([
      { id: 't_race', title: 'raced', updatedAt: 5, attachments: [{ name: 'r.txt', type: 'text/plain', dataURL: textURL('race') }] },
      { id: 't_fine', title: 'fine', attachments: [{ name: 'f.txt', type: 'text/plain', dataURL: textURL('fine') }] },
    ]);
    const p = await preview(a, text);
    assert.equal(p.preview.merge.counts.keptNewer, 1, 'at the preview the local t_race is newer: its file is not needed');
    assert.equal(p.preview.merge.files.count, 1, 'only t_fine\'s file is put');
    const fBefore = fKeys(w);
    let n = 0;
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') && ++n === 1 ? { kind: 'late', afterMs: 3000 } : undefined);
    const pending = a.io.applyImport(p.plan, { mode: 'merge' });
    await settle(200);
    // another tab deletes t_race while the put is held: on the fresh list the file's t_race is new, and its file was never put
    await classicCommit(w, `(list) => list.filter((t) => t.id !== 't_race')`);
    assert.equal(readJSON(w, 'hw.tasks').some((t) => t.id === 't_race'), false);
    const r = await finish(pending, 4000);
    w.fake.onRequest = undefined;
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.tasks.counts.skippedChanged, 1);
    assert.equal(r.tasks.counts.new, 1, 'only t_fine is new');
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(stored.some((t) => t.id === 't_race'), false, 't_race is not written: its file was not put');
    const fine = stored.find((t) => t.id === 't_fine');
    assert.equal(fine.attachments.length, 1);
    const referenced = new Set(stored.flatMap((t) => [t.iconId, ...(t.attachments ?? []).map((x) => x.id)]).filter((x) => typeof x === 'string' && x));
    const have = new Set(w.records().map(([k]) => k));
    for (const id of referenced) assert.ok(have.has(id), `${id} is referenced and has a record`);
    assert.equal(referenced.has('f_0'), false, 'no f_0 reference');
    assert.equal(w.read('hw.tasks').includes('"f_0"'), false);
    assert.deepEqual(fKeys(w), [...fBefore, fine.attachments[0].id].sort(), 'only t_fine\'s record was added');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the call itself: arguments, plans, counts, and a partial result', () => {
  test('applyImport takes only a plan of this io\'s previewImport, a mode and boolean boxes (TypeError naming applyImport)', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const p = await preview(a, fixtureText('v2-classic11-export.json'));
    const other = boot(w, 'B');
    await other.load();
    for (const [plan, opts] of [
      [{}, { mode: 'merge' }], [null, { mode: 'merge' }], [p.plan, {}], [p.plan, { mode: 'both' }], [p.plan, { mode: 'merge', tiles: 'yes' }],
      [p.plan, { mode: 'merge', settings: 1 }], [p.plan, null], [p.preview, { mode: 'merge' }],
    ]) {
      await assert.rejects(() => a.io.applyImport(plan, opts), (e) => e instanceof TypeError && /^applyImport: /.test(e.message), JSON.stringify(opts));
    }
    await assert.rejects(() => other.io.applyImport(p.plan, { mode: 'merge' }), (e) => e instanceof TypeError, 'another createIO\'s plan');
    assert.equal(Object.isFrozen(p.plan), true);
    assert.equal(Object.isFrozen(p.preview), true);
    assert.equal(Object.isFrozen(p.preview.merge.counts), true);
  });

  test('a plan may be applied again (each attempt chooses new ids); the call is counted as an import while it runs and idle() waits for it', async () => {
    const w = world({});
    const a = boot(w);
    await a.load();
    const p = await preview(a, fixtureText('v2-classic11-export.json'));
    const pending = a.io.applyImport(p.plan, { mode: 'replace' });
    assert.equal(a.store.pending().import, 1);
    const first = await finish(pending, 400);
    assert.equal(first.status, 'written');
    assert.equal(a.store.pending().import, 0);
    const firstIds = fKeys(w);
    const firstIcon = readJSON(w, 'hw.tasks')[1].iconId;
    const second = await apply(a, p.plan, { mode: 'replace' });
    assert.equal(second.status, 'written', 'a Replace of the same file is never a noop: a string iconDataURL gets a new record');
    assert.equal(keysOfKind(w, 'preimport').length, 2);
    const secondIcon = readJSON(w, 'hw.tasks')[1].iconId;
    assert.notEqual(secondIcon, firstIcon, 'each attempt chooses new ids');
    assert.ok(firstIds.includes(firstIcon) && !firstIds.includes(secondIcon));
  });

  test('preview fields: shape, app, exportedAt, markers, invalid, local and the three groups', async () => {
    const w = ceWorld();
    const a = boot(w);
    await a.load();
    const p = await preview(a, fixtureText('v2-export-v2.json'));
    const v = p.preview;
    assert.equal(v.shape, 'v2');
    assert.equal(v.app, '1.3.0');
    assert.equal(typeof v.exportedAt, 'string');
    assert.equal(v.markers, 1);
    assert.equal(v.invalid, 0);
    assert.deepEqual(v.local, { readable: true, count: 8 });
    assert.equal(v.merge.counts.new, 6);
    assert.equal(v.replace.count, 6);
    assert.equal(v.groups.themes.inFile, true);
    assert.deepEqual(v.groups.themes.state, 'absent');
    assert.deepEqual(v.groups.tiles, { inFile: true, state: 'ok', colorsAdded: 1, iconsAdded: 2, invalid: 0, kept: [], defaults: ['defaultColor', 'defaultIconId'] });
    assert.equal(v.groups.settings.inFile, true);
    const c = await preview(a, fixtureText('v2-classic11-export.json'));
    assert.equal(c.preview.shape, 'v1');
    assert.equal(c.preview.app, null);
    assert.equal(c.preview.groups.tiles.inFile, false);
  });

  test('a group write that fails after the commit: partial, the list shown equals storage, the unreferenced tile and default records are gone, the shared one stays', async () => {
    const w = world({ ...CE_LOCAL, 'hw.mp_custom_themes_v1': JSON.stringify(THEMES.local['hw.mp_custom_themes_v1']) }, CE_IDS);
    const a = boot(w);
    await a.load();
    const p = await preview(a, fixtureText('v2-export-v2.json'));
    const before = fKeys(w);
    let armed = false;
    w.origin.failWrites(({ key, value, oldValue }) => {
      if (key === 'hw.tasks') {
        armed = true;
        return false;
      }
      return armed && value.length > (oldValue ?? '').length;
    });
    let r;
    await assert.doesNotReject(async () => { r = await apply(a, p.plan, { mode: 'merge', tiles: true, themes: true, settings: true }); });
    w.origin.failWrites(null);
    assert.equal(r.status, 'partial', JSON.stringify(r));
    assert.equal(r.tasks.status, 'written');
    for (const g of ['themes', 'tiles']) assert.equal(r.groups[g].status, 'failed', g);
    assert.ok(r.failed.length >= 2);
    assert.ok(r.undo, 'the written list can still be undone');
    assert.equal(a.store.tasks().raw, w.read('hw.tasks'), 'the list shown equals storage');
    const added = fKeys(w).filter((k) => !before.includes(k));
    const referenced = new Set(w.read('hw.tasks').match(/f_[a-z0-9]+/g));
    assert.deepEqual(added.filter((k) => !referenced.has(k)), [], 'the records nothing references are gone');
    assert.ok(added.some((k) => referenced.has(k)), 'the record shared with an imported task remains');
    assert.equal(w.read('mp.tiles'), CE_LOCAL['mp.tiles']);
  });
});

describe('storage failures at the preview are results', () => {
  const failGets = (w, name) => {
    w.fake.onRequest = ({ op, key }) => (op === 'get' && typeof key === 'string' && key.startsWith('f_') ? { kind: 'error', name } : undefined);
  };

  test('a record read that fails while the kept references are checked, or while the local files are described: failed with the cause, nothing written', async () => {
    for (const [name, cause] of [['QuotaExceededError', 'full'], ['UnknownError', 'unavailable']]) {
      const w = ceWorld();
      const a = boot(w);
      await a.load();
      const before = snapshot(w);
      failGets(w, name);
      // a bare reference: the existence check reads the record
      const bare = await preview(a, exportText([{ id: 't_x', title: 'x', iconId: 'f_ceicon01' }]));
      assert.deepEqual(bare, { status: 'failed', cause }, name);
      // the same item as a local one: describing the local item's files reads its records
      const same = JSON.stringify({ version: 1, tasks: [CE.local['hw.tasks'].find((t) => t.id === 't_ce_full_task')].map(({ iconId, attachments, ...rest }) => ({ ...rest, iconOmitted: true, attachments: [{ name: 'notes.txt', type: 'text/plain', omitted: true }] })) });
      assert.deepEqual(await preview(a, same), { status: 'failed', cause }, `${name}: describing local files`);
      w.fake.onRequest = undefined;
      assert.deepEqual(snapshot(w), before);
    }
  });
});
