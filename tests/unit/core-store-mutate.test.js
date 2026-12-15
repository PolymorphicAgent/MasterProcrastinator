// tests/unit/core-store-mutate.test.js (v1.2.3, part 3b, brief items 12, 13, 15, 16 and 21): the store's operations (`addItem`, `updateItem`,
// `deleteItems`, `reinsertItems`, `moveItem`, `clearCompleted`), the inline guard, the group keys (`mutateKey`, `resetGroup`), the write
// failures and `run`, over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), `mock.timers` driving every timer.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): write the list before the seal; leave
// the new seal after a failed list write; restore the seal without the `remove` fallback; update the memory before the write; remove the inline
// guard's in-place check; allow a dropped inline item without `confirmedInline`; queue every id the read list held (not `freedFiles`); take the
// freed candidates after `apply`; queue before the write; apply a removed list under a non-empty memory without a decision; clear every completed
// item instead of the targets; `addItem` with `color: null`; drop `removeAttachmentIds` in `updateItem`; let `replaceTasks` write over a
// mismatched readable list; write a malformed group with its patch; refuse a group write when `mp.protectedFiles` is unreadable; reset without the
// `prerestore`; include `mp.pendingDeletes` in `RAW_EXPORT_KEYS`; stamp a reorder; count the busy timer from the grant; no `AbortSignal` on the
// wait; a `close()` that leaves an in-lock wait unsettled.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicLoad, finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { loadStore } from '../helpers/store-vm.js';
import { classicPath } from '../helpers/paths.js';
import { LOCK_GEN_KEY, withTasksLock } from '../../src/core/adapters.js';
import { BUSY_AFTER_MS, LOCK_WAIT_MS, SEAL_REREAD_MS, SHADOW_DEBOUNCE_MS, rawExportOf } from '../../src/core/store.js';
import { holdsInlineData as holds, parseJSON } from '../../src/core/schema.js';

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

async function openTab(w, label = 'A', opts) {
  const t = tabOf(w, label, opts);
  await finish(t.store.load(), 400);
  return t;
}

const listOf = (...items) => JSON.stringify(items);
const L0 = listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }), item('t_d', { title: 'd' }));
const titleEdit = (id, title) => (list) => {
  list.find((x) => x.id === id).title = title;
  return list;
};
const ids = (raw) => JSON.parse(raw).map((x) => x.id);
const foreignKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_foreign_'));
const shadowKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_shadow_'));
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const keyOrder = (w) => storeWrites(w).map((e) => e.key);
const noticeIds = (st) => st.notices.map((n) => n.id);
const sealedWrite = (w, raw) => {
  w.origin.write('hw.tasksSeal', sealOf(raw));
  w.origin.write('hw.tasks', raw);
};
const fixture = (name) => JSON.parse(fs.readFileSync(classicPath('tests', 'fixtures', name), 'utf8'));
const readJSON = (w, key) => JSON.parse(w.read(key));

