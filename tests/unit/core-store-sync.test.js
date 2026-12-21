// tests/unit/core-store-sync.test.js (v1.2.3, part 3a, brief items 8 to 11, 19, 20): the store while it is open: `storage` events, the pair
// rule and the marker rule, decisions and v2's response, `resolveForeign`, `resync`, classic 1.1 left open beside the store, and the
// `StaleReadError` of the fresh-read guard, over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js).
//
// Part 3a: where a case edits it uses `mutateTasks` with a written-out `apply` (a title patch by id), never part 3b's operations.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): adopt on a seal event before the list
// event (no wait); drop the foreign-seal set; ignore the marker change; count a removed marker as a change; test the foreign seals before the
// last paired string; write `mp.sealBrokenHandled` for any marker present; keep the decision's snapshot over an answered string; leave a pending
// decision open on a sealed 1.1 write; adopt before the `foreign` backup's put resolves; request the lock without `local`; treat a
// `StaleReadError` as a write failure that changes the memory; reseal when the backup failed; Keep without the marker; hold the lock during the
// event path's 250 ms; Put back over an unreadable stored list; take a new `createBackup` in the restarted decision; map a `close()` during the guard's wait to anything but failed closed (fix loop 2,
// FX3-13).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicLoad, finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { loadStore } from '../helpers/store-vm.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { createStore } from '../../src/core/store.js';
import { FRESH_READ_MS, LOCK_GEN_KEY, LOCK_RECEIPT_PREFIX, LOCK_TASKS, withTasksLock } from '../../src/core/adapters.js';
import { BUSY_AFTER_MS, LOCK_WAIT_MS, SEAL_REREAD_MS, SHADOW_DEBOUNCE_MS } from '../../src/core/store.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const stores = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  // a store's background work may still hold the lock: close and let it end, or the next test waits for it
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
const L0 = listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }));
const L1 = listOf(item('t_a', { title: 'a1' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }), item('t_d', { title: 'd' }));
const L2 = listOf(item('t_a', { title: 'a2' }), item('t_b', { title: 'b2' }));
const L3 = listOf(item('t_a', { title: 'a3' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }));
const LF = listOf(item('t_a', { title: 'a' }), item('t_x', { title: 'x', iconId: 'f_x' }));
const titleEdit = (id, title) => (list) => {
  list.find((x) => x.id === id).title = title;
  return list;
};
const gen = (n) => String(n).padStart(16, '0');
const noticeKinds = (st) => st.notices.map((n) => n.kind);
const foreignKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_foreign_'));
const shadowKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_shadow_'));
const shadowOf = (raw, createdAt = NOW - 2 * HOUR) => rawBackup('shadow', createdAt, { keys: { 'hw.tasks': raw, 'hw.tasksSeal': sealOf(raw) } });
/** A 1.1+ writer's save as another tab makes it: the seal, then the list. */
const sealedWrite = (w, raw) => {
  w.origin.write('hw.tasksSeal', sealOf(raw));
  w.origin.write('hw.tasks', raw);
};
const store = (t) => t.store;
const putsFail = (w) => {
  w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
};
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);

async function openTab(w, label = 'A', opts) {
  const t = tabOf(w, label, opts);
  await finish(t.store.load(), 400);
  return t;
}

describe('an old tab replaces the list while the store is open (§7 test 3)', () => {
  test('after 250 ms: one foreign record of the memory, the list resealed and adopted, the notice with a one-click Restore', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const before = shadowKeys(w);
    w.origin.write('hw.tasks', L1); // no seal
    await settle(SEAL_REREAD_MS - 10);
    assert.equal(a.store.tasks().raw, L0, 'nothing is adopted before the re-read');
    assert.deepEqual(foreignKeys(w), []);
    await settle(400);
    const keys = foreignKeys(w);
    assert.equal(keys.length, 1);
    assert.deepEqual(await w.blobKeys(keys[0]), { 'hw.tasks': L0, 'hw.tasksSeal': sealOf(L0) });
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
    assert.equal(a.store.tasks().raw, L1);
    const f = a.store.state().notices.find((n) => n.kind === 'foreign');
    assert.deepEqual({ ...f }, {
      id: `foreign:${keys[0]}`, kind: 'foreign', backupId: keys[0], source: 'memory', at: f.at, shadowAt: null, changedSince: null, oneClickRestore: true,
    });
    assert.ok(before.length <= 1);
  });

  test('the event path holds no lock during its 250 ms', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasksSeal', sealOf(L1)); // a mismatch with the list unchanged: the check is armed
    await settle(10);
    let granted = false;
    const other = withTasksLock(async () => { granted = true; });
    await settle(20);
    assert.equal(granted, true, 'another holder is granted well before SEAL_REREAD_MS');
    await finish(other);
    await settle(400);
    assert.equal(a.store.tasks().raw, L0);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L0), 'the memory\'s list is resealed');
    assert.deepEqual(foreignKeys(w), []);
  });
});

describe('a mutation that meets a seal mid-write (§7 test 7)', () => {
  test('the edit is applied to the list read after the 250 ms re-read, inside the lock', async () => {
    const w = storeWorld({ initial: sealedLocal(L1) });
    const a = await openTab(w);
    w.origin.write('hw.tasksSeal', sealOf(L2)); // the list is still L1
    await settle(0);
    const edit = a.store.mutateTasks(titleEdit('t_b', 'edited'));
    await settle(50);
    let granted = false;
    const other = withTasksLock(async () => { granted = true; });
    await settle(50);
    w.origin.write('hw.tasks', L2); // 100 ms later
    assert.equal(granted, false, 'the call holds the lock during its re-read');
    const r = await finish(edit, 400);
    assert.equal(r.status, 'written');
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.deepEqual(stored.map((x) => x.id), ['t_a', 't_b']);
    assert.equal(stored[0].title, 'a2', 'every item of the other tab\'s list is kept');
    assert.equal(stored[1].title, 'edited');
    assert.equal(a.store.state().notices.length, 0);
    assert.deepEqual(foreignKeys(w), []);
    await finish(other);
    assert.equal(granted, true, 'the other holder runs after the write');
  });
});

