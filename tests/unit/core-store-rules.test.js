// tests/unit/core-store-rules.test.js (v1.2.3, fix loop 1, C3-2 and C3-4): one case per decision rule of the brief that no other file could
// fail on, over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), `mock.timers` driving every timer. The review broke each
// rule in a scratch copy and all the other store tests still passed; each case below fails on its mutation.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): in `readLoop`, `rounds >= 3` by `rounds >=
// 30` (an unstable read goes on for thirty decisions); in `consistentRead`, a missing seal over any string by one over the memory's string only;
// in `shadowInLock`, the `R.raw !== memory.raw` test and the `decisions.size > 0` test removed; in `respondFromMemory` and in `respondOnLoad`,
// the `if (now.raw !== R.raw) return { ended: 'restart' }` line removed; in `addForeign`, the eviction past `FOREIGN_SEALS_MAX` removed, and
// the constant changed; in `countChanged`, `>` by `>=`; in `isSuspect`, `isNonEmpty(R.marker)` by `R.marker !== null`; in `markerStep`, the
// `ctx.baseline = null` after a clear removed; in `consistentRead`, `R.unreadable ||` removed.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { FOREIGN_SEALS_MAX, SEAL_REREAD_MS, SHADOW_DEBOUNCE_MS } from '../../src/core/store.js';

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

async function openTab(w, label = 'A', opts) {
  const t = tabOf(w, label, opts);
  await finish(t.store.load(), 400);
  await t.store.idle();
  return t;
}

const listOf = (...items) => JSON.stringify(items);
const L0 = listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }));
const L1 = listOf(item('t_a', { title: 'a1' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }));
const S1 = listOf(item('t_a', { title: 'old tab 1' }), item('t_b', { title: 'b' }));
const S2 = listOf(item('t_a', { title: 'old tab 2' }), item('t_b', { title: 'b' }));
const titleEdit = (id, title) => (list) => {
  list.find((x) => x.id === id).title = title;
  return list;
};
const foreignKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_foreign_'));
const shadowKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_shadow_'));
const shadowOf = (raw, createdAt = NOW - 2 * HOUR) => rawBackup('shadow', createdAt, { keys: { 'hw.tasks': raw, 'hw.tasksSeal': sealOf(raw) } });
const sealedWrite = (w, raw) => {
  w.origin.write('hw.tasksSeal', sealOf(raw));
  w.origin.write('hw.tasks', raw);
};
const late = (op, afterMs = 2000) => ({ op: o }) => (o === op ? { kind: 'late', afterMs } : undefined);
/** The values this store's tab wrote to a key, in order. */
const sealWrites = (w) => w.writesOf('hw.tasksSeal').map((e) => e.value);

// ---------------------------------------------------------------------------------------------------------------------------------
// C3-2: item 12 step 1 (the read loop), item 10 (the restart), item 19 (the shadow)
// ---------------------------------------------------------------------------------------------------------------------------------

