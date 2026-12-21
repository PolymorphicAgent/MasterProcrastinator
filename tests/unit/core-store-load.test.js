// tests/unit/core-store-load.test.js (v1.2.3, part 3a, brief items 6, 7, 14, 17): the store's load, over v1.2.1's fakes with the real adapters
// (tests/helpers/store-world.js), `mock.timers` driving the store's timers, the fakes' delays and the lock guard's pauses on one clock.
// Where a case needs classic 1.1 to act on the shared storage (`classicLoad`), classic's own js/store.js runs over a copy of it.
//
// Part 3a: where a case edits, it uses `mutateTasks` with a written-out `apply` (a title patch by id); no operation of part 3b is used.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): open the file store before reading
// `hw.tasks`; empty the shown list when the open fails; write the seal on a mismatch without waiting; treat an unreadable list as empty; take
// the load's shadow while a marker is set; copy the shadow without checking `mp.sealBrokenHandled` (test 10 gets two records); clear the marker
// within 24 h; reseal when the shadow can't be copied; run `migrate` before the shadow; count `changedSince` by `createdAt`; record an unpaired
// list event while the memory is `null` (test 6's first case fails); offer `oneClickRestore` from a load's shadow; copy the shadow again in
// step 5.4 after step 5.3 copied it (two records); give up the load after a `StaleReadError`; treat an unreadable `b_shadow_` key as "no
// shadow"; treat a `''` seal as missing; adopt a readable list out of 'unreadable' without running the hooks; give the load a lock deadline
// (the three-store case fails); take the load decision's marker baseline as `null` (test 6's third case gets a `b_foreign_` record); skip
// `mp.sealBrokenHandled` in a load decision confirmed by a new marker (the second load gets a second record).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicLoad, finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY, LOCK_RECEIPT_PREFIX, withTasksLock } from '../../src/core/adapters.js';
import { BUSY_AFTER_MS, LOCK_WAIT_MS, SEAL_REREAD_MS } from '../../src/core/store.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const stores = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  // a store's background work (the maintenance, a shadow) may still hold the lock: close and let it end, or the next test waits for it
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // a lock a test held itself and ended: nothing more to wait for
  }
  mock.timers.reset();
});

/** A store over the world's tab, closed after the test. */
function tabOf(w, label, opts) {
  const t = w.tab(label, opts);
  stores.push(t.store);
  return t;
}

const listOf = (...items) => JSON.stringify(items);
const L0 = listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }));
const L1 = listOf(item('t_a', { title: 'a1' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }), item('t_d', { title: 'd' }));
const L2 = listOf(item('t_a', { title: 'a2' }), item('t_b', { title: 'b2' }));
const titleEdit = (id, title) => (list) => {
  list.find((x) => x.id === id).title = title;
  return list;
};
const gen = (n) => String(n).padStart(16, '0');
const noticeIds = (st) => st.notices.map((n) => n.id);
const foreignKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_foreign_'));
const shadowKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_shadow_'));

/** A `shadow` record holding `raw` sealed, made at `createdAt`. */
const shadowOf = (raw, createdAt = NOW - 2 * HOUR) => rawBackup('shadow', createdAt, { keys: { 'hw.tasks': raw, 'hw.tasksSeal': sealOf(raw) } });

/** Hold the `mp.tasks` lock until the returned `release()` is called. */
function holdLock() {
  let release;
  const gate = new Promise((r) => { release = r; });
  const held = withTasksLock(() => gate);
  return { release, held };
}

/** A Storage wrapper that records every call (reads and writes) in `calls`. */
function recording(calls) {
  return (st) => ({
    get length() { return st.length; },
    key: (i) => st.key(i),
    getItem: (k) => { calls.push(`get:${k}`); return st.getItem(k); },
    setItem: (k, v) => { calls.push(`set:${k}`); return st.setItem(k, v); },
    removeItem: (k) => { calls.push(`remove:${k}`); return st.removeItem(k); },
  });
}

const loadAll = async (t, advanceMs = 0) => finish(t.store.load(), advanceMs);

describe('the order of the load (B23)', () => {
  test('hw.tasks is read before the file store is opened, and the list shows while the open is still pending', async () => {
    const calls = [];
    const w = storeWorld({ initial: sealedLocal(L0) });
    w.fake.onOpen = () => {
      calls.push('open');
      return { kind: 'never' };
    };
    const a = tabOf(w, 'A', { wrap: recording(calls), openTimeoutMs: 5000 });
    const p = a.store.load();
    await settle(0);
    assert.ok(calls.indexOf('get:hw.tasks') !== -1 && calls.indexOf('open') !== -1);
    assert.ok(calls.indexOf('get:hw.tasks') < calls.indexOf('open'), 'hw.tasks is read first');
    assert.equal(a.store.state().phase, 'loading');
    assert.equal(a.store.state().files, 'opening');
    assert.deepEqual(a.store.tasks().views.map((v) => v.id), ['t_a', 't_b', 't_c'], 'the fixture shows while the open is pending');
    assert.equal(a.store.tasks().raw, L0);
    await finish(p, 6000);
  });
});