describe('the pair rule and the marker rule (item 9)', () => {
  test('a classic 1.1 save in another tab (seal event, then list event) is adopted at once, with no decision', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    sealedWrite(w, L3);
    await settle(0);
    assert.equal(a.store.tasks().raw, L3);
    assert.deepEqual(foreignKeys(w), []);
    assert.equal(a.store.state().notices.length, 0);
    assert.equal(w.writesOf('hw.tasksSeal').length, 0);
  });

  test('an old tab string resealed by classic (seal and marker events, no list event) after its unpaired list event: confirmed although the seal matches', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasks', L1);
    await settle(0);
    await classicLoad(w); // the marker and the reseal
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
    await settle(400);
    const keys = foreignKeys(w);
    assert.equal(keys.length, 1);
    assert.equal((await w.blobKeys(keys[0]))['hw.tasks'], L0);
    assert.equal(a.store.tasks().raw, L1);
    assert.ok(noticeKinds(a.store.state()).includes('foreign'));
  });

  test('the same by the marker alone: a store that never received the list event, resync() after a marker change', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
    const a = await openTab(w);
    w.origin.write('hw.tasks', L1);
    w.origin.write('hw.tasksSealBroken', String(NOW));
    w.origin.write('hw.tasksSeal', sealOf(L1)); // none of the events is delivered
    a.store.resync();
    await settle(400);
    assert.equal(foreignKeys(w).length, 1);
    assert.equal(a.store.tasks().raw, L1);
  });

  test('a seal-then-list pair handed over late in one batch is adopted', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
    const a = await openTab(w);
    sealedWrite(w, L3);
    w.origin.release();
    await settle(400);
    assert.equal(a.store.tasks().raw, L3);
    assert.deepEqual(foreignKeys(w), []);
  });

  test('a string first received unpaired and then written again as a pair (a 1.1+ undo back to it) is adopted, with no backup', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasks', L1); // unpaired: its seal joins the foreign seals, the check is armed
    await settle(20);
    sealedWrite(w, L3); // a 1.1+ writer's save
    await settle(20);
    sealedWrite(w, L1); // and its undo back to the string the old tab wrote
    await settle(600);
    assert.equal(a.store.tasks().raw, L1);
    assert.deepEqual(foreignKeys(w), []);
    assert.equal(a.store.state().notices.length, 0);
  });
});

describe('a paired string is judged before the foreign seals (item 9)', () => {
  test('a string seen unpaired and then written again as a pair is consistent for a mutation: it writes at once, on that list, with no 250 ms wait', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasks', L1); // unpaired: its seal joins the foreign seals, the check is armed
    await settle(20);
    sealedWrite(w, L3);
    await settle(20);
    sealedWrite(w, L1); // a 1.1+ writer's undo back to the string the old tab wrote
    await settle(20);
    const r = await finish(a.store.mutateTasks(titleEdit('t_d', 'edited'))); // no clock advance: no wait
    assert.equal(r.status, 'written');
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.deepEqual(stored.map((x) => x.id), ['t_a', 't_b', 't_c', 't_d']);
    assert.equal(stored[3].title, 'edited');
    await settle(600);
    assert.deepEqual(foreignKeys(w), []);
    assert.equal(a.store.state().notices.length, 0);
  });
});

describe('the marker removal is not old code', () => {
  const M = String(NOW - HOUR);
  const seeded = () => storeWorld({ initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': M, 'mp.sealBrokenHandled': M } });

  test('another tab clears the marker 24 h later; a classic 1.1 save is adopted by the live tab and by the clearing tab', async () => {
    const w = seeded();
    const a = await openTab(w, 'A');
    mock.timers.setTime(Number(M) + DAY + 1);
    const b = await openTab(w, 'B');
    assert.equal(w.read('hw.tasksSealBroken'), null);
    sealedWrite(w, L3);
    await settle(400);
    for (const t of [a, b]) {
      assert.equal(t.store.tasks().raw, L3);
      assert.equal(t.store.state().notices.length, 0);
    }
    assert.deepEqual(foreignKeys(w), []);
  });

  test('the same when the tabs never get the events: resync() adopts the 1.1 save, with no backup', async () => {
    const w = seeded();
    w.origin.delivery = 'hold';
    const a = await openTab(w, 'A');
    mock.timers.setTime(Number(M) + DAY + 1);
    const b = await openTab(w, 'B');
    assert.equal(w.read('hw.tasksSealBroken'), null);
    sealedWrite(w, L3); // no event is delivered to either tab
    for (const t of [a, b]) t.store.resync();
    await settle(600);
    for (const t of [a, b]) {
      assert.equal(t.store.tasks().raw, L3);
      assert.equal(t.store.state().notices.length, 0);
    }
    assert.deepEqual(foreignKeys(w), []);
  });

  test('a classic Keep over the string the tab already holds (a new marker, a seal), then a classic 1.1 save: adopted with no backup', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasksSealBroken', String(NOW + 5)); // classic's Keep: the marker first, then the seal of the stored string
    w.origin.write('hw.tasksSeal', sealOf(L0));
    a.store.resync(); // a sealed read equal to the memory refreshes the last marker
    await settle(0);
    sealedWrite(w, L3);
    await settle(400);
    assert.equal(a.store.tasks().raw, L3);
    assert.deepEqual(foreignKeys(w), []);
    assert.equal(a.store.state().notices.length, 0);
  });
});

describe('an answered string (item 10)', () => {
  test('a 1.1+ write that lands while the check waits is the previous state: the backup holds it, and the newer old write is adopted', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasks', L1); // arms the check
    await settle(20);
    sealedWrite(w, L3); // X
    await settle(20);
    w.origin.write('hw.tasks', L2); // Y, by old code again
    await settle(600);
    const keys = foreignKeys(w);
    assert.equal(keys.length, 1);
    assert.equal((await w.blobKeys(keys[0]))['hw.tasks'], L3, 'the record holds X, not the older memory');
    assert.equal(a.store.tasks().raw, L2);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L2));
  });
});

