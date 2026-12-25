// tests/unit/core-store-cleanup.test.js (v1.7.3, brief item 2): the store's three calls over cleanup.js, `findUnusedFiles`, `deleteUnusedFiles`
// and `cleanupInfo`: the gate, the second look at `hw.schema` in the lock, the pending counts, and that a look or a press leaves the store's
// own work (its events, the `shadow`) alone. The rules of the look and the press themselves are tests/unit/core-cleanup.test.js'.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): `tasksWrite: false`, `needsFiles` left
// out or `backupDelete: true` in the two gates; no `schemaNewerNow` in `filesPipeline`; the calls counted as `background`; `scannedAt` not
// checked, or not passed on; `cleanupInfo` through the pipeline.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { sealedLocal } from '../helpers/seal.js';
import { finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { LOCK_GEN_KEY, withTasksLock } from '../../src/core/adapters.js';
import { SHADOW_DEBOUNCE_MS } from '../../src/core/store.js';

const NOW = 1_800_000_000_000;
const DAY = 24 * 3_600_000;
const LOOK = 'mp.cleanupCandidates';
const L0 = JSON.stringify([item('t_a')]);
const OLD = NOW - 2 * DAY;
const FOUND = JSON.stringify({ scannedAt: OLD, bytes: 6, ids: ['f_free'] });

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

const MIGRATED = (extra = {}) => ({ ...sealedLocal(L0), 'hw.schema': '2', ...extra });
const worldOf = (extra = {}) => storeWorld({ initial: MIGRATED(extra), files: ['f_free'], backups: [rawBackup('daily', NOW - DAY)] });
function tabOf(w, opts) {
  const t = w.tab('A', opts);
  stores.push(t.store);
  return t;
}
async function openTab(w, { opts, hooks } = {}) {
  const t = tabOf(w, opts);
  await finish(t.store.load(hooks), 400);
  await finish(t.store.idle(), 400);
  return t;
}
const shot = (w) => Object.fromEntries([...w.origin.map].filter(([k]) => k !== LOCK_GEN_KEY));
/** Both calls, by name. */
const CALLS = { findUnusedFiles: (a) => a.store.findUnusedFiles(), deleteUnusedFiles: (a) => a.store.deleteUnusedFiles(OLD) };

/** Both calls refused (or failed) as `expected` says, and nothing of the storage moved. */
async function neither(w, a, expected) {
  for (const [name, call] of Object.entries(CALLS)) {
    const [before, from] = [shot(w), w.fake.log.length];
    const r = await finish(call(a), 400);
    assert.deepEqual([r.status, r.reason ?? r.cause, r.why], [...expected, undefined].slice(0, 3), name);
    assert.deepEqual(r.ctx, {}, name);
    assert.deepEqual(shot(w), before, name);
    assert.deepEqual(w.fake.log.slice(from).filter((e) => e.mode === 'readwrite'), [], name);
  }
}

describe('findUnusedFiles and deleteUnusedFiles', () => {
  test('the look, a day, the press, a day and maintain: the file goes; no event, no shadow', async () => {
    const w = worldOf();
    const a = await openTab(w);
    const events = [];
    a.store.on('change', (e) => events.push(e));
    a.store.on('state', (s) => events.push(s));
    const from = w.fake.log.length;
    const found = await finish(a.store.findUnusedFiles());
    assert.deepEqual(found, { status: 'written', count: 1, bytes: 6, scannedAt: NOW, ctx: {} });
    assert.deepEqual(await finish(a.store.deleteUnusedFiles(NOW)), { status: 'refused', reason: 'too-early', ctx: {} });
    await settle(DAY, DAY);
    assert.deepEqual(await finish(a.store.deleteUnusedFiles(NOW - 1)), { status: 'refused', reason: 'changed', ctx: {} });
    assert.deepEqual(await finish(a.store.deleteUnusedFiles(NOW)), { status: 'written', queued: 1, kept: 0, gone: 0, after: NOW + 2 * DAY, ctx: {} });
    await settle(SHADOW_DEBOUNCE_MS + 100);
    assert.deepEqual(w.fake.log.slice(from).filter((e) => e.mode === 'readwrite'), []);
    assert.deepEqual(events, []);
    assert.deepEqual(await finish(a.store.cleanupInfo()), { waiting: { count: 1, bytes: 6, after: NOW + 2 * DAY }, found: null, reason: null });
    await settle(DAY, DAY);
    const { process } = await finish(a.store.maintain());
    assert.deepEqual(process.deleted, ['f_free']);
    assert.equal(w.record('f_free'), undefined);
  });

  test('before the load and after close: refused', async () => {
    const w = worldOf({ [LOOK]: FOUND });
    const a = tabOf(w);
    await neither(w, a, ['refused', 'not-loaded']);
    await finish(a.store.load(), 400);
    await finish(a.store.close(), 400);
    await neither(w, a, ['refused', 'closed']);
  });

  test('every read-only state refuses, unlike Delete a backup', async () => {
    for (const [extra, hooks, why] of [
      [{}, { backups: async () => ({ ok: false }) }, 'first-load'], [{ 'hw.tasks': '{"no":1}' }, undefined, 'unreadable'], [{ 'hw.schema': '3' }, undefined, 'schema-newer'],
    ]) {
      const w = worldOf({ [LOOK]: FOUND, ...extra });
      const a = await openTab(w, { hooks });
      assert.equal(a.store.state().readOnly, why);
      await neither(w, a, ['refused', 'read-only', why]);
    }
  });

  test('an open old-tab question refuses', async () => {
    const w = worldOf({ [LOOK]: FOUND });
    const a = await openTab(w);
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    w.origin.write('hw.tasks', JSON.stringify([item('t_a', { title: 'old' })]));
    await settle(400);
    w.fake.onRequest = undefined;
    assert.ok(a.store.state().pendingForeign !== null);
    await neither(w, a, ['refused', 'foreign-pending']);
  });

  test('no file store: refused files', async () => {
    const w = worldOf({ [LOOK]: FOUND });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = await openTab(w);
    await neither(w, a, ['refused', 'files']);
    for (const call of Object.values(CALLS)) assert.equal((await finish(call(a))).cause, 'unavailable', "the gate's own answer, before the lock");
  });

  for (const [name, call] of Object.entries(CALLS)) {
    test(`${name}: a newer hw.schema stored after the load refuses in the lock, and the store is read-only`, async () => {
      const w = worldOf({ [LOOK]: FOUND });
      const a = await openTab(w);
      w.origin.write('hw.schema', '3');
      const before = shot(w);
      const r = await finish(call(a));
      assert.deepEqual([r.status, r.reason, r.why], ['refused', 'read-only', 'schema-newer']);
      assert.deepEqual(shot(w), before);
      assert.equal(a.store.state().readOnly, 'schema-newer');
    });

    test(`${name}: counted as a save while it runs, so an update's reload waits for it`, async () => {
      const w = worldOf({ [LOOK]: FOUND });
      const a = await openTab(w);
      let release;
      const hold = withTasksLock(() => new Promise((res) => { release = res; }));
      await settle(0);
      const running = call(a);
      assert.deepEqual([a.store.pending().save, a.store.pending().total], [1, 1]);
      release();
      await finish(hold);
      assert.equal((await finish(running)).status, 'written');
      assert.equal(a.store.pending().total, 0);
    });
  }

  test('a scannedAt that is no safe integer is a TypeError that names the function', async () => {
    const w = worldOf({ [LOOK]: FOUND });
    const a = await openTab(w);
    for (const bad of [undefined, null, String(OLD), NaN, 1.5, {}]) await assert.rejects(a.store.deleteUnusedFiles(bad), /^TypeError: deleteUnusedFiles: scannedAt /);
    assert.equal(w.read(LOOK), FOUND);
  });
});

describe('cleanupInfo', () => {
  test('it answers while the lock is held elsewhere, in a read-only store too, and writes nothing', async () => {
    const w = worldOf({ [LOOK]: FOUND, 'mp.pendingDeletes': JSON.stringify([{ id: 'f_free', notBefore: NOW + 5 }]) });
    const a = await openTab(w, { hooks: { backups: async () => ({ ok: false }) } });
    let release;
    const hold = withTasksLock(() => new Promise((res) => { release = res; }));
    await settle(0);
    const before = Object.fromEntries(w.origin.map);
    assert.deepEqual(await finish(a.store.cleanupInfo()), {
      waiting: { count: 1, bytes: 6, after: NOW + 5 }, found: { count: 1, bytes: 6, scannedAt: OLD, readyAt: OLD + DAY }, reason: null,
    });
    assert.deepEqual(Object.fromEntries(w.origin.map), before);
    assert.equal(a.store.pending().total, 0);
    release();
    await finish(hold);
  });

  test('before the file store is open, and after close: waiting is null, the reason files, no rejection', async () => {
    const w = worldOf({ [LOOK]: FOUND });
    const a = tabOf(w);
    const early = await finish(a.store.cleanupInfo());
    assert.deepEqual([early.waiting, early.reason, early.found.count], [null, 'files', 1]);
    await finish(a.store.load(), 400);
    await finish(a.store.close(), 400);
    const late = await finish(a.store.cleanupInfo());
    assert.deepEqual([late.waiting, late.reason], [null, 'files']);
  });
});