describe('a failed or slow open (§7 test 8, B23)', () => {
  for (const [name, rule, cause] of [
    ['an open that rejects', { kind: 'error', name: 'UnknownError' }, 'unavailable'],
    ['an open that never settles', { kind: 'never' }, 'timeout'],
  ]) {
    test(`${name}: the list loads, nothing is written, file-free edits work, files are refused`, async () => {
      const w = storeWorld({ initial: sealedLocal(L0) });
      w.fake.onOpen = () => rule;
      const a = tabOf(w, 'A');
      const p = a.store.load();
      await settle(100);
      if (cause === 'timeout') {
        assert.equal(a.store.state().phase, 'loading');
        const early = await finish(a.store.mutateTasks(titleEdit('t_a', 'early')));
        assert.deepEqual([early.status, early.reason], ['refused', 'not-loaded'], 'before the timeout an edit is refused');
      }
      const st = await finish(p, 6000);
      assert.equal(st.phase, 'ready');
      assert.equal(st.files, 'unavailable');
      assert.equal(st.filesCause, cause);
      assert.ok(noticeIds(st).includes('files'));
      assert.deepEqual(st.notices.find((n) => n.id === 'files').cause, cause);
      assert.deepEqual(a.store.tasks().views.map((v) => v.id), ['t_a', 't_b', 't_c'], 'the shown list is never emptied');
      assert.equal(w.origin.log.length, 0, 'the load wrote nothing');
      assert.equal(a.store.fileStore(), null);
      const refused = await finish(a.store.mutateTasks(titleEdit('t_a', 'x'), { needsFiles: true }));
      assert.deepEqual([refused.status, refused.reason, refused.cause], ['refused', 'files', cause]);
      assert.equal(w.origin.log.length, 0);
      const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'edited')));
      assert.equal(r.status, 'written');
      const keys = w.origin.log.map((e) => e.key);
      assert.deepEqual(keys, ['hw.tasksSeal', 'hw.tasks', LOCK_GEN_KEY], 'seal first, then the list, then the counter');
      assert.equal(JSON.parse(w.read('hw.tasks'))[0].title, 'edited');
      assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
    });
  }
});

describe('the load against another tab that is writing (§7 test 6)', () => {
  test('a seal that landed before the load and a list that lands 100 ms into it: adopted, no foreign backup', async () => {
    const w = storeWorld({ initial: sealedLocal(L1), backups: [shadowOf(L0)] });
    const a = tabOf(w, 'A');
    w.origin.write('hw.tasksSeal', sealOf(L2)); // the list is still L1
    await settle(0); // the seal event is delivered before load() subscribes
    const p = a.store.load();
    await settle(100);
    w.origin.write('hw.tasks', L2);
    const st = await finish(p, 400);
    assert.equal(st.phase, 'ready');
    assert.equal(a.store.tasks().raw, L2);
    assert.deepEqual(st.notices.filter((n) => n.kind === 'foreign' || n.kind === 'foreign-unsaved'), []);
    assert.deepEqual(foreignKeys(w), []);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L2));
  });

  test('the seal event delivered after the subscription (a complete pair): the same', async () => {
    const w = storeWorld({ initial: sealedLocal(L1), backups: [shadowOf(L0)] });
    const a = tabOf(w, 'A');
    const p = a.store.load();
    w.origin.write('hw.tasksSeal', sealOf(L2));
    await settle(100);
    w.origin.write('hw.tasks', L2);
    const st = await finish(p, 400);
    assert.equal(a.store.tasks().raw, L2);
    assert.deepEqual(st.notices.filter((n) => n.kind === 'foreign' || n.kind === 'foreign-unsaved'), []);
    assert.deepEqual(foreignKeys(w), []);
  });

  test('with a handled marker in place (1 h old) and a shadow: the same, no record and no notice', async () => {
    const M = String(NOW - HOUR);
    const w = storeWorld({ initial: { ...sealedLocal(L1), 'hw.tasksSealBroken': M, 'mp.sealBrokenHandled': M }, backups: [shadowOf(L0)] });
    const a = tabOf(w, 'A');
    w.origin.write('hw.tasksSeal', sealOf(L2));
    await settle(0);
    const p = a.store.load();
    await settle(100);
    w.origin.write('hw.tasks', L2);
    const st = await finish(p, 400);
    assert.equal(a.store.tasks().raw, L2);
    assert.deepEqual(foreignKeys(w), [], 'the marker that is merely still present never turns the race into a backup');
    assert.deepEqual(st.notices.filter((n) => ['foreign', 'foreign-unsaved', 'marker'].includes(n.kind)), []);
  });

  test('a marker that appears during the 250 ms (a classic load resealed an old write): one foreign copy of the shadow, H written, a second load is quiet', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), backups: [shadowOf(L0)] });
    w.origin.write('hw.tasks', L1); // an old tab's write: the seal stays L0's
    const a = tabOf(w, 'A');
    const p = a.store.load();
    await settle(50);
    await classicLoad(w); // classic's marker M2 and its reseal
    const M2 = w.read('hw.tasksSealBroken');
    assert.equal(M2, String(NOW + 50));
    const st = await finish(p, 400);
    assert.equal(st.phase, 'ready');
    assert.equal(foreignKeys(w).length, 1);
    assert.equal(w.read('mp.sealBrokenHandled'), M2);
    const f = st.notices.find((n) => n.kind === 'foreign');
    assert.ok(f, 'the foreign notice');
    assert.equal(f.source, 'shadow');
    assert.equal(a.store.tasks().raw, L1);
    await a.store.close();
    const b = tabOf(w, 'B');
    const st2 = await loadAll(b);
    assert.equal(foreignKeys(w).length, 1, 'no second record');
    assert.deepEqual(st2.notices.filter((n) => ['foreign', 'marker'].includes(n.kind)), []);
  });
});

