// tests/unit/core-store-mutate.test.js (v1.2.3, part 3b, brief items 12, 13, 15, 16 and 21): the store's operations (`addItem`, `updateItem`,
// `deleteItems`, `reinsertItems`, `moveItem` (v1.4.2: `top`, `bottom`), v1.4.2's `swapItems`, `clearCompleted`, v1.4.0's `clearPastEvents`, v1.4.3's bulk `updateItems`,
// `moveItems` and `removeItems` and B38's exact reinsertion), the inline guard, the group keys (`mutateKey`, `resetGroup`), the write
// failures and `run`, over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), `mock.timers` driving every timer.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): write the list before the seal; leave
// the new seal after a failed list write; restore the seal without the `remove` fallback; update the memory before the write; remove the inline
// guard's in-place check; allow a dropped inline item without `confirmedInline`; queue every id the read list held (not `freedFiles`); take the
// freed candidates after `apply`; queue before the write; apply a removed list under a non-empty memory without a decision; clear every completed
// item instead of the targets; `addItem` with `color: null`; drop `removeAttachmentIds` in `updateItem`; let `replaceTasks` write over a
// mismatched readable list; write a malformed group with its patch; refuse a group write when `mp.protectedFiles` is unreadable; reset without the
// `prerestore`; include `mp.pendingDeletes` in `RAW_EXPORT_KEYS`; stamp a reorder; count the busy timer from the grant; no `AbortSignal` on the
// wait; a `close()` that leaves an in-lock wait unsettled. Added in v1.2.5 (`tx.setActiveTheme`): no equality check; the write-failed notice
// missing; `restore` ignored; no length rule; no shadow after the write. Added in v1.4.2 (items 1 and 2): `top` ignored (today's END); `bottom` to
// index 0; the repeated check dropped (moveItem's top and bottom; swapItems); inline checked on one swap item only; the swap taking the stale tab's objects.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicLoad, finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { loadStore } from '../helpers/store-vm.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY, LOCK_TASKS, ReadOnlyError, withTasksLock } from '../../src/core/adapters.js';
import { createBackup } from '../../src/core/backups.js';
import { undoMoves, undoRemoval, undoUpdates } from '../../src/core/undo.js';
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
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', name), 'utf8'));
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

  test('a delete of the last two items and its reinsert restore the list byte for byte: reinserted in the reverse order of removal', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const d = await finish(a.store.deleteItems(['t_c', 't_d', 't_gone', 't_a']));
    assert.equal(d.status, 'written');
    assert.deepEqual(d.removed.map((r) => r.id), ['t_c', 't_d', 't_a']);
    assert.deepEqual(d.missing, ['t_gone']);
    // Changes on purpose in v1.4.3 (B38): each removed entry also holds `index` (where it stood at its removal) and `size` (the length after the write).
    assert.deepEqual(d.removed[1], { id: 't_d', json: JSON.stringify(item('t_d', { title: 'd' })), before: [], after: ['t_b', 't_a'], index: 2, size: 1 });
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_b']);
    const r = await finish(a.store.reinsertItems(d.removed));
    assert.deepEqual([r.status, r.reinserted], ['written', ['t_a', 't_d', 't_c']]);
    assert.equal(w.read('hw.tasks'), L0);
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
      // Changes on purpose in v1.2.4: the inline state carries `moving` (item 9).
      assert.deepEqual({ ...a.store.state().inline, causes: [...a.store.state().inline.causes] }, { count: 2, causes: ['unavailable'], moving: false });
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

// ---------- v1.4.0: Clear past & dismissed events, Dismiss and Restore (brief items 3 and 4) ----------
//
// Mutations this block must fail on (shown once in a scratch copy, never committed): the click's view used in place of the fresh one (a target
// decided from `tasks()` at the call); `clearable` as the rule (a dismissed event is then never removed); `now` read before the lock (the held-lock
// row); the rule without the repeat check (the twin rows); a Dismiss that writes no `completedAt`.

describe('clearPastEvents (v1.4.0, item 3)', () => {
  const T0 = new Date(2026, 11, 19, 10, 0).getTime(); // the matrix's clock, a Saturday 10:00 local
  const ev = (id, extra = {}) => item(id, { kind: 'event', due: '2026-12-22', dueTime: '14:00', endTime: '16:00', ...extra });
  const dismissed = (id, extra = {}) => ev(id, { completed: true, completedAt: 1_799_500_000_000, ...extra });
  const MIX = [
    ev('t_future'), dismissed('t_dism'), ev('t_over', { due: '2026-12-18', dueTime: '09:00', endTime: '10:00' }),
    dismissed('t_dundated', { due: '', dueTime: '09:30', endTime: '' }), ev('t_undated', { due: '', dueTime: '09:30', endTime: '' }),
    item('t_task_done', { completed: true, completedAt: 1_799_500_000_000 }), item('t_note_done', { kind: 'note', due: '2020-01-01', completed: true, completedAt: 1 }),
    item('t_task_old', { due: '2020-01-01' }), item('t_note', { kind: 'note', due: '2020-01-01' }),
  ];
  const ALL = MIX.map((x) => x.id);

  async function world(list, opts = {}) {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)), ...opts });
    mock.timers.setTime(T0);
    const a = await openTab(w);
    return { w, a };
  }
  /** Another tab's write of a whole list, sealed. */
  function otherTab(w, list) {
    const sealed = sealedLocal(list);
    w.origin.write('hw.tasksSeal', sealed['hw.tasksSeal']);
    w.origin.write('hw.tasks', sealed['hw.tasks']);
  }

  test('removes a dismissed event, an over event and a dismissed undated event; keeps a future event, an undated one, tasks and unknown kinds', async () => {
    const { w, a } = await world(MIX);
    const r = await finish(a.store.clearPastEvents({ targets: ALL }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.removed.map((x) => x.id), ['t_dism', 't_over', 't_dundated']);
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(r.missing, []);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_future', 't_undated', 't_task_done', 't_note_done', 't_task_old', 't_note']);
    assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')), 'sealed');
    assert.deepEqual(keyOrder(w).slice(-2), ['hw.tasksSeal', 'hw.tasks']);
    const kept = JSON.parse(w.read('hw.tasks'));
    for (const k of kept) assert.equal(JSON.stringify(k), JSON.stringify(MIX.find((x) => x.id === k.id)), `${k.id} is written as read: nothing is stamped`);
    // Changes on purpose in v1.4.3 (B38): `index` and `size` join each removed entry.
    for (const x of r.removed) assert.deepEqual(Object.keys(x).sort(), ['after', 'before', 'id', 'index', 'json', 'size']);
  });

  test('a call with only tasks and future events writes nothing (noop); a target that is gone is missing', async () => {
    const { w, a } = await world(MIX);
    const writes = storeWrites(w).length;
    const r = await finish(a.store.clearPastEvents({ targets: ['t_future', 't_task_done', 't_note_done', 't_gone'] }));
    assert.equal(r.status, 'noop');
    assert.deepEqual(r.removed, []);
    assert.deepEqual(r.missing, ['t_gone']);
    assert.equal(storeWrites(w).length, writes);
    await assert.rejects(a.store.clearPastEvents({}), (e) => e instanceof TypeError && /clearPastEvents/.test(e.message));
    await assert.rejects(a.store.clearPastEvents({ targets: [5] }), (e) => e instanceof TypeError && /clearPastEvents/.test(e.message));
  });

  test('only the targets go: a past event that is not a target stays, and the click\'s own view decides nothing (a target that is a future event stays)', async () => {
    const { w, a } = await world(MIX);
    const r = await finish(a.store.clearPastEvents({ targets: ['t_dism', 't_future'] }));
    assert.deepEqual(r.removed.map((x) => x.id), ['t_dism']);
    assert.deepEqual(ids(w.read('hw.tasks')), ALL.filter((id) => id !== 't_dism'));
  });

  test('an event another tab restored or moved to a later date since the click stays; one dismissed since goes', async () => {
    const { w, a } = await world(MIX);
    const stored = readJSON(w, 'hw.tasks');
    const next = stored.map((x) => {
      if (x.id === 't_dism') return { ...x, completed: false, completedAt: null }; // restored: upcoming again
      if (x.id === 't_over') return { ...x, due: '2026-12-30' }; // moved to a later date
      if (x.id === 't_future') return { ...x, completed: true, completedAt: 5 }; // dismissed in the meantime
      return x;
    });
    otherTab(w, next);
    await settle(400);
    const r = await finish(a.store.clearPastEvents({ targets: ['t_dism', 't_over', 't_future', 't_dundated'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.removed.map((x) => x.id), ['t_future', 't_dundated']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_dism', 't_over', 't_undated', 't_task_done', 't_note_done', 't_task_old', 't_note']);
  });

  test('an event that goes over between the click and the lock is removed: now is read in the lock', async () => {
    const list = [ev('t_soon', { due: '2026-12-19', dueTime: '09:59', endTime: '10:00' }), item('t_task')];
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)) });
    const a = await openTab(w);
    mock.timers.setTime(new Date(2026, 11, 19, 9, 59, 58).getTime());
    let release;
    const holder = navigator.locks.request(LOCK_TASKS, () => new Promise((r) => { release = r; }));
    await settle(0);
    const p = a.store.clearPastEvents({ targets: ['t_soon'] }); // queues: the event ends in 2 s
    await settle(0);
    mock.timers.setTime(new Date(2026, 11, 19, 10, 0, 1).getTime());
    release();
    await holder;
    const r = await finish(p);
    assert.equal(r.status, 'written');
    assert.deepEqual(r.removed.map((x) => x.id), ['t_soon']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_task']);
  });

  test('an event another tab restores between the click and the lock stays: the fresh item decides, not the shown one', async () => {
    const { w, a } = await world([dismissed('t_dism'), dismissed('t_dism2')]);
    let release;
    const holder = navigator.locks.request(LOCK_TASKS, () => new Promise((r) => { release = r; }));
    await settle(0);
    const p = a.store.clearPastEvents({ targets: ['t_dism', 't_dism2'] }); // both dismissed as shown
    await settle(0);
    otherTab(w, readJSON(w, 'hw.tasks').map((x) => (x.id === 't_dism' ? { ...x, completed: false, completedAt: null } : x)));
    release();
    await holder;
    const r = await finish(p);
    assert.equal(r.status, 'written');
    assert.deepEqual(r.removed.map((x) => x.id), ['t_dism2']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_dism']);
  });

  test('an event that is still upcoming at the lock stays (the same held-lock shape, the clock not moved)', async () => {
    const list = [ev('t_soon', { due: '2026-12-19', dueTime: '09:59', endTime: '10:00' })];
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)) });
    const a = await openTab(w);
    mock.timers.setTime(new Date(2026, 11, 19, 9, 59, 58).getTime());
    let release;
    const holder = navigator.locks.request(LOCK_TASKS, () => new Promise((r) => { release = r; }));
    await settle(0);
    const p = a.store.clearPastEvents({ targets: ['t_soon'] });
    await settle(0);
    mock.timers.setTime(new Date(2026, 11, 19, 9, 59, 59).getTime());
    release();
    await holder;
    const r = await finish(p);
    assert.equal(r.status, 'noop');
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_soon']);
  });

  test('a past event that holds inline data is kept and reported in skipped; a plain one goes', async () => {
    const inlineAtt = [{ name: 'a.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' }];
    const list = [dismissed('t_inl', { attachments: inlineAtt }), dismissed('t_plain'), ev('t_inl_future', { attachments: inlineAtt })];
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)) });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' }); // the files are not in storage yet: the inline items stay in place
    mock.timers.setTime(T0);
    const a = tabOf(w, 'A');
    await finish(a.store.load(), 6000);
    const r = await finish(a.store.clearPastEvents({ targets: ['t_inl', 't_plain', 't_inl_future'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.skipped, ['t_inl']);
    assert.deepEqual(r.shared, [], 'a held item is not a shared one');
    assert.deepEqual(r.removed.map((x) => x.id), ['t_plain']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_inl', 't_inl_future']);
    assert.equal(JSON.stringify(readJSON(w, 'hw.tasks')[0]), JSON.stringify(list[0]), 'the skipped item is written as read');
  });

  test('a target whose id gains a twin between the click and the lock is not removed, and neither twin goes; it is reported once in shared (FX10-8: not in skipped, which holds the held ones)', async () => {
    const { w, a } = await world([dismissed('t_dup'), dismissed('t_other'), ev('t_keep')]);
    const stored = readJSON(w, 'hw.tasks');
    otherTab(w, [...stored, { ...stored[0], title: 'the twin' }]); // classic 1.1's Replace import can store a repeated id
    await settle(400);
    const r = await finish(a.store.clearPastEvents({ targets: ['t_dup', 't_other'] }));
    assert.equal(r.status, 'written');
    // Changes on purpose in v1.4.0 (FX10-8): a twin the store kept is reported under `shared`; `skipped` holds the inline-held ones only.
    assert.deepEqual(r.shared, ['t_dup']);
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(r.removed.map((x) => x.id), ['t_other']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_dup', 't_keep', 't_dup']);
  });

  test('a repeated id that holds a task and a past event: the event is not removed either', async () => {
    const { w, a } = await world([item('t_dup', { completed: true, completedAt: 1 }), dismissed('t_dup'), ev('t_x')]);
    const r = await finish(a.store.clearPastEvents({ targets: ['t_dup'] }));
    assert.equal(r.status, 'noop');
    assert.deepEqual(r.shared, ['t_dup'], 'FX10-8: under shared, not skipped');
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_dup', 't_dup', 't_x']);
  });

  test('a repeated id of two tasks reports nothing: no past event was at stake', async () => {
    const { a } = await world([item('t_dup'), item('t_dup')]);
    const r = await finish(a.store.clearPastEvents({ targets: ['t_dup'] }));
    assert.deepEqual([r.status, r.skipped, r.shared, r.removed], ['noop', [], [], []]);
  });

  test('an id-less { index } target with an identical twin is not removed (both kept, shared); a lone id-less past event goes', async () => {
    const lone = { ...dismissed('x'), id: undefined };
    delete lone.id;
    const twinA = { ...lone, title: 'twin' };
    const twinB = { ...lone, title: 'twin' };
    const list = [lone, twinA, ev('t_k'), twinB];
    const { w, a } = await world(list);
    const r = await finish(a.store.clearPastEvents({ targets: [{ index: 1 }, { index: 0 }] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.shared, [null]);
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(r.removed.map((x) => JSON.parse(x.json).title), ['x']);
    assert.deepEqual(readJSON(w, 'hw.tasks').map((x) => x.title), ['twin', 't_k', 'twin']);
  });

  test('a removed event\'s file is queued for deletion at least 24 h on; a kept event\'s is not', async () => {
    const att = (id) => [{ id, name: `${id}.txt`, type: 'text/plain' }];
    const list = [dismissed('t_gone', { attachments: att('f_gone') }), ev('t_stay', { attachments: att('f_stay') })];
    const { w, a } = await world(list, { files: ['f_gone', 'f_stay'] });
    const r = await finish(a.store.clearPastEvents({ targets: ['t_gone', 't_stay'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(w.queue(), [{ id: 'f_gone', notBefore: T0 + DAY }]);
  });

  test('Clear completed still leaves every event, and keeps its own twin behaviour (both completed twins of a target id go)', async () => {
    const list = [dismissed('t_ev'), item('t_dup', { completed: true, completedAt: 1 }), item('t_dup', { completed: true, completedAt: 1, title: 'twin' }), item('t_done', { completed: true, completedAt: 1 })];
    const { w, a } = await world(list);
    const r = await finish(a.store.clearCompleted({ targets: ['t_ev', 't_dup', 't_done'] }));
    assert.equal(Object.hasOwn(r, 'shared'), false, 'Clear completed has no shared field: its result is as it was');
    assert.deepEqual(r.removed.map((x) => x.id), ['t_dup', 't_dup', 't_done']);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_ev']);
  });

  test('a Clear removes nothing it has not been told: no target, no write', async () => {
    const { w, a } = await world(MIX);
    const writes = storeWrites(w).length;
    const r = await finish(a.store.clearPastEvents({ targets: [] }));
    assert.equal(r.status, 'noop');
    assert.equal(storeWrites(w).length, writes);
  });
});

describe('Dismiss and Restore are updateItem on an event (v1.4.0, item 4)', () => {
  const DISMISSABLE = item('t_ev', { kind: 'event', due: '2026-12-22', dueTime: '14:00', location: 'Room 4', reminders: [10], x_future: { a: [1] } });

  test('a dismiss stamps updatedAt and completedAt and changes nothing else; a restore clears completedAt and stamps updatedAt', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(DISMISSABLE, item('t_other'))) });
    const a = await openTab(w);
    mock.timers.tick(5000);
    const d = await finish(a.store.updateItem('t_ev', { completed: true }));
    assert.deepEqual([d.status, d.id], ['written', 't_ev']);
    let stored = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual(stored, { ...DISMISSABLE, completed: true, completedAt: NOW + 5000, updatedAt: NOW + 5000 });
    assert.deepEqual(Object.keys(stored), Object.keys(DISMISSABLE), 'key order kept');
    assert.equal(JSON.stringify(readJSON(w, 'hw.tasks')[1]), JSON.stringify(item('t_other')), 'the other item is untouched');
    mock.timers.tick(5000);
    const r = await finish(a.store.updateItem('t_ev', { completed: false }));
    assert.equal(r.status, 'written');
    stored = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual(stored, { ...DISMISSABLE, completed: false, completedAt: null, updatedAt: NOW + 10000 });
  });

  test('a dismiss of an item that is already dismissed is a noop and writes nothing', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf({ ...DISMISSABLE, completed: true, completedAt: 7 })) });
    const a = await openTab(w);
    const writes = storeWrites(w).length;
    const r = await finish(a.store.updateItem('t_ev', { completed: true }));
    assert.equal(r.status, 'noop');
    assert.equal(storeWrites(w).length, writes);
  });
});