describe('unreadable or removed from a live tab', () => {
  test('an unreadable string: a foreign backup of the memory, then read-only unreadable, no seal written', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasks', '{');
    await settle(400);
    assert.equal(foreignKeys(w).length, 1);
    assert.equal((await w.blobKeys(foreignKeys(w)[0]))['hw.tasks'], L0);
    const st = a.store.state();
    assert.deepEqual([st.phase, st.readOnly], ['read-only', 'unreadable']);
    assert.equal(w.writesOf('hw.tasksSeal').length, 0);
    assert.equal(w.read('hw.tasks'), '{');
    assert.equal(a.store.tasks().raw, L0, 'the memory keeps the last readable list');
  });

  for (const [name, write] of [['removed', null], ["the empty string", '']]) {
    test(`${name} over a non-empty list: a foreign backup, the list adopted empty`, async () => {
      const w = storeWorld({ initial: sealedLocal(L0) });
      const a = await openTab(w);
      w.origin.write('hw.tasks', write);
      await settle(400);
      assert.equal(foreignKeys(w).length, 1);
      assert.equal(a.store.tasks().views.length, 0);
      assert.equal(a.store.state().phase, 'ready');
    });

    test(`${name} over an empty list: adopted, no backup`, async () => {
      const w = storeWorld({ initial: sealedLocal('[]') });
      const a = await openTab(w);
      w.origin.write('hw.tasks', write);
      await settle(400);
      assert.deepEqual(foreignKeys(w), []);
      assert.equal(a.store.state().notices.length, 0);
    });
  }
});

describe('pending from memory (item 10)', () => {
  async function pendingTab(initial = sealedLocal(L0), opts = {}) {
    const w = storeWorld({ initial, files: ['f_old'], ...opts });
    const a = await openTab(w);
    putsFail(w);
    return { w, a };
  }

  test('no put can succeed: nothing is adopted or written, the state is pending and tasks are refused', async () => {
    const { w, a } = await pendingTab();
    w.origin.write('hw.tasks', L1);
    await settle(400);
    const st = a.store.state();
    assert.equal(a.store.tasks().raw, L0);
    assert.deepEqual(storeWrites(w), []);
    assert.deepEqual({ ...st.pendingForeign }, { source: 'memory', cause: 'full' });
    assert.ok(st.notices.find((n) => n.id === 'foreign-unsaved'));
    const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')));
    assert.deepEqual([r.status, r.reason], ['refused', 'foreign-pending']);
  });

  test('Put back writes the memory sealed (seal first) and queues the files only the other list referenced', async () => {
    const { w, a } = await pendingTab(sealedLocal(L0));
    w.origin.write('hw.tasks', LF);
    w.origin.write('hw.tasksSeal', '9:00000000'); // so that the seal Put back writes is a change
    await settle(400);
    const r = await finish(a.store.resolveForeign('putBack'));
    assert.equal(r.status, 'written');
    assert.deepEqual(storeWrites(w).map((e) => e.key), ['hw.tasksSeal', 'hw.tasks', 'mp.pendingDeletes'], 'the seal first, then the list, then the queue');
    assert.equal(w.read('hw.tasks'), L0);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
    assert.deepEqual(w.queue(), [{ id: 'f_x', notBefore: NOW + 400 + DAY }]);
    assert.equal(a.store.state().pendingForeign, null);
    assert.equal(a.store.tasks().raw, L0);
  });

  test('Keep writes the marker, then the seal of the other list, adopts it, and a later classic 1.1 save is adopted with no backup', async () => {
    const { w, a } = await pendingTab();
    w.origin.write('hw.tasks', L1);
    await settle(400);
    const r = await finish(a.store.resolveForeign('keep'));
    assert.equal(r.status, 'written');
    assert.deepEqual(storeWrites(w).map((e) => e.key), ['hw.tasksSealBroken', 'hw.tasksSeal']);
    assert.equal(w.read('hw.tasksSealBroken'), String(NOW + 400));
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
    assert.equal(a.store.tasks().raw, L1);
    assert.equal(a.store.state().pendingForeign, null);
    assert.deepEqual(a.store.state().notices, []);
    sealedWrite(w, L3);
    await settle(400);
    assert.equal(a.store.tasks().raw, L3, 'its own marker became the last marker');
    assert.deepEqual(foreignKeys(w), []);
  });

  test('Keep with the marker write failing still reseals, and maintain() waits 24 h', async () => {
    const { w, a } = await pendingTab();
    w.origin.write('hw.tasks', L1);
    await settle(400);
    w.origin.failWrites(({ key }) => key === 'hw.tasksSealBroken');
    const r = await finish(a.store.resolveForeign('keep'));
    assert.equal(r.status, 'written');
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
    assert.equal(w.read('hw.tasksSealBroken'), null);
    w.origin.failWrites(null);
    w.set('mp.pendingDeletes', JSON.stringify([{ id: 'f_old', notBefore: NOW - 1000 }]));
    const held = await finish(a.store.maintain());
    assert.equal(held.process.deleted.length, 0);
    assert.equal(held.process.stopped, 'caller');
    assert.notEqual(w.record('f_old'), undefined);
    mock.timers.setTime(NOW + 400 + DAY + 1);
    const later = await finish(a.store.maintain());
    assert.deepEqual(later.process.deleted, ['f_old']);
  });

  test('Keep with the marker write failing: no shadow replaces the pre-incident copy for 24 h, then one is taken (fix loop 1, D3-2)', async () => {
    // from the load's shadow: the record that holds the previous state is the only copy
    const shadow = shadowOf(L0);
    const w = storeWorld({ initial: { 'hw.tasks': L1, 'hw.tasksSeal': sealOf(L0) }, backups: [shadow] });
    putsFail(w);
    const a = tabOf(w, 'A');
    await finish(a.store.load(), 400);
    assert.equal(a.store.state().pendingForeign.source, 'shadow');
    w.fake.onRequest = null;
    w.origin.failWrites(({ key }) => key === 'hw.tasksSealBroken');
    const r = await finish(a.store.resolveForeign('keep'));
    assert.equal(r.status, 'written', 'the brief: a marker write that throws still reseals (B33 and D30 parity)');
    assert.equal(w.read('hw.tasksSealBroken'), null);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
    await settle(6000);
    assert.deepEqual(shadowKeys(w), [shadow.id], 'the shadow of 5 s after the Keep stands down');
    assert.equal((await w.blobKeys(shadow.id))['hw.tasks'], L0);
    const edit = await finish(a.store.mutateTasks(titleEdit('t_a', 'later')));
    assert.equal(edit.status, 'written');
    await settle(6000);
    assert.deepEqual(shadowKeys(w), [shadow.id], 'and so does the shadow of a later write');
    // the hold ends after 24 h: a write then takes its shadow as usual
    w.origin.failWrites(null);
    mock.timers.setTime(Date.now() + DAY + 1000);
    const later = await finish(a.store.mutateTasks(titleEdit('t_a', 'much later')));
    assert.equal(later.status, 'written');
    await settle(6000);
    const keys = shadowKeys(w);
    assert.equal(keys.length, 1);
    assert.notEqual(keys[0], shadow.id, 'the shadow is replaced once the hold is over');
  });

  test('the same from memory: the load\'s shadow of the kept state\'s predecessor survives a Keep whose marker write failed', async () => {
    const { w, a } = await pendingTab();
    const before = shadowKeys(w);
    assert.equal(before.length, 1, 'the load took its shadow of L0');
    w.origin.write('hw.tasks', L1);
    await settle(400);
    w.fake.onRequest = null;
    w.origin.failWrites(({ key }) => key === 'hw.tasksSealBroken');
    const r = await finish(a.store.resolveForeign('keep'));
    assert.equal(r.status, 'written');
    await settle(6000);
    assert.deepEqual(shadowKeys(w), before);
    assert.equal((await w.blobKeys(before[0]))['hw.tasks'], L0);
  });

  test("over a memory whose raw was null, Put back writes '[]' with its seal", async () => {
    const { w, a } = await pendingTab({});
    w.origin.write('hw.tasks', L1);
    await settle(400);
    assert.equal(a.store.state().pendingForeign.source, 'memory');
    const r = await finish(a.store.resolveForeign('putBack'));
    assert.equal(r.status, 'written');
    assert.equal(w.read('hw.tasks'), '[]');
    assert.equal(w.read('hw.tasksSeal'), sealOf('[]'));
    assert.deepEqual(a.store.tasks().views, []);
  });

  test('a sealed 1.1 write that lands while the decision is pending resolves it with no answer, and an edit then writes', async () => {
    const { w, a } = await pendingTab();
    w.origin.write('hw.tasks', L1);
    await settle(400);
    sealedWrite(w, L3);
    await settle(50);
    const st = a.store.state();
    assert.equal(st.pendingForeign, null);
    assert.equal(st.notices.some((n) => n.id === 'foreign-unsaved'), false);
    assert.equal(a.store.tasks().raw, L3);
    const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'now')));
    assert.equal(r.status, 'written');
  });

  test("one that lands during resolveForeign's wait for the lock: adopted, nothing written", async () => {
    const { w, a } = await pendingTab();
    w.origin.write('hw.tasks', L1);
    await settle(400);
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const answer = a.store.resolveForeign('putBack');
    await settle(10);
    sealedWrite(w, L3);
    await settle(50);
    release();
    await finish(held);
    const r = await finish(answer);
    assert.equal(r.status, 'noop');
    assert.equal(w.read('hw.tasks'), L3);
    assert.equal(a.store.tasks().raw, L3);
    assert.equal(w.writesOf('hw.tasks').length, 0);
  });

  for (const answer of ['putBack', 'keep']) {
    test(`an unreadable pending R: ${answer} writes nothing, the store is read-only unreadable with nothing pending`, async () => {
      const { w, a } = await pendingTab();
      w.origin.write('hw.tasks', '{');
      await settle(400);
      assert.equal(a.store.state().pendingForeign.source, 'memory');
      const before = w.origin.log.length;
      const r = await finish(a.store.resolveForeign(answer));
      assert.deepEqual([r.status, r.reason], ['refused', 'unreadable']);
      assert.equal(w.origin.log.slice(before).filter((e) => e.op === 'set' || e.op === 'remove').length, 0, 'nothing is written');
      assert.equal(w.read('hw.tasks'), '{');
      const st = a.store.state();
      assert.deepEqual([st.phase, st.readOnly, st.pendingForeign], ['read-only', 'unreadable', null]);
      assert.equal(a.store.tasks().raw, L0);
    });
  }

  test('resolveForeign: a bad answer is a TypeError, nothing pending is refused not-pending', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await assert.rejects(a.store.resolveForeign('maybe'), TypeError);
    const r = await finish(a.store.resolveForeign('keep'));
    assert.deepEqual([r.status, r.reason], ['refused', 'not-pending']);
  });
});