describe('an old write with no tab open (§7 test 3 on load)', () => {
  test('the shadow becomes one foreign record, the seal is repaired, the list adopted, no one-click Restore', async () => {
    const shadow = shadowOf(L0, NOW - 2 * HOUR);
    const edited = listOf(item('t_a', { updatedAt: NOW - HOUR }), item('t_b', { updatedAt: NOW - 3 * HOUR }), item('t_c', { updatedAt: NOW - 1000 }));
    const w = storeWorld({ initial: sealedLocal(L0), backups: [shadow] });
    w.origin.write('hw.tasks', edited);
    const a = tabOf(w, 'A');
    const st = await loadAll(a, 400);
    assert.equal(st.phase, 'ready');
    const keys = foreignKeys(w);
    assert.equal(keys.length, 1);
    assert.equal(keys[0], `b_foreign_${shadow.createdAt}`, 'the copy keeps the shadow date');
    assert.equal(w.read('hw.tasksSeal'), sealOf(edited));
    assert.equal(a.store.tasks().raw, edited);
    const f = st.notices.find((n) => n.kind === 'foreign');
    assert.deepEqual({ ...f }, {
      id: `foreign:${keys[0]}`, kind: 'foreign', backupId: keys[0], source: 'shadow', at: f.at, shadowAt: shadow.createdAt, changedSince: 2, oneClickRestore: false,
    });
    assert.deepEqual(await w.blobKeys(keys[0]), { 'hw.tasks': L0, 'hw.tasksSeal': sealOf(L0) });
  });

  test('with no shadow: the notice has no backup and no count, the list is adopted and resealed', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    w.origin.write('hw.tasks', L1);
    const a = tabOf(w, 'A');
    const st = await loadAll(a, 400);
    const f = st.notices.find((n) => n.kind === 'foreign');
    assert.equal(f.id, 'foreign:none');
    assert.deepEqual([f.backupId, f.changedSince, f.oneClickRestore, f.source], [null, null, false, 'shadow']);
    assert.equal(a.store.tasks().raw, L1);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
    assert.deepEqual(foreignKeys(w), []);
  });

  test('a shadow record that cannot be read is not "no shadow": pending from the shadow, no seal written, tasks refused', async () => {
    const shadow = shadowOf(L0);
    const w = storeWorld({ initial: sealedLocal(L0), backups: [shadow] });
    w.origin.write('hw.tasks', L1);
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === shadow.id ? { kind: 'error', name: 'UnknownError' } : undefined);
    const a = tabOf(w, 'A');
    const st = await loadAll(a, 400);
    assert.equal(st.phase, 'ready');
    assert.deepEqual({ ...st.pendingForeign }, { source: 'shadow', cause: 'unreadable' });
    assert.deepEqual(w.writesOf('hw.tasksSeal'), []);
    assert.deepEqual(foreignKeys(w), []);
    const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')));
    assert.deepEqual([r.status, r.reason], ['refused', 'foreign-pending']);
  });

  test('with the file store failing: no seal written, pending from the shadow, tasks refused, Keep writes the marker then the seal, the next load copies the shadow', async () => {
    const shadow = shadowOf(L0);
    const w = storeWorld({ initial: sealedLocal(L0), backups: [shadow] });
    w.origin.write('hw.tasks', L1);
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = tabOf(w, 'A');
    const st = await loadAll(a, 400);
    assert.equal(st.phase, 'ready');
    assert.deepEqual(w.writesOf('hw.tasksSeal'), [], 'no seal is written');
    assert.equal(st.pendingForeign.source, 'shadow');
    assert.ok(noticeIds(st).includes('foreign-unsaved'));
    assert.equal(a.store.tasks().raw, L1, 'the old tab list shows for display');
    const edit = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')));
    assert.deepEqual([edit.status, edit.reason], ['refused', 'foreign-pending']);
    const put = await finish(a.store.resolveForeign('putBack'));
    assert.deepEqual([put.status, put.reason], ['refused', 'no-memory']);
    const keep = await finish(a.store.resolveForeign('keep'));
    assert.equal(keep.status, 'written');
    const order = w.origin.log.filter((e) => e.tab !== null).map((e) => e.key);
    assert.deepEqual(order.slice(0, 2), ['hw.tasksSealBroken', 'hw.tasksSeal'], 'the marker, then the seal');
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
    assert.equal(a.store.state().pendingForeign, null);
    assert.equal(a.store.tasks().raw, L1);
    await a.store.close();
    w.fake.onOpen = undefined;
    const b = tabOf(w, 'B');
    const st2 = await loadAll(b);
    assert.equal(foreignKeys(w).length, 1, 'the next load with files copies the shadow');
    assert.ok(st2.notices.find((n) => n.kind === 'marker'));
    assert.equal(w.read('mp.sealBrokenHandled'), w.read('hw.tasksSealBroken'));
  });
});