describe('an item too deeply nested to print (fix loop 1, S3-1)', () => {
  // Node's JSON.stringify throws a RangeError from about 6,000 levels; the item is stored (a hostile or other-engine write) and read back
  // without recursion. Every operation ends a result, never a throw, and writes nothing.
  const DEPTH = 10000;
  const deep = '['.repeat(DEPTH) + ']'.repeat(DEPTH);

  for (const withId of [false, true]) {
    describe(withId ? 'with a string id' : 'with no id', () => {
      async function deepTab() {
        const raw = `[{${withId ? '"id":"t_deep",' : ''}"title":"d","completed":true,"deep":${deep}},{"id":"t_ok","title":"ok","completed":true}]`;
        const w = storeWorld({ initial: sealedLocal(raw) });
        const a = await openTab(w);
        assert.equal(a.store.state().phase, 'ready');
        return { w, a };
      }
      const targets = withId ? [['{ index }', { index: 0 }], ['the id', 't_deep']] : [['{ index }', { index: 0 }]];

      for (const [label, target] of targets) {
        const ops = {
          updateItem: (a) => a.store.updateItem(target, { title: 'n' }),
          deleteItems: (a) => a.store.deleteItems([target]),
          moveItem: (a) => a.store.moveItem(target, { before: [] }),
          // v1.4.2: moveItem's bottom (the poisoned item is first, so its top is a noop), and swapItems (by id only: it takes ids)
          moveBottom: (a) => a.store.moveItem(target, { bottom: true }),
          ...(typeof target === 'string' ? { swapItems: (a) => a.store.swapItems(target, 't_ok') } : {}),
          clearCompleted: (a) => a.store.clearCompleted({ targets: [target] }),
          // v1.4.3: the bulk operations take ids only (a completed item is inactive for moveItems, which never prints it: see the next test)
          ...(typeof target === 'string' ? {
            updateItems: (a) => a.store.updateItems([target], { color: '#123456' }),
            removeItems: (a) => a.store.removeItems([target]),
          } : {}),
        };
        for (const [name, run] of Object.entries(ops)) {
          test(`${name} by ${label} is failed 'stringify', not a RangeError, and writes nothing; the lock is free`, async () => {
            const { w, a } = await deepTab();
            const before = w.origin.log.length;
            const r = await finish(run(a));
            assert.deepEqual([r.status, r.cause], ['failed', 'stringify'], 'a result, never a throw');
            assert.deepEqual(w.origin.log.slice(before).filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY), [], 'nothing was written');
            // the lock was released: a plain mutation that drops the poisoned item writes
            const dropped = await finish(a.store.mutateTasks((l) => l.slice(1)));
            assert.equal(dropped.status, 'written');
            assert.deepEqual(ids(w.read('hw.tasks')), ['t_ok']);
          });
        }
      }

      test('the same operations on the other item (t_ok) give results too, with nothing thrown', async () => {
        const { a } = await deepTab();
        for (const run of [
          () => a.store.updateItem('t_ok', { title: 'n' }),
          () => a.store.deleteItems(['t_ok']),
          () => a.store.moveItem('t_ok', { before: [] }),
          () => a.store.moveItem('t_ok', { top: true }),
          () => a.store.moveItem('t_ok', { bottom: true }),
          ...(withId ? [() => a.store.swapItems('t_ok', 't_deep')] : []),
          () => a.store.clearCompleted({ targets: ['t_ok'] }),
          // v1.4.3: the bulk operations
          () => a.store.updateItems(['t_ok'], { color: '#123456' }),
          () => a.store.moveItems(['t_ok'], { top: true }),
          () => a.store.moveItems(['t_ok'], { bottom: true }),
          () => a.store.removeItems(['t_ok']),
        ]) {
          const r = await finish(run());
          assert.ok(['failed', 'noop', 'written'].includes(r.status), `a result: ${r.status}`);
        }
      });
    });
  }

  test('moveItem with a place reference that is itself too deep to print: failed stringify, nothing written', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    let nested = {};
    for (let i = 0; i < DEPTH; i++) nested = { n: nested };
    const before = w.origin.log.length;
    const r = await finish(a.store.moveItem('t_b', { before: [nested] }));
    assert.deepEqual([r.status, r.cause], ['failed', 'stringify']);
    assert.deepEqual(w.origin.log.slice(before).filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY), []);
  });

  test('a TypeError of patchItem still rejects (a caller\'s mistake), also on an item that can be printed', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await assert.rejects(a.store.updateItem('t_a', { title: 5 }), TypeError);
  });
});

describe('v1.4.2 (items 1 and 2): moveItem top and bottom, swapItems', () => {
  const done = (id) => item(id, { title: id, completed: true, completedAt: 5, updatedAt: 6 });
  // the interleaved list of the brief: Alpha, Xray (done), Bravo, Yankee (done), Charlie
  const INTER = () => [item('t_a'), done('t_x'), item('t_b'), done('t_y'), item('t_c')];
  const otherTab = (w, list) => sealedWrite(w, JSON.stringify(list)); // another tab's sealed write
  const permutation = (beforeRaw, afterRaw) => {
    const sorted = (raw) => JSON.parse(raw).map((e) => JSON.stringify(e)).sort();
    assert.deepEqual(sorted(afterRaw), sorted(beforeRaw), 'the same entries (byte for byte), only the order differs');
  };
  const untouched = (w) => storeWrites(w).length;
  async function openWith(list) {
    const w = storeWorld({ initial: sealedLocal(list) });
    return { w, a: await openTab(w) };
  }

  describe('moveItem with top or bottom', () => {
    test('top on the interleaved list: first in the whole list, nothing stamped, a permutation, seal first; its Undo is undoMoves\' rule (moveItem to from)', async () => {
      const { w, a } = await openWith(INTER());
      const before = w.read('hw.tasks');
      const r = await finish(a.store.moveItem('t_c', { top: true }));
      assert.deepEqual([r.status, r.id], ['written', 't_c']);
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_c', 't_a', 't_x', 't_b', 't_y']);
      assert.deepEqual(r.from, { before: [], after: ['t_y', 't_b', 't_x', 't_a'] });
      permutation(before, w.read('hw.tasks'));
      assert.deepEqual(JSON.parse(w.read('hw.tasks')).find((x) => x.id === 't_c'), item('t_c'), 'nothing stamped');
      assert.deepEqual(keyOrder(w).slice(-2), ['hw.tasksSeal', 'hw.tasks']);
      const back = await finish(a.store.moveItem('t_c', r.from));
      assert.equal(back.status, 'written');
      assert.equal(w.read('hw.tasks'), before, 'byte for byte');
    });

    test('bottom on the interleaved list: last in the whole list, after the completed ones; a permutation, nothing stamped', async () => {
      const { w, a } = await openWith(INTER());
      const before = w.read('hw.tasks');
      const r = await finish(a.store.moveItem('t_a', { bottom: true }));
      assert.deepEqual([r.status, r.id], ['written', 't_a']);
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_x', 't_b', 't_y', 't_c', 't_a']);
      permutation(before, w.read('hw.tasks'));
      assert.deepEqual(JSON.parse(w.read('hw.tasks')).at(-1), item('t_a'));
      const back = await finish(a.store.moveItem('t_a', r.from));
      assert.equal(w.read('hw.tasks'), before);
      assert.equal(back.status, 'written');
    });

    test('a list whose first or last entries are completed, id-less or null: top is index 0 and bottom the last index, whatever stands there', async () => {
      const idless = { title: 'no id', completed: false };
      const list = [null, idless, done('t_x'), item('t_a'), item('t_b'), done('t_y'), null];
      const { w, a } = await openWith(list);
      const before = w.read('hw.tasks');
      const top = await finish(a.store.moveItem('t_b', { top: true }));
      assert.equal(top.status, 'written');
      assert.deepEqual(JSON.parse(w.read('hw.tasks')).map((e) => (e === null ? null : (e.id ?? 'idless'))), ['t_b', null, 'idless', 't_x', 't_a', 't_y', null]);
      const bottom = await finish(a.store.moveItem('t_a', { bottom: true }));
      assert.equal(bottom.status, 'written');
      assert.deepEqual(JSON.parse(w.read('hw.tasks')).map((e) => (e === null ? null : (e.id ?? 'idless'))), ['t_b', null, 'idless', 't_x', 't_y', null, 't_a']);
      permutation(before, w.read('hw.tasks'));
      const u2 = await finish(a.store.moveItem('t_a', bottom.from));
      const u1 = await finish(a.store.moveItem('t_b', top.from));
      assert.deepEqual([u1.status, u2.status], ['written', 'written']);
      assert.equal(w.read('hw.tasks'), before, 'both Undos put the list back byte for byte');
    });

    test('already there is a noop (index 0 for top, the last index for bottom): nothing written', async () => {
      const { w, a } = await openWith(INTER());
      const n = untouched(w);
      assert.equal((await finish(a.store.moveItem('t_a', { top: true }))).status, 'noop');
      assert.equal((await finish(a.store.moveItem('t_c', { bottom: true }))).status, 'noop');
      assert.equal(untouched(w), n);
      // an item that is first among the active ones but not in the list is not at the top
      assert.equal((await finish(a.store.moveItem('t_b', { top: true }))).status, 'written');
    });

    test('a top of an item with a completed entry before it: the completed entry is passed too (index 0, not the first active neighbour)', async () => {
      const { w, a } = await openWith([done('t_x'), item('t_a'), item('t_b')]);
      assert.equal((await finish(a.store.moveItem('t_a', { top: true }))).status, 'written');
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_a', 't_x', 't_b']);
    });

    test('a missing target is missing, nothing written; {index} targets work with top and bottom', async () => {
      const { w, a } = await openWith(INTER());
      const n = untouched(w);
      assert.equal((await finish(a.store.moveItem('t_zz', { top: true }))).status, 'missing');
      assert.equal((await finish(a.store.moveItem({ index: 9 }, { bottom: true }))).status, 'missing');
      assert.equal(untouched(w), n);
      const r = await finish(a.store.moveItem({ index: 4 }, { top: true }));
      assert.deepEqual([r.status, r.id], ['written', 't_c']);
    });

    test('the TypeErrors name moveItem: a non-boolean, top or bottom with before or after, both true, an unknown key', async () => {
      const { w, a } = await openWith(INTER());
      const n = untouched(w);
      const bad = [
        { top: 1 }, { top: 'true' }, { bottom: null }, { top: true, before: ['t_b'] }, { top: true, after: [] }, { bottom: true, before: [] }, { bottom: true, after: ['t_a'] },
        { top: true, bottom: true }, { first: true }, { top: true, last: true }, { before: ['t_b'], nope: 1 }, { bottom: true, top: 5 },
      ];
      for (const place of bad) {
        await assert.rejects(a.store.moveItem('t_a', place), (e) => e instanceof TypeError && /moveItem/.test(e.message) && !/t_a|t_b/.test(e.message), JSON.stringify(place));
      }
      assert.equal(untouched(w), n);
      // false ones are fine and mean the drop's place
      assert.equal((await finish(a.store.moveItem('t_a', { top: false, bottom: false, before: ['t_c'] }))).status, 'written');
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_x', 't_b', 't_y', 't_a', 't_c']);
      assert.equal((await finish(a.store.moveItem('t_c', { top: false }))).status, 'noop', 'top false and nothing else is the end (today\'s empty place)');
    });

    test('an inline item is refused with its id, nothing written', async () => {
      const inl = fixture('v1-classic-legacy-inline.json').local['hw.tasks'];
      const w = storeWorld({ initial: sealedLocal(inl) });
      w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
      const a = tabOf(w, 'A');
      await finish(a.store.load(), 6000);
      for (const place of [{ top: true }, { bottom: true }]) {
        const m = await finish(a.store.moveItem('t_inline002', place));
        assert.deepEqual([m.status, m.reason, m.ids], ['refused', 'inline', ['t_inline002']]);
      }
      assert.equal(w.origin.log.length, 0);
    });

    for (const edge of ['top', 'bottom']) {
      for (const which of [0, 1]) {
        test(`${edge} of a repeated id (the ${which === 0 ? 'first' : 'second'} twin) is refused repeated, nothing written; the drop's before/after path is unchanged`, async () => {
          const twin = (title) => item('t_twin', { title });
          const { w, a } = await openWith([item('t_a'), twin('one'), item('t_b'), twin('two'), item('t_c')]);
          const before = w.read('hw.tasks');
          const n = untouched(w);
          const r = await finish(a.store.moveItem({ index: which === 0 ? 1 : 3 }, { [edge]: true }));
          assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'repeated', ['t_twin']]);
          assert.equal(untouched(w), n);
          assert.equal(w.read('hw.tasks'), before);
          // the drop acts on the first twin as before
          assert.equal((await finish(a.store.moveItem('t_twin', { before: ['t_a'] }))).status, 'written');
        });
      }
    }

    test('another tab adds a twin after the click: the lock refuses the top and bottom on the fresh list', async () => {
      const { w, a } = await openWith(INTER());
      otherTab(w, [...JSON.parse(w.read('hw.tasks')), item('t_b', { title: 'copy' })]);
      await settle(400);
      const before = w.read('hw.tasks');
      for (const place of [{ top: true }, { bottom: true }]) {
        const r = await finish(a.store.moveItem('t_b', place));
        assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'repeated', ['t_b']]);
      }
      assert.equal(w.read('hw.tasks'), before);
    });

    test('an id-less item is moved by its JSON, top and bottom (no repeated check without an id)', async () => {
      const { w, a } = await openWith([item('t_a'), { title: 'plain' }, item('t_b')]);
      const r = await finish(a.store.moveItem({ index: 1 }, { bottom: true }));
      assert.deepEqual([r.status, r.id], ['written', null]);
      assert.deepEqual(JSON.parse(w.read('hw.tasks')).map((e) => e.id ?? 'plain'), ['t_a', 't_b', 'plain']);
    });
  });

  describe('swapItems', () => {
    const order = (w) => JSON.parse(w.read('hw.tasks')).map((e) => (e === null ? null : (e.id ?? 'idless')));

    test('adjacent: the two exchange, nothing stamped, a permutation, seal first; the result has ids, at and from (the places before the swap)', async () => {
      const { w, a } = await openWith([item('t_a'), item('t_b'), item('t_c'), item('t_d')]);
      const before = w.read('hw.tasks');
      const r = await finish(a.store.swapItems('t_b', 't_c'));
      assert.deepEqual([r.status, r.ids, r.at], ['written', ['t_b', 't_c'], [1, 2]]);
      assert.deepEqual(r.from, [{ before: ['t_c', 't_d'], after: ['t_a'] }, { before: ['t_d'], after: ['t_b', 't_a'] }]);
      assert.deepEqual(order(w), ['t_a', 't_c', 't_b', 't_d']);
      permutation(before, w.read('hw.tasks'));
      assert.ok(JSON.parse(w.read('hw.tasks')).every((x) => x.updatedAt === 1_799_000_000_000), 'nothing stamped');
      assert.deepEqual(keyOrder(w).slice(-2), ['hw.tasksSeal', 'hw.tasks']);
      assert.equal(a.store.tasks().raw, w.read('hw.tasks'));
    });

    test('first and last, in either argument order; the at pair follows the arguments', async () => {
      const { w, a } = await openWith(INTER());
      const r = await finish(a.store.swapItems('t_a', 't_c'));
      assert.deepEqual(order(w), ['t_c', 't_x', 't_b', 't_y', 't_a']);
      assert.deepEqual([r.ids, r.at], [['t_a', 't_c'], [0, 4]]);
      const r2 = await finish(a.store.swapItems('t_a', 't_c')); // now a is last: a at 4, c at 0
      assert.deepEqual([r2.ids, r2.at], [['t_a', 't_c'], [4, 0]]);
      assert.deepEqual(order(w), ['t_a', 't_x', 't_b', 't_y', 't_c']);
    });

    test('with completed, id-less and null entries between: only the two move, everything between stays', async () => {
      const idless = { title: 'plain' };
      const { w, a } = await openWith([item('t_a'), done('t_x'), null, idless, item('t_b'), 7]);
      const before = w.read('hw.tasks');
      const r = await finish(a.store.swapItems('t_b', 't_a'));
      assert.equal(r.status, 'written');
      assert.deepEqual(JSON.parse(w.read('hw.tasks')), [item('t_b'), done('t_x'), null, idless, item('t_a'), 7]);
      permutation(before, w.read('hw.tasks'));
    });

    test('one or both missing: missing names exactly the ids not found, nothing written', async () => {
      const { w, a } = await openWith(INTER());
      const n = untouched(w);
      const one = await finish(a.store.swapItems('t_a', 't_zz'));
      assert.deepEqual([one.status, one.missing], ['missing', ['t_zz']]);
      const first = await finish(a.store.swapItems('t_zz', 't_a'));
      assert.deepEqual([first.status, first.missing], ['missing', ['t_zz']]);
      const both = await finish(a.store.swapItems('t_y1', 't_y2'));
      assert.deepEqual([both.status, both.missing], ['missing', ['t_y1', 't_y2']]);
      assert.equal(untouched(w), n);
    });

    test('a repeated id is refused repeated with the ids held twice, nothing written (either argument)', async () => {
      const twin = (t) => item('t_twin', { title: t });
      const { w, a } = await openWith([item('t_a'), twin('one'), item('t_b'), twin('two')]);
      const before = w.read('hw.tasks');
      const n = untouched(w);
      const r = await finish(a.store.swapItems('t_a', 't_twin'));
      assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'repeated', ['t_twin']]);
      const r2 = await finish(a.store.swapItems('t_twin', 't_b'));
      assert.deepEqual([r2.status, r2.reason, r2.ids], ['refused', 'repeated', ['t_twin']]);
      assert.equal(untouched(w), n);
      assert.equal(w.read('hw.tasks'), before);
    });

    test('a twin another tab added after the click is refused in the lock', async () => {
      const { w, a } = await openWith(INTER());
      otherTab(w, [...JSON.parse(w.read('hw.tasks')), item('t_a', { title: 'copy' })]);
      await settle(400);
      const r = await finish(a.store.swapItems('t_a', 't_b'));
      assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'repeated', ['t_a']]);
    });

    test('either one inline is refused with the inline ids (both when both are), nothing written', async () => {
      const inl = fixture('v1-classic-legacy-inline.json').local['hw.tasks'];
      const w = storeWorld({ initial: sealedLocal(inl) });
      w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
      const a = tabOf(w, 'A');
      await finish(a.store.load(), 6000);
      const r = await finish(a.store.swapItems('t_inline001', 't_inline003'));
      assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'inline', ['t_inline001']]);
      const r2 = await finish(a.store.swapItems('t_inline003', 't_inline002'));
      assert.deepEqual([r2.status, r2.reason, r2.ids], ['refused', 'inline', ['t_inline002']]);
      const r3 = await finish(a.store.swapItems('t_inline001', 't_inline002'));
      assert.deepEqual([r3.status, r3.reason, r3.ids], ['refused', 'inline', ['t_inline001', 't_inline002']]);
      assert.equal(w.origin.log.length, 0);
    });

    test('a rename by another tab between the click and the lock is kept: the fresh objects are exchanged, not the stale tab\'s copies', async () => {
      const w = storeWorld({ initial: sealedLocal(INTER()), delivery: 'hold' }); // no tab hears the other's writes: B stays stale
      const a = await openTab(w, 'A');
      const b = await openTab(w, 'B');
      assert.equal((await finish(a.store.updateItem('t_a', { title: 'Renamed' }))).status, 'written');
      assert.equal(b.store.tasks().views[0].title, 't_a', 'B has not adopted the rename');
      const r = await finish(b.store.swapItems('t_a', 't_c'));
      assert.equal(r.status, 'written');
      const stored = JSON.parse(w.read('hw.tasks'));
      assert.deepEqual(stored.map((e) => e.id), ['t_c', 't_x', 't_b', 't_y', 't_a']);
      assert.equal(stored[4].title, 'Renamed');
      assert.equal(stored[4].updatedAt, NOW, 'A\'s stamp, not B\'s copy');
    });

    test('the TypeErrors name swapItems and the argument, never the value', async () => {
      const { w, a } = await openWith(INTER());
      const n = untouched(w);
      for (const args of [[], ['t_a'], ['t_a', ''], ['', 't_a'], [5, 't_a'], ['t_a', null], ['t_a', 't_a']]) {
        await assert.rejects(a.store.swapItems(...args), (e) => e instanceof TypeError && /swapItems/.test(e.message), JSON.stringify(args));
      }
      await assert.rejects(a.store.swapItems('t_secret', 't_secret'), (e) => !/t_secret/.test(e.message));
      assert.equal(untouched(w), n);
    });
  });

  test('addItem with an insert place whose ids are all gone: the new item goes to the last index, nothing stamped on the others (item 4: accepted)', async () => {
    const { w, a } = await openWith(INTER());
    const before = JSON.parse(w.read('hw.tasks'));
    const r = await finish(a.store.addItem({ title: 'New' }, { before: ['t_gone1', 't_gone2'], after: ['t_gone3'] }));
    assert.equal(r.status, 'written');
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.deepEqual(stored.map((e) => e.id), [...before.map((e) => e.id), r.id]);
    assert.deepEqual(stored.slice(0, 5), before, 'the others are unchanged');
  });

  test('addItem at an insert place: before wins (right before the next card, after the completed one); a deleted neighbour falls to the next name', async () => {
    const { w, a } = await openWith(INTER());
    const r = await finish(a.store.addItem({ title: 'Delta' }, { before: ['t_b', 't_c'], after: ['t_a'] }));
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_a', 't_x', r.id, 't_b', 't_y', 't_c']);
    const r2 = await finish(a.store.addItem({ title: 'Echo' }, { before: ['t_zz', 't_c'], after: ['t_a'] }));
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_a', 't_x', r.id, 't_b', 't_y', r2.id, 't_c']);
  });
});