test('item 12: a read that stays inconsistent for three decisions fails unstable, at the third 250 ms and not later', async () => {
  // the seal is wrong and cannot be repaired (every seal write is refused): each decision adopts the list, the next read is as bad
  let attempts = 0;
  const wrap = (storage) => new Proxy(storage, {
    get(target, prop) {
      if (prop === 'setItem') {
        return (k, v) => {
          if (k === 'hw.tasksSeal') {
            attempts++;
            throw new DOMException('refused', 'QuotaExceededError');
          }
          return target.setItem(k, v);
        };
      }
      const v = target[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
  const a = await openTab(w, 'A', { wrap });
  w.origin.write('hw.tasksSeal', sealOf(L1)); // a seal that is not the list's: seal state mismatch over the memory's own string
  let ended = false;
  const p = a.store.mutateTasks(titleEdit('t_a', 'x'));
  p.then(() => { ended = true; });
  await settle(3 * SEAL_REREAD_MS + 200);
  assert.equal(ended, true, 'the call ended within the three waits');
  const r = await finish(p);
  assert.deepEqual([r.status, r.cause], ['failed', 'unstable']);
  assert.equal(attempts, 3, 'three decisions, three reseals tried');
  assert.equal(w.read('hw.tasks'), L0, 'nothing written');
});

test('item 12 step 1: a missing seal over a string other than the memory\'s is a decision: the memory gets its foreign backup first', async () => {
  const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' }); // the store hears none of what follows
  const a = await openTab(w);
  w.origin.write('hw.tasksSeal', null); // a 1.0 tab's write removed the seal ...
  w.origin.write('hw.tasks', S1); // ... and replaced the list
  const r = await finish(a.store.mutateTasks(titleEdit('t_b', 'b2')), 400);
  assert.equal(r.status, 'written');
  assert.equal(foreignKeys(w).length, 1, 'the memory was backed up as foreign before the old tab\'s list was adopted');
  assert.equal((await w.blobKeys(foreignKeys(w)[0]))['hw.tasks'], L0);
  const stored = JSON.parse(w.read('hw.tasks'));
  assert.deepEqual(stored.map((x) => x.title), ['old tab 1', 'b2'], 'the mutation applied to the old tab\'s list');
  assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
});

test('item 19: a shadow timer that fires while a sealed read differs from the memory writes no shadow', async () => {
  const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
  const a = await openTab(w);
  await finish(a.store.updateItem('t_a', { title: 'x' }));
  const before = shadowKeys(w);
  await settle(1000);
  sealedWrite(w, L1); // a 1.1+ tab's sealed write the store has not heard of
  await settle(SHADOW_DEBOUNCE_MS + 500);
  assert.deepEqual(shadowKeys(w), before, 'no shadow of a state the memory does not hold');
  for (const k of shadowKeys(w)) assert.notEqual((await w.blobKeys(k))['hw.tasks'], L1);
});

test('item 19: a shadow timer that fires while a decision is armed writes no shadow (the check decides first)', async () => {
  // R equals the memory here, so only the armed decision stands the shadow down: an old tab wrote a string and put the memory's back
  const w = storeWorld({ initial: sealedLocal(L0) });
  const a = await openTab(w);
  await finish(a.store.updateItem('t_a', { title: 'x' }));
  const memory = a.store.tasks().raw;
  const before = shadowKeys(w);
  await settle(SHADOW_DEBOUNCE_MS - 200);
  w.origin.write('hw.tasks', L1); // an unsealed write: the event path arms its 250 ms check
  await settle(10);
  w.origin.write('hw.tasks', memory); // and the string the store holds comes back, sealed as it was
  await settle(190 + 100); // the shadow timer fires at 5,000 ms, the armed check at about 5,060 ms
  assert.deepEqual(shadowKeys(w), before, 'no shadow while the check was armed');
  await settle(1000);
  assert.deepEqual(foreignKeys(w), [], 'and the check found nothing to decide');
});

test('item 10: a string that changes while the foreign backup is put restarts the decision: the reseal is of the stored string only', async () => {
  const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
  const a = await openTab(w);
  w.fake.onRequest = late('put', 2000);
  w.origin.write('hw.tasks', S1);
  const before = sealWrites(w).length;
  const p = a.store.mutateTasks((list) => list); // writes nothing itself: what is left in storage is the decision's
  await settle(SEAL_REREAD_MS + 300); // the backup of the memory is in flight
  w.origin.write('hw.tasks', S2); // another old write meanwhile
  const r = await finish(p, 6000);
  assert.equal(r.status, 'noop');
  assert.deepEqual(sealWrites(w).slice(before), [sealOf(S2)], 'one seal write, for the string that is stored (no seal of the string the decision read first)');
  assert.equal(a.store.tasks().raw, S2);
  assert.equal(foreignKeys(w).length, 1, 'one backup, kept across the restart');
});

test('item 10 on the load: a string that changes while the shadow is copied restarts the decision: the reseal is of the stored string only', async () => {
  const w = storeWorld({ initial: { 'hw.tasks': S1, 'hw.tasksSeal': sealOf(L0) }, backups: [shadowOf(L0)] });
  w.fake.onRequest = late('put', 2000);
  const a = tabOf(w, 'A');
  const p = a.store.load();
  await settle(SEAL_REREAD_MS + 300); // the shadow's copy is in flight
  w.origin.write('hw.tasks', S2);
  const st = await finish(p, 6000);
  assert.equal(st.phase, 'ready');
  assert.deepEqual(sealWrites(w), [sealOf(S2)]);
  assert.equal(a.store.tasks().raw, S2);
  assert.equal(foreignKeys(w).length, 1);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// C3-4: smaller rules
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * `count` distinct unpaired strings written by old tabs and heard by the store (their events delivered together, before its 250 ms check
 * fires); then the first one comes back with a seal that matches (a 1.1+ writer's pair the store has not heard). Resolves the world and tab.
 */
async function foreignSealsThenFirstBack(count) {
  const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
  const a = await openTab(w);
  const strings = [];
  for (let k = 0; k < count; k++) strings.push(listOf(item('t_a', { title: `s${k}` })));
  for (const s of strings) w.origin.write('hw.tasks', s);
  w.origin.release(); // every event is recorded at once; the check it arms is 250 ms away
  w.origin.write('hw.tasksSeal', sealOf(strings[0]));
  w.origin.write('hw.tasks', strings[0]); // held: the store never hears this pair
  await settle(SEAL_REREAD_MS + 100);
  await a.store.idle();
  return { w, a, first: strings[0] };
}

test('item 9: the foreign seals are the newest FOREIGN_SEALS_MAX: the 100th string back is still suspect, the 101st is forgotten', async () => {
  assert.equal(FOREIGN_SEALS_MAX, 100);
  // 100 strings: the first is still remembered, so its sealed return is a confirmed mismatch: the memory is backed up as foreign
  const kept = await foreignSealsThenFirstBack(FOREIGN_SEALS_MAX);
  assert.equal(foreignKeys(kept.w).length, 1, 'a remembered foreign seal is suspect');
  // 101 strings: the first was evicted, so its sealed return is adopted as any other 1.1+ write
  const evicted = await foreignSealsThenFirstBack(FOREIGN_SEALS_MAX + 1);
  assert.deepEqual(foreignKeys(evicted.w), [], 'the oldest seal is no longer suspect');
  assert.equal(evicted.a.store.tasks().raw, evicted.first);
});

test('item 7: changedSince counts items whose updatedAt is greater than the shadow\'s createdAt, not equal to it', async () => {
  const shadowAt = NOW - 2 * HOUR;
  const edited = listOf(
    item('t_a', { updatedAt: shadowAt - 1 }),
    item('t_b', { updatedAt: shadowAt }),
    item('t_c', { updatedAt: shadowAt + 1 }),
  );
  const w = storeWorld({ initial: sealedLocal(L0), backups: [shadowOf(L0, shadowAt)] });
  w.origin.write('hw.tasks', edited); // an old tab's write while no tab was open
  const a = tabOf(w, 'A');
  const st = await finish(a.store.load(), 400);
  const f = st.notices.find((n) => n.kind === 'foreign');
  assert.equal(f.shadowAt, shadowAt);
  assert.equal(f.changedSince, 1);
});

test('item 9: a \'\' marker that differs from the last one is not a sign of an old tab: a sealed string is adopted with no foreign backup', async () => {
  const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' }); // the store hears none of it: its resync finds the stored state
  const a = await openTab(w);
  sealedWrite(w, L1);
  w.origin.write('hw.tasksSealBroken', '');
  a.store.resync();
  await settle(SEAL_REREAD_MS + 200);
  await a.store.idle();
  assert.deepEqual(foreignKeys(w), []);
  assert.equal(a.store.tasks().raw, L1);
});

test('item 7: the marker a load cleared is the baseline no more: the same text written again is a new marker (a foreign copy and H)', async () => {
  // H already says M is handled, M is 30 h old: step 5.3 clears it. The seal is wrong, so the seal step decides after its 250 ms; meanwhile
  // classic 1.1 reseals the list and writes a marker (the same text, which the load took away)
  const M = String(NOW - 30 * HOUR);
  const w = storeWorld({
    initial: { 'hw.tasks': L1, 'hw.tasksSeal': sealOf(L0), 'hw.tasksSealBroken': M, 'mp.sealBrokenHandled': M },
    backups: [shadowOf(L0, NOW - 40 * HOUR)],
  });
  const a = tabOf(w, 'A');
  const p = a.store.load();
  await settle(100);
  assert.equal(w.read('hw.tasksSealBroken'), null, 'step 5.3 cleared the handled marker');
  sealedWrite(w, L1);
  w.origin.write('hw.tasksSealBroken', M);
  const st = await finish(p, 400);
  assert.equal(st.phase, 'ready');
  assert.equal(foreignKeys(w).length, 1, 'the reappeared marker confirmed the incident: the shadow was copied');
});

test('item 12 step 1: an unreadable string whose seal matches is not a consistent read: the mutation is refused and nothing is written', async () => {
  const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
  const a = await openTab(w);
  sealedWrite(w, '{'); // a 1.1+ writer's pair around a string that does not parse
  const r = await finish(a.store.mutateTasks(titleEdit('t_a', 'x')), 400);
  assert.equal(r.status, 'refused');
  assert.equal(w.read('hw.tasks'), '{', 'the unreadable string is never written over');
  assert.equal(w.read('hw.tasksSeal'), sealOf('{'));
});