describe('the operations (item 12): stamps, results and writes only on change', () => {
  test('addItem writes a sealed list: the item gets createdAt = updatedAt = now, completedAt null, a t_ id and no color key; seal first', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const r = await finish(a.store.addItem({ title: 'x' }));
    assert.equal(r.status, 'written');
    assert.match(r.id, /^t_[a-z0-9]{12}$/);
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.deepEqual(stored.map((x) => x.id), ['t_a', 't_b', 't_c', 't_d', r.id]);
    const added = stored[4];
    assert.deepEqual(added, { id: r.id, title: 'x', due: '', description: '', iconId: null, attachments: [], completed: false, createdAt: NOW, updatedAt: NOW, completedAt: null });
    assert.ok(!('color' in added), 'no color key: a reader shows the default');
    assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
    assert.deepEqual(keyOrder(w).slice(-2), ['hw.tasksSeal', 'hw.tasks'], 'the seal is written first');
    assert.equal(a.store.tasks().raw, w.read('hw.tasks'));
  });

  test('addItem with a color keeps it; completed gives completedAt = now; a place puts it by insertAt; the reserved fields are a TypeError', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const r1 = await finish(a.store.addItem({ title: 'c', color: '#123456', completed: true }, { before: ['t_b'] }));
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.deepEqual(stored.map((x) => x.id), ['t_a', r1.id, 't_b', 't_c', 't_d']);
    assert.equal(stored[1].color, '#123456');
    assert.equal(stored[1].completed, true);
    assert.equal(stored[1].completedAt, NOW);
    const r2 = await finish(a.store.addItem({ title: 'z' }, { after: ['t_a'] }));
    assert.equal(ids(w.read('hw.tasks'))[1], r2.id);
    for (const bad of [{ id: 't_x' }, { createdAt: 1 }, { updatedAt: 1 }, { completedAt: 1 }, { color: null }, { nope: 1 }]) {
      await assert.rejects(a.store.addItem(bad), (err) => err instanceof TypeError && /addItem/.test(err.message));
    }
    const before = w.read('hw.tasks');
    await assert.rejects(a.store.addItem({ title: 'x' }, { before: 'nope' }), TypeError);
    assert.equal(w.read('hw.tasks'), before, 'a caller\'s mistake writes nothing');
    await assert.rejects(a.store.addItem('x'), TypeError);
  });

  test('updateItem: a changed title sets updatedAt and leaves completedAt; completing sets both to now; un-completing sets completedAt null', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    mock.timers.tick(1000);
    const r1 = await finish(a.store.updateItem('t_a', { title: 'A!' }));
    assert.deepEqual([r1.status, r1.id], ['written', 't_a']);
    let t = JSON.parse(w.read('hw.tasks'))[0];
    assert.equal(t.title, 'A!');
    assert.equal(t.updatedAt, NOW + 1000);
    assert.equal(t.completedAt, null, 'completedAt is untouched by a title edit');
    assert.equal(t.createdAt, 1_799_000_000_000);
    mock.timers.tick(1000);
    const r2 = await finish(a.store.updateItem('t_a', { completed: true }));
    assert.equal(r2.status, 'written');
    t = JSON.parse(w.read('hw.tasks'))[0];
    assert.deepEqual([t.completed, t.updatedAt, t.completedAt], [true, NOW + 2000, NOW + 2000]);
    mock.timers.tick(1000);
    await finish(a.store.updateItem('t_a', { completed: false }));
    t = JSON.parse(w.read('hw.tasks'))[0];
    assert.deepEqual([t.completed, t.updatedAt, t.completedAt], [false, NOW + 3000, null]);
  });

  test('updateItem: a patch equal to the item is a noop with no stamp and no write; a target that is gone is missing', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    const writes = storeWrites(w).length;
    const r = await finish(a.store.updateItem('t_a', { title: 'a', completed: false }));
    assert.equal(r.status, 'noop');
    assert.equal(w.read('hw.tasks'), L0);
    const r2 = await finish(a.store.updateItem('t_nope', { title: 'x' }));
    assert.equal(r2.status, 'missing');
    assert.equal(storeWrites(w).length, writes, 'nothing was written');
  });

  test('updateItem: an item with no string id gets a t_ id in the same patch, found by { index }; a numeric id counts as none', async () => {
    const list = [item('t_a'), { title: 'no id', completed: false, createdAt: 5 }, { id: 7, title: 'numeric' }];
    const w = storeWorld({ initial: sealedLocal(list) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem({ index: 1 }, { title: 'named' }));
    assert.equal(r.status, 'written');
    assert.match(r.id, /^t_[a-z0-9]{12}$/);
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.equal(stored[1].id, r.id);
    assert.equal(stored[1].title, 'named');
    assert.equal(stored[1].updatedAt, NOW);
    assert.deepEqual(stored[2], { id: 7, title: 'numeric' }, 'the other items are written as read');
    const r2 = await finish(a.store.updateItem({ index: 2 }, { title: 'n2' }));
    assert.match(r2.id, /^t_/);
    assert.deepEqual(await finish(a.store.updateItem({ index: 40 }, { title: 'x' })), { status: 'missing', ctx: {} });
  });

  test('updateItem: patch and restore that name id, createdAt or updatedAt (and a patch that names completedAt) are a TypeError, nothing written', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    const writes = storeWrites(w).length;
    for (const [patch, opts] of [
      [{ updatedAt: 5 }, {}], [{ id: 't_z' }, {}], [{ createdAt: 5 }, {}], [{ completedAt: 5 }, {}],
      [{}, { restore: { createdAt: 5 } }], [{}, { restore: { updatedAt: 5 } }], [{}, { restore: { id: 'x' } }],
    ]) {
      await assert.rejects(a.store.updateItem('t_a', patch, opts), (err) => err instanceof TypeError && /updateItem/.test(err.message));
    }
    await assert.rejects(a.store.updateItem('t_a', { nope: 1 }), TypeError);
    await assert.rejects(a.store.updateItem('', { title: 'x' }), TypeError);
    await assert.rejects(a.store.updateItem({ index: -1 }, { title: 'x' }), TypeError);
    await assert.rejects(a.store.updateItem({ id: 't_a' }, { title: 'x' }), TypeError);
    assert.equal(storeWrites(w).length, writes);
    assert.equal(w.read('hw.tasks'), L0);
  });

  test('deleteItems, reinsertItems, moveItem and clearCompleted stamp nothing', async () => {
    const list = [item('t_a'), item('t_b', { completed: true, completedAt: 5, updatedAt: 6 }), item('t_c'), item('t_d')];
    const w = storeWorld({ initial: sealedLocal(list) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const m = await finish(a.store.moveItem('t_a', { after: ['t_c'] }));
    assert.equal(m.status, 'written');
    const moved = JSON.parse(w.read('hw.tasks'));
    assert.deepEqual(moved.map((x) => x.id), ['t_b', 't_c', 't_a', 't_d']);
    assert.deepEqual(moved.find((x) => x.id === 't_a'), item('t_a'), 'a reorder stamps nothing');
    const back = await finish(a.store.moveItem('t_a', m.from));
    assert.equal(back.status, 'written');
    assert.equal(w.read('hw.tasks'), before, 'moveItem(id, from) restores the order byte for byte');
    const d = await finish(a.store.deleteItems(['t_c']));
    assert.deepEqual(JSON.parse(w.read('hw.tasks')).find((x) => x.id === 't_b'), list[1]);
    const ri = await finish(a.store.reinsertItems(d.removed));
    assert.equal(ri.status, 'written');
    assert.equal(w.read('hw.tasks'), before, 'a delete and its reinsert leave hw.tasks byte for byte as before');
    const c = await finish(a.store.clearCompleted({ targets: ['t_b'] }));
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_a', 't_c', 't_d']);
    assert.deepEqual(c.removed.map((r) => r.id), ['t_b']);
    assert.deepEqual(JSON.parse(w.read('hw.tasks')).find((x) => x.id === 't_a'), list[0], 'no other item was stamped');
    const ri2 = await finish(a.store.reinsertItems(c.removed));
    assert.equal(ri2.status, 'written');
    assert.equal(w.read('hw.tasks'), before);
  });

  test('moveItem: a stamp-free reorder (mutation: stamp a reorder); the same place is a noop; a gone target is missing', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const r = await finish(a.store.moveItem('t_d', { before: ['t_a'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.from, { before: [], after: ['t_c', 't_b', 't_a'] });
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_d', 't_a', 't_b', 't_c']);
    assert.ok(JSON.parse(w.read('hw.tasks')).every((x) => x.updatedAt === 1_799_000_000_000), 'no item has a new updatedAt');
    const same = await finish(a.store.moveItem('t_d', { before: ['t_a'] }));
    assert.equal(same.status, 'noop');
    assert.equal((await finish(a.store.moveItem('t_zz', {}))).status, 'missing');
    await assert.rejects(a.store.moveItem('t_a', { before: 'x' }), TypeError);
  });

  test('writes only on change: an apply that returns the list unchanged, null, or [] over an absent list writes nothing, not even the seal', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    const n = storeWrites(w).length;
    assert.equal((await finish(a.store.mutateTasks((list) => list))).status, 'noop');
    assert.equal((await finish(a.store.mutateTasks(() => null))).status, 'noop');
    assert.equal(storeWrites(w).length, n);
    const w2 = storeWorld({});
    const b = await openTab(w2);
    const k = storeWrites(w2).length;
    assert.equal((await finish(b.store.mutateTasks(() => []))).status, 'noop');
    assert.equal(w2.read('hw.tasks'), null);
    assert.equal(storeWrites(w2).length, k);
  });
});

describe('results an undo builds on (item 12)', () => {
  const R0 = listOf(
    item('t_a', { title: 'a', due: '2026-12-20', description: 'desc', color: '#112233' }),
    item('t_b', { title: 'b', completed: true, completedAt: 1_799_500_000_000, dueTime: '10:00' }),
    item('t_c'),
  );

  test('before lists exactly the fields the call changed: values as read, absent for the ones the item lacked, completedAt included when completing', async () => {
    const w = storeWorld({ initial: sealedLocal(R0) });
    const a = await openTab(w);
    mock.timers.tick(5000);
    const r = await finish(a.store.updateItem('t_a', { title: 'A2', due: '2026-12-21', completed: true, location: 'home' }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.before.values, { title: 'a', due: '2026-12-20', completed: false, updatedAt: 1_799_000_000_000, completedAt: null });
    assert.deepEqual(r.before.absent, ['location']);
    assert.equal(r.id, 't_a');
    const r2 = await finish(a.store.updateItem('t_c', { description: 'new' }));
    assert.deepEqual(r2.before, { values: { description: '', updatedAt: 1_799_000_000_000 }, absent: [] });
  });

  test('feeding before back (patch/restore for values, remove for the removable absent ones) gives the item as read, except updatedAt', async () => {
    const w = storeWorld({ initial: sealedLocal(R0) });
    const a = await openTab(w);
    const asRead = JSON.parse(R0)[1];
    mock.timers.tick(5000);
    const r = await finish(a.store.updateItem('t_b', { completed: false, location: 'x', title: 'bb' }, { remove: ['dueTime'] }));
    assert.equal(r.status, 'written');
    const now = JSON.parse(w.read('hw.tasks'))[1];
    assert.equal(now.completedAt, null);
    const { updatedAt: _u, completedAt, dueTime, ...patchValues } = r.before.values;
    const undo = await finish(a.store.updateItem('t_b', patchValues, { restore: { completedAt, dueTime }, remove: r.before.absent }));
    assert.equal(undo.status, 'written');
    const back = JSON.parse(w.read('hw.tasks'))[1];
    const { updatedAt: u1, ...restored } = back;
    const { updatedAt: u0, ...original } = asRead;
    assert.deepEqual(restored, original);
    assert.equal(u1, NOW + 5000, 'the undo is a content change and stamps');
    assert.equal(u0, 1_799_000_000_000);
  });

  test('a restore of an unknown value writes it byte for byte', async () => {
    const w = storeWorld({ initial: sealedLocal(R0) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_c', {}, { restore: { due: 'someday' } }));
    assert.equal(r.status, 'written');
    assert.equal(JSON.parse(w.read('hw.tasks'))[2].due, 'someday');
    assert.match(w.read('hw.tasks'), /"due":"someday"/);
    assert.deepEqual(r.before.values.due, '');
  });

  test('restore may name completedAt: an undo of an un-complete is not re-stamped by the completion rule', async () => {
    const w = storeWorld({ initial: sealedLocal(R0) });
    const a = await openTab(w);
    await finish(a.store.updateItem('t_b', { completed: false }));
    assert.equal(JSON.parse(w.read('hw.tasks'))[1].completedAt, null);
    mock.timers.tick(9000);
    const r = await finish(a.store.updateItem('t_b', { completed: true }, { restore: { completedAt: 1_799_500_000_000 } }));
    assert.equal(r.status, 'written');
    const t = JSON.parse(w.read('hw.tasks'))[1];
    assert.deepEqual([t.completed, t.completedAt, t.updatedAt], [true, 1_799_500_000_000, NOW + 9000]);
  });
});

describe('attachments through updateItem (item 12)', () => {
  const AL = listOf(
    item('t_a', { attachments: [{ id: 'f_1', name: 'one.txt', type: 'text/plain', extra: 'kept?' }, { id: 'f_2', name: 'two.txt', type: 'text/plain' }] }),
    item('t_b', { iconId: 'f_3', attachments: [{ id: 'f_2', name: 'two.txt', type: 'text/plain' }] }),
  );
  const one = { id: 'f_1', name: 'one.txt', type: 'text/plain' };

  test('a dropped reference named in removeAttachmentIds: the rest is written as { id, name, type }; the id another item holds is not queued', async () => {
    const w = storeWorld({ initial: sealedLocal(AL), files: ['f_1', 'f_2', 'f_3'] });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { attachments: [one] }, { removeAttachmentIds: ['f_2'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(JSON.parse(w.read('hw.tasks'))[0].attachments, [one]);
    assert.deepEqual(w.queue(), [], 'f_2 is still referenced by t_b');
    assert.equal(r.queue, undefined);
  });

  test('the dropped id that no other item holds is queued with notBefore = now + 24 h', async () => {
    const w = storeWorld({ initial: sealedLocal(AL), files: ['f_1', 'f_2', 'f_3'] });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_b', { attachments: [], iconId: null }, { removeAttachmentIds: ['f_2'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(w.queue(), [{ id: 'f_3', notBefore: NOW + DAY }], 'f_3 (the icon) is freed, f_2 is still on t_a');
    const r2 = await finish(a.store.updateItem('t_a', { attachments: [one] }, { removeAttachmentIds: ['f_2'] }));
    assert.equal(r2.status, 'written');
    assert.deepEqual(w.queue().map((e) => e.id), ['f_3', 'f_2']);
    assert.equal(r2.queue.status, 'written');
  });

  test('a dropped reference that is not named is a TypeError and nothing is written', async () => {
    const w = storeWorld({ initial: sealedLocal(AL), files: ['f_1', 'f_2'] });
    const a = await openTab(w);
    await a.store.idle();
    const n = storeWrites(w).length;
    await assert.rejects(a.store.updateItem('t_a', { attachments: [one] }), (err) => err instanceof TypeError && /updateItem/.test(err.message));
    assert.equal(storeWrites(w).length, n);
    assert.equal(w.read('hw.tasks'), AL);
    assert.deepEqual(w.queue(), []);
  });
});

describe('two stores on one storage (§7 test 1)', () => {
  const XL = listOf(item('t_x', { title: 'x' }), item('t_y', { title: 'y' }), item('t_z', { title: 'z' }));
  async function two() {
    const w = storeWorld({ initial: sealedLocal(XL), delivery: 'hold' }); // no tab hears the other's writes: B stays stale
    const a = await openTab(w, 'A');
    const b = await openTab(w, 'B');
    return { w, a, b };
  }

  test('delete vs stale tab: B edits y after A deleted x: x stays gone, y has the edit; B editing x is missing and does not resurrect it', async () => {
    const { w, a, b } = await two();
    assert.equal((await finish(a.store.deleteItems(['t_x']))).status, 'written');
    assert.equal(b.store.tasks().raw, XL, 'B has not adopted');
    const r = await finish(b.store.updateItem('t_y', { title: 'y2' }));
    assert.equal(r.status, 'written');
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.deepEqual(stored.map((t) => [t.id, t.title]), [['t_y', 'y2'], ['t_z', 'z']]);
    const miss = await finish(b.store.updateItem('t_x', { title: 'x2' }));
    assert.equal(miss.status, 'missing');
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_y', 't_z'], 'x is not resurrected');
    assert.deepEqual(foreignKeys(w), [], 'a stale tab that never heard of the write is no old code');
  });

  for (const first of ['A', 'B']) {
    test(`reorder vs edit (${first} first): A moves x before z, B edits x's title: both hold`, async () => {
      const { w, a, b } = await two();
      const move = () => finish(a.store.moveItem('t_x', { before: ['t_z'] }));
      const edit = () => finish(b.store.updateItem('t_x', { title: 'x edited' }));
      if (first === 'A') {
        await move();
        await edit();
      } else {
        await edit();
        await move();
      }
      const stored = JSON.parse(w.read('hw.tasks'));
      assert.deepEqual(stored.map((t) => t.id), ['t_y', 't_x', 't_z']);
      assert.equal(stored[1].title, 'x edited');
    });
  }

  test('edit vs delete: A edits x, B deletes x after: x is gone', async () => {
    const { w, a, b } = await two();
    await finish(a.store.updateItem('t_x', { title: 'x edited' }));
    const del = await finish(b.store.deleteItems(['t_x']));
    assert.equal(del.status, 'written');
    assert.deepEqual(del.removed.map((r) => r.id), ['t_x']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_y', 't_z']);
  });

  test('B edits x after A deleted it: missing', async () => {
    const { w, a, b } = await two();
    await finish(a.store.deleteItems(['t_x']));
    assert.equal((await finish(b.store.updateItem('t_x', { title: 'late' }))).status, 'missing');
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_y', 't_z']);
  });
});

describe('a restore after an old write (§7 test 4) and a group write while a decision is pending', () => {
  test('A edits, an old write lands, the foreign record holds the edit and the shadow does not; a run that replaces the list restores the edit byte for byte', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    const shadowBefore = shadowKeys(w);
    assert.equal(shadowBefore.length, 1);
    await finish(a.store.updateItem('t_a', { title: 'A edit' }));
    const edited = w.read('hw.tasks');
    assert.equal(a.store.tasks().raw, edited);
    const old = listOf(item('t_a', { title: 'old tab' }));
    w.origin.write('hw.tasks', old); // an old write: no seal, the shadow debounce has not fired
    await settle(400);
    assert.equal(a.store.tasks().raw, old);
    const fk = foreignKeys(w);
    assert.equal(fk.length, 1);
    assert.equal((await w.blobKeys(fk[0]))['hw.tasks'], edited, 'the foreign record holds A\'s edit');
    for (const k of shadowKeys(w)) assert.notEqual((await w.blobKeys(k))['hw.tasks'], edited, 'the shadow does not');
    const r = await finish(a.store.run('restore', async (tx) => {
      const keys = await w.blobKeys(fk[0]);
      return tx.replaceTasks(parseJSON(keys['hw.tasks']));
    }));
    assert.equal(r.status, 'written');
    assert.equal(a.store.tasks().raw, edited, 'byte for byte');
    assert.equal(w.read('hw.tasks'), edited);
    assert.equal(w.read('hw.tasksSeal'), sealOf(edited));
  });

  test('with every put failing an old write leaves a decision pending, and mutateKey on mp.settings still writes while tasks are refused', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), files: ['f_old'] });
    const a = await openTab(w);
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    w.origin.write('hw.tasks', listOf(item('t_a', { title: 'old' })));
    await settle(400);
    assert.ok(a.store.state().pendingForeign !== null);
    const r = await finish(a.store.mutateKey('mp.settings', (v) => ({ ...v, sort: 'title' })));
    assert.equal(r.status, 'written');
    assert.deepEqual(readJSON(w, 'mp.settings'), { sort: 'title' });
    assert.ok(a.store.state().pendingForeign !== null, 'the decision is still pending');
    const t = await finish(a.store.updateItem('t_a', { title: 'x' }));
    assert.deepEqual([t.status, t.reason], ['refused', 'foreign-pending']);
    assert.deepEqual(a.store.group('mp.settings'), { raw: '{"sort":"title"}', state: 'ok' });
  });
});

describe('inline files (item 13, §7 test 9)', () => {
  const inl = fixture('v1-classic-legacy-inline.json').local['hw.tasks'];
  const INL = JSON.stringify(inl);

  for (const [name, rule, cause] of [
    ['an open that fails', { kind: 'error', name: 'UnknownError' }, 'unavailable'],
    ['an open that never settles', { kind: 'never' }, 'timeout'],
  ]) {
    test(`${name}: inline items are refused an edit or a move, saved untouched beside a plain edit, skipped by a delete, and a confirmed delete reinserts byte for byte`, async () => {
      const w = storeWorld({ initial: sealedLocal(inl) });
      w.fake.onOpen = () => rule;
      const a = tabOf(w, 'A');
      await finish(a.store.load(), 6000);
      assert.equal(a.store.state().filesCause, cause);
      assert.deepEqual({ ...a.store.state().inline, causes: [...a.store.state().inline.causes] }, { count: 2, causes: ['unavailable'] });
      const e = await finish(a.store.updateItem('t_inline001', { title: 'x' }));
      assert.deepEqual([e.status, e.reason, e.ids], ['refused', 'inline', ['t_inline001']]);
      const m = await finish(a.store.moveItem('t_inline002', { before: ['t_inline003'] }));
      assert.deepEqual([m.status, m.reason], ['refused', 'inline']);
      assert.equal(w.read('hw.tasks'), INL, 'byte for byte unchanged');
      assert.equal(w.origin.log.length, 0);
      const ok = await finish(a.store.updateItem('t_inline003', { title: 'plain edit' }));
      assert.equal(ok.status, 'written');
      const stored = JSON.parse(w.read('hw.tasks'));
      assert.equal(JSON.stringify(stored[0]), JSON.stringify(inl[0]));
      assert.equal(JSON.stringify(stored[1]), JSON.stringify(inl[1]));
      assert.equal(stored[2].title, 'plain edit');
      const before = w.read('hw.tasks');
      const skip = await finish(a.store.deleteItems(['t_inline001']));
      assert.deepEqual([skip.status, skip.skipped, skip.removed], ['noop', ['t_inline001'], []]);
      assert.equal(w.read('hw.tasks'), before);
      const del = await finish(a.store.deleteItems(['t_inline001'], { confirmedInline: ['t_inline001'] }));
      assert.equal(del.status, 'written');
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_inline002', 't_inline003']);
      assert.deepEqual(a.store.state().inline.count, 1);
      const back = await finish(a.store.reinsertItems(del.removed));
      assert.equal(back.status, 'written');
      assert.equal(w.read('hw.tasks'), before, 'the reinsert leaves hw.tasks byte for byte as before the delete');
      assert.equal(a.store.state().inline.count, 2);
      const again = await finish(a.store.reinsertItems(del.removed));
      assert.deepEqual([again.status, again.skipped], ['noop', ['t_inline001']], 'an id already in the list is skipped');
    });
  }

  test('a mutateTasks whose apply edits an inline item in place, drops one without confirmedInline or adds a copy of one is refused inline', async () => {
    const w = storeWorld({ initial: sealedLocal(inl) });
    const a = await openTab(w);
    const refusals = [
      ['an in-place edit', (list) => { list[0].title = 'changed'; return list; }],
      ['a dropped item', (list) => { list.splice(1, 1); return list; }],
      ['a copy', (list) => { list.push(structuredClone(list[0])); return list; }],
      ['a duplicate reference', (list) => { list.push(list[1]); return list; }],
      ['inline data added to a plain item', (list) => { list[2].attachments = [{ name: 'n', type: 'text/plain', dataURL: 'data:text/plain;base64,AA==' }]; return list; }],
    ];
    for (const [name, apply] of refusals) {
      const r = await finish(a.store.mutateTasks(apply));
      assert.deepEqual([name, r.status, r.reason], [name, 'refused', 'inline']);
      assert.equal(w.read('hw.tasks'), INL, name);
    }
    assert.equal(w.origin.log.filter((e) => e.key === 'hw.tasks').length, 0);
    const r = await finish(a.store.mutateTasks((list) => { list.splice(1, 1); return list; }, { confirmedInline: ['t_inline002'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_inline001', 't_inline003']);
    const r2 = await finish(a.store.mutateTasks((list) => { list.push(item('t_other', { title: 'plain' })); return list; }));
    assert.equal(r2.status, 'written');
  });

  test('the deleted-inline set is this session only: a new store cannot reinsert what the old one deleted', async () => {
    const w = storeWorld({ initial: sealedLocal(inl) });
    const a = await openTab(w, 'A');
    const del = await finish(a.store.deleteItems(['t_inline001'], { confirmedInline: ['t_inline001'] }));
    assert.equal(del.status, 'written');
    await a.store.close();
    const b = await openTab(w, 'B');
    const r = await finish(b.store.reinsertItems(del.removed));
    assert.deepEqual([r.status, r.reason], ['refused', 'inline']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_inline002', 't_inline003']);
  });

  test('Clear completed skips a completed inline item and counts it; the plain completed one is removed', async () => {
    const list = JSON.parse(INL);
    list[0].completed = true;
    const w = storeWorld({ initial: sealedLocal(list) });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = tabOf(w, 'A');
    await finish(a.store.load(), 6000);
    const r = await finish(a.store.clearCompleted({ targets: ['t_inline001', 't_inline003'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.skipped, ['t_inline001']);
    assert.deepEqual(r.removed.map((x) => x.id), ['t_inline003']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_inline001', 't_inline002']);
    assert.equal(JSON.stringify(JSON.parse(w.read('hw.tasks'))[0]), JSON.stringify(list[0]), 'the skipped item is written as read');
  });
});

describe('clear completed takes the confirmed set (item 12)', () => {
  test('a stale tab\'s targets: an item another tab completed meanwhile stays, one it un-completed stays, the rest of the targets go', async () => {
    const CL = listOf(
      item('t_x', { completed: true }), item('t_y', { completed: false }), item('t_z', { completed: true }), item('t_w', { completed: true }), item('t_v', { completed: false }),
    );
    const w = storeWorld({ initial: sealedLocal(CL), delivery: 'hold' });
    const a = await openTab(w, 'A');
    const b = await openTab(w, 'B');
    const targets = b.store.tasks().views.filter((v) => v.completed).map((v) => v.id);
    assert.deepEqual(targets, ['t_x', 't_z', 't_w']);
    await finish(a.store.updateItem('t_y', { completed: true }));
    await finish(a.store.updateItem('t_z', { completed: false }));
    const r = await finish(b.store.clearCompleted({ targets }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.removed.map((x) => x.id), ['t_x', 't_w']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_y', 't_z', 't_v']);
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(r.missing, []);
  });

  test('targets not found are in missing, an { index } target is resolved to the shown item, an event is never cleared', async () => {
    const list = [item('t_a', { completed: true }), { title: 'no id', completed: true }, item('t_e', { completed: true, kind: 'event' }), item('t_b')];
    const w = storeWorld({ initial: sealedLocal(list) });
    const a = await openTab(w);
    const r = await finish(a.store.clearCompleted({ targets: ['t_gone', { index: 1 }, 't_e', { index: 99 }] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.removed.map((x) => x.id), [null]);
    assert.deepEqual(r.missing, ['t_gone', null]);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_a', 't_e', 't_b']);
    await assert.rejects(a.store.clearCompleted({}), TypeError);
    await assert.rejects(a.store.clearCompleted({ targets: [5] }), TypeError);
  });
});

describe('every fixture (item 12, §4.2)', () => {
  const dir = classicPath('tests', 'fixtures');
  const skipped = [];
  for (const name of fs.readdirSync(dir).filter((n) => /^v[12]-.*\.json$/.test(n)).sort()) {
    const data = JSON.parse(fs.readFileSync(`${dir}/${name}`, 'utf8'));
    let list = data.local?.['hw.tasks'] ?? data.tasks;
    if (typeof list === 'string') {
      try {
        list = JSON.parse(list);
      } catch {
        list = null;
      }
    }
    const plain = Array.isArray(list)
      ? list.findIndex((it) => it !== null && typeof it === 'object' && !Array.isArray(it) && typeof it.id === 'string' && it.id !== '' && !holds(it))
      : -1;
    if (plain < 0) {
      skipped.push(name);
      continue;
    }
    test(`${name}: an unrelated edit leaves every other item as stored`, async () => {
      const raw = JSON.stringify(list);
      const w = storeWorld({ initial: sealedLocal(raw) });
      const a = await openTab(w);
      const r = await finish(a.store.updateItem(list[plain].id, { title: 'unrelated edit' }));
      assert.equal(r.status, 'written');
      const stored = JSON.parse(w.read('hw.tasks'));
      assert.equal(stored.length, list.length);
      const edited = stored.findIndex((it) => it !== null && typeof it === 'object' && it.title === 'unrelated edit' && it.id === list[plain].id);
      assert.ok(edited >= 0);
      stored.forEach((it, i) => {
        if (i === edited) return;
        // an item with a reserved key loses it (§4.2); everything else is written back as read
        assert.equal(JSON.stringify(it), JSON.stringify(parseJSON(JSON.stringify(list[i]))), `item ${i}`);
      });
    });
  }
  test('the fixtures with no plain item with an id are skipped by name', () => {
    assert.ok(skipped.includes('v1-inline-legacy.json') && skipped.includes('v1-bug-b24.json'), skipped.join(', '));
  });
});