// ---------- v1.4.3 (Part 1, items 1 to 4): updateItems, moveItems, removeItems and B38's exact reinsertion ----------
//
// Mutations this block must fail on (shown once in a scratch copy, never committed; the Log names them): the bulk operations as N single writes (the
// write count); `deleteItems`' body as `removeItems` (the twin rows); `confirmedInline` passed (the inline rows); the inline items not classed first
// (`refused` for all); top in list order instead of reverse (the order rows); results in list order for top (the Undo rows); a `noop` read as moved
// (the noop row); `events` by raw kind (the unknown-kind row); `now` per item (the one-`now` row); the exact path without the length check (the
// same-length row) and without the "none found" check (the re-added id row); `clearWith`'s result returned raw by `removeItems` (the twin-pair and sum
// rows); `isIndex` as `Number.isSafeInteger` (the negative-index row).

describe('v1.4.3 (Part 1, items 1 to 3): the bulk operations', () => {
  const done = (id, extra = {}) => item(id, { title: id, completed: true, completedAt: 5, updatedAt: 6, ...extra });
  const ev = (id, extra = {}) => item(id, { kind: 'event', due: '2099-01-01', dueTime: '14:00', endTime: '16:00', ...extra });
  // the brief's mixed list, in stored order
  const MIXED = () => [item('t_a'), done('t_x'), item('t_b'), ev('t_ev'), item('t_c', { color: '#60a5fa' }), done('t_y'), item('t_d')];
  const otherTab = (w, list) => sealedWrite(w, JSON.stringify(list));
  const permutation = (beforeRaw, afterRaw) => {
    const sorted = (raw) => JSON.parse(raw).map((e) => JSON.stringify(e)).sort();
    assert.deepEqual(sorted(afterRaw), sorted(beforeRaw), 'the same entries (byte for byte), only the order differs');
  };
  const sum = (r, keys, n) => assert.equal(keys.reduce((t, k) => t + r[k].length, 0), n, 'every id is in exactly one class');
  async function openWith(list, opts = {}) {
    const w = storeWorld({ initial: sealedLocal(list), ...opts });
    return { w, a: await openTab(w) };
  }
  const INLINE = () => JSON.parse(JSON.stringify(fixture('v1-classic-legacy-inline.json').local['hw.tasks']));
  async function openInline(list) {
    const w = storeWorld({ initial: sealedLocal(list) });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = tabOf(w, 'A');
    await finish(a.store.load(), 6000);
    return { w, a };
  }

  describe('updateItems', () => {
    test('Complete: events and already completed items are classed, the rest written with the one lock now; one seal and one list write', async () => {
      const { w, a } = await openWith(MIXED());
      await a.store.idle();
      const before = w.read('hw.tasks');
      mock.timers.tick(5000);
      const n = storeWrites(w).length;
      const r = await finish(a.store.updateItems(['t_a', 't_x', 't_ev', 't_c', 't_gone', 't_d'], { completed: true }));
      assert.equal(r.status, 'written');
      assert.deepEqual(r.results.map((x) => x.id), ['t_a', 't_c', 't_d'], 'list order');
      assert.deepEqual([r.unchanged, r.events, r.missing, r.skipped, r.shared], [['t_x'], ['t_ev'], ['t_gone'], [], []]);
      sum(r, ['results', 'unchanged', 'events', 'missing', 'skipped', 'shared'], 6);
      const stored = JSON.parse(w.read('hw.tasks'));
      const by = (id) => stored.find((x) => x.id === id);
      for (const id of ['t_a', 't_c', 't_d']) assert.deepEqual([by(id).completed, by(id).updatedAt, by(id).completedAt], [true, NOW + 5000, NOW + 5000], id);
      assert.equal(JSON.stringify(by('t_ev')), JSON.stringify(MIXED()[3]), 'the event is left alone byte for byte');
      assert.equal(JSON.stringify(by('t_x')), JSON.stringify(done('t_x')), 'an already completed item is not stamped');
      assert.equal(JSON.stringify(by('t_b')), JSON.stringify(item('t_b')), 'an item that was not selected is not touched');
      for (const x of r.results) {
        assert.equal(x.status, 'written');
        assert.deepEqual(x.before.values.completed, false);
        assert.equal(x.after.values.completed, true);
        assert.equal(x.after.values.completedAt, NOW + 5000);
      }
      assert.equal(storeWrites(w).length - n, 2, 'one seal and one list write');
      assert.deepEqual(keyOrder(w).slice(-2), ['hw.tasksSeal', 'hw.tasks']);
      assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
      assert.notEqual(w.read('hw.tasks'), before);
    });

    test('the written items share ONE now, read in the lock (a clock that moves with every read still stamps them alike)', async () => {
      const { w, a } = await openWith(MIXED());
      await a.store.idle();
      let n = NOW + 7000;
      mock.method(Date, 'now', () => n++);
      const r = await finish(a.store.updateItems(['t_a', 't_b', 't_c', 't_d'], { completed: true }));
      assert.equal(r.status, 'written');
      const stored = JSON.parse(w.read('hw.tasks')).filter((x) => ['t_a', 't_b', 't_c', 't_d'].includes(x.id));
      assert.equal(new Set(stored.map((x) => x.updatedAt)).size, 1, 'one updatedAt');
      assert.equal(new Set(stored.map((x) => x.completedAt)).size, 1, 'one completedAt');
      assert.deepEqual(stored.map((x) => x.updatedAt === x.completedAt), [true, true, true, true]);
    });

    test('an unknown stored kind reads as a task and completes, as the card\'s own checkbox does', async () => {
      const { w, a } = await openWith([item('t_note', { kind: 'note' }), item('t_a')]);
      const r = await finish(a.store.updateItems(['t_note'], { completed: true }));
      assert.deepEqual([r.status, r.events, r.results.map((x) => x.id)], ['written', [], ['t_note']]);
      assert.equal(JSON.parse(w.read('hw.tasks'))[0].completed, true);
    });

    test('Set color writes events too; an item that already has the colour is unchanged; only updatedAt is stamped (completedAt stays)', async () => {
      const { w, a } = await openWith(MIXED());
      mock.timers.tick(3000);
      const r = await finish(a.store.updateItems(['t_c', 't_ev', 't_x', 't_a'], { color: '#60a5fa' }));
      assert.equal(r.status, 'written');
      assert.deepEqual(r.results.map((x) => x.id), ['t_a', 't_x', 't_ev'], 'list order');
      assert.deepEqual([r.unchanged, r.events], [['t_c'], []]);
      const stored = JSON.parse(w.read('hw.tasks'));
      const by = (id) => stored.find((x) => x.id === id);
      assert.deepEqual([by('t_ev').color, by('t_ev').updatedAt, by('t_ev').completedAt], ['#60a5fa', NOW + 3000, null]);
      assert.deepEqual([by('t_x').color, by('t_x').updatedAt, by('t_x').completedAt], ['#60a5fa', NOW + 3000, 5], 'a completed item keeps its completedAt');
      assert.equal(JSON.stringify(by('t_c')), JSON.stringify(MIXED()[4]), 'the item with that colour is not stamped');
      assert.deepEqual(r.results.find((x) => x.id === 't_a').before, { values: { color: '#6d28d9', updatedAt: 1_799_000_000_000 }, absent: [] });
    });

    test('all unchanged is a noop that still carries its classes; nothing is written', async () => {
      const { w, a } = await openWith(MIXED());
      await a.store.idle();
      const n = storeWrites(w).length;
      const r = await finish(a.store.updateItems(['t_x', 't_y', 't_ev', 't_gone'], { completed: true }));
      assert.equal(r.status, 'noop');
      assert.deepEqual([r.results, r.unchanged, r.events, r.missing], [[], ['t_x', 't_y'], ['t_ev'], ['t_gone']]);
      assert.equal(storeWrites(w).length, n);
    });

    test('an inline item is skipped before anything touches it: the rest is written (never refused) and the inline bytes stay', async () => {
      const inl = INLINE();
      const { w, a } = await openInline(inl);
      const r = await finish(a.store.updateItems(['t_inline001', 't_inline003', 't_inline002'], { color: '#112233' }));
      assert.equal(r.status, 'written');
      assert.deepEqual([r.skipped, r.results.map((x) => x.id)], [['t_inline001', 't_inline002'], ['t_inline003']]);
      sum(r, ['results', 'unchanged', 'events', 'missing', 'skipped', 'shared'], 3);
      const stored = JSON.parse(w.read('hw.tasks'));
      assert.equal(JSON.stringify(stored[0]), JSON.stringify(inl[0]));
      assert.equal(JSON.stringify(stored[1]), JSON.stringify(inl[1]));
      assert.equal(stored[2].color, '#112233');
      const only = await finish(a.store.updateItems(['t_inline001'], { completed: true }));
      assert.deepEqual([only.status, only.skipped, only.results], ['noop', ['t_inline001'], []]);
    });

    test('a twin another writer added since the click is shared: both twins untouched, the rest written', async () => {
      const { w, a } = await openWith([item('t_a'), item('t_b'), item('t_c')]);
      const stored = JSON.parse(w.read('hw.tasks'));
      otherTab(w, [...stored, { ...stored[0], title: 'the twin' }]);
      await settle(400);
      const r = await finish(a.store.updateItems(['t_a', 't_b', 't_gone'], { completed: true }));
      assert.equal(r.status, 'written');
      assert.deepEqual([r.shared, r.results.map((x) => x.id), r.missing], [['t_a'], ['t_b'], ['t_gone']]);
      sum(r, ['results', 'unchanged', 'events', 'missing', 'skipped', 'shared'], 3);
      const now = JSON.parse(w.read('hw.tasks'));
      assert.deepEqual(now.map((x) => [x.id, x.completed]), [['t_a', false], ['t_b', true], ['t_c', false], ['t_a', false]]);
      assert.equal(JSON.stringify(now[0]), JSON.stringify(stored[0]));
    });

    test('the TypeErrors name updateItems and the argument, never the value; nothing is written', async () => {
      const { w, a } = await openWith(MIXED());
      await a.store.idle();
      const n = w.origin.log.length;
      const bad = [
        [[], { completed: true }], ['t_a', { completed: true }], [['t_a', 't_a'], { completed: true }], [['t_a', ''], { completed: true }], [['t_a', 5], { completed: true }],
        [['t_a'], { completed: false }], [['t_a'], { completed: true, color: '#fff' }], [['t_a'], { title: 'x' }], [['t_a'], { color: 5 }], [['t_a'], {}], [['t_a'], null],
        [['t_a'], { color: null }],
      ];
      for (const args of bad) await assert.rejects(a.store.updateItems(...args), (e) => e instanceof TypeError && /updateItems/.test(e.message), JSON.stringify(args));
      await assert.rejects(a.store.updateItems(['t_secret', 't_secret'], { completed: true }), (e) => !/t_secret/.test(e.message));
      assert.equal(w.origin.log.length, n);
    });

    test('undoUpdates over results puts every field back (updatedAt apart), byte for byte otherwise', async () => {
      const { w, a } = await openWith(MIXED());
      const before = JSON.parse(w.read('hw.tasks'));
      mock.timers.tick(2000);
      const r = await finish(a.store.updateItems(['t_a', 't_b', 't_c', 't_ev', 't_x'], { completed: true }));
      assert.equal(r.status, 'written');
      const u = await finish(undoUpdates(a.store, r.results));
      assert.equal(u.status, 'written');
      assert.deepEqual(u.skipped, []);
      const strip = (list) => list.map(({ updatedAt, ...rest }) => rest);
      assert.deepEqual(strip(JSON.parse(w.read('hw.tasks'))), strip(before));
      const color = await finish(a.store.updateItems(['t_a', 't_ev'], { color: '#abcdef' }));
      const u2 = await finish(undoUpdates(a.store, color.results));
      assert.equal(u2.status, 'written');
      assert.deepEqual(strip(JSON.parse(w.read('hw.tasks'))), strip(before));
    });
  });

  describe('moveItems', () => {
    const order = (w) => JSON.parse(w.read('hw.tasks')).map((e) => (e === null ? null : (e.id ?? 'idless')));

    test('top: the selected active items go to the very top of the whole list in their list order; the rest keep theirs; nothing stamped; one write', async () => {
      const { w, a } = await openWith(MIXED());
      await a.store.idle();
      const before = w.read('hw.tasks');
      const n = storeWrites(w).length;
      const r = await finish(a.store.moveItems(['t_d', 't_b', 't_c'], { top: true }));
      assert.equal(r.status, 'written');
      assert.deepEqual(order(w), ['t_b', 't_c', 't_d', 't_a', 't_x', 't_ev', 't_y']);
      permutation(before, w.read('hw.tasks'));
      assert.equal(storeWrites(w).length - n, 2, 'one seal and one list write');
      assert.deepEqual(keyOrder(w).slice(-2), ['hw.tasksSeal', 'hw.tasks']);
      assert.deepEqual(r.results.map((x) => x.id), ['t_d', 't_c', 't_b'], 'processing order: the last in list order first');
      assert.deepEqual(r.results.map((x) => [x.edge, x.index, x.size]), [['top', 6, 7], ['top', 5, 7], ['top', 4, 7]]);
      assert.deepEqual(r.results[0].from, { before: [], after: ['t_y', 't_c', 't_ev', 't_b', 't_x', 't_a'] });
      assert.deepEqual([r.skipped, r.inactive, r.shared, r.missing], [[], [], [], []]);
    });

    test('bottom: the selected go to the very end, after the completed ones, in their list order; the results are in list order', async () => {
      const { w, a } = await openWith(MIXED());
      const before = w.read('hw.tasks');
      const r = await finish(a.store.moveItems(['t_c', 't_a', 't_b'], { bottom: true }));
      assert.equal(r.status, 'written');
      assert.deepEqual(order(w), ['t_x', 't_ev', 't_y', 't_d', 't_a', 't_b', 't_c']);
      permutation(before, w.read('hw.tasks'));
      assert.deepEqual(r.results.map((x) => x.id), ['t_a', 't_b', 't_c']);
      assert.deepEqual(r.results.map((x) => [x.edge, x.index, x.size]), [['bottom', 0, 7], ['bottom', 1, 7], ['bottom', 2, 7]]);
      assert.ok(JSON.parse(w.read('hw.tasks')).every((x, i, all) => JSON.stringify(x) === JSON.stringify(MIXED().find((m) => m.id === x.id))), 'nothing stamped');
    });

    test('completed and past items are inactive and stay; an inline item is skipped; a twin is shared; a missing id is missing; the classes add up', async () => {
      const dismissed = ev('t_dism', { completed: true, completedAt: 3 });
      const over = ev('t_over', { due: '2020-01-01', dueTime: '09:00', endTime: '10:00' });
      const list = [item('t_a'), done('t_x'), dismissed, over, item('t_dup'), item('t_b'), item('t_dup', { title: 'twin' })];
      const { w, a } = await openWith(list);
      const r = await finish(a.store.moveItems(['t_x', 't_dism', 't_over', 't_dup', 't_b', 't_gone'], { top: true }));
      assert.equal(r.status, 'written');
      assert.deepEqual([r.inactive, r.shared, r.missing, r.skipped, r.results.map((x) => x.id)], [['t_x', 't_dism', 't_over'], ['t_dup'], ['t_gone'], [], ['t_b']]);
      sum(r, ['results', 'inactive', 'shared', 'missing', 'skipped'], 6);
      assert.deepEqual(order(w), ['t_b', 't_a', 't_x', 't_dism', 't_over', 't_dup', 't_dup']);
      const inl = INLINE();
      inl[2].completed = false; // the fixture's plain task is completed (inactive): make it live
      const b = await openInline(inl);
      const rs = await finish(b.a.store.moveItems(['t_inline001', 't_inline003'], { top: true }));
      assert.deepEqual([rs.status, rs.skipped, rs.results.map((x) => x.id)], ['written', ['t_inline001'], ['t_inline003']]);
      assert.deepEqual(JSON.parse(b.w.read('hw.tasks')).map((x) => x.id), ['t_inline003', 't_inline001', 't_inline002']);
      assert.equal(JSON.stringify(JSON.parse(b.w.read('hw.tasks'))[1]), JSON.stringify(inl[0]), 'the inline item is untouched');
      const only = await finish(b.a.store.moveItems(['t_inline001'], { top: true }));
      assert.deepEqual([only.status, only.skipped, only.results], ['noop', ['t_inline001'], []]);
    });

    test('a selection already at that edge in that order is a noop that still carries its results; nothing written', async () => {
      const { w, a } = await openWith(MIXED());
      await a.store.idle();
      const n = storeWrites(w).length;
      const top = await finish(a.store.moveItems(['t_a'], { top: true }));
      assert.equal(top.status, 'noop');
      assert.deepEqual(top.results.map((x) => x.id), ['t_a']);
      const bottom = await finish(a.store.moveItems(['t_d'], { bottom: true }));
      assert.deepEqual([bottom.status, bottom.results.map((x) => x.id)], ['noop', ['t_d']]);
      assert.equal(storeWrites(w).length, n);
      const two = await finish(a.store.moveItems(['t_b', 't_a'], { top: true }));
      assert.equal(two.status, 'written', 't_b is not at the top: written');
    });

    test('the property: the selection stands at the edge in its list order, and undoMoves puts the list back byte for byte (id-less and null entries included)', async () => {
      const kinds = ['id', 'anon', 'null'];
      const cases = [];
      const make = (assign) => assign.map((k, i) => (k === 'id' ? item(`t_${i}`) : k === 'anon' ? { title: `anon${i}`, completed: false } : null));
      for (let n = 2; n <= 5; n++) {
        const total = kinds.length ** n;
        for (let c = 0; c < total; c++) {
          const assign = [];
          for (let i = 0, x = c; i < n; i++, x = Math.floor(x / kinds.length)) assign.push(kinds[x % kinds.length]);
          cases.push(assign);
        }
      }
      const { w, a } = await openWith([item('t_seed')]);
      let checked = 0;
      let unchanged = 0;
      for (const assign of cases) {
        const list = make(assign);
        const idIdx = list.map((e, i) => (e !== null && typeof e.id === 'string' ? i : -1)).filter((i) => i >= 0);
        if (idIdx.length === 0) continue;
        const raw = JSON.stringify(list);
        for (let mask = 1; mask < 1 << idIdx.length; mask++) {
          const sel = idIdx.filter((_, k) => mask & (1 << k)).map((i) => list[i].id);
          for (const edge of ['top', 'bottom']) {
            await finish(a.store.mutateTasks(() => JSON.parse(raw)));
            assert.equal(w.read('hw.tasks'), raw);
            const r = await finish(a.store.moveItems(sel, { [edge]: true }));
            const picked = list.filter((e) => e !== null && sel.includes(e.id));
            const rest = list.filter((e) => !picked.includes(e));
            const expected = edge === 'top' ? [...picked, ...rest] : [...rest, ...picked];
            assert.equal(w.read('hw.tasks'), JSON.stringify(expected), `${JSON.stringify(assign)} ${edge} ${sel}`);
            assert.deepEqual(r.results.map((x) => x.id), edge === 'top' ? sel.slice().reverse() : sel);
            if (r.status === 'noop') {
              unchanged++;
              assert.equal(w.read('hw.tasks'), raw);
              continue;
            }
            assert.equal(r.status, 'written');
            const u = await finish(undoMoves(a.store, r.results));
            assert.equal(w.read('hw.tasks'), raw, `undo: ${JSON.stringify(assign)} ${edge} ${sel}`);
            assert.ok(['written'].includes(u.status));
            // a classic-style add at index 0 between the move and the Undo: the id'd order is restored
            await finish(a.store.mutateTasks(() => JSON.parse(raw)));
            const r2 = await finish(a.store.moveItems(sel, { [edge]: true }));
            await finish(a.store.addItem({ title: 'new' }, { top: true }));
            await finish(undoMoves(a.store, r2.results));
            const idOrder = (l) => l.filter((e) => e !== null && typeof e.id === 'string' && e.id.startsWith('t_') && e.title !== 'new').map((e) => e.id);
            assert.deepEqual(idOrder(JSON.parse(w.read('hw.tasks'))), idOrder(list), `after an add: ${JSON.stringify(assign)} ${edge} ${sel}`);
            checked++;
          }
        }
      }
      assert.ok(checked > 300, `many cases checked (${checked})`);
      assert.ok(unchanged > 0, 'and some were already at the edge');
    });

    test('a list that holds an item too deep to print: the write fails stringify, a result and nothing written', async () => {
      const deep = '['.repeat(10000) + ']'.repeat(10000);
      const w = storeWorld({ initial: sealedLocal(`[{"id":"t_deep","title":"d","completed":false,"deep":${deep}},{"id":"t_ok","title":"ok","completed":false}]`) });
      const a = await openTab(w);
      const n = w.origin.log.length;
      const r = await finish(a.store.moveItems(['t_ok'], { top: true }));
      assert.deepEqual([r.status, r.cause], ['failed', 'stringify']);
      assert.equal(w.origin.log.length, n);
    });

    test('the TypeErrors name moveItems and the argument, never the value', async () => {
      const { a } = await openWith(MIXED());
      for (const args of [[[], { top: true }], ['t_a', { top: true }], [['t_a', 't_a'], { top: true }], [['t_a', ''], { top: true }], [['t_a'], {}], [['t_a'], { top: false }],
        [['t_a'], { top: true, bottom: true }], [['t_a'], { before: ['t_b'] }], [['t_a'], { top: true, before: [] }], [['t_a'], null], [['t_a'], { top: 1 }]]) {
        await assert.rejects(a.store.moveItems(...args), (e) => e instanceof TypeError && /moveItems/.test(e.message), JSON.stringify(args));
      }
      await assert.rejects(a.store.moveItems(['t_secret', 't_secret'], { top: true }), (e) => !/t_secret/.test(e.message));
    });
  });

  describe('removeItems', () => {
    test('removes the selected in list order, reading `removed` from the fresh items; keeps the rest; stamps nothing; one write; undoRemoval byte for byte', async () => {
      const { w, a } = await openWith([item('t_a'), item('t_b'), item('t_c'), item('t_d'), item('t_e')]);
      await a.store.idle();
      const before = w.read('hw.tasks');
      const stored = JSON.parse(before);
      stored[3].title = 'edited by another tab';
      otherTab(w, stored); // between building `ids` and the lock
      await settle(400);
      const edited = w.read('hw.tasks');
      const m = storeWrites(w).length;
      const r = await finish(a.store.removeItems(['t_d', 't_a', 't_c', 't_gone']));
      assert.equal(r.status, 'written');
      assert.deepEqual(r.removed.map((x) => x.id), ['t_a', 't_c', 't_d'], 'list order');
      assert.equal(JSON.parse(r.removed[2].json).title, 'edited by another tab', 'json is the fresh item\'s');
      assert.deepEqual([r.skipped, r.shared, r.missing], [[], [], ['t_gone']]);
      sum(r, ['removed', 'skipped', 'shared', 'missing'], 4);
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_b', 't_e']);
      assert.equal(storeWrites(w).length - m, 2, 'one seal and one list write');
      for (const e of JSON.parse(w.read('hw.tasks'))) assert.equal(e.updatedAt, 1_799_000_000_000, 'nothing stamped');
      const u = await finish(undoRemoval(a.store, r.removed));
      assert.equal(u.status, 'written');
      assert.equal(w.read('hw.tasks'), edited, 'byte for byte');
    });

    test('an inline item is skipped and kept (never refused), a twin is shared and both twins are kept, a missing id is missing', async () => {
      const inl = INLINE();
      const { w, a } = await openInline(inl);
      const r = await finish(a.store.removeItems(['t_inline001', 't_inline003', 't_gone']));
      assert.equal(r.status, 'written');
      assert.deepEqual([r.skipped, r.removed.map((x) => x.id), r.shared, r.missing], [['t_inline001'], ['t_inline003'], [], ['t_gone']]);
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_inline001', 't_inline002']);
      assert.equal(JSON.stringify(JSON.parse(w.read('hw.tasks'))[0]), JSON.stringify(inl[0]), 'the skipped item is written as read');
      const only = await finish(a.store.removeItems(['t_inline002']));
      assert.deepEqual([only.status, only.skipped, only.removed], ['noop', ['t_inline002'], []]);
    });

    test('an inline twin pair and a mixed pair each give shared: [id], skipped: [], both entries kept byte for byte; the classes add up', async () => {
      const inl = INLINE();
      const plainTwin = { ...inl[2], id: 't_inline001', title: 'plain twin' };
      for (const [name, list] of [['inline pair', [inl[0], { ...inl[0] }, inl[2]]], ['mixed pair', [inl[0], plainTwin, inl[2]]], ['mixed pair, plain first', [plainTwin, inl[0], inl[2]]]]) {
        const { w, a } = await openInline(list);
        const before = w.read('hw.tasks');
        const r = await finish(a.store.removeItems(['t_inline001', 't_inline003']));
        assert.deepEqual([r.shared, r.skipped, r.removed.map((x) => x.id)], [['t_inline001'], [], ['t_inline003']], name);
        sum(r, ['removed', 'skipped', 'shared', 'missing'], 2);
        const kept = JSON.parse(w.read('hw.tasks')).filter((x) => x.id === 't_inline001').map((x) => JSON.stringify(x));
        assert.deepEqual(kept, JSON.parse(before).filter((x) => x.id === 't_inline001').map((x) => JSON.stringify(x)), `${name}: both entries byte for byte`);
        const n = await finish(a.store.removeItems(['t_inline001']));
        assert.deepEqual([n.status, n.shared, n.skipped, n.removed], ['noop', ['t_inline001'], [], []], name);
      }
    });

    test('a plain twin pair is shared too (not removed, reported once)', async () => {
      const { w, a } = await openWith([item('t_dup'), item('t_other'), item('t_dup', { title: 'twin' })]);
      const r = await finish(a.store.removeItems(['t_dup', 't_other']));
      assert.deepEqual([r.shared, r.skipped, r.removed.map((x) => x.id)], [['t_dup'], [], ['t_other']]);
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_dup', 't_dup']);
    });

    test('the freed files are queued once each, 24 h on; a file a surviving item still references is not', async () => {
      const att = (...fs) => fs.map((id) => ({ id, name: `${id}.txt`, type: 'text/plain' }));
      const list = [item('t_a', { attachments: att('f_one', 'f_shared') }), item('t_b', { attachments: att('f_two') }), item('t_c', { attachments: att('f_shared') }), item('t_d', { attachments: att('f_one') })];
      const { w, a } = await openWith(list, { files: ['f_one', 'f_two', 'f_shared'] });
      const r = await finish(a.store.removeItems(['t_a', 't_b', 't_d']));
      assert.equal(r.status, 'written');
      assert.deepEqual(w.queue().map((q) => q.id).sort(), ['f_one', 'f_two']);
      assert.deepEqual(w.queue().map((q) => q.notBefore), [NOW + DAY, NOW + DAY]);
      assert.equal(w.origin.log.filter((e) => e.key === 'mp.pendingDeletes').length, 1, 'one queue write');
    });

    test('the TypeErrors name removeItems and the argument, never the value', async () => {
      const { w, a } = await openWith(MIXED());
      const n = w.origin.log.length;
      for (const args of [[[]], ['t_a'], [['t_a', 't_a']], [['t_a', '']], [['t_a', 7]], [{ targets: ['t_a'] }]]) {
        await assert.rejects(a.store.removeItems(...args), (e) => e instanceof TypeError && /removeItems/.test(e.message), JSON.stringify(args));
      }
      await assert.rejects(a.store.removeItems(['t_secret', 't_secret']), (e) => !/t_secret/.test(e.message));
      assert.equal(w.origin.log.length, n);
    });

    test('clearCompleted and clearPastEvents keep their raw results (no shared on Clear completed; an inline twin pair is skipped twice)', async () => {
      const inl = INLINE();
      inl[0].completed = true;
      const { a } = await openInline([inl[0], { ...inl[0] }, inl[2]]);
      const r = await finish(a.store.clearCompleted({ targets: ['t_inline001'] }));
      assert.deepEqual([r.skipped, r.shared], [['t_inline001', 't_inline001'], undefined]);
    });
  });
});