describe('a removed or empty list never resolves a pending decision (fix loop 1, D3-1)', () => {
  const removals = [['absent', null], ["''", '']];

  for (const [label, value] of removals) {
    test(`from memory: ${label} arrives while pending, pendingForeign stays set, nothing is written, a mutation is refused, Put back still has its list`, async () => {
      const w = storeWorld({ initial: sealedLocal(L0), files: ['f_old'] });
      const a = await openTab(w);
      putsFail(w);
      w.origin.write('hw.tasks', L1);
      await settle(400);
      assert.equal(a.store.state().pendingForeign.source, 'memory');
      const before = w.origin.log.length;
      w.origin.write('hw.tasks', value);
      await settle(600);
      assert.equal(a.store.state().pendingForeign?.source, 'memory', 'still pending');
      assert.equal(a.store.tasks().raw, L0, 'the memory is still the held list');
      assert.deepEqual(storeWrites(w), []);
      assert.deepEqual(w.origin.log.slice(before).filter((e) => e.tab !== null), []);
      assert.deepEqual(foreignKeys(w), []);
      const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')));
      assert.deepEqual([r.status, r.reason], ['refused', 'foreign-pending']);
      w.fake.onRequest = null;
      const put = await finish(a.store.resolveForeign('putBack'));
      assert.equal(put.status, 'written');
      assert.equal(w.read('hw.tasks'), L0, 'the memory list is not lost');
    });

    test(`from the load's shadow: ${label} arrives while pending, pendingForeign stays set, nothing is written, the pre-incident shadow survives later writes`, async () => {
      const shadow = shadowOf(L0);
      const w = storeWorld({ initial: { 'hw.tasks': L1, 'hw.tasksSeal': sealOf(L0) }, backups: [shadow] });
      putsFail(w);
      const a = tabOf(w, 'A');
      await finish(a.store.load(), 400);
      assert.equal(a.store.state().pendingForeign.source, 'shadow');
      w.fake.onRequest = null;
      const before = w.origin.log.length;
      w.origin.write('hw.tasks', value);
      await settle(600);
      assert.equal(a.store.state().pendingForeign?.source, 'shadow', 'still pending');
      assert.deepEqual(w.origin.log.slice(before).filter((e) => e.tab !== null), []);
      const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')));
      assert.deepEqual([r.status, r.reason], ['refused', 'foreign-pending']);
      await settle(6000);
      assert.deepEqual(shadowKeys(w), [shadow.id], 'the pre-incident shadow is still the only one');
      assert.deepEqual(foreignKeys(w), []);
    });
  }

  test("resolveForeign's own test: a removal that lands while its call waits for the lock does not resolve it; Put back writes the memory", async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    putsFail(w);
    w.origin.write('hw.tasks', L1);
    await settle(400);
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const answer = a.store.resolveForeign('putBack');
    await settle(10);
    w.origin.write('hw.tasks', null);
    await settle(50);
    release();
    await finish(held);
    const r = await finish(answer);
    assert.equal(r.status, 'written');
    assert.equal(r.adopted, undefined);
    assert.equal(w.read('hw.tasks'), L0);
  });

  test('a memory that holds no object item has nothing to lose: a removal resolves the pending state and is adopted', async () => {
    const w = storeWorld({ initial: sealedLocal('[]') });
    const a = await openTab(w);
    putsFail(w);
    w.origin.write('hw.tasks', L1);
    await settle(400);
    assert.equal(a.store.state().pendingForeign.source, 'memory');
    w.origin.write('hw.tasks', null);
    await settle(50);
    assert.equal(a.store.state().pendingForeign, null);
    assert.deepEqual(a.store.tasks().views, []);
  });
});

