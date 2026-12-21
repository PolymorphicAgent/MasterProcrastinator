// tests/unit/core-io-faults.test.js (v1.2.5, part 5, roadmap §7's fault cases): what an import and a restore leave behind when storage
// fails, over v1.2.1's fakes (a quota error on a put, a `localStorage` that throws on a write, a put that never settles), with
// `mock.timers` driving every deadline. Each case runs for an import (Merge and Replace) and for a restore.
//
// A restore's only puts are its inline move, so its cases restore the `pre2` of a loaded `v1-classic-legacy-inline.json` after
// `moveInlineFiles` has run locally (else item 20 keeps the local inline items, leaves the backup's out and nothing is put): the restore
// moves the backup's four files again under fresh ids. An import's cases import one item with two inline attachments into
// `v2-classic-edited.json` (its four records seeded).
//
// Mutations this file must fail on (shown once in a scratch copy of src/core/io.js, never committed; the Log names them): the clean-up of
// the put ids skipped on a commit failure (the `f_` set differs); the commit before the puts; the shared record treated as unused; the
// partial result reported `written`; a thrown error from the Undo's failed append.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, storeWorld } from '../helpers/store-world.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { moveInlineFiles } from '../../src/core/inline.js';
import { createIO } from '../../src/core/io.js';
import { createFirstLoad } from '../../src/core/migrate.js';

