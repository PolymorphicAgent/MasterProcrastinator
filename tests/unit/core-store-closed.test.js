// tests/unit/core-store-closed.test.js (v1.2.3, fix loop 1, C3-1): a closed store writes nothing. The brief (item 1 and the review dimension) has
// every in-lock function check `isHeld` and `closed` after each `await` before it writes. Each case below starts the call whose await is the
// site, holds that await open (a `late` request of the fake IndexedDB, or a hook that waits on a gate), calls `close()` while it is held,
// lets it finish, and asserts that the store's tab made no write after the `close()` and that the call failed `closed` (or, for a call no
// one awaits, that nothing it was about to do happened).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): replace the `isDead(held)` after the
// await of `backupFromMemory`, of `respondOnLoad`'s `listBackups` and `copyBackup`, of `markerStep`'s `listBackups` and `copyBackup`, of
// `runBackupsHook`, of the load's shadow, of the migration hook, of `resetInLock`'s prerestore backup, of `runInLock`'s `fn` (the rest of the
// load) and of `shadowInLock`'s notice by `false`; the check at the start of `replaceInLock`; and, together, the entry check of `tx.patchTasks`
// with `readLoop`'s, and the entry check of `tx.patchKey` with `keyInLock`'s (each is the other's backstop).
//
// Not covered, on purpose: the entry checks of `decideOnce`, `runEventCheck`, `shadowInLock`, `resolveInLock`, `resetInLock` and `keyInLock`,
// the `isDead` half of the two `!ok || isDead(held)` waits, and `readLoop`'s first test. A lock callback is not entered once `close()` has
// aborted its request (`withTasksLock`'s guard checks the signal before `fn`), no await sits between those checks and the one before them
// in the same call, and `inLockWait` resolves `false` for a `close()`, so no ordering reaches them with `closed` set: each is a backstop of a
// check that these cases do remove.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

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

function tabOf(w, label, opts) {
  const t = w.tab(label, opts);
  stores.push(t.store);
  return t;
}

const listOf = (...items) => JSON.stringify(items);
const L0 = listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }));
const L1 = listOf(item('t_a', { title: 'a1' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }));
const shadowOf = (raw, createdAt = NOW - 2 * HOUR) => rawBackup('shadow', createdAt, { keys: { 'hw.tasks': raw, 'hw.tasksSeal': sealOf(raw) } });
const shadowKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_shadow_'));
const foreignKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_foreign_'));
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const late = (op, afterMs = 2000) => ({ op: o }) => (o === op ? { kind: 'late', afterMs } : undefined);
const gate = () => {
  let release;
  const promise = new Promise((r) => { release = r; });
  return { promise, release };
};

/** A loaded, idle store over `initial` (and `backups`); the shadow of its own load is done before the test starts holding things. */
async function openTab(w, label = 'A', hooks) {
  const t = tabOf(w, label);
  await finish(t.store.load(hooks), 400);
  await t.store.idle();
  return t;
}

/** `close()` at the call's current point, the held await finishing afterwards; resolves with the writes made after the `close()`. */
async function closeThenFinish(w, a, ms = 4000) {
  const before = storeWrites(w).length;
  const closing = a.store.close();
  await settle(ms);
  await finish(closing);
  return storeWrites(w).slice(before);
}

test('backupFromMemory: close() while the foreign backup is being put: no seal, no adoption, the call fails closed', async () => {
  const w = storeWorld({ initial: sealedLocal(L0) });
  const a = await openTab(w);
  w.fake.onRequest = late('put');
  w.origin.write('hw.tasks', L1); // an old tab's write: no seal
  const p = a.store.mutateTasks((list) => { list.find((x) => x.id === 't_a').title = 'x'; return list; });
  await settle(300);
  const after = await closeThenFinish(w, a);
  const r = await finish(p);
  assert.deepEqual([r.status, r.cause], ['failed', 'closed']);
  assert.deepEqual(after, [], 'nothing written after close()');
  assert.equal(w.read('hw.tasksSeal'), sealOf(L0), 'the old tab\'s string was not resealed');
  assert.equal(a.store.tasks().raw, L0, 'and not adopted');
});