describe('a restarted decision keeps its backup (item 10)', () => {
  test('a second old write lands while the backup put is held: one record, the second string adopted resealed, the notice names it', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'late', afterMs: 2000 } : undefined);
    w.origin.write('hw.tasks', L1);
    await settle(1000);
    w.origin.write('hw.tasks', L2);
    await settle(4000);
    const keys = foreignKeys(w);
    assert.equal(keys.length, 1, 'no second createBackup');
    assert.equal((await w.blobKeys(keys[0]))['hw.tasks'], L0);
    assert.equal(a.store.tasks().raw, L2);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L2));
    assert.equal(a.store.state().notices.find((n) => n.kind === 'foreign').backupId, keys[0]);
  });
});

describe('the marker and a live confirm (item 10)', () => {
  test('a marker whose load copy failed is not handed over by a live confirm with no new marker; a new load then copies the older shadow', async () => {
    const M0 = String(NOW - 1000);
    const shadow = shadowOf(L2, NOW - 3 * HOUR);
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': M0 }, backups: [shadow] });
    putsFail(w);
    const a = await openTab(w);
    assert.ok(a.store.state().notices.find((n) => n.id === 'backup-failed:foreign'));
    w.fake.onRequest = undefined;
    w.origin.write('hw.tasks', L1);
    await settle(400);
    assert.equal(foreignKeys(w).length, 1, 'the live backup from memory');
    assert.equal(w.read('mp.sealBrokenHandled'), null, 'an older marker is left for the next load');
    await a.store.close();
    const b = await openTab(w, 'B');
    assert.equal(foreignKeys(w).length, 2);
    assert.ok(b.store.state().notices.find((n) => n.kind === 'marker'));
    assert.equal(w.read('mp.sealBrokenHandled'), M0);
  });

  test('with a marker written during the incident: the live backup, H equals the marker, a later load makes no second record', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), backups: [shadowOf(L0)] });
    const a = await openTab(w);
    w.origin.write('hw.tasks', L1);
    await settle(0);
    await classicLoad(w);
    const M2 = w.read('hw.tasksSealBroken');
    assert.equal(M2, String(NOW));
    await settle(400);
    assert.equal(foreignKeys(w).length, 1);
    assert.equal(w.read('mp.sealBrokenHandled'), M2);
    await a.store.close();
    const b = await openTab(w, 'B');
    assert.equal(foreignKeys(w).length, 1, 'no second record');
    assert.equal(noticeKinds(b.store.state()).includes('marker'), false);
    assert.equal(noticeKinds(b.store.state()).includes('foreign'), false);
  });
});

describe('events, groups and resync', () => {
  test('events while a decision waits are recorded and adopt nothing', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasks', L1);
    await settle(100);
    w.origin.write('hw.tasks', L2);
    await settle(50);
    assert.equal(a.store.tasks().raw, L0, 'nothing is adopted while the check waits');
    await settle(400);
    assert.equal(a.store.tasks().raw, L2);
  });

  test("a group key's event updates groups and emits change with the key; an unrelated key changes nothing", async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const changes = [];
    const states = [];
    a.store.on('change', (e) => changes.push(e.what));
    a.store.on('state', (s) => states.push(s));
    w.origin.write('mp.tiles', 'nope');
    await settle(0);
    assert.deepEqual(changes, ['mp.tiles']);
    assert.equal(a.store.state().groups['mp.tiles'], 'malformed');
    assert.deepEqual({ ...a.store.group('mp.tiles') }, { raw: 'nope', state: 'unreadable' });
    assert.ok(states.length >= 1);
    changes.length = 0;
    states.length = 0;
    w.origin.write('mp.reminders', '[]');
    w.origin.write('hw.sort', 'manual');
    await settle(0);
    assert.deepEqual(changes, []);
    assert.deepEqual(states, []);
    assert.throws(() => a.store.group('hw.tasks'), TypeError);
  });

  test('two live tabs and one old write: both keep a foreign backup and end on the same string', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w, 'A');
    const b = await openTab(w, 'B');
    w.origin.write('hw.tasks', L1);
    await settle(1500);
    assert.equal(foreignKeys(w).length, 2);
    assert.equal(a.store.tasks().raw, L1);
    assert.equal(b.store.tasks().raw, L1);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L1));
  });

  test('resync() after events were lost: a sealed 1.1 write is adopted, an old write is decided', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
    const a = await openTab(w);
    sealedWrite(w, L3);
    a.store.resync();
    await settle(0);
    assert.equal(a.store.tasks().raw, L3);
    assert.deepEqual(foreignKeys(w), []);
    w.origin.write('hw.tasks', L1); // an old write whose event never arrives
    a.store.resync();
    await settle(400);
    assert.equal(foreignKeys(w).length, 1);
    assert.equal(a.store.tasks().raw, L1);
  });
});