describe('v1.4.3 (item 4, B38): the Undo of a delete puts an item back where it stood, also beside an id-less or null neighbour', () => {
  const done = (id) => item(id, { completed: true, completedAt: 5 });
  const anon = { title: 'no id', completed: false };
  const otherTab = (w, list) => sealedWrite(w, JSON.stringify(list));
  async function openWith(list) {
    const w = storeWorld({ initial: sealedLocal(list) });
    return { w, a: await openTab(w) };
  }
  // probe 2's failing shapes: the neighbour form cannot name an id-less or null entry
  const SHAPES = [[item('t_a'), anon], [null, item('t_a'), anon, item('t_b')], [anon, item('t_a'), null, item('t_b'), null]];
  const ops = {
    deleteItems: (a, sel) => a.store.deleteItems(sel),
    removeItems: (a, sel) => a.store.removeItems(sel),
    clearCompleted: (a, sel) => a.store.clearCompleted({ targets: sel }),
  };

  for (const [name, run] of Object.entries(ops)) {
    test(`${name}: probe 2's shapes come back byte for byte, whatever the selection`, async () => {
      for (const shape of SHAPES) {
        const list = shape.map((e) => (e !== null && e.id !== undefined && name === 'clearCompleted' ? done(e.id) : e));
        const raw = JSON.stringify(list);
        const idIdx = list.map((e, i) => (e !== null && typeof e.id === 'string' ? i : -1)).filter((i) => i >= 0);
        const { w, a } = await openWith(list);
        for (let mask = 1; mask < 1 << idIdx.length; mask++) {
          const sel = idIdx.filter((_, k) => mask & (1 << k)).map((i) => list[i].id);
          await finish(a.store.mutateTasks(() => JSON.parse(raw)));
          const r = await finish(run(a, sel));
          assert.equal(r.status, 'written');
          for (const x of r.removed) {
            assert.ok(Number.isSafeInteger(x.index) && x.index >= 0, 'index');
            assert.equal(x.size, JSON.parse(w.read('hw.tasks')).length, 'size is the length after the write');
          }
          const u = await finish(a.store.reinsertItems(r.removed));
          assert.equal(u.status, 'written');
          assert.equal(w.read('hw.tasks'), raw, `${name} ${JSON.stringify(sel)} over ${JSON.stringify(shape)}`);
        }
      }
    });
  }

  test('another writer\'s add (the length changed): today\'s neighbour rule, pinned', async () => {
    const { w, a } = await openWith([item('t_a'), anon]);
    const r = await finish(a.store.deleteItems(['t_a']));
    otherTab(w, [anon, item('t_new')]);
    await settle(400);
    const u = await finish(a.store.reinsertItems(r.removed));
    assert.equal(u.status, 'written');
    assert.deepEqual(ids(w.read('hw.tasks')), [undefined, 't_new', 't_a'], 'at the end: the neighbour form cannot name the id-less entry');
  });

  test('one add and one delete (the same length): the items go back to their old indexes among the changed list; nothing lost or duplicated', async () => {
    const { w, a } = await openWith([item('t_a'), anon, item('t_b')]);
    const r = await finish(a.store.deleteItems(['t_a']));
    otherTab(w, [anon, item('t_n')]); // b deleted, n added: still 2 long
    await settle(400);
    const u = await finish(a.store.reinsertItems(r.removed));
    assert.equal(u.status, 'written');
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_a', undefined, 't_n']);
    assert.deepEqual(u.reinserted, ['t_a']);
  });

  test('an id that is in the list again (the same length): nothing is duplicated, the entry is skipped by today\'s rule', async () => {
    const { w, a } = await openWith([item('t_a'), anon]);
    const r = await finish(a.store.deleteItems(['t_a']));
    otherTab(w, [item('t_a')]); // anon deleted, a re-added: 1 long, a found
    await settle(400);
    const u = await finish(a.store.reinsertItems(r.removed));
    assert.deepEqual([u.status, u.skipped, u.reinserted], ['noop', ['t_a'], []]);
    assert.deepEqual(ids(w.read('hw.tasks')), ['t_a']);
  });

  test('an entry without index or size (an older result) takes today\'s rule for ALL entries', async () => {
    const { w, a } = await openWith([item('t_a'), anon, item('t_b')]);
    const r = await finish(a.store.deleteItems(['t_a', 't_b']));
    const old = r.removed.map(({ index, size, ...rest }) => rest);
    const u = await finish(a.store.reinsertItems(old));
    assert.equal(u.status, 'written');
    assert.deepEqual(ids(w.read('hw.tasks')), [undefined, 't_a', 't_b'], 'today\'s rule: the end');
    const { w: w2, a: a2 } = await openWith([item('t_a'), anon, item('t_b')]);
    const r2 = await finish(a2.store.deleteItems(['t_a', 't_b']));
    const mixed = r2.removed.map((x, i) => (i === 0 ? { id: x.id, json: x.json, before: x.before, after: x.after } : x));
    await finish(a2.store.reinsertItems(mixed));
    assert.deepEqual(ids(w2.read('hw.tasks')), [undefined, 't_a', 't_b'], 'one entry without index: the whole call takes today\'s rule');
  });

  test('a malformed index or size is not a TypeError: the whole call takes today\'s rule', async () => {
    for (const [name, patch] of [['negative index', { index: -1 }], ['fractional size', { size: 1.5 }], ['index past the end', { index: 9 }], ['string index', { index: '0' }], ['NaN size', { size: NaN }]]) {
      const { w, a } = await openWith([item('t_a'), anon]);
      const r = await finish(a.store.deleteItems(['t_a']));
      const bad = r.removed.map((x) => ({ ...x, ...patch }));
      const u = await finish(a.store.reinsertItems(bad));
      assert.equal(u.status, 'written', name);
      assert.deepEqual(ids(w.read('hw.tasks')), [undefined, 't_a'], `${name}: today's rule, the end`);
    }
    const { w, a } = await openWith([item('t_a'), anon, item('t_b')]);
    const r = await finish(a.store.deleteItems(['t_a', 't_b']));
    const unequal = r.removed.map((x, i) => (i === 0 ? { ...x, size: x.size + 1 } : x));
    const u = await finish(a.store.reinsertItems(unequal));
    assert.equal(u.status, 'written');
    assert.deepEqual(ids(w.read('hw.tasks')), [undefined, 't_a', 't_b'], 'unequal sizes: today\'s rule');
  });
});