describe('the marker across a v2 session and classic (§7 test 5)', () => {
  test('the marker becomes one foreign backup with the count of items changed since, once, and is cleared after 24 h', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = tabOf(w, 'A');
    await loadAll(a);
    const e = await finish(a.store.mutateTasks(titleEdit('t_a', 'v2 edit')));
    assert.equal(e.status, 'written');
    await settle(5000);
    const shadows = shadowKeys(w);
    assert.equal(shadows.length, 1);
    const shadowAt = Number(shadows[0].slice('b_shadow_'.length));
    await a.store.close();
    const v2list = w.read('hw.tasks');
    // an old write, then classic's own load (the marker and the reseal)
    const oldList = JSON.parse(v2list);
    oldList[1].title = 'old tab edit';
    w.origin.write('hw.tasks', JSON.stringify(oldList));
    await classicLoad(w);
    const M = w.read('hw.tasksSealBroken');
    assert.equal(M, String(NOW + 5000));
    // two classic 1.1 edits after the marker: sealed outside writes, whose items carry updatedAt = marker + 1 h
    const stamped = JSON.parse(w.read('hw.tasks'));
    stamped[0].updatedAt = Number(M) + HOUR;
    stamped[2].updatedAt = Number(M) + HOUR;
    const edited = JSON.stringify(stamped);
    w.origin.write('hw.tasksSeal', sealOf(edited));
    w.origin.write('hw.tasks', edited);
    const b = tabOf(w, 'B');
    const st = await loadAll(b);
    assert.equal(foreignKeys(w).length, 1);
    assert.equal(foreignKeys(w)[0], `b_foreign_${shadowAt}`, 'the copy keeps the shadow date');
    assert.equal(w.read('mp.sealBrokenHandled'), M);
    const m = st.notices.find((n) => n.kind === 'marker');
    assert.deepEqual({ ...m }, { id: 'marker', kind: 'marker', markerAt: Number(M), shadowAt, changedSince: 2, backupId: foreignKeys(w)[0] });
    assert.equal('oneClickRestore' in m, false);
    assert.equal(w.read('hw.tasksSealBroken'), M, 'within 24 h the marker stays');
    await b.store.close();
    // a second load within 24 h: nothing new
    const c = tabOf(w, 'C');
    const st2 = await loadAll(c);
    assert.equal(foreignKeys(w).length, 1);
    assert.deepEqual(st2.notices.filter((n) => ['foreign', 'marker'].includes(n.kind)), []);
    assert.equal(w.read('hw.tasksSealBroken'), M);
    await c.store.close();
    // 24 h and 1 ms after the marker: both are removed, the marker first
    mock.timers.setTime(Number(M) + DAY + 1);
    const before = w.origin.log.length;
    const d = tabOf(w, 'D');
    await loadAll(d);
    assert.equal(w.read('hw.tasksSealBroken'), null);
    assert.equal(w.read('mp.sealBrokenHandled'), null);
    const removed = w.origin.log.slice(before).filter((x) => x.op === 'remove').map((x) => x.key);
    assert.deepEqual(removed, ['hw.tasksSealBroken', 'mp.sealBrokenHandled']);
  });
});

describe('several tabs load at once (§7 test 10)', () => {
  test('a marker and one shadow: one foreign record, one marker notice, H written once', async () => {
    const M = String(NOW - 1000);
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': M }, backups: [shadowOf(L0)] });
    const a = tabOf(w, 'A');
    const b = tabOf(w, 'B');
    const [sa, sb] = await finish(Promise.all([a.store.load(), b.store.load()]), 200);
    assert.equal(sa.phase, 'ready');
    assert.equal(sb.phase, 'ready');
    assert.equal(foreignKeys(w).length, 1);
    assert.equal([sa, sb].filter((s) => s.notices.some((n) => n.kind === 'marker')).length, 1);
    assert.equal(w.writesOf('mp.sealBrokenHandled').length, 1);
    assert.equal(w.read('mp.sealBrokenHandled'), M);
  });

  test('three stores load at once with the first one slowed past 20 s of mocked IndexedDB time (reads of 9 s each, under the 10 s deadline): all ready, one foreign record', async () => {
    const M = String(NOW - 1000);
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': M }, backups: [shadowOf(L0)] });
    w.fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'late', afterMs: 9000 } : undefined);
    const ts = ['A', 'B', 'C'].map((l) => tabOf(w, l));
    const states = await finish(Promise.all(ts.map((t) => t.store.load())), 90000);
    assert.deepEqual(states.map((s) => s.phase), ['ready', 'ready', 'ready']);
    assert.equal(foreignKeys(w).length, 1);
  });
});

describe('the marker step (item 7)', () => {
  const M = String(NOW - 1000);
  const seeded = (extra = {}, backups = [shadowOf(L0)]) => storeWorld({ initial: { ...sealedLocal(L0), ...extra }, backups });

  test('no shadow: H is written, no notice and no record, the marker stays within 24 h', async () => {
    const w = seeded({ 'hw.tasksSealBroken': M }, []);
    const a = tabOf(w, 'A');
    const st = await loadAll(a);
    assert.equal(w.read('mp.sealBrokenHandled'), M);
    assert.deepEqual(foreignKeys(w), []);
    assert.equal(st.notices.length, 0);
    assert.equal(w.read('hw.tasksSealBroken'), M);
  });

  test('the file store failing: nothing is written, the marker stays', async () => {
    const w = seeded({ 'hw.tasksSealBroken': M });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = tabOf(w, 'A');
    await loadAll(a);
    assert.equal(w.origin.log.length, 0);
    assert.equal(w.read('hw.tasksSealBroken'), M);
  });

  test('a put that fails: backup-failed foreign, H not written, the marker stays', async () => {
    const w = seeded({ 'hw.tasksSealBroken': M });
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const a = tabOf(w, 'A');
    const st = await loadAll(a);
    assert.equal(st.phase, 'ready');
    const n = st.notices.find((x) => x.id === 'backup-failed:foreign');
    assert.deepEqual([n.kind, n.cause], ['foreign', 'full']);
    assert.equal(w.read('mp.sealBrokenHandled'), null);
    assert.equal(w.read('hw.tasksSealBroken'), M);
    assert.deepEqual(foreignKeys(w), []);
  });

  for (const filesFail of [false, true]) {
    test(`H without a marker is removed${filesFail ? ' with the file store failing too' : ''}`, async () => {
      const w = seeded({ 'mp.sealBrokenHandled': '123' });
      if (filesFail) w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
      const a = tabOf(w, 'A');
      await loadAll(a);
      assert.equal(w.read('mp.sealBrokenHandled'), null);
      assert.deepEqual(foreignKeys(w), []);
    });
  }

  test("a marker 'x' is handled and cleared in the same load", async () => {
    const w = seeded({ 'hw.tasksSealBroken': 'x' });
    const a = tabOf(w, 'A');
    const st = await loadAll(a);
    assert.equal(foreignKeys(w).length, 1);
    assert.ok(st.notices.find((n) => n.kind === 'marker'));
    assert.equal(w.read('hw.tasksSealBroken'), null);
    assert.equal(w.read('mp.sealBrokenHandled'), null);
  });

  test('a marker 25 h in the future is cleared once handled', async () => {
    const w = seeded({ 'hw.tasksSealBroken': String(NOW + 25 * HOUR) });
    const a = tabOf(w, 'A');
    await loadAll(a);
    assert.equal(foreignKeys(w).length, 1);
    assert.equal(w.read('hw.tasksSealBroken'), null);
    assert.equal(w.read('mp.sealBrokenHandled'), null);
  });

  test('a marker within 24 h is never cleared, however it was handled', async () => {
    const w = seeded({ 'hw.tasksSealBroken': String(NOW - 23 * HOUR) });
    const a = tabOf(w, 'A');
    await loadAll(a);
    assert.equal(w.read('hw.tasksSealBroken'), String(NOW - 23 * HOUR));
    assert.equal(w.read('mp.sealBrokenHandled'), String(NOW - 23 * HOUR));
  });

  test('a shadow record whose get fails: H not written, no record, the marker stays, and no write-triggered shadow follows', async () => {
    const shadow = shadowOf(L0);
    const w = seeded({ 'hw.tasksSealBroken': M }, [shadow]);
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === shadow.id ? { kind: 'error', name: 'UnknownError' } : undefined);
    const a = tabOf(w, 'A');
    const st = await loadAll(a);
    assert.equal(st.phase, 'ready');
    assert.equal(w.read('mp.sealBrokenHandled'), null);
    assert.deepEqual(foreignKeys(w), []);
    assert.equal(w.read('hw.tasksSealBroken'), M);
    const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'after')));
    assert.equal(r.status, 'written');
    await settle(SEALED_SHADOW_WAIT);
    assert.deepEqual(w.backupKeys(), [shadow.id], 'no shadow was taken while the marker is unhandled');
  });
});
const SEALED_SHADOW_WAIT = 6000;