const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const APP = '1.3.0';
const BUILD = 'build-faults';
const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures');
const fixtureText = (name) => fs.readFileSync(`${FIXTURES}/${name}`, 'utf8');
const fixture = (name) => JSON.parse(fixtureText(name));
const asStored = (local) => Object.fromEntries(Object.entries(local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const CE = fixture('v2-classic-edited.json');
const CE_LOCAL = asStored(CE.local);
const CE_IDS = ['f_cefile01', 'f_cefile02', 'f_cefile03', 'f_ceicon01'];
const THEMES = fixture('v2-themes.json');
const LEG = fixture('v1-classic-legacy-inline.json');
const THEMES_KEY = 'hw.mp_custom_themes_v1';
const QUOTA = { kind: 'error', name: 'QuotaExceededError' };

const typedFiles = (ids, type = 'text/plain') => ids.map((id) => ({ id, blob: new Blob([id], { type }), name: id, type }));
const textURL = (s, type = 'text/plain') => `data:${type};base64,${Buffer.from(s).toString('base64')}`;
const j = (v) => JSON.stringify(v);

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

function boot(w, label = 'A') {
  const t = w.tab(label, { app: APP, build: BUILD });
  stores.push(t.store);
  const fl = createFirstLoad({ app: APP, build: BUILD });
  const io = createIO({ store: t.store, local: t.local, app: APP, build: BUILD });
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

const fKeys = (w) => w.records().map(([k]) => k).filter((k) => k.startsWith('f_')).sort();
const keysOfKind = (w, kind) => w.backupKeys().filter((k) => k.startsWith(`b_${kind}_`));
const isFPut = ({ op, key }) => op === 'put' && typeof key === 'string' && key.startsWith('f_');
const isBackupPut = (kind) => ({ op, key }) => op === 'put' && typeof key === 'string' && key.startsWith(`b_${kind}_`);

const twoFiles = () => j({
  version: 1, exportedAt: '2026-12-01T00:00:00.000Z', tasks: [{ id: 't_two', title: 'two files', attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: textURL('aaa') }, { name: 'b.txt', type: 'text/plain', dataURL: textURL('bbb') }] }],
});

/** An import of `twoFiles()` into v2-classic-edited (records seeded), previewed. */
async function importScenario(mode) {
  const w = storeWorld({ initial: CE_LOCAL, backups: typedFiles(CE_IDS) });
  const a = boot(w);
  await a.load();
  const p = await finish(a.io.previewImport(twoFiles()));
  assert.equal(p.status, 'ok', JSON.stringify(p));
  return { w, a, kind: 'preimport', apply: (advanceMs = 400) => finish(a.io.applyImport(p.plan, { mode }), advanceMs) };
}

/** A restore of the pre2 of the legacy-inline profile after its local move (the backup's four inline files are put again). */
async function restoreScenario() {
  const w = storeWorld({ initial: asStored(LEG.local) });
  const a = boot(w);
  await a.load();
  const pre2 = keysOfKind(w, 'pre2')[0];
  assert.equal((await finish(moveInlineFiles(a.store), 2000)).status, 'done');
  const p = await finish(a.io.previewRestore(pre2));
  assert.equal(p.status, 'ok', JSON.stringify(p));
  assert.equal(p.preview.tasks.inline, 2);
  return { w, a, kind: 'prerestore', apply: (advanceMs = 400) => finish(a.io.applyRestore(p.plan, {}), advanceMs) };
}

const SCENARIOS = [
  ['an import (Merge)', () => importScenario('merge')],
  ['an import (Replace)', () => importScenario('replace')],
  ['a restore', restoreScenario],
];

/** The state a failed action must leave: hw.tasks, the store's memory and the other keys as before, the f_ set as before. */
function snapshotOf(w, a) {
  return { keys: Object.fromEntries(w.origin.map), tasks: a.store.tasks().raw, files: fKeys(w) };
}
function assertUnchanged(w, a, before, why) {
  for (const k of ['hw.tasks', 'hw.tasksSeal', THEMES_KEY, 'mp.tiles', 'mp.settings']) assert.equal(w.read(k), before.keys[k] ?? null, `${why}: ${k}`);
  assert.equal(a.store.tasks().raw, before.tasks, `${why}: the store shows the list`);
  assert.deepEqual(fKeys(w), before.files, `${why}: the f_ records are those from before the action`);
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a quota error on a put', () => {
  for (const [name, make] of SCENARIOS) {
    test(`${name}: the second f_ put fails: stage put, cause full, hw.tasks byte for byte, the backup remains, no f_ record of the attempt`, async () => {
      const { w, a, kind, apply } = await make();
      const before = snapshotOf(w, a);
      let n = 0;
      w.fake.onRequest = (req) => (isFPut(req) && ++n === 2 ? QUOTA : undefined);
      const r = await apply();
      w.fake.onRequest = undefined;
      assert.equal(r.status, 'failed', JSON.stringify(r));
      assert.equal(r.stage, 'put');
      assert.equal(r.cause, 'full');
      assert.equal(keysOfKind(w, kind).length, 1, 'the backup was taken first and stays');
      assert.equal(r.backupId, keysOfKind(w, kind)[0]);
      assertUnchanged(w, a, before, name);
      assert.equal(r.cleanups.failed, 0);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a localStorage that throws on the hw.tasks write after every put succeeded', () => {
  for (const [name, make] of SCENARIOS) {
    test(`${name}: stage commit, cause full, hw.tasks and the seal byte for byte, the backup remains, no f_ record of the attempt`, async () => {
      const { w, a, kind, apply } = await make();
      const before = snapshotOf(w, a);
      w.origin.failWrites(({ key }) => key === 'hw.tasks');
      const r = await apply();
      w.origin.failWrites(null);
      assert.equal(r.status, 'failed', JSON.stringify(r));
      assert.equal(r.stage, 'commit');
      assert.equal(r.cause, 'full');
      assert.equal(keysOfKind(w, kind).length, 1);
      assertUnchanged(w, a, before, name);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('every localStorage write that grows a key fails once hw.tasks has been written', () => {
  /** Armed by the `hw.tasks` write: afterwards a write that makes a key longer throws (`mp.lockGen`'s same-length write passes). */
  const armOnTasks = (w) => {
    let armed = false;
    w.origin.failWrites(({ key, value, oldValue }) => {
      if (key === 'hw.tasks') {
        armed = true;
        return false;
      }
      return armed && value.length > (oldValue ?? '').length;
    });
  };

  test('a Merge of v2-export-v2.json with tiles, themes and settings ticked: partial, every group failed, the list shown equals storage, the unreferenced records are gone and the shared one stays; its Undo still restores the list', async () => {
    const warn = mock.method(console, 'warn', () => {});
    const w = storeWorld({ initial: { ...CE_LOCAL, [THEMES_KEY]: j(THEMES.local[THEMES_KEY]) }, backups: typedFiles(CE_IDS) });
    const a = boot(w);
    await a.load();
    const p = await finish(a.io.previewImport(fixtureText('v2-export-v2.json')));
    assert.equal(p.status, 'ok', JSON.stringify(p));
    const tasksBefore = w.read('hw.tasks');
    const filesBefore = fKeys(w);
    armOnTasks(w);
    let r;
    await assert.doesNotReject(async () => { r = await finish(a.io.applyImport(p.plan, { mode: 'merge', tiles: true, themes: true, settings: true }), 400); });
    assert.equal(r.status, 'partial', JSON.stringify(r));
    assert.equal(r.tasks.status, 'written');
    for (const g of ['themes', 'tiles', 'settings']) assert.equal(r.groups[g].status, 'failed', g);
    assert.ok(r.failed.length >= 3);
    assert.equal(a.store.tasks().raw, w.read('hw.tasks'), 'the list shown equals storage');
    const added = fKeys(w).filter((k) => !filesBefore.includes(k));
    const referenced = new Set(w.read('hw.tasks').match(/f_[a-z0-9]+/g));
    assert.deepEqual(added.filter((k) => !referenced.has(k)), [], 'the tile and default icon records nothing references are gone');
    assert.ok(added.some((k) => referenced.has(k)), 'the record shared with an imported task remains');
    // the Undo, with the fake still on: the tasks come back, the queue append fails and is logged once by refs.js, no throw
    const filesAtUndo = fKeys(w);
    const warnsBefore = warn.mock.callCount();
    let u;
    await assert.doesNotReject(async () => { u = await finish(a.io.undo(r.undo)); });
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.equal(w.read('hw.tasks'), tasksBefore, 'hw.tasks byte for byte as before the import (nothing of the file replaced a local item)');
    assert.equal(warn.mock.callCount() - warnsBefore, 1, 'one console.warn, by refs.js');
    const args = JSON.stringify(warn.mock.calls.at(-1).arguments);
    assert.equal(/f_[a-z0-9]+/.test(args), false, 'no file id in the warning');
    assert.equal(args.includes('Imported'), false);
    assert.deepEqual(fKeys(w), filesAtUndo, 'the records the import put are still there (left to the manual cleanup)');
    w.origin.failWrites(null);
    warn.mock.restore();
  });

  test('a restore of the themes, tiles and settings groups: partial, tasks written, every group failed, the list shown equals storage; its Undo is written and its queue append fails quietly', async () => {
    const warn = mock.method(console, 'warn', () => {});
    const w = storeWorld({
      initial: { ...asStored(LEG.local), [THEMES_KEY]: j([{ id: 'th_back', name: 'backup' }]), 'mp.tiles': j({ colors: ['#abcdef'], icons: [] }), 'mp.settings': j({ view: 'calendar' }) },
    });
    const a = boot(w);
    await a.load();
    const pre2 = keysOfKind(w, 'pre2')[0];
    assert.equal((await finish(moveInlineFiles(a.store), 2000)).status, 'done');
    w.set(THEMES_KEY, j([{ id: 'th_now', name: 'now' }]));
    w.set('mp.tiles', j({ colors: ['#6d28d9'], icons: [] }));
    w.set('mp.settings', j({ view: 'list' }));
    const p = await finish(a.io.previewRestore(pre2));
    assert.equal(p.status, 'ok', JSON.stringify(p));
    const before = Object.fromEntries(['hw.tasks', THEMES_KEY, 'mp.tiles', 'mp.settings'].map((k) => [k, w.read(k)]));
    armOnTasks(w);
    let r;
    await assert.doesNotReject(async () => { r = await finish(a.io.applyRestore(p.plan, { themes: true, tiles: true, settings: true }), 400); });
    assert.equal(r.status, 'partial', JSON.stringify(r));
    assert.equal(r.tasks.status, 'written');
    for (const g of ['themes', 'tiles', 'settings']) assert.equal(r.groups[g].status, 'failed', g);
    for (const k of [THEMES_KEY, 'mp.tiles', 'mp.settings']) assert.equal(w.read(k), before[k], `${k} as before`);
    assert.equal(a.store.tasks().raw, w.read('hw.tasks'), 'the list shown equals storage');
    const filesAtUndo = fKeys(w);
    const warnsBefore = warn.mock.callCount();
    let u;
    await assert.doesNotReject(async () => { u = await finish(a.io.undo(r.undo)); });
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.equal(w.read('hw.tasks'), before['hw.tasks']);
    assert.equal(warn.mock.callCount() - warnsBefore, 1);
    assert.equal(/f_[a-z0-9]+/.test(JSON.stringify(warn.mock.calls.at(-1).arguments)), false);
    assert.deepEqual(fKeys(w), filesAtUndo);
    w.origin.failWrites(null);
    warn.mock.restore();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the backup is the hard gate', () => {
  for (const [name, make] of SCENARIOS) {
    test(`${name}: a backup put that fails (quota): stage backup, cause full, nothing written, no f_ put attempted; one that never settles: cause timeout`, async () => {
      const { w, a, kind, apply } = await make();
      const before = snapshotOf(w, a);
      w.fake.onRequest = (req) => (isBackupPut(kind)(req) ? QUOTA : undefined);
      const logFrom = w.fake.log.length;
      const r = await apply();
      w.fake.onRequest = undefined;
      assert.deepEqual({ status: r.status, stage: r.stage, cause: r.cause }, { status: 'failed', stage: 'backup', cause: 'full' });
      assert.equal(w.fake.log.slice(logFrom).some((e) => e.ops?.includes('put') && (e.keys ?? []).some((k) => String(k).startsWith('f_'))), false, 'no f_ put was attempted');
      assert.equal(keysOfKind(w, kind).length, 0);
      assertUnchanged(w, a, before, name);
      w.fake.onRequest = (req) => (isBackupPut(kind)(req) ? { kind: 'never' } : undefined);
      const r2 = await apply(11000);
      w.fake.onRequest = undefined;
      assert.deepEqual({ status: r2.status, stage: r2.stage, cause: r2.cause }, { status: 'failed', stage: 'backup', cause: 'timeout' });
      assertUnchanged(w, a, before, `${name} (never settles)`);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a put that never settles', () => {
  for (const [name, make] of SCENARIOS) {
    test(`${name}: stage put after its deadline, cause unavailable, the clean-up of its pre-chosen id started, no f_ record of the attempt`, async () => {
      const { w, a, kind, apply } = await make();
      const before = snapshotOf(w, a);
      w.fake.onRequest = (req) => (isFPut(req) ? { kind: 'never' } : undefined);
      const r = await apply(11000);
      w.fake.onRequest = undefined;
      assert.equal(r.status, 'failed', JSON.stringify(r));
      assert.equal(r.stage, 'put');
      assert.equal(r.cause, 'unavailable');
      assert.ok(r.cleanups.started >= 1, 'the clean-up of the pre-chosen id was started');
      assert.equal(keysOfKind(w, kind).length, 1);
      assertUnchanged(w, a, before, name);
    });
  }
});