describe('classic 1.1 left open while the store writes', () => {
  test('classic takes every write and the marker removal with no question, no write and the store\'s list', async () => {
    const M = String(NOW - HOUR);
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.tasksSealBroken': M, 'mp.sealBrokenHandled': M } });
    const s = loadStore({ local: Object.fromEntries(w.origin.map), globals: { Date } });
    s.run('storeLoadBegin()');
    const feed = (from) => {
      for (const e of w.origin.log.slice(from)) {
        if (e.op === 'set') s.other([[e.key, e.value]], { deliver: 'each' });
        else if (e.op === 'remove') s.other([[e.key, null]], { deliver: 'each' });
      }
      s.advance(300);
    };
    const a = await openTab(w, 'A');
    let from = w.origin.log.length;
    for (const title of ['one', 'two']) {
      const r = await finish(a.store.mutateTasks(titleEdit('t_a', title)));
      assert.equal(r.status, 'written');
      feed(from);
      from = w.origin.log.length;
    }
    mock.timers.setTime(Number(M) + DAY + 1);
    const b = await openTab(w, 'B');
    assert.equal(w.read('hw.tasksSealBroken'), null);
    feed(from);
    assert.deepEqual(s.questions, []);
    assert.deepEqual(s.log, [], 'classic wrote no marker and no seal');
    assert.deepEqual(s.titles(), JSON.parse(w.read('hw.tasks')).map((x) => x.title));
    assert.equal(s.titles()[0], 'two');
    assert.equal(b.store.tasks().raw, w.read('hw.tasks'));
  });
});

describe('a StaleReadError (item 22a, 22b)', () => {
  // The page's own receipt is module memory and outlives a test, so every test holds one numbered above the last (a receipt that is the
  // page's own is fresh by the own-receipt rule).
  let nextReceipt = 900000000;
  async function laggingWorld() {
    const receipt = gen(nextReceipt);
    nextReceipt += 10000000;
    const w = storeWorld({ initial: { ...sealedLocal(L0), [LOCK_GEN_KEY]: receipt } });
    const view = { lag: false };
    const wrap = (st) => ({
      get length() { return st.length; },
      key: (i) => st.key(i),
      getItem: (k) => (k === LOCK_GEN_KEY && view.lag ? null : st.getItem(k)),
      setItem: (k, v) => st.setItem(k, v),
      removeItem: (k) => st.removeItem(k),
    });
    const a = await openTab(w, 'A', { wrap });
    let releaseReceipt;
    const receiptHeld = navigator.locks.request(`${LOCK_RECEIPT_PREFIX}${receipt}`, () => new Promise((r) => { releaseReceipt = r; }));
    await settle(0);
    return { w, a, view, end: async () => { releaseReceipt(); await receiptHeld; } };
  }

  test('a mutation fails stale at FRESH_READ_MS after its grant, writes nothing, changes nothing; caught up, the same edit writes and the counter is last', async () => {
    const { w, a, view, end } = await laggingWorld();
    try {
      view.lag = true;
      const logBefore = w.origin.log.length;
      const p = a.store.mutateTasks(titleEdit('t_a', 'late'));
      await settle(FRESH_READ_MS - 1);
      assert.equal(a.store.state().busy, true, 'busy counts while the guard waits');
      await settle(1);
      const r = await finish(p);
      assert.deepEqual([r.status, r.cause], ['failed', 'stale']);
      assert.equal(w.origin.log.length, logBefore);
      assert.equal(a.store.state().busy, false);
      assert.equal(a.store.tasks().raw, L0);
      assert.equal(a.store.state().notices.length, 0);
      view.lag = false;
      const ok = await finish(a.store.mutateTasks(titleEdit('t_a', 'late')), 100);
      assert.equal(ok.status, 'written');
      assert.equal(w.origin.log.at(-1).key, LOCK_GEN_KEY);
      assert.equal(JSON.parse(w.read('hw.tasks'))[0].title, 'late');
    } finally {
      await end();
    }
  });

  test('a mutation granted after 15 s with a lagging counter fails stale at grant + FRESH_READ_MS, not lock-wait at 20 s (fix loop 1, G3-3)', async () => {
    const { w, a, view, end } = await laggingWorld();
    try {
      // another holder keeps mp.tasks for 15 s
      let releaseHolder;
      const holder = navigator.locks.request(LOCK_TASKS, () => new Promise((r) => { releaseHolder = r; }));
      await settle(0);
      view.lag = true;
      const logBefore = w.origin.log.length;
      const p = a.store.mutateTasks(titleEdit('t_a', 'late'));
      let result = null;
      p.then((r) => { result = r; });
      await settle(15000);
      releaseHolder();
      await holder;
      await settle(0);
      assert.equal(result, null, 'granted at 15 s and waiting in the guard');
      await settle(LOCK_WAIT_MS - 15000 + 500); // 500 ms past the request's 20 s: the old LOCK_WAIT_MS abort would have fired
      assert.equal(result, null, 'the deadline of the wait ended at the grant, so nothing happens at 20 s');
      await settle(15000 + FRESH_READ_MS - (LOCK_WAIT_MS + 500) - 100); // 100 ms before grant + FRESH_READ_MS
      assert.equal(result, null, 'still waiting just before grant + FRESH_READ_MS');
      await settle(200);
      const r = await finish(p);
      assert.deepEqual([r.status, r.cause], ['failed', 'stale']);
      assert.equal(w.origin.log.length, logBefore, 'nothing was written');
      assert.equal(a.store.tasks().raw, L0);
    } finally {
      await end();
    }
  });

  // Fix loop 2, FX3-13: `onGranted` sets `granted` before the guard's wait, so a `close()` during that wait aborted the call's signal and
  // the pipeline's catch no longer mapped it (an AbortError escaped). It is a failed result for a closed store, nothing written.
  for (const [name, start] of [
    ['mutateTasks', (a) => a.store.mutateTasks(titleEdit('t_a', 'late'))],
    ['mutateKey', (a) => a.store.mutateKey('mp.settings', (v) => ({ ...v, sort: 'title' }))],
    ['run', (a) => a.store.run('late', async (tx) => tx.replaceTasks([item('t_a')]))],
    ['resetGroup', (a) => a.store.resetGroup('mp.tiles')],
  ]) {
    test(`close() during the guard's wait: ${name} resolves failed closed, nothing is written (fix loop 2, FX3-13)`, async () => {
      const { w, a, view, end } = await laggingWorld();
      try {
        view.lag = true;
        const logBefore = w.origin.log.length;
        let outcome = null;
        start(a).then((r) => { outcome = ['resolved', r.status, r.cause]; }, (e) => { outcome = ['rejected', e && e.name]; });
        await settle(1000);
        assert.equal(outcome, null, 'granted and waiting in the guard');
        a.store.close();
        await settle(100);
        assert.deepEqual(outcome, ['resolved', 'failed', 'closed']);
        assert.equal(w.origin.log.length, logBefore, 'nothing was written');
        assert.equal(a.store.state().busy, false);
      } finally {
        await end();
      }
    });
  }

  test('an event check that fails the same way arms itself again and adopts nothing; caught up, it decides', async () => {
    const { w, a, view, end } = await laggingWorld();
    try {
      view.lag = true;
      w.origin.write('hw.tasks', L1);
      await settle(SEAL_REREAD_MS + FRESH_READ_MS + 500);
      assert.equal(a.store.tasks().raw, L0, 'nothing is adopted');
      assert.deepEqual(foreignKeys(w), []);
      view.lag = false;
      await settle(FRESH_READ_MS + 2000);
      assert.equal(a.store.tasks().raw, L1);
      assert.equal(foreignKeys(w).length, 1);
    } finally {
      await end();
    }
  });
});