describe('the marker and a mismatched seal in one load', () => {
  test('classic resealed after the first 1.0 write and the 1.0 tab wrote again: one record, one notice, resealed and adopted', async () => {
    const M = String(NOW - 1000);
    const w = storeWorld({ initial: { 'hw.tasks': L2, 'hw.tasksSeal': sealOf(L1), 'hw.tasksSealBroken': M }, backups: [shadowOf(L0)] });
    const a = tabOf(w, 'A');
    const st = await loadAll(a, 400);
    assert.equal(st.phase, 'ready');
    assert.equal(foreignKeys(w).length, 1);
    assert.deepEqual(st.notices.map((n) => n.kind), ['marker'], 'the marker notice only: no foreign notice');
    assert.equal(a.store.tasks().raw, L2);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L2));
  });
});

describe('a new marker after the load handled one (fix loop 1, D3-3)', () => {
  test('step 5.3 handled M, a classic load writes M2 during the 250 ms: H is M2, and a second load writes no record and shows no notice', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), backups: [shadowOf(L0)] });
    w.origin.write('hw.tasks', L1); // 1.0 write: the seal stays L0's
    await classicLoad(w); // classic load #1: marker M, reseal of L1
    const M = w.read('hw.tasksSealBroken');
    await settle(1000);
    w.origin.write('hw.tasks', L2); // 1.0 writes again
    const a = tabOf(w, 'A');
    const p = a.store.load();
    await settle(50);
    await classicLoad(w); // classic load #2 during the 250 ms: marker M2, reseal of L2
    const M2 = w.read('hw.tasksSealBroken');
    assert.notEqual(M2, M);
    const st = await finish(p, 400);
    assert.equal(st.phase, 'ready');
    assert.equal(foreignKeys(w).length, 1, 'one incident, one record');
    assert.equal(w.read('mp.sealBrokenHandled'), M2, 'the marker the load saw last is the handled one');
    assert.equal(a.store.tasks().raw, L2);
    await a.store.close();
    const b = tabOf(w, 'B');
    const st2 = await loadAll(b);
    assert.equal(foreignKeys(w).length, 1, 'the second load makes no second record');
    assert.deepEqual(st2.notices.filter((n) => ['foreign', 'marker'].includes(n.kind)), [], 'and shows no notice');
  });

  test('a marker that is the baseline (nothing new) leaves H as step 5.3 wrote it', async () => {
    const M = String(NOW - 1000);
    const w = storeWorld({ initial: { 'hw.tasks': L2, 'hw.tasksSeal': sealOf(L1), 'hw.tasksSealBroken': M }, backups: [shadowOf(L0)] });
    const a = tabOf(w, 'A');
    const st = await loadAll(a, 400);
    assert.equal(st.phase, 'ready');
    assert.equal(w.read('mp.sealBrokenHandled'), M);
    assert.equal(foreignKeys(w).length, 1);
  });
});

describe('the marker clear rule re-reads (fix loop 1, C3-3)', () => {
  test('a new marker written while the foreign copy\'s put is late survives the load, and the next load copies it', async () => {
    const M = String(NOW - 30 * HOUR);
    const shadow = shadowOf(L0, NOW - 40 * HOUR);
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': M }, backups: [shadow] });
    const a = tabOf(w, 'A');
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'late', afterMs: 3000 } : undefined);
    const p = a.store.load();
    await settle(1000);
    const M2 = String(NOW);
    w.origin.write('hw.tasksSealBroken', M2); // classic 1.1 wrote a new marker meanwhile
    const st = await finish(p, 6000);
    assert.equal(st.phase, 'ready');
    assert.equal(foreignKeys(w).length, 1, 'the first marker was copied');
    assert.equal(w.read('hw.tasksSealBroken'), M2, 'the new marker was not removed');
    assert.equal(w.read('mp.sealBrokenHandled'), M, 'H stays what the copy wrote: M2 is not handled');
    await a.store.close();
    w.fake.onRequest = null;
    const b = tabOf(w, 'B');
    const st2 = await loadAll(b);
    assert.equal(foreignKeys(w).length, 2, 'the next load copies for M2');
    assert.equal(w.read('mp.sealBrokenHandled'), M2);
    assert.ok(st2.notices.find((n) => n.kind === 'marker'));
    assert.equal(w.read('hw.tasksSealBroken'), M2, 'within 24 h of its time it stays, as any marker');
  });
});