describe('every fixture (item 12, §4.2)', () => {
  const dir = path.join(REPO_ROOT, 'tests', 'fixtures');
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

describe('write failures (item 16, §7 test 2)', () => {
  test('a quota failure on the list: failed full, the seal as before, tasks() and the shown memory unchanged, the write-failed notice stays until dismissed', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === 'hw.tasks');
    const r = await finish(a.store.updateItem('t_a', { title: 'x' }));
    assert.deepEqual([r.status, r.cause], ['failed', 'full']);
    assert.equal(r.error.name, 'QuotaExceededError', 'the browser\'s error unchanged');
    assert.equal(w.read('hw.tasksSeal'), sealOf(L0), 'the seal is put back');
    assert.equal(w.read('hw.tasks'), L0);
    assert.equal(a.store.tasks().raw, L0);
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'write-failed') }, { id: 'write-failed', kind: 'write-failed', cause: 'full', key: 'hw.tasks' });
    w.origin.failWrites(null);
    const ok = await finish(a.store.updateItem('t_b', { title: 'ok' }));
    assert.equal(ok.status, 'written');
    assert.equal(JSON.parse(w.read('hw.tasks'))[0].title, 'a', 'the failed edit was never applied to the memory');
    assert.ok(noticeIds(a.store.state()).includes('write-failed'), 'a later success does not clear it');
    a.store.dismissNotice('write-failed');
    assert.ok(!noticeIds(a.store.state()).includes('write-failed'));
  });

  test('a failed first list write over an absent list leaves the seal absent', async () => {
    const w = storeWorld({});
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === 'hw.tasks');
    const r = await finish(a.store.addItem({ title: 'x' }));
    assert.deepEqual([r.status, r.cause], ['failed', 'full']);
    assert.equal(w.read('hw.tasksSeal'), null);
    assert.equal(w.read('hw.tasks'), null);
    assert.equal(a.store.tasks().raw, null);
  });

  test('the list write and the seal restore both fail: the seal is removed, and classic\'s load writes the seal and no marker', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.failWrites(({ key, value }) => key === 'hw.tasks' || (key === 'hw.tasksSeal' && value === sealOf(L0)));
    const r = await finish(a.store.updateItem('t_a', { title: 'y' }));
    assert.equal(r.status, 'failed');
    assert.equal(w.read('hw.tasksSeal'), null, 'the restore failed, so the seal is removed');
    assert.equal(w.read('hw.tasks'), L0);
    w.origin.failWrites(null);
    await classicLoad(w);
    assert.equal(w.read('hw.tasksSealBroken'), null, 'a missing seal is no sign of old code');
    assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
  });

  test('a failing seal write: nothing is written', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === 'hw.tasksSeal');
    const r = await finish(a.store.updateItem('t_a', { title: 'y' }));
    assert.deepEqual([r.status, r.cause], ['failed', 'full']);
    assert.equal(w.read('hw.tasks'), L0);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
    assert.equal(a.store.tasks().raw, L0);
  });

  test('a stringify that throws (an item nested 20,000 deep) is a failed stringify, nothing written', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const deep = (list) => {
      const o = { id: 't_deep' };
      let c = o;
      for (let i = 0; i < 20000; i++) {
        c.n = {};
        c = c.n;
      }
      list.push(o);
      return list;
    };
    const r = await finish(a.store.mutateTasks(deep));
    assert.deepEqual([r.status, r.cause], ['failed', 'stringify']);
    assert.equal(w.read('hw.tasks'), L0);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
    assert.equal(w.origin.log.filter((e) => e.key === 'hw.tasks').length, 0);
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'write-failed') }, { id: 'write-failed', kind: 'write-failed', cause: 'stringify', key: 'hw.tasks' });
  });

  test('a failing mp.settings write: failed, the key unchanged', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.settings': '{"sort":"manual"}' } });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === 'mp.settings');
    const r = await finish(a.store.mutateKey('mp.settings', (v) => ({ ...v, sort: 'title' })));
    assert.deepEqual([r.status, r.cause], ['failed', 'full']);
    assert.equal(w.read('mp.settings'), '{"sort":"manual"}');
    assert.deepEqual(a.store.group('mp.settings'), { raw: '{"sort":"manual"}', state: 'ok' });
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'write-failed') }, { id: 'write-failed', kind: 'write-failed', cause: 'full', key: 'mp.settings' });
  });

  test('order: the seal is written before the list, and the memory follows the write (an event handler that reads tasks() between them sees the old list)', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    let seen = null;
    const a = tabOf(w, 'A', {
      wrap: (storage) => ({
        get length() { return storage.length; },
        key: (i) => storage.key(i),
        getItem: (k) => storage.getItem(k),
        setItem(k, v) {
          if (k === 'hw.tasks') seen = { seal: storage.getItem('hw.tasksSeal'), mem: a.store.tasks().raw, v };
          storage.setItem(k, v);
        },
        removeItem: (k) => storage.removeItem(k),
        clear: () => storage.clear(),
      }),
    });
    await finish(a.store.load(), 400);
    await finish(a.store.updateItem('t_a', { title: 'z' }));
    assert.equal(seen.seal, sealOf(seen.v), 'the new seal was already there when the list was written');
    assert.equal(seen.mem, L0, 'the memory is changed only after the write');
    assert.equal(a.store.tasks().raw, seen.v);
  });
});

describe('a removed list under a mutation (item 12 step 1)', () => {
  test('another tab removes hw.tasks and the call comes at once: a foreign record of the memory exists before the write, the notice shows, the list is [n], sealed', async () => {
    let w;
    let atWrite = null;
    const wrap = (storage) => ({
      get length() { return storage.length; },
      key: (i) => storage.key(i),
      getItem: (k) => storage.getItem(k),
      setItem(k, v) {
        if (k === 'hw.tasks' && atWrite === null) atWrite = foreignKeys(w).length;
        storage.setItem(k, v);
      },
      removeItem: (k) => storage.removeItem(k),
      clear: () => storage.clear(),
    });
    w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
    const a = tabOf(w, 'A', { wrap });
    await finish(a.store.load(), 400);
    w.origin.write('hw.tasks', null);
    const r = await finish(a.store.addItem({ title: 'n' }), 600);
    assert.equal(r.status, 'written');
    assert.equal(atWrite, 1, 'the foreign record was there before the list was written');
    const fk = foreignKeys(w);
    assert.equal(fk.length, 1);
    assert.equal((await w.blobKeys(fk[0]))['hw.tasks'], L0);
    assert.ok(a.store.state().notices.some((n) => n.kind === 'foreign'));
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.deepEqual(stored.map((t) => t.title), ['n']);
    assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
  });
});