describe('the options, the state and the way out of unreadable', () => {
  test('createStore refuses a wrong option with a TypeError that names the option and no value', () => {
    const w = storeWorld({});
    const good = w.tab('A');
    stores.push(good.store);
    const base = { adapters: { mode: 'real', idb: { open() {} }, preview: null, local: good.local }, app: '1.3.0', build: 'b' };
    assert.equal(typeof createStore(base).load, 'function');
    for (const [bad, text] of [
      [{ ...base, app: undefined }, 'options.app'],
      [{ ...base, app: 'one' }, 'options.app'],
      [{ ...base, build: '' }, 'options.build'],
      [{ ...base, build: undefined }, 'options.build'],
      [{ ...base, adapters: { ...base.adapters, mode: 'x' } }, 'options.adapters.mode'],
      [{ ...base, local: {} }, 'options.local'],
      [{ ...base, openTimeoutMs: -1 }, 'options.openTimeoutMs'],
      [{ ...base, locks: {} }, 'options.locks'],
      [{ ...base, adapters: { ...base.adapters, mode: 'preview' }, locks: { request() {} } }, 'options.locks'],
      [{ ...base, secret: 'sk-12345' }, 'known ones'],
    ]) {
      assert.throws(() => createStore(bad), (e) => e instanceof TypeError && e.message.includes(text) && !e.message.includes('sk-12345'), text);
    }
    assert.throws(() => createStore(null), TypeError);
  });

  test('before the load nothing is read or written, and the state is new; on() returns an unsubscribe function', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = tabOf(w, 'A');
    assert.equal(a.store.state().phase, 'new');
    assert.deepEqual(a.store.tasks(), { raw: null, views: [] });
    const refused = await finish(a.store.mutateTasks((l) => l));
    assert.deepEqual([refused.status, refused.reason], ['refused', 'not-loaded']);
    const seen = [];
    const off = a.store.on('state', (s) => seen.push(s.phase));
    await finish(a.store.load(), 400);
    assert.ok(seen.includes('loading') && seen.at(-1) === 'ready');
    off();
    seen.length = 0;
    await a.store.close();
    assert.deepEqual(seen, []);
    assert.throws(() => a.store.on('other', () => {}), TypeError);
  });

  test('legacy inline data: the state counts the inline items and names the cause while the file store is unavailable, and the notice follows', async () => {
    const fx = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'v1-classic-legacy-inline.json'), 'utf8'));
    const raw = typeof fx.local['hw.tasks'] === 'string' ? fx.local['hw.tasks'] : JSON.stringify(fx.local['hw.tasks']);
    const w = storeWorld({ initial: sealedLocal(raw) });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = await openTab(w);
    const st = a.store.state();
    // Changes on purpose in v1.2.4: the inline state and notice carry `moving` (item 9).
    assert.deepEqual({ ...st.inline, causes: [...st.inline.causes] }, { count: 2, causes: ['unavailable'], moving: false });
    assert.deepEqual({ ...st.notices.find((n) => n.id === 'inline') }, { id: 'inline', kind: 'inline', count: 2, causes: ['unavailable'], moving: false });
    a.store.reportInlineFailure('full');
    assert.deepEqual([...a.store.state().inline.causes], ['full', 'unavailable']);
    assert.throws(() => a.store.reportInlineFailure('weird'), TypeError);
    a.store.dismissNotice('inline');
    assert.equal(a.store.state().notices.some((n) => n.id === 'inline'), false);
    assert.equal(w.origin.log.length, 0, 'nothing was written');
  });

  test('an unreadable list found while open ends when a readable, sealed list arrives (another tab\'s Restore); maintain() waits until then', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasks', '{');
    await settle(400);
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'unreadable']);
    assert.equal(await finish(a.store.maintain()), null, 'maintenance does not run while read-only');
    sealedWrite(w, L3);
    await settle(50);
    const st = a.store.state();
    assert.deepEqual([st.phase, st.readOnly], ['ready', null]);
    assert.equal(st.notices.some((n) => n.id === 'read-only'), false);
    assert.equal(a.store.tasks().raw, L3);
    const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'back')));
    assert.equal(r.status, 'written');
  });
});