describe('the seal step', () => {
  test('a present, readable list without a seal: the load writes exactly its seal', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': L0 } });
    const a = tabOf(w, 'A');
    const st = await loadAll(a);
    assert.equal(st.phase, 'ready');
    const writes = w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
    assert.deepEqual(writes.map((e) => [e.key, e.value]), [['hw.tasksSeal', sealOf(L0)]]);
    assert.equal(a.store.tasks().raw, L0);
  });

  for (const [name, initial] of [
    ['an absent list', {}],
    ["an empty-string list", { 'hw.tasks': '' }],
    ['a seal left over without a list', { 'hw.tasksSeal': '3:deadbeef' }],
  ]) {
    test(`${name}: nothing is written and the list is empty`, async () => {
      const w = storeWorld({ initial });
      const a = tabOf(w, 'A');
      const st = await loadAll(a);
      assert.equal(st.phase, 'ready');
      assert.equal(w.origin.log.length, 0);
      assert.deepEqual(a.store.tasks().views, []);
    });
  }

  test("a readable list whose seal is '' is a mismatch: nothing before the re-read, then the response on load, never a silent reseal", async () => {
    const w = storeWorld({ initial: { 'hw.tasks': L1, 'hw.tasksSeal': '' }, backups: [shadowOf(L0)] });
    const a = tabOf(w, 'A');
    const p = a.store.load();
    await settle(SEAL_REREAD_MS - 50);
    assert.equal(w.origin.log.length, 0, 'nothing is written before the 250 ms re-read');
    assert.equal(a.store.state().phase, 'loading');
    const st = await finish(p, 400);
    assert.equal(foreignKeys(w).length, 1);
    assert.ok(st.notices.find((n) => n.kind === 'foreign' && n.source === 'shadow'));
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
  });
});

describe('the shadow on load', () => {
  test('a sealed load with no marker writes one shadow record', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = tabOf(w, 'A');
    await loadAll(a);
    assert.deepEqual(shadowKeys(w), [`b_shadow_${NOW}`]);
    assert.deepEqual(await w.blobKeys(`b_shadow_${NOW}`), { 'hw.tasks': L0, 'hw.tasksSeal': sealOf(L0) });
  });

  test('with a handled marker set: none', async () => {
    const M = String(NOW - HOUR);
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': M, 'mp.sealBrokenHandled': M } });
    const a = tabOf(w, 'A');
    await loadAll(a);
    assert.deepEqual(shadowKeys(w), []);
  });

  test('a shadow put that fails: backup-failed shadow, the load still ends ready', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const a = tabOf(w, 'A');
    const st = await loadAll(a);
    assert.equal(st.phase, 'ready');
    const n = st.notices.find((x) => x.id === 'backup-failed:shadow');
    assert.deepEqual([n.kind, n.cause], ['shadow', 'full']);
  });
});

describe('read-only at load (item 17)', () => {
  const corrupt = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'v1-classic-corrupt-tasks.json'), 'utf8'));
  for (const c of corrupt.cases) {
    if (c.raw === '') {
      test(`the corrupt case "${c.name}" loads ready with no items`, async () => {
        const w = storeWorld({ initial: { 'hw.tasks': c.raw } });
        const a = tabOf(w, 'A');
        const st = await loadAll(a);
        assert.deepEqual([st.phase, st.readOnly], ['ready', null]);
        assert.deepEqual(a.store.tasks().views, []);
      });
      continue;
    }
    test(`the corrupt case "${c.name}": read-only unreadable, nothing written, the raw export offered`, async () => {
      const w = storeWorld({ initial: { 'hw.tasks': c.raw, 'hw.tasksSeal': '3:00000000' } });
      const a = tabOf(w, 'A');
      const st = await loadAll(a);
      assert.deepEqual([st.phase, st.readOnly], ['read-only', 'unreadable']);
      assert.equal(w.origin.log.length, 0);
      assert.deepEqual(w.fake.log.filter((e) => e.mode === 'readwrite'), []);
      const n = st.notices.find((x) => x.id === 'read-only');
      assert.deepEqual([n.why, n.rawExport], ['unreadable', true]);
      assert.deepEqual(a.store.tasks().views, []);
      assert.equal(w.read('hw.tasks'), c.raw);
      const refused = await finish(a.store.mutateTasks((l) => l));
      assert.deepEqual([refused.status, refused.reason], ['refused', 'read-only']);
    });
  }

  for (const schema of ['3', '10', '1', '02', 'x', ' 2', '0']) {
    test(`hw.schema ${JSON.stringify(schema)} is newer: read-only schema-newer, nothing written`, async () => {
      const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.schema': schema } });
      const a = tabOf(w, 'A');
      const st = await loadAll(a);
      assert.deepEqual([st.phase, st.readOnly], ['read-only', 'schema-newer']);
      assert.equal(w.origin.log.length, 0);
      assert.deepEqual(w.fake.log.filter((e) => e.mode === 'readwrite'), []);
      assert.deepEqual(a.store.tasks().views.map((v) => v.id), ['t_a', 't_b', 't_c']);
    });
  }
  for (const schema of ['2', '', null]) {
    test(`hw.schema ${JSON.stringify(schema)} loads ready`, async () => {
      const w = storeWorld({ initial: { ...sealedLocal(L0), ...(schema === null ? {} : { 'hw.schema': schema }) } });
      const a = tabOf(w, 'A');
      const st = await loadAll(a);
      assert.equal(st.phase, 'ready');
    });
  }
});