describe('corrupt and malformed data (§7 test 11, item 15, item 17)', () => {
  const corrupt = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'v1-classic-corrupt-tasks.json'), 'utf8'));
  for (const c of corrupt.cases.filter((x) => x.raw !== '')) {
    test(`hw.tasks "${c.name}": every operation is refused read-only and the key stays byte for byte`, async () => {
      const w = storeWorld({ initial: { 'hw.tasks': c.raw, 'hw.tasksSeal': '3:00000000' } });
      const a = await openTab(w);
      assert.equal(a.store.state().readOnly, 'unreadable');
      const calls = {
        addItem: () => a.store.addItem({ title: 'x' }),
        updateItem: () => a.store.updateItem('t_a', { title: 'x' }),
        deleteItems: () => a.store.deleteItems(['t_a']),
        reinsertItems: () => a.store.reinsertItems([{ json: '{"id":"t_q"}', before: [], after: [] }]),
        moveItem: () => a.store.moveItem('t_a', {}),
        // v1.4.2: moveItem's top and bottom, swapItems
        moveTop: () => a.store.moveItem('t_a', { top: true }),
        moveBottom: () => a.store.moveItem('t_a', { bottom: true }),
        swapItems: () => a.store.swapItems('t_a', 't_b'),
        clearCompleted: () => a.store.clearCompleted({ targets: ['t_a'] }),
        // v1.4.3: the bulk operations
        updateItems: () => a.store.updateItems(['t_a'], { completed: true }),
        moveItems: () => a.store.moveItems(['t_a'], { top: true }),
        removeItems: () => a.store.removeItems(['t_a']),
        mutateTasks: () => a.store.mutateTasks((l) => l),
        mutateKey: () => a.store.mutateKey('mp.settings', (v) => ({ ...v, x: 1 })),
        run: () => a.store.run('x', async () => 1),
      };
      for (const [name, call] of Object.entries(calls)) {
        const r = await finish(call());
        assert.deepEqual([name, r.status, r.reason, r.why], [name, 'refused', 'read-only', 'unreadable']);
      }
      assert.equal(w.read('hw.tasks'), c.raw);
      assert.equal(w.origin.log.length, 0);
    });
  }

  test('a malformed mp.settings, mp.tiles and themes key: mutateKey is refused malformed with the key untouched, while updateItem still writes', async () => {
    const bad = { 'mp.settings': 'nope', 'mp.tiles': '[1]', 'hw.mp_custom_themes_v1': '{}' };
    const w = storeWorld({ initial: { ...sealedLocal(L0), ...bad } });
    const a = await openTab(w);
    assert.deepEqual({ ...a.store.state().groups }, { 'hw.mp_custom_themes_v1': 'malformed', 'mp.settings': 'malformed', 'mp.tiles': 'malformed' });
    for (const key of Object.keys(bad)) {
      let called = false;
      const r = await finish(a.store.mutateKey(key, (v) => { called = true; return v; }));
      assert.deepEqual([key, r.status, r.reason, r.key], [key, 'refused', 'malformed', key]);
      assert.equal(called, false, 'apply never sees a malformed key');
      assert.equal(w.read(key), bad[key]);
    }
    assert.equal((await finish(a.store.updateItem('t_a', { title: 'still writes' }))).status, 'written');
    for (const key of Object.keys(bad)) assert.equal(w.read(key), bad[key]);
  });

  test('mutateKey: a bad key or apply is a TypeError; an apply returning the wrong top-level type is a TypeError and writes nothing', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await assert.rejects(a.store.mutateKey('hw.tasks', (v) => v), (err) => err instanceof TypeError && /mutateKey/.test(err.message));
    await assert.rejects(a.store.mutateKey('mp.settings', 'x'), TypeError);
    await assert.rejects(a.store.mutateKey('mp.settings', () => []), TypeError);
    await assert.rejects(a.store.mutateKey('hw.mp_custom_themes_v1', () => ({})), TypeError);
    await assert.rejects(a.store.mutateKey('mp.settings', () => 'x'), TypeError);
    assert.equal(w.read('mp.settings'), null);
    assert.equal((await finish(a.store.mutateKey('mp.settings', () => null))).status, 'noop');
    assert.equal((await finish(a.store.mutateKey('mp.settings', () => ({})))).status, 'noop', '{} over an absent key writes nothing');
    assert.equal((await finish(a.store.mutateKey('hw.mp_custom_themes_v1', () => []))).status, 'noop');
    assert.equal((await finish(a.store.mutateKey('hw.mp_custom_themes_v1', (l) => [...l, { id: 'mine' }]))).status, 'written');
    assert.deepEqual(readJSON(w, 'hw.mp_custom_themes_v1'), [{ id: 'mine' }]);
    assert.equal(w.origin.log.filter((e) => e.key === 'mp.settings').length, 0);
  });

  test('resetGroup takes a prerestore first (its blob holds the malformed raw string), then removes the key; nothing but a malformed key is reset', async () => {
    let w;
    let atRemove = null;
    const wrap = (storage) => ({
      get length() { return storage.length; },
      key: (i) => storage.key(i),
      getItem: (k) => storage.getItem(k),
      setItem: (k, v) => storage.setItem(k, v),
      removeItem(k) {
        if (k === 'mp.settings') atRemove = w.backupKeys().filter((x) => x.startsWith('b_prerestore_'));
        storage.removeItem(k);
      },
      clear: () => storage.clear(),
    });
    w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.settings': 'nope', 'mp.tiles': '{"icons":[]}' } });
    const a = tabOf(w, 'A', { wrap });
    await finish(a.store.load(), 400);
    const r = await finish(a.store.resetGroup('mp.settings'));
    assert.equal(r.status, 'written');
    assert.equal(atRemove.length, 1, 'the prerestore exists before the key is removed');
    assert.equal(r.backupId, atRemove[0]);
    assert.equal((await w.blobKeys(r.backupId))['mp.settings'], 'nope');
    assert.equal(w.read('mp.settings'), null);
    assert.deepEqual(a.store.group('mp.settings'), { raw: null, state: 'absent' });
    assert.equal(a.store.state().groups['mp.settings'], 'ok');
    const readable = await finish(a.store.resetGroup('mp.tiles'));
    assert.deepEqual([readable.status, readable.reason], ['refused', 'not-malformed']);
    assert.equal(w.read('mp.tiles'), '{"icons":[]}');
    await assert.rejects(a.store.resetGroup('hw.tasks'), TypeError);
  });

  test('resetGroup: a prerestore put that fails is failed at the backup stage, the key unchanged; with no file store it is failed unavailable, no backup, no action', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.settings': 'nope' } });
    const a = await openTab(w);
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const r = await finish(a.store.resetGroup('mp.settings'));
    assert.deepEqual([r.status, r.stage, r.cause], ['failed', 'backup', 'full']);
    assert.equal(w.read('mp.settings'), 'nope');
    assert.deepEqual(w.backupKeys().filter((k) => k.startsWith('b_prerestore_')), []);
    const w2 = storeWorld({ initial: { ...sealedLocal(L0), 'mp.settings': 'nope' } });
    w2.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const b = tabOf(w2, 'B');
    await finish(b.store.load(), 6000);
    const r2 = await finish(b.store.resetGroup('mp.settings'));
    assert.deepEqual([r2.status, r2.cause], ['failed', 'unavailable']);
    assert.equal(w2.read('mp.settings'), 'nope');
  });

  describe('resetGroup over a store that loaded unreadable (fix loop 1, D3-4)', () => {
    async function unreadableTab(backups) {
      const w = storeWorld({ initial: { 'hw.tasks': '{', 'mp.settings': 'nope' } });
      const calls = [];
      const a = tabOf(w, 'A');
      const st = await finish(a.store.load({
        backups: async (held, env) => {
          calls.push({ hook: 'backups', prerestores: w.backupKeys().filter((k) => k.startsWith('b_prerestore_')).length });
          return backups(held, env);
        },
        migrate: async () => { calls.push({ hook: 'migrate' }); return { ok: true }; },
      }), 400);
      assert.deepEqual([st.phase, st.readOnly], ['read-only', 'unreadable']);
      assert.deepEqual(calls, [], 'the load runs no hook over an unreadable list');
      return { w, a, calls };
    }

    test('the backups hook runs first, before the prerestore put; then the key is reset', async () => {
      const { w, a, calls } = await unreadableTab(async () => ({ ok: true }));
      const r = await finish(a.store.resetGroup('mp.settings'));
      assert.equal(r.status, 'written');
      assert.deepEqual(calls, [{ hook: 'backups', prerestores: 0 }], 'the hook saw no prerestore yet, and ran once');
      assert.equal(w.read('mp.settings'), null);
      assert.equal(w.backupKeys().filter((k) => k.startsWith('b_prerestore_')).length, 1);
    });

    test('a hook that returns { ok: false } refuses first-load, with its notice: the key and the backups are untouched', async () => {
      const { w, a } = await unreadableTab(async () => ({ ok: false, notice: 'pre2-failed' }));
      const before = w.origin.log.length;
      const r = await finish(a.store.resetGroup('mp.settings'));
      assert.deepEqual([r.status, r.reason], ['refused', 'first-load']);
      assert.equal(r.notice, 'pre2-failed');
      assert.equal(w.read('mp.settings'), 'nope');
      assert.deepEqual(w.backupKeys().filter((k) => k.startsWith('b_prerestore_')), []);
      assert.deepEqual(w.origin.log.slice(before).filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY), []);
    });

    test('a store that loaded readable never runs the hook for a reset (it ran in the load)', async () => {
      const w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.settings': 'nope' } });
      const calls = [];
      const a = tabOf(w, 'A');
      await finish(a.store.load({ backups: async () => { calls.push('backups'); return { ok: true }; } }), 400);
      assert.deepEqual(calls, ['backups']);
      const r = await finish(a.store.resetGroup('mp.settings'));
      assert.equal(r.status, 'written');
      assert.deepEqual(calls, ['backups']);
    });

    test('close() while the hook is running: failed closed, nothing written', async () => {
      let release;
      const gate = new Promise((res) => { release = res; });
      const { w, a } = await unreadableTab(() => gate);
      const p = a.store.resetGroup('mp.settings');
      await settle(10);
      const closing = a.store.close();
      release({ ok: true });
      const r = await finish(p);
      assert.deepEqual([r.status, r.cause], ['failed', 'closed']);
      await finish(closing);
      assert.equal(w.read('mp.settings'), 'nope');
      assert.deepEqual(w.backupKeys().filter((k) => k.startsWith('b_prerestore_')), []);
    });
  });

  test('resetGroup of a malformed mp.tiles that holds f_t queues f_t and recomputes the protected set (the backup keeps it protected); a key that changed since the backup is refused changed', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.tiles': '{"icons":["f_t"', 'mp.protectedFiles': '["f_t"]' } });
    const a = await openTab(w);
    const r = await finish(a.store.resetGroup('mp.tiles'));
    assert.equal(r.status, 'written');
    assert.deepEqual(w.queue(), [{ id: 'f_t', notBefore: NOW + DAY }]);
    assert.equal(w.read('mp.tiles'), null);
    assert.equal(r.recompute.complete, true, 'the protected set was recomputed from every holder');
    assert.deepEqual(readJSON(w, 'mp.protectedFiles'), ['f_t'], 'the prerestore backup holds the malformed text, so the file stays protected');
    // changed since the backup: the key is rewritten by another tab while the backup put is held
    const w2 = storeWorld({ initial: { ...sealedLocal(L0), 'mp.tiles': 'nope' } });
    const b = await openTab(w2);
    w2.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'late', afterMs: 1000 } : undefined);
    const p = b.store.resetGroup('mp.tiles');
    await settle(100);
    w2.origin.write('mp.tiles', 'other');
    const r2 = await finish(p, 3000);
    assert.deepEqual([r2.status, r2.reason], ['refused', 'changed']);
    assert.equal(w2.read('mp.tiles'), 'other');
    assert.ok(r2.backupId.startsWith('b_prerestore_'), 'the backup stays');
  });
});