describe('the pipeline, idle and close (spot checks of items 11, 19 and 20)', () => {
  test('a waiting mutation: busy at BUSY_AFTER_MS, a lock-wait failure at LOCK_WAIT_MS, nothing written', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const p = a.store.mutateTasks(titleEdit('t_a', 'x'));
    await settle(BUSY_AFTER_MS - 1);
    assert.equal(a.store.state().busy, false);
    await settle(1);
    assert.equal(a.store.state().busy, true);
    await settle(LOCK_WAIT_MS - BUSY_AFTER_MS);
    const r = await finish(p);
    assert.deepEqual([r.status, r.cause], ['failed', 'lock-wait']);
    assert.equal(a.store.state().busy, false);
    release();
    await finish(held);
    assert.equal(w.origin.log.length, 0);
    assert.equal(a.store.tasks().raw, L0);
  });

  test('a decision inside the lock counts as waiting: busy turns on at BUSY_AFTER_MS of the call and off when it ends', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
    const a = await openTab(w);
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'late', afterMs: 3000 } : undefined);
    w.origin.write('hw.tasks', L1); // an old write whose event never arrives: only the mutation's read finds it
    const p = a.store.mutateTasks(titleEdit('t_a', 'x'));
    await settle(BUSY_AFTER_MS - 1);
    assert.equal(a.store.state().busy, false);
    await settle(1);
    assert.equal(a.store.state().busy, true, 'the call is deciding inside the lock');
    const r = await finish(p, 5000);
    assert.equal(r.status, 'written');
    assert.equal(a.store.state().busy, false);
    assert.equal(foreignKeys(w).length, 1);
    assert.equal(JSON.parse(w.read('hw.tasks'))[0].title, 'x');
    assert.equal(JSON.parse(w.read('hw.tasks')).length, 4, 'the edit is on the adopted list');
  });

  test('writes only on change: an unchanged list is a noop with no write', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const r = await finish(a.store.mutateTasks((list) => list));
    assert.equal(r.status, 'noop');
    const n = await finish(a.store.mutateTasks(() => null));
    assert.equal(n.status, 'noop');
    assert.equal(w.origin.log.length, 0);
    const w2 = storeWorld({});
    const b = await openTab(w2);
    assert.equal((await finish(b.store.mutateTasks((list) => list))).status, 'noop');
    assert.equal(w2.origin.log.length, 0);
    await assert.rejects(finish(a.store.mutateTasks(() => 'x')), TypeError);
    assert.equal(w.origin.log.length, 0, 'a bad apply writes nothing and frees the lock');
    assert.equal((await finish(a.store.mutateTasks(titleEdit('t_a', 'ok')))).status, 'written');
  });

  test('a failed list write puts the old seal back and shows write-failed; the memory is not changed', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), quotaChars: 100000 });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === 'hw.tasks');
    const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')));
    assert.deepEqual([r.status, r.cause], ['failed', 'full']);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
    assert.equal(w.read('hw.tasks'), L0);
    assert.equal(a.store.tasks().raw, L0);
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'write-failed') }, { id: 'write-failed', kind: 'write-failed', cause: 'full', key: 'hw.tasks' });
    w.origin.failWrites(({ key, value }) => key === 'hw.tasks' || (key === 'hw.tasksSeal' && value === sealOf(L0)));
    const r2 = await finish(a.store.mutateTasks(titleEdit('t_a', 'y')));
    assert.equal(r2.status, 'failed');
    assert.equal(w.read('hw.tasksSeal'), null, 'the restore failed, so the seal is removed');
  });

  test('the shadow: none at 4,999 ms after a write, one at 5,000 ms; three writes 2 s apart give one 5 s after the last', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    const base = shadowKeys(w).length;
    assert.equal(base, 1);
    await finish(a.store.mutateTasks(titleEdit('t_a', '1')));
    await settle(SHADOW_DEBOUNCE_MS - 1);
    assert.equal(a.store.pending().background, 0, 'a scheduled shadow is not counted');
    assert.deepEqual(await w.blobKeys(shadowKeys(w)[0]).then((k) => JSON.parse(k['hw.tasks'])[0].title), 'a');
    await settle(1);
    await settle(200);
    assert.equal(JSON.parse((await w.blobKeys(shadowKeys(w)[0]))['hw.tasks'])[0].title, '1');
    for (const t of ['2', '3', '4']) {
      await finish(a.store.mutateTasks(titleEdit('t_a', t)));
      await settle(2000);
    }
    assert.equal(JSON.parse((await w.blobKeys(shadowKeys(w)[0]))['hw.tasks'])[0].title, '1', 'not yet');
    await settle(SHADOW_DEBOUNCE_MS - 2000 + 200);
    assert.equal(shadowKeys(w).length, 1);
    assert.equal(JSON.parse((await w.blobKeys(shadowKeys(w)[0]))['hw.tasks'])[0].title, '4');
  });

  test('pending, track and idle: a waiting save and a tracked import are counted, and idle resolves when they settle', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const save = a.store.mutateTasks(titleEdit('t_a', 'x'));
    let done;
    const imp = a.store.track(new Promise((r) => { done = r; }), 'import');
    assert.deepEqual({ ...a.store.pending() }, { total: 2, save: 1, import: 1, restore: 0, export: 0, background: 0 });
    let idle = false;
    a.store.idle().then(() => { idle = true; });
    let importsIdle = false;
    a.store.idle({ kinds: ['restore', 'export'] }).then(() => { importsIdle = true; });
    await settle(10);
    assert.equal(idle, false);
    assert.equal(importsIdle, true, 'idle of other kinds resolves at once');
    release();
    await finish(held);
    await finish(save);
    await settle(10);
    assert.equal(idle, false, 'the import is still running');
    done();
    await imp;
    await settle(10);
    assert.equal(idle, true);
    await assert.rejects(a.store.idle({ kinds: ['x'] }), TypeError);
    assert.throws(() => a.store.track(Promise.resolve(), 'x'), TypeError);
  });

  test('close(): a waiting call fails lock-wait, the lock request is gone, later calls are refused closed', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const p = a.store.mutateTasks(titleEdit('t_a', 'x'));
    await settle(10);
    const closed = a.store.close();
    const r = await finish(p);
    assert.deepEqual([r.status, r.cause], ['failed', 'lock-wait']);
    release();
    await finish(held);
    await finish(closed);
    assert.equal(a.store.state().phase, 'closed');
    const later = await finish(a.store.mutateTasks(titleEdit('t_a', 'y')));
    assert.deepEqual([later.status, later.reason], ['refused', 'closed']);
    w.origin.write('hw.tasks', L1);
    await settle(600);
    assert.equal(a.store.tasks().raw, L0, 'events change nothing after close');
    assert.equal(w.origin.log.filter((e) => e.tab !== null).length, 0);
  });

  test('rawExport reads the keys that failed to parse and no other key', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{', 'mp.tiles': 'nope', 'mp.reminders': '[1]', 'mp.reminders.device': '{"token":"tok-SECRET"}' } });
    const a = await openTab(w);
    const ex = a.store.rawExport({ now: Date.UTC(2026, 11, 15, 23, 30) });
    assert.equal(ex.name, 'master-procrastinator-raw-2026-12-15.json');
    assert.deepEqual(Object.keys(JSON.parse(ex.text).keys), ['hw.tasks', 'mp.tiles']);
    assert.ok(!ex.text.includes('tok-SECRET'));
  });
});