describe('leaving unreadable (item 6) and the hooks', () => {
  /** A recording `backups` and `migrate` hook; `gate` holds the backups hook open until the promise is resolved. */
  function hooks({ backupsResult = { ok: true }, gate = null, migrateGate = null, w = null } = {}) {
    const calls = [];
    return {
      calls,
      backups: async (held, env) => {
        calls.push({ hook: 'backups', backups: w === null ? null : w.backupKeys() });
        assert.ok(held && env && env.local);
        if (gate !== null) await gate;
        return backupsResult;
      },
      migrate: async () => {
        calls.push({ hook: 'migrate', backups: w === null ? null : w.backupKeys() });
        if (migrateGate !== null) await migrateGate;
        return { ok: true };
      },
    };
  }
  const sealedWrite = (w, raw) => {
    w.origin.write('hw.tasksSeal', sealOf(raw));
    w.origin.write('hw.tasks', raw);
  };

  test('a list that was corrupt at load and becomes readable: the hooks run first, then the seal step and migrate, then ready', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{broken', 'hw.tasksSeal': '3:00000000' } });
    let open;
    const gate = new Promise((r) => { open = r; });
    const h = hooks({ gate, w });
    const a = tabOf(w, 'A');
    const st = await finish(a.store.load({ backups: h.backups, migrate: h.migrate }));
    assert.deepEqual([st.phase, st.readOnly], ['read-only', 'unreadable']);
    assert.deepEqual(h.calls, [], 'no hook runs at the load');
    sealedWrite(w, L1);
    await settle(50);
    assert.deepEqual(h.calls.map((c) => c.hook), ['backups'], 'the hook runs on the event, and is still open');
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'unreadable']);
    const refused = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')));
    assert.deepEqual([refused.status, refused.reason], ['refused', 'read-only'], 'a mutation between the event and the end is refused');
    assert.equal(a.store.tasks().raw, null, 'nothing is adopted before the rest of the load has run');
    open();
    await settle(400);
    assert.deepEqual(h.calls.map((c) => c.hook), ['backups', 'migrate']);
    assert.equal(a.store.state().phase, 'ready');
    assert.equal(a.store.tasks().raw, L1);
    const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'ok')));
    assert.equal(r.status, 'written');
  });

  test('the same with the backups hook refusing: read-only first-load, nothing written', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{broken' } });
    const h = hooks({ backupsResult: { ok: false, notice: { why: 'pre2' } } });
    const a = tabOf(w, 'A');
    await finish(a.store.load({ backups: h.backups, migrate: h.migrate }));
    sealedWrite(w, L1);
    await settle(400);
    const st = a.store.state();
    assert.deepEqual([st.phase, st.readOnly], ['read-only', 'first-load']);
    assert.deepEqual(h.calls.map((c) => c.hook), ['backups']);
    assert.equal(w.writesOf('hw.tasks').length, 0);
    assert.equal(w.origin.log.filter((e) => e.tab !== null).length, 0);
    assert.deepEqual(st.notices.find((n) => n.id === 'read-only').notice, { why: 'pre2' });
  });

  test('without hooks a readable list ends the unreadable state too (the sequence runs with none)', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{broken' } });
    const a = tabOf(w, 'A');
    await finish(a.store.load());
    sealedWrite(w, L1);
    await settle(400);
    assert.equal(a.store.state().phase, 'ready');
    assert.equal(a.store.tasks().raw, L1);
  });

  test('with a marker set the order is the hook, the marker copy, then migrate (no new shadow)', async () => {
    const M = String(NOW - HOUR);
    const shadow = shadowOf(L0);
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': M }, backups: [shadow] });
    const h = hooks({ w });
    const a = tabOf(w, 'A');
    const st = await loadAll_(a, h);
    assert.equal(st.phase, 'ready');
    assert.deepEqual(h.calls[0], { hook: 'backups', backups: [shadow.id] });
    assert.deepEqual(h.calls[1].backups, [`b_foreign_${shadow.createdAt}`, shadow.id].sort(), 'the copy exists when migrate runs');
    assert.deepEqual(shadowKeys(w), [shadow.id], 'no new shadow');
  });

  test('with no marker the order is the hook, the shadow, then migrate', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const h = hooks({ w });
    const a = tabOf(w, 'A');
    await loadAll_(a, h);
    assert.deepEqual(h.calls[0].backups, []);
    assert.deepEqual(h.calls[1].backups, [`b_shadow_${NOW}`], 'the shadow exists when migrate runs');
  });

  test('a backups hook returning ok false: read-only first-load, no shadow; failures become notices; mutations wait for migrate', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const refused = hooks({ backupsResult: { ok: false, notice: { why: 'x' } } });
    const a = tabOf(w, 'A');
    const st = await loadAll_(a, refused);
    assert.deepEqual([st.phase, st.readOnly], ['read-only', 'first-load']);
    assert.deepEqual(w.backupKeys(), []);
    assert.deepEqual(refused.calls.map((c) => c.hook), ['backups']);
    assert.equal(w.origin.log.length, 0);

    const w2 = storeWorld({ initial: sealedLocal(L0) });
    let open;
    const migrateGate = new Promise((r) => { open = r; });
    const soft = hooks({ backupsResult: { ok: true, failures: [{ kind: 'prerelease', cause: 'full' }] }, migrateGate });
    const b = tabOf(w2, 'B');
    const p = b.store.load({ backups: soft.backups, migrate: soft.migrate });
    await settle(100);
    assert.equal(b.store.state().phase, 'loading');
    const early = await finish(b.store.mutateTasks(titleEdit('t_a', 'x')));
    assert.deepEqual([early.status, early.reason], ['refused', 'not-loaded']);
    open();
    const st2 = await finish(p);
    assert.equal(st2.phase, 'ready');
    const n = st2.notices.find((x) => x.id === 'backup-failed:prerelease');
    assert.deepEqual([n.kind, n.cause], ['prerelease', 'full']);
  });
});