test('backupFromMemory through the event check: close() while the foreign backup is being put leaves the seal alone', async () => {
  const w = storeWorld({ initial: sealedLocal(L0) });
  const a = await openTab(w);
  w.fake.onRequest = late('put');
  w.origin.write('hw.tasks', L1);
  await settle(300); // past the 250 ms of the event path: the decision is in its backup put
  const after = await closeThenFinish(w, a);
  assert.deepEqual(after, []);
  assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
  assert.equal(a.store.tasks().raw, L0);
});

// A load over an old tab's list (the seal is L0's, the list is L1): step 5.4's decision runs `respondOnLoad`.
const oldTabAtLoad = () => storeWorld({ initial: { 'hw.tasks': L1, 'hw.tasksSeal': sealOf(L0) }, backups: [shadowOf(L0)] });

test('respondOnLoad: close() while the shadow records are listed: nothing is copied, resealed or adopted', async () => {
  const w = oldTabAtLoad();
  const a = tabOf(w, 'A');
  w.fake.onRequest = late('getAllKeys');
  const p = a.store.load();
  await settle(400); // the 250 ms are over: the decision is listing the backups
  const after = await closeThenFinish(w, a);
  await finish(p).catch(() => {});
  assert.deepEqual(after, []);
  assert.deepEqual(foreignKeys(w), [], 'no copy of the shadow');
  assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
});

test('respondOnLoad: close() while the shadow is being copied: no reseal and no adoption', async () => {
  const w = oldTabAtLoad();
  const a = tabOf(w, 'A');
  w.fake.onRequest = late('put');
  const p = a.store.load();
  await settle(400);
  const after = await closeThenFinish(w, a);
  await finish(p).catch(() => {});
  assert.deepEqual(after, []);
  assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
});

// A load over an unhandled marker 30 h old (past the hold): step 5.3 copies the shadow, writes H and removes the marker.
const withMarker = () => storeWorld({
  initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': String(NOW - 30 * HOUR) },
  backups: [shadowOf(L0, NOW - 40 * HOUR)],
});

test('markerStep: close() while the backups are listed: no copy, no H, the marker stays', async () => {
  const w = withMarker();
  const a = tabOf(w, 'A');
  w.fake.onRequest = late('getAllKeys');
  const p = a.store.load();
  await settle(300);
  const after = await closeThenFinish(w, a);
  await finish(p).catch(() => {});
  assert.deepEqual(after, []);
  assert.deepEqual(foreignKeys(w), []);
  assert.equal(w.read('mp.sealBrokenHandled'), null);
  assert.equal(w.read('hw.tasksSealBroken'), String(NOW - 30 * HOUR));
});

test('markerStep: close() while the foreign copy is being put: no H and the marker stays (the next load copies it)', async () => {
  const w = withMarker();
  const a = tabOf(w, 'A');
  w.fake.onRequest = late('put');
  const p = a.store.load();
  await settle(300);
  const after = await closeThenFinish(w, a);
  await finish(p).catch(() => {});
  assert.deepEqual(after, []);
  assert.equal(w.read('mp.sealBrokenHandled'), null);
  assert.equal(w.read('hw.tasksSealBroken'), String(NOW - 30 * HOUR));
});

test('runBackupsHook: close() while the hook runs: the load goes no further (no shadow, never ready)', async () => {
  const w = storeWorld({ initial: sealedLocal(L0) });
  const g = gate();
  const a = tabOf(w, 'A');
  const calls = [];
  const p = a.store.load({ backups: () => g.promise, migrate: async () => { calls.push('migrate'); return { ok: true }; } });
  await settle(300);
  const before = storeWrites(w).length;
  const closing = a.store.close();
  g.release({ ok: true });
  await settle(2000);
  await finish(closing);
  await finish(p).catch(() => {});
  assert.deepEqual(storeWrites(w).slice(before), []);
  assert.deepEqual(shadowKeys(w), [], 'no shadow of this load');
  assert.deepEqual(calls, [], 'no migration');
  assert.equal(a.store.state().phase, 'closed');
});

test('the load\'s shadow: close() while it is put: the migration hook does not run and the store does not become ready', async () => {
  const w = storeWorld({ initial: sealedLocal(L0) });
  const a = tabOf(w, 'A');
  const calls = [];
  w.fake.onRequest = late('put');
  const p = a.store.load({ migrate: async () => { calls.push('migrate'); return { ok: true }; } });
  await settle(300);
  await closeThenFinish(w, a);
  await finish(p).catch(() => {});
  assert.deepEqual(calls, []);
  assert.equal(a.store.state().phase, 'closed');
});