describe('run over an unreadable list (item 21, item 6)', () => {
  const corrupt = '{"id":"t_trunc001",';
  const REPL = [item('t_r1', { title: 'restored' })];
  const prerestore = (tx) => createBackup(tx.held, tx.env, { kind: 'prerestore', app: '1.3.0', build: 'test-build' });

  test('a list found corrupt while open: run with allowUnreadable takes its backup and replaces the list, sealed; the store becomes ready', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    w.origin.write('hw.tasks', corrupt);
    await settle(400);
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'unreadable']);
    const r = await finish(a.store.run('restore', async (tx) => {
      const backup = await prerestore(tx);
      assert.equal(backup.status, 'written');
      return tx.replaceTasks(REPL);
    }, { allowUnreadable: true, kind: 'restore' }));
    assert.equal(r.status, 'written');
    assert.equal(w.read('hw.tasks'), JSON.stringify(REPL));
    assert.equal(w.read('hw.tasksSeal'), sealOf(JSON.stringify(REPL)));
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['ready', null]);
    const pre = w.backupKeys().filter((k) => k.startsWith('b_prerestore_'));
    assert.equal((await w.blobKeys(pre[0]))['hw.tasks'], corrupt, 'the backup keeps the corrupt string');
    assert.deepEqual(a.store.tasks().views.map((v) => v.id), ['t_r1']);
    assert.equal((await finish(a.store.updateItem('t_r1', { title: 'again' }))).status, 'written');
  });

  test('a list that was corrupt at load, with recording hooks: backups before fn, migrate after the write and before the run resolves', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': corrupt } });
    const a = tabOf(w, 'A');
    const log = [];
    await finish(a.store.load({
      backups: async () => { log.push('backups'); return { ok: true }; },
      migrate: async () => { log.push('migrate'); log.push(`list:${w.read('hw.tasks')}`); return { ok: true }; },
    }), 400);
    assert.deepEqual(log, [], 'a load that found the list corrupt runs neither hook');
    assert.equal(a.store.state().readOnly, 'unreadable');
    const r = await finish(a.store.run('restore', async (tx) => {
      log.push('fn');
      await prerestore(tx);
      const res = tx.replaceTasks(REPL);
      log.push(`phase:${a.store.state().phase}`);
      return res;
    }, { allowUnreadable: true }));
    assert.equal(r.status, 'written');
    assert.deepEqual(log, ['backups', 'fn', 'phase:read-only', 'migrate', `list:${JSON.stringify(REPL)}`]);
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['ready', null]);
    assert.equal(w.read('hw.tasksSeal'), sealOf(JSON.stringify(REPL)));
    assert.equal(shadowKeys(w).length, 1, 'the rest of the load took its shadow');
  });

  test('with the backups hook returning { ok: false } the run is refused first-load and fn never runs', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': corrupt } });
    const a = tabOf(w, 'A');
    await finish(a.store.load({ backups: async () => ({ ok: false, notice: { why: 'pre2' } }), migrate: async () => ({ ok: true }) }), 400);
    let ran = false;
    const r = await finish(a.store.run('restore', async (tx) => { ran = true; return tx.replaceTasks(REPL); }, { allowUnreadable: true }));
    assert.deepEqual([r.status, r.reason], ['refused', 'first-load']);
    assert.equal(ran, false);
    assert.equal(w.read('hw.tasks'), corrupt);
    assert.equal(a.store.state().readOnly, 'unreadable', 'the store stays as it was');
  });

  test('the list became readable while the run waited (no event arrived): the whole sequence runs first, hooks included, then fn', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': corrupt }, delivery: 'hold' });
    const a = tabOf(w, 'A');
    const log = [];
    await finish(a.store.load({
      backups: async () => { log.push('backups'); return { ok: true }; },
      migrate: async () => { log.push('migrate'); return { ok: true }; },
    }), 400);
    assert.equal(a.store.state().readOnly, 'unreadable');
    const fixed = JSON.stringify(REPL);
    w.origin.write('hw.tasksSeal', sealOf(fixed));
    w.origin.write('hw.tasks', fixed); // another tab's Restore; its events are held
    const r = await finish(a.store.run('x', async (tx) => {
      log.push('fn');
      return tx.readTasks().raw;
    }, { allowUnreadable: true }));
    assert.equal(r, fixed);
    assert.deepEqual(log, ['backups', 'migrate', 'fn']);
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['ready', null]);
    assert.equal(a.store.tasks().raw, fixed);
  });

  test('tx.replaceTasks over a readable list that an old tab wrote after the read loop is refused changed, nothing written (mutation: write over it)', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    const old = listOf(item('t_a', { title: 'old tab' }));
    const r = await finish(a.store.run('replace', async (tx) => {
      await prerestore(tx);
      w.origin.write('hw.tasks', old); // lands while fn awaited
      return tx.replaceTasks(REPL);
    }, { kind: 'import' }));
    assert.deepEqual([r.status, r.reason], ['refused', 'changed']);
    assert.equal(w.read('hw.tasks'), old);
    assert.equal(storeWrites(w).filter((e) => e.key === 'hw.tasks').length, 0);
  });

  test('a run over a mismatched list: the read loop decides first (a foreign record of the memory), then fn runs and replaces', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
    const a = await openTab(w);
    const old = listOf(item('t_a', { title: 'old tab' }));
    w.origin.write('hw.tasks', old); // its event is held: only the run's own read finds it
    let foreignAtFn = null;
    const r = await finish(a.store.run('replace', async (tx) => {
      foreignAtFn = foreignKeys(w).length;
      await createBackup(tx.held, tx.env, { kind: 'preimport', app: '1.3.0', build: 'test-build' });
      return tx.replaceTasks(REPL);
    }, { kind: 'import' }), 600);
    assert.equal(r.status, 'written');
    assert.equal(foreignAtFn, 1, 'the decision came before fn');
    assert.equal((await w.blobKeys(foreignKeys(w)[0]))['hw.tasks'], L0);
    assert.equal(w.read('hw.tasks'), JSON.stringify(REPL));
  });

  test('tx: frozen; readTasks reads fresh; patchTasks writes like mutateTasks (the inline guard too); patchKey writes a group; a finished run\'s tx writes nothing (failed lock)', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.settings': '{}' } });
    const a = await openTab(w);
    let kept;
    const r = await finish(a.store.run('multi', async (tx) => {
      kept = tx;
      assert.ok(Object.isFrozen(tx));
      assert.ok(tx.held && tx.env.local && tx.env.files);
      assert.deepEqual({ raw: tx.readTasks().raw, seal: tx.readTasks().seal, state: tx.readTasks().verdict.state }, { raw: L0, seal: sealOf(L0), state: 'ok' });
      const p = await tx.patchTasks(titleEdit('t_a', 'via tx'));
      assert.equal(p.status, 'written');
      assert.equal(tx.readTasks().raw, w.read('hw.tasks'));
      const k = await tx.patchKey('mp.settings', (v) => ({ ...v, sort: 'title' }));
      assert.equal(k.status, 'written');
      await assert.rejects(tx.patchKey('hw.tasks', (v) => v), TypeError);
      await assert.rejects(tx.patchTasks('x'), TypeError);
      assert.throws(() => tx.replaceTasks('x'), TypeError);
      return 'fn result';
    }));
    assert.equal(r, 'fn result');
    assert.equal(JSON.parse(w.read('hw.tasks'))[0].title, 'via tx');
    assert.deepEqual(readJSON(w, 'mp.settings'), { sort: 'title' });
    const n = storeWrites(w).length;
    const dead = [await kept.replaceTasks([]), await kept.patchTasks(() => []), await kept.patchKey('mp.settings', () => ({}))];
    for (const d of dead) assert.deepEqual([d.status, d.cause], ['failed', 'lock']);
    assert.equal(storeWrites(w).length, n, 'a dead token writes nothing');
  });

  test('run: an error of fn rejects the run and frees the lock; bad arguments are TypeErrors; a run is refused while a decision is pending', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), files: ['f_old'] });
    const a = await openTab(w);
    await assert.rejects(a.store.run('x', async () => { throw new RangeError('boom'); }), RangeError);
    await assert.rejects(a.store.run(1, async () => 1), TypeError);
    await assert.rejects(a.store.run('x', 'nope'), TypeError);
    await assert.rejects(a.store.run('x', async () => 1, { kind: 'x' }), TypeError);
    await assert.rejects(a.store.run('x', async () => 1, { allowUnreadable: 'yes' }), TypeError);
    assert.equal(await finish(a.store.run('ok', async () => 7)), 7, 'the lock was freed');
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    w.origin.write('hw.tasks', listOf(item('t_a', { title: 'old' })));
    await settle(400);
    const r = await finish(a.store.run('x', async () => 7));
    assert.deepEqual([r.status, r.reason], ['refused', 'foreign-pending']);
  });

  test('a run of kind background is counted as background while it runs and as a save when it has the default kind', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    let release;
    const gate = new Promise((r) => { release = r; });
    const bg = a.store.run('daily', () => gate, { kind: 'background' });
    const sv = a.store.run('save', () => gate);
    await settle(10);
    assert.deepEqual({ ...a.store.pending() }, { total: 2, save: 1, import: 0, restore: 0, export: 0, background: 1 });
    release();
    await finish(bg);
    await finish(sv);
    assert.equal(a.store.pending().total, 0);
  });
});

describe('the queue and the protected set (§7 test 12, item 12, item 15)', () => {
  const QL = listOf(
    item('t_x', { iconId: 'f_a', attachments: [{ id: 'f_b', name: 'b', type: 'text/plain' }] }),
    item('t_y', { attachments: [{ id: 'f_b', name: 'b', type: 'text/plain' }] }),
    item('t_z'),
  );

  test('an unreadable queue is replaced by exactly the freed ids with notBefore = now + 24 h, one warning (refs.js\'s), none from the store; f_b stays: t_y holds it', async () => {
    const warn = mock.method(console, 'warn', () => {});
    try {
      const w = storeWorld({ initial: { ...sealedLocal(QL), 'mp.pendingDeletes': 'nope' }, files: ['f_a', 'f_b'] });
      const a = await openTab(w);
      await a.store.idle();
      warn.mock.resetCalls();
      const r = await finish(a.store.deleteItems(['t_x']));
      assert.equal(r.status, 'written');
      assert.deepEqual(w.queue(), [{ id: 'f_a', notBefore: NOW + DAY }]);
      assert.equal(r.queue.status, 'written');
      assert.equal(warn.mock.callCount(), 1);
      assert.match(warn.mock.calls[0].arguments[0], /mp\.pendingDeletes/);
    } finally {
      warn.mock.restore();
    }
  });

  test('a failing queue write: the delete is still written and result.queue is failed', async () => {
    const warn = mock.method(console, 'warn', () => {});
    try {
      const w = storeWorld({ initial: sealedLocal(QL), files: ['f_a', 'f_b'] });
      const a = await openTab(w);
      w.origin.failWrites(({ key }) => key === 'mp.pendingDeletes');
      const r = await finish(a.store.deleteItems(['t_x']));
      assert.equal(r.status, 'written');
      assert.equal(r.queue.status, 'failed');
      assert.deepEqual(ids(w.read('hw.tasks')), ['t_y', 't_z']);
      assert.equal(a.store.state().notices.some((n) => n.kind === 'write-failed'), false, 'a failed queue write is no failure of the action');
    } finally {
      warn.mock.restore();
    }
  });

  test('the queue is written after the list: a failed list write queues nothing; both ids when both are freed (mutation: queue before the write)', async () => {
    const w = storeWorld({ initial: sealedLocal(QL), files: ['f_a', 'f_b'] });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === 'hw.tasks');
    const r = await finish(a.store.deleteItems(['t_x']));
    assert.equal(r.status, 'failed');
    assert.deepEqual(w.queue(), []);
    w.origin.failWrites(null);
    const both = await finish(a.store.deleteItems(['t_x', 't_y']));
    assert.equal(both.status, 'written');
    assert.deepEqual(w.queue().map((e) => e.id).sort(), ['f_a', 'f_b']);
  });

  test('the freed candidates are taken before apply: an apply that splices the fresh list in place still frees what it removed', async () => {
    const w = storeWorld({ initial: sealedLocal(QL), files: ['f_a', 'f_b'] });
    const a = await openTab(w);
    const r = await finish(a.store.mutateTasks((list) => { list.splice(0, 1); return list; }));
    assert.equal(r.status, 'written');
    assert.deepEqual(w.queue(), [{ id: 'f_a', notBefore: NOW + DAY }]);
  });

  for (const bad of ['nope', '']) {
    test(`a malformed mp.protectedFiles (${JSON.stringify(bad)}): a tiles write, a delete and resetGroup still run; after maintain() the key is a valid array holding f_t`, async () => {
      const w = storeWorld({
        initial: { ...sealedLocal(QL), 'mp.protectedFiles': bad, 'mp.settings': 'nope' },
        files: ['f_a', 'f_b', 'f_t'],
      });
      const warn = mock.method(console, 'warn', () => {});
      try {
        const a = await openTab(w);
        const t = await finish(a.store.mutateKey('mp.tiles', (v) => ({ ...v, icons: ['f_t'] })));
        assert.equal(t.status, 'written', 'the write is not refused');
        assert.deepEqual(readJSON(w, 'mp.tiles'), { icons: ['f_t'] });
        assert.equal((await finish(a.store.deleteItems(['t_z']))).status, 'written');
        const reset = await finish(a.store.resetGroup('mp.settings'));
        assert.equal(reset.status, 'written');
        const m = await finish(a.store.maintain(), 400);
        assert.notEqual(m, null);
        const stored = readJSON(w, 'mp.protectedFiles');
        assert.ok(Array.isArray(stored));
        assert.ok(stored.includes('f_t'));
      } finally {
        warn.mock.restore();
      }
    });
  }
});

describe('groups and holders (item 15)', () => {
  test('adding f_t to mp.tiles writes mp.protectedFiles before mp.tiles; removing it queues f_t and the recompute drops it from the set', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), files: ['f_t'] });
    const a = await openTab(w);
    await a.store.idle();
    const n = w.origin.log.length;
    const add = await finish(a.store.mutateKey('mp.tiles', (v) => ({ ...v, icons: ['f_t'] })));
    assert.equal(add.status, 'written');
    const order = w.origin.log.slice(n).filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY).map((e) => e.key);
    assert.deepEqual(order, ['mp.protectedFiles', 'mp.tiles']);
    assert.deepEqual(readJSON(w, 'mp.protectedFiles'), ['f_t']);
    assert.deepEqual(a.store.group('mp.tiles'), { raw: '{"icons":["f_t"]}', state: 'ok' });
    const rm = await finish(a.store.mutateKey('mp.tiles', (v) => ({ ...v, icons: [] })));
    assert.equal(rm.status, 'written');
    assert.deepEqual(w.queue(), [{ id: 'f_t', notBefore: NOW + DAY }]);
    assert.equal(rm.recompute.status, 'written');
    assert.deepEqual(readJSON(w, 'mp.protectedFiles'), []);
  });

  test('mp.settings: a defaultIconId is protected before the write and queued when it is replaced; the group state and a change event follow', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), files: ['f_d1', 'f_d2'] });
    const a = await openTab(w);
    const events = [];
    a.store.on('change', (e) => events.push(e.what));
    await finish(a.store.mutateKey('mp.settings', (v) => ({ ...v, defaultIconId: 'f_d1' })));
    await finish(a.store.mutateKey('mp.settings', (v) => ({ ...v, defaultIconId: 'f_d2' })));
    assert.deepEqual(w.queue(), [{ id: 'f_d1', notBefore: NOW + DAY }]);
    assert.deepEqual(readJSON(w, 'mp.protectedFiles'), ['f_d2']);
    assert.deepEqual(events, ['mp.settings', 'mp.settings']);
  });

  test('with failWrites on mp.protectedFiles the write is failed protect and mp.tiles is unchanged', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.tiles': '{"icons":[]}' } });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === 'mp.protectedFiles');
    const r = await finish(a.store.mutateKey('mp.tiles', (v) => ({ ...v, icons: ['f_t'] })));
    assert.deepEqual([r.status, r.cause, r.stage], ['failed', 'protect', 'protect']);
    assert.equal(w.read('mp.tiles'), '{"icons":[]}');
    assert.equal(w.read('mp.protectedFiles'), null);
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'write-failed') }, { id: 'write-failed', kind: 'write-failed', cause: 'full', key: 'mp.protectedFiles' });
  });

  test('a noop writes nothing: the same value, {} over an absent key; the themes key holds no files and writes no protection', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'mp.tiles': '{"icons":[]}' } });
    const a = await openTab(w);
    await a.store.idle();
    const n = w.origin.log.length;
    assert.equal((await finish(a.store.mutateKey('mp.tiles', (v) => v))).status, 'noop');
    assert.equal((await finish(a.store.mutateKey('mp.settings', () => ({})))).status, 'noop');
    assert.equal(w.origin.log.length, n);
    const t = await finish(a.store.mutateKey('hw.mp_custom_themes_v1', () => [{ id: 'x' }]));
    assert.equal(t.status, 'written');
    assert.equal(w.read('mp.protectedFiles'), null);
  });
});