const loadAll_ = (t, h) => finish(t.store.load({ backups: h.backups, migrate: h.migrate }), 400);

describe('maintenance after the load', () => {
  const due = { 'mp.pendingDeletes': JSON.stringify([{ id: 'f_old', notBefore: NOW - 1000 }]) };

  test('a due queue entry that nothing holds is deleted by the load', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), ...due }, files: ['f_old'] });
    const a = tabOf(w, 'A');
    await loadAll(a);
    await settle(100);
    assert.equal(w.record('f_old'), undefined);
  });

  test('not with the file store failing', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), ...due }, files: ['f_old'] });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = tabOf(w, 'A');
    await loadAll(a);
    await settle(100);
    assert.notEqual(w.record('f_old'), undefined);
    assert.equal(w.read('mp.pendingDeletes'), due['mp.pendingDeletes']);
  });

  test('not while read-only', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{broken', ...due }, files: ['f_old'] });
    const a = tabOf(w, 'A');
    await loadAll(a);
    await settle(100);
    assert.notEqual(w.record('f_old'), undefined);
    assert.equal(w.read('mp.pendingDeletes'), due['mp.pendingDeletes']);
  });
});

describe('the load waits for the lock (item 6, 5.5)', () => {
  test('a lock held past LOCK_WAIT_MS: loading, the lock-wait notice at 20 s, nothing written; released, it ends ready and the notice is gone', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const { release, held } = holdLock();
    const a = tabOf(w, 'A');
    const p = a.store.load();
    await settle(LOCK_WAIT_MS - 1);
    assert.equal(a.store.state().phase, 'loading');
    assert.equal(noticeIds(a.store.state()).includes('lock-wait'), false);
    assert.equal(a.store.state().busy, true, 'busy from BUSY_AFTER_MS');
    await settle(1);
    const n = a.store.state().notices.find((x) => x.id === 'lock-wait');
    assert.deepEqual({ ...n }, { id: 'lock-wait', kind: 'lock-wait', since: NOW + LOCK_WAIT_MS });
    const early = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')));
    assert.deepEqual([early.status, early.reason], ['refused', 'not-loaded']);
    assert.equal(w.origin.log.length, 0);
    release();
    await finish(held);
    const st = await finish(p);
    assert.equal(st.phase, 'ready');
    assert.equal(noticeIds(st).includes('lock-wait'), false);
    assert.equal(st.busy, false);
  });

  test('busy turns on at BUSY_AFTER_MS of the load', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const { release, held } = holdLock();
    const a = tabOf(w, 'A');
    const p = a.store.load();
    await settle(BUSY_AFTER_MS - 1);
    assert.equal(a.store.state().busy, false);
    await settle(1);
    assert.equal(a.store.state().busy, true);
    release();
    await finish(held);
    await finish(p);
  });
});

describe('preview mode', () => {
  test('a preview store loads and saves into its own local adapter and never calls navigator.locks.request', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const spy = mock.method(navigator.locks, 'request');
    try {
      const a = tabOf(w, 'P', { mode: 'preview' });
      const st = await loadAll(a);
      assert.equal(st.phase, 'ready');
      assert.equal(a.store.tasks().raw, L0);
      const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'preview edit')));
      assert.equal(r.status, 'written');
      assert.equal(JSON.parse(w.read('hw.tasks'))[0].title, 'preview edit');
      assert.equal(spy.mock.callCount(), 0, 'no browser lock');
    } finally {
      spy.mock.restore();
    }
  });
});

describe('the load and a StaleReadError (item 22a, 22b)', () => {
  test('a receipt ahead of a counter that never arrives: the load stays loading, writes nothing, shows lock-wait at 20 s, ends ready when the view catches up', async () => {
    const receipt = gen(900000000);
    const w = storeWorld({ initial: { ...sealedLocal(L0), [LOCK_GEN_KEY]: receipt } });
    let lag = true;
    const wrap = (st) => ({
      get length() { return st.length; },
      key: (i) => st.key(i),
      getItem: (k) => (k === LOCK_GEN_KEY && lag ? null : st.getItem(k)),
      setItem: (k, v) => st.setItem(k, v),
      removeItem: (k) => st.removeItem(k),
    });
    let releaseReceipt;
    const receiptHeld = navigator.locks.request(`${LOCK_RECEIPT_PREFIX}${receipt}`, () => new Promise((r) => { releaseReceipt = r; }));
    try {
      const a = tabOf(w, 'A', { wrap });
      const p = a.store.load();
      await settle(LOCK_WAIT_MS);
      assert.equal(a.store.state().phase, 'loading');
      assert.ok(noticeIds(a.store.state()).includes('lock-wait'));
      assert.equal(w.origin.log.length, 0, 'nothing is written meanwhile');
      lag = false; // the view catches up
      const st = await finish(p, 12000);
      assert.equal(st.phase, 'ready', 'a StaleReadError never gives the load up');
      assert.equal(noticeIds(st).includes('lock-wait'), false);
    } finally {
      releaseReceipt();
      await receiptHeld;
    }
  });
});