test('the migration hook: close() while it runs: the store does not become ready', async () => {
  const w = storeWorld({ initial: sealedLocal(L0) });
  const g = gate();
  const a = tabOf(w, 'A');
  const p = a.store.load({ migrate: () => g.promise });
  await settle(300);
  const closing = a.store.close();
  g.release({ ok: true });
  await settle(2000);
  await finish(closing);
  await finish(p).catch(() => {});
  assert.equal(a.store.state().phase, 'closed');
});

test('resetInLock: close() while the prerestore backup is put: the malformed key is not removed, the result is failed closed', async () => {
  const w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.tiles': 'nope' } });
  const a = await openTab(w);
  w.fake.onRequest = late('put');
  const p = a.store.resetGroup('mp.tiles');
  await settle(500);
  const after = await closeThenFinish(w, a);
  const r = await finish(p);
  assert.deepEqual([r.status, r.cause], ['failed', 'closed']);
  assert.deepEqual(after, []);
  assert.equal(w.read('mp.tiles'), 'nope');
});

test('run: close() while fn waits after replaceTasks: the rest of the load does not run (no shadow, no ready)', async () => {
  const w = storeWorld({ initial: { 'hw.tasks': '{' } });
  const a = tabOf(w, 'A');
  const st = await finish(a.store.load(), 400);
  assert.deepEqual([st.phase, st.readOnly], ['read-only', 'unreadable']);
  const g = gate();
  const p = a.store.run('replace', async (tx) => {
    const r = tx.replaceTasks([item('t_a')]);
    await g.promise;
    return r;
  }, { allowUnreadable: true });
  await settle(100);
  const closing = a.store.close();
  g.release();
  await settle(2000);
  await finish(closing);
  await finish(p).catch(() => {});
  assert.deepEqual(shadowKeys(w), [], 'the rest of the load took no shadow');
  assert.equal(a.store.state().phase, 'closed');
});

test('replaceInLock: replaceTasks after close() writes nothing and fails closed', async () => {
  const w = storeWorld({ initial: sealedLocal(L0) });
  const a = await openTab(w);
  const g = gate();
  let result;
  const p = a.store.run('replace', async (tx) => {
    await g.promise;
    result = tx.replaceTasks([item('t_z')]);
    return result;
  });
  await settle(100);
  const before = storeWrites(w).length;
  const closing = a.store.close();
  g.release();
  await settle(1000);
  await finish(closing);
  await finish(p).catch(() => {});
  assert.deepEqual([result.status, result.cause], ['failed', 'closed']);
  assert.deepEqual(storeWrites(w).slice(before), []);
  assert.equal(w.read('hw.tasks'), L0);
});

test('shadowInLock: close() while the shadow put runs to its deadline: no backup-failed notice on the closed store', async () => {
  const w = storeWorld({ initial: sealedLocal(L0) });
  const a = await openTab(w);
  await finish(a.store.updateItem('t_a', { title: 'x' }));
  w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
  await settle(5500); // the debounce is over: the shadow put is in flight and never completes
  const closing = a.store.close();
  await settle(15000); // the put's own deadline passes: it fails 'timeout'
  await finish(closing);
  assert.deepEqual(a.store.state().notices.map((n) => n.id), []);
});

// The tx's own methods after a close() (the run's fn kept going): each is protected by its own entry check and, behind it, by the check of
// the function it calls (`readLoop`, `keyInLock`); the pair is what the mutations in the header remove together.
for (const [name, call, key] of [
  ['tx.patchTasks', (tx) => tx.patchTasks((list) => { list[0].title = 'z'; return list; }), 'hw.tasks'],
  ['tx.patchKey', (tx) => tx.patchKey('mp.tiles', () => ({ colors: ['#ffffff'], icons: [] })), 'mp.tiles'],
]) {
  test(`${name} after close() writes nothing and fails closed`, async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const g = gate();
    let result;
    const p = a.store.run('after-close', async (tx) => {
      await g.promise;
      result = await call(tx);
      return result;
    });
    await settle(100);
    const before = storeWrites(w).length;
    const closing = a.store.close();
    g.release();
    await settle(1000);
    await finish(closing);
    await finish(p).catch(() => {});
    assert.deepEqual([result.status, result.cause], ['failed', 'closed']);
    assert.deepEqual(storeWrites(w).slice(before), []);
    assert.equal(w.read(key), key === 'hw.tasks' ? L0 : null);
  });
}