describe('tx.setActiveTheme (v1.2.5, item 6): the one write of hw.mp_active_theme_v1', () => {
  const ACTIVE = 'hw.mp_active_theme_v1';
  const L201 = 'x'.repeat(201);
  const L200 = 'y'.repeat(200);
  const activeWrites = (w) => storeWrites(w).filter((e) => e.key === ACTIVE);
  // a tab over a Storage whose getItem and setItem the test may replace (`hooks.getItem(key, real)`, `hooks.setItem(key, value, real)`)
  async function tabOverriding(w, label, hooks) {
    const t = tabOf(w, label, {
      wrap: (storage) => new Proxy(storage, {
        get(target, prop) {
          if (prop === 'getItem' && hooks.getItem) return (k) => hooks.getItem(k, () => target.getItem(k));
          if (prop === 'setItem' && hooks.setItem) return (k, v) => hooks.setItem(k, v, () => target.setItem(k, v));
          const v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }),
    });
    await finish(t.store.load(), 400);
    return t;
  }

  test('writes the key and returns the raw value before; an equal value is a noop and writes nothing; null removes the key (mutation: no equality check)', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), [ACTIVE]: 'midnight' } });
    const a = await openTab(w);
    await a.store.idle();
    const res = await finish(a.store.run('theme', async (tx) => {
      const r1 = tx.setActiveTheme('soft-light');
      const same = tx.setActiveTheme('soft-light');
      const r2 = tx.setActiveTheme(L200);
      const gone = tx.setActiveTheme(null);
      const none = tx.setActiveTheme(null);
      return { r1, same, r2, gone, none };
    }));
    assert.deepEqual({ ...res.r1 }, { status: 'written', before: 'midnight', ctx: {} });
    assert.deepEqual({ ...res.same }, { status: 'noop', ctx: {} });
    assert.deepEqual({ ...res.r2 }, { status: 'written', before: 'soft-light', ctx: {} });
    assert.deepEqual({ ...res.gone }, { status: 'written', before: L200, ctx: {} });
    assert.deepEqual({ ...res.none }, { status: 'noop', ctx: {} });
    assert.equal(w.read(ACTIVE), null);
    assert.deepEqual(w.origin.log.filter((e) => e.tab !== null && e.key === ACTIVE).map((e) => [e.op, e.value]), [['set', 'soft-light'], ['set', L200], ['remove', null]], 'exactly three writes');
    assert.equal(w.read('hw.tasks'), L0, 'nothing else changed');
  });

  test('a key that was absent gives before null; a stored empty string is not "absent" (null removes it)', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), [ACTIVE]: '' } });
    const a = await openTab(w);
    await a.store.idle();
    const r = await finish(a.store.run('theme', async (tx) => [tx.setActiveTheme(null), tx.setActiveTheme('dark'), tx.setActiveTheme(null)]));
    assert.deepEqual(r.map((x) => [x.status, x.before]), [['written', ''], ['written', null], ['written', 'dark']]);
    assert.equal(w.read(ACTIVE), null);
  });

  test('a failed write: failed with the cause, the write-failed notice names the key, the value is unchanged; a throwing read is failed unavailable', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), [ACTIVE]: 'midnight' } });
    const a = await openTab(w);
    await a.store.idle();
    w.origin.failWrites(({ key }) => key === ACTIVE);
    const r = await finish(a.store.run('theme', async (tx) => tx.setActiveTheme('soft-light')));
    assert.deepEqual([r.status, r.cause, r.error?.name], ['failed', 'full', 'QuotaExceededError']);
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'write-failed') }, { id: 'write-failed', kind: 'write-failed', cause: 'full', key: ACTIVE });
    assert.equal(w.read(ACTIVE), 'midnight');
    assert.equal(activeWrites(w).length, 0);
    w.origin.failWrites(null);
    const t = await tabOverriding(w, 'B', {
      getItem: (k, real) => {
        if (k === ACTIVE) throw new Error('boom');
        return real();
      },
    });
    const u = await finish(t.store.run('theme', async (tx) => tx.setActiveTheme('x')));
    assert.deepEqual([u.status, u.cause, u.error?.message], ['failed', 'unavailable', 'boom']);
    assert.equal(w.read(ACTIVE), 'midnight');
    assert.equal(activeWrites(w).length, 0);
  });

  test('a dead token is failed (lock), nothing written', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), [ACTIVE]: 'midnight' } });
    const a = await openTab(w);
    let kept;
    await finish(a.store.run('theme', async (tx) => { kept = tx; return 1; }));
    const n = storeWrites(w).length;
    const d = kept.setActiveTheme('other');
    assert.deepEqual([d.status, d.cause], ['failed', 'lock']);
    assert.equal(storeWrites(w).length, n);
    assert.equal(w.read(ACTIVE), 'midnight');
  });

  test('the argument rules: "", a 201-character string, a number and an object are TypeErrors naming setActiveTheme; 200 characters passes (mutation: no length rule)', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    await finish(a.store.run('theme', async (tx) => {
      for (const bad of ['', L201, 5, {}, undefined, true]) {
        assert.throws(() => tx.setActiveTheme(bad), (e) => e instanceof TypeError && /setActiveTheme/.test(e.message), `strict: ${typeof bad}`);
      }
      assert.equal(tx.setActiveTheme(L200).status, 'written');
      for (const badOpts of [null, 'yes', []]) assert.throws(() => tx.setActiveTheme('a', badOpts), TypeError);
    }));
    assert.equal(w.read(ACTIVE), L200);
  });

  test('restore: true writes any string as given (201 characters, ""), null removes; 5 and a non-boolean restore are still TypeErrors (mutation: restore ignored)', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), [ACTIVE]: 'midnight' } });
    const a = await openTab(w);
    await a.store.idle();
    await finish(a.store.run('theme', async (tx) => {
      const r1 = tx.setActiveTheme(L201, { restore: true });
      assert.deepEqual([r1.status, r1.before], ['written', 'midnight']);
      assert.equal(w.read(ACTIVE), L201);
      const r2 = tx.setActiveTheme('', { restore: true });
      assert.deepEqual([r2.status, r2.before], ['written', L201]);
      assert.equal(w.read(ACTIVE), '');
      assert.equal(tx.setActiveTheme('', { restore: true }).status, 'noop');
      const r3 = tx.setActiveTheme(null, { restore: true });
      assert.deepEqual([r3.status, r3.before], ['written', '']);
      assert.equal(w.read(ACTIVE), null);
      assert.throws(() => tx.setActiveTheme(5, { restore: true }), /setActiveTheme/);
      assert.throws(() => tx.setActiveTheme(undefined, { restore: true }), /setActiveTheme/);
      for (const bad of ['yes', 1, null, {}]) assert.throws(() => tx.setActiveTheme('a', { restore: bad }), (e) => e instanceof TypeError && /setActiveTheme/.test(e.message));
    }));
  });

  test('a write emits change with what: activeTheme and schedules the shadow (a new shadow after the debounce); a noop does neither', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), [ACTIVE]: 'midnight' } });
    const a = await openTab(w);
    await a.store.idle();
    const events = [];
    a.store.on('change', (e) => events.push(e.what));
    const first = shadowKeys(w)[0];
    await finish(a.store.run('theme', async (tx) => tx.setActiveTheme('midnight')));
    await settle(SHADOW_DEBOUNCE_MS + 200);
    assert.deepEqual(events, []);
    assert.equal(shadowKeys(w)[0], first, 'a noop schedules no shadow');
    await finish(a.store.run('theme', async (tx) => tx.setActiveTheme('soft-light')));
    assert.deepEqual(events, ['activeTheme']);
    await settle(SHADOW_DEBOUNCE_MS + 200);
    assert.notEqual(shadowKeys(w)[0], first, 'a shadow was taken after the write');
    assert.equal(shadowKeys(w).length, 1);
  });

  test('a ReadOnlyError of the adapter passes through the run (a mistake, not a failed result) and shows no write-failed notice', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), [ACTIVE]: 'midnight' } });
    const t = await tabOverriding(w, 'R', {
      setItem: (k, v, real) => {
        if (k === ACTIVE) throw new ReadOnlyError('set', k);
        return real();
      },
    });
    await t.store.idle();
    await assert.rejects(finish(t.store.run('theme', async (tx) => tx.setActiveTheme('soft-light'))), ReadOnlyError);
    assert.equal(w.read(ACTIVE), 'midnight');
    assert.equal(t.store.state().notices.some((n) => n.kind === 'write-failed'), false);
  });
});

describe('"Export raw data" (item 18, §7 test 13)', () => {
  const corrupt = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'v1-classic-corrupt-tasks.json'), 'utf8'));

  test('a corrupt hw.tasks beside reminders secrets: the export names only hw.tasks and holds no secret; a healthy store has none', async () => {
    const device = '{"token":"tok-SECRET","deviceId":"d","topic":"top-SECRET"}';
    const w = storeWorld({ initial: { 'hw.tasks': '[{"id":', 'mp.reminders.device': device, 'mp.reminders': '[{"id":"r"}]' } });
    const a = await openTab(w);
    const ex = a.store.rawExport({ now: NOW });
    assert.ok(!ex.text.includes('tok-SECRET') && !ex.text.includes('top-SECRET'));
    assert.deepEqual(Object.keys(JSON.parse(ex.text).keys), ['hw.tasks']);
    assert.deepEqual(JSON.parse(ex.text).keys['hw.tasks'], '[{"id":');
    assert.equal(a.store.state().notices.find((n) => n.id === 'read-only').rawExport, true);
    const w2 = storeWorld({ initial: { ...sealedLocal(L0), 'mp.reminders.device': device } });
    const b = await openTab(w2);
    assert.equal(b.store.rawExport(), null);
  });

  test('the keys come in RAW_EXPORT_KEYS order and mp.pendingDeletes and mp.protectedFiles are never exported (mutation: include mp.pendingDeletes)', async () => {
    const w = storeWorld({ initial: { 'mp.tiles': '[1]', 'hw.tasks': '{', 'mp.settings': 'x', 'hw.mp_custom_themes_v1': '{}', 'mp.pendingDeletes': 'nope', 'mp.protectedFiles': 'nope' } });
    const a = await openTab(w);
    const ex = a.store.rawExport({ now: Date.UTC(2026, 11, 15, 23, 59) });
    assert.deepEqual(Object.keys(JSON.parse(ex.text).keys), ['hw.tasks', 'hw.mp_custom_themes_v1', 'mp.settings', 'mp.tiles']);
    assert.equal(ex.name, 'master-procrastinator-raw-2026-12-15.json');
    assert.equal(ex.text, JSON.stringify({ rawExport: 1, exportedAt: '2026-12-15T23:59:00.000Z', keys: JSON.parse(ex.text).keys }, null, 2));
  });

  test('rawExportOf equals classic\'s buildRawExport on every corrupt case, for hw.tasks and for the themes key, at one now', () => {
    const s = loadStore();
    for (const key of ['hw.tasks', 'hw.mp_custom_themes_v1']) {
      for (const c of corrupt.cases) {
        s.sandbox.fakeStore = { [key]: c.raw };
        const classic = s.plain(s.run(`buildRawExport((k) => (k in fakeStore ? fakeStore[k] : null), ${NOW})`));
        const mine = rawExportOf((k) => (k === key ? c.raw : null), NOW);
        assert.deepEqual(mine, classic, `${key}: ${c.name}`);
      }
    }
  });
});

describe('the lock wait, busy and idle (item 11, item 20) through the operations', () => {
  test('updateItem behind a held lock: busy false at 999 ms and true at 1,000 ms; at LOCK_WAIT_MS failed lock-wait and busy false; nothing written after the release', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const p = a.store.updateItem('t_a', { title: 'x' });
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
    await settle(100);
    assert.equal(storeWrites(w).length, 0);
    assert.equal(w.read('hw.tasks'), L0);
  });

  test('a call that gets the lock at 5 s writes and clears busy', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const p = a.store.updateItem('t_a', { title: 'late' });
    await settle(5000);
    assert.equal(a.store.state().busy, true);
    release();
    await finish(held);
    const r = await finish(p);
    assert.equal(r.status, 'written');
    assert.equal(a.store.state().busy, false);
    assert.equal(JSON.parse(w.read('hw.tasks'))[0].title, 'late');
  });

  // (fix loop 2, FX5-18) `run`'s `counted: false`: the pipeline doesn't count a call its caller counts with `track`. Mutation: `counted` ignored.
  test('run with counted: false is not counted by the pipeline (a waiting run, kind restore); counted by default; a non-boolean is a TypeError', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const uncounted = a.store.run('x', async () => ({ status: 'noop', ctx: {} }), { kind: 'restore', counted: false });
    const counted = a.store.run('y', async () => ({ status: 'noop', ctx: {} }), { kind: 'import' });
    await settle(10);
    try {
      assert.deepEqual({ ...a.store.pending() }, { total: 1, save: 0, import: 1, restore: 0, export: 0, background: 0 });
      await assert.rejects(a.store.run('z', async () => ({}), { counted: 'no' }), { name: 'TypeError' });
    } finally {
      release();
    }
    await finish(held);
    await finish(uncounted);
    await finish(counted);
    assert.equal(a.store.pending().total, 0);
  });

  test('pending counts a waiting save and a tracked import, idle() resolves after both settle, at once with nothing running; a bad kind is a TypeError', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    await finish(a.store.idle());
    let release;
    const gate = new Promise((r) => { release = r; });
    const held = withTasksLock(() => gate);
    await settle(0);
    const save = a.store.updateItem('t_a', { title: 'x' });
    let done;
    const imp = a.store.track(new Promise((r) => { done = r; }), 'import');
    assert.deepEqual({ ...a.store.pending() }, { total: 2, save: 1, import: 1, restore: 0, export: 0, background: 0 });
    let idle = false;
    a.store.idle().then(() => { idle = true; });
    await settle(10);
    assert.equal(idle, false);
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
  });

  test('a scheduled shadow is not counted, a running one is; idle of the user kinds resolves while it runs, idle() only after', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    await finish(a.store.updateItem('t_a', { title: 'x' }));
    await settle(SHADOW_DEBOUNCE_MS - 1);
    assert.equal(a.store.pending().total, 0, 'a scheduled shadow is not counted');
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'late', afterMs: 3000 } : undefined);
    await settle(10);
    assert.equal(a.store.pending().background, 1, 'a running shadow is');
    let userIdle = false;
    let allIdle = false;
    a.store.idle({ kinds: ['import', 'restore', 'export'] }).then(() => { userIdle = true; });
    a.store.idle().then(() => { allIdle = true; });
    await settle(100);
    assert.deepEqual([userIdle, allIdle], [true, false]);
    w.fake.onRequest = null;
    await settle(3500);
    assert.equal(allIdle, true);
  });

  test('close(): a call inside its 250 ms re-read fails closed, nothing is written and the lock is released at once', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), delivery: 'hold' });
    const a = await openTab(w);
    w.origin.write('hw.tasks', listOf(item('t_a', { title: 'old' }))); // an old write nobody heard: the call re-reads after 250 ms
    const p = a.store.updateItem('t_a', { title: 'x' });
    await settle(100);
    const closing = a.store.close();
    let granted = false;
    const other = withTasksLock(async () => { granted = true; });
    await settle(20);
    assert.equal(granted, true, 'the lock is released although the 250 ms had not passed');
    const r = await finish(p);
    assert.deepEqual([r.status, r.cause], ['failed', 'closed']);
    await finish(other);
    await finish(closing);
    assert.equal(storeWrites(w).length, 0);
  });
});

describe('the shadow after writes (item 19)', () => {
  const titleOf = async (w, k) => JSON.parse((await w.blobKeys(k))['hw.tasks'])[0].title;

  test('one write: no new shadow at 4,999 ms, the new one at 5,000 ms; three writes 2 s apart give one shadow 5 s after the last', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    await finish(a.store.updateItem('t_a', { title: '1' }));
    await settle(SHADOW_DEBOUNCE_MS - 1);
    assert.equal(await titleOf(w, shadowKeys(w)[0]), 'a');
    await settle(200);
    assert.equal(await titleOf(w, shadowKeys(w)[0]), '1');
    for (const t of ['2', '3', '4']) {
      await finish(a.store.updateItem('t_a', { title: t }));
      await settle(2000);
    }
    assert.equal(await titleOf(w, shadowKeys(w)[0]), '1', 'not yet');
    await settle(SHADOW_DEBOUNCE_MS - 2000 + 200);
    assert.equal(shadowKeys(w).length, 1);
    assert.equal(await titleOf(w, shadowKeys(w)[0]), '4');
  });

  test('a group write schedules a shadow too', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    const before = await w.blobKeys(shadowKeys(w)[0]);
    assert.ok(!('mp.settings' in before));
    await finish(a.store.mutateKey('mp.settings', () => ({ sort: 'title' })));
    await settle(SHADOW_DEBOUNCE_MS + 200);
    assert.equal((await w.blobKeys(shadowKeys(w)[0]))['mp.settings'], '{"sort":"title"}');
  });

  test('an unhandled marker set: no shadow after a write; a failing put: backup-failed shadow and the old shadow stays', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    w.origin.write('hw.tasksSealBroken', String(NOW - 1000));
    await settle(0);
    await finish(a.store.updateItem('t_a', { title: 'marker' }));
    await settle(SHADOW_DEBOUNCE_MS + 200);
    assert.equal(await titleOf(w, shadowKeys(w)[0]), 'a', 'the shadow is still the older state');
    const w2 = storeWorld({ initial: sealedLocal(L0) });
    const b = await openTab(w2);
    await b.store.idle();
    w2.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    await finish(b.store.updateItem('t_a', { title: 'fails' }));
    await settle(SHADOW_DEBOUNCE_MS + 200);
    const n = b.store.state().notices.find((x) => x.id === 'backup-failed:shadow');
    assert.deepEqual([n.kind, n.cause], ['shadow', 'full']);
    assert.equal(await titleOf(w2, shadowKeys(w2)[0]), 'a', 'the old shadow stays');
  });

  test('an old write that lands while the shadow lists the backup ids: the shadow holds the checked string, not the old tab\'s', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await a.store.idle();
    await finish(a.store.updateItem('t_a', { title: 'checked' }));
    const checked = w.read('hw.tasks');
    await settle(SHADOW_DEBOUNCE_MS - 20);
    let n = 0;
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' && n++ === 0 ? { kind: 'late', afterMs: 1000 } : undefined);
    await settle(50);
    w.origin.write('hw.tasks', listOf(item('t_a', { title: 'old tab' })));
    await settle(1500);
    assert.equal(shadowKeys(w).length, 1);
    assert.equal((await w.blobKeys(shadowKeys(w)[0]))['hw.tasks'], checked);
  });
});
