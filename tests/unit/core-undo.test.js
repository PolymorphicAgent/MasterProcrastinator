// tests/unit/core-undo.test.js (v1.2.4, part 4, brief items 19 to 21): src/core/undo.js over v1.2.1's fakes with the real adapters
// (tests/helpers/store-world.js), `mock.timers` driving every timer. The stores are loaded with no hooks.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): an undo that restores every field
// without the compare-and-swap (the intervening title case); no `updatedAt` stamp; one write per result (the three-results case); `insertAt`
// replaced by an append (the neighbour case); `completedAt` restored without `completed` (the pair case); results handled in forward order
// (the twice-edited case). v1.3.6's `undoDuplicate`: no compare-and-swap (the changed-copy case).
// v1.3.7's `undoAdd`: no compare-and-swap (the changed-item case).
// v1.4.0 (a Dismiss's Undo, `clearPastEvents`' Undo): no compare-and-swap (the classic-un-completed case); no `updatedAt` stamp (the fresh-stamp case).
// v1.5.2 (item 1, a move to another day's Undo): `unique` ignored (the twin rows); `unique` true by default (the row without the option);
// the date restored without the compare-and-swap (the re-dated row); the whole `before` view restored over the item (the retitled row).
// v1.4.1 (item 1's core rows): the Undo of a task's `dueTime` / `reminders` edit: a key the edit added is removed (the `REMOVABLE_FIELDS` branch of
// `absentTarget` dropped), a cleared value comes back.
// v1.4.2 (item 3), each shown in a scratch copy: `undoSwap` with the fallback only (the id-less and `null` rows fail); the exchange at the recorded indexes
// `at` (the add-at-0 rows fail); the relative-order check dropped (the fallback row fails); the inline check dropped (the inline rows fail).
// Fix loop 1 (FX12-1 to FX12-3), each shown in a scratch copy: the exact top/bottom branch dropped (its byte-for-byte rows fail), its length check dropped
// (the longer-list row), `sharesId` dropped from `putBack` and from the exchange (the twin rows), the inline check on `b` dropped (the FX12-3 row).
// Fix loop 1 (C4-3), also shown in a scratch copy: the `iconId` default and the `completed` default deleted, `id` not left out of the names, an unmoved item
// reported moved, the non-TypeError rethrow removed, the `reported` gate dropped (updates and moves), `afterStateOf` without its absent branch.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';
import { attachmentsInverse, undoAdd, undoDuplicate, undoMoves, undoRemoval, undoSwap, undoUpdates } from '../../src/core/undo.js';
import { patchItem } from '../../src/core/schema.js';

const NOW = 1_800_000_000_000;
const DAY = 24 * 3_600_000;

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

async function openTab(w, label = 'A') {
  const t = w.tab(label);
  stores.push(t.store);
  await finish(t.store.load(), 400);
  await t.store.idle();
  return t;
}

const listOf = (...items) => JSON.stringify(items);
const readJSON = (w, key) => JSON.parse(w.read(key));
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const without = (o, ...names) => Object.fromEntries(Object.entries(o).filter(([k]) => !names.includes(k)));
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', name), 'utf8'));
const INL = fixture('v1-classic-legacy-inline.json').local['hw.tasks'];

/** Another tab's write: the list with its seal, so every store adopts it. */
function otherTab(w, list) {
  const sealed = sealedLocal(list);
  w.origin.write('hw.tasksSeal', sealed['hw.tasksSeal']);
  w.origin.write('hw.tasks', sealed['hw.tasks']);
}

const nocolor = (id, extra = {}) => without(item(id, extra), 'color');

describe('undoUpdates', () => {
  test('restores only the fields the action changed, with one fresh updatedAt', async () => {
    const L = listOf(item('t_a', { title: 'a', description: 'd', due: '2026-12-20' }), item('t_b', { title: 'b' }));
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { title: 'x', due: '2026-12-21' }));
    assert.equal(r.status, 'written');
    mock.timers.tick(5000);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.restored, [{ id: 't_a', fields: ['title', 'due'] }]);
    assert.deepEqual(u.skipped, []);
    assert.deepEqual(u.missing, []);
    const stored = readJSON(w, 'hw.tasks');
    assert.deepEqual(stored[0], { ...JSON.parse(L)[0], updatedAt: NOW + 5000 });
    assert.equal(JSON.stringify(stored[1]), JSON.stringify(JSON.parse(L)[1]), 'the other item is untouched');
  });

  test('completed and completedAt are restored together', async () => {
    const L = listOf(item('t_a'), without(item('t_b'), 'completedAt'));
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { completed: true }));
    assert.equal(readJSON(w, 'hw.tasks')[0].completedAt, NOW);
    mock.timers.tick(1000);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.deepEqual(u.restored, [{ id: 't_a', fields: ['completed', 'completedAt'] }]);
    const t = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual([t.completed, t.completedAt], [false, null]);
    // completedAt absent before: it is removed again
    const r2 = await finish(a.store.updateItem('t_b', { completed: true }));
    assert.equal(readJSON(w, 'hw.tasks')[1].completedAt, NOW + 1000);
    const u2 = await finish(undoUpdates(a.store, [r2]));
    assert.deepEqual(u2.restored[0].fields, ['completed', 'completedAt']);
    const b = readJSON(w, 'hw.tasks')[1];
    assert.equal(Object.hasOwn(b, 'completedAt'), false);
    assert.equal(b.completed, false);
  });

  test('the pair: when another tab changed completedAt, neither field is restored (completedAt is never restored without completed)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { completed: true }));
    const stored = readJSON(w, 'hw.tasks');
    otherTab(w, [{ ...stored[0], completedAt: 5 }]);
    await settle(400);
    const before = storeWrites(w).length;
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.skipped[0].fields.map((f) => [f.name, f.reason]).sort(), [['completed', 'changed'], ['completedAt', 'changed']]);
    assert.equal(storeWrites(w).length, before);
    assert.equal(readJSON(w, 'hw.tasks')[0].completed, true);
  });

  test('a color that was absent is removed again; a title that was absent goes back to an empty string', async () => {
    const L = listOf(nocolor('t_n'), without(item('t_t'), 'title'));
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const r1 = await finish(a.store.updateItem('t_n', { color: '#112233' }));
    const r2 = await finish(a.store.updateItem('t_t', { title: 'now titled' }));
    assert.deepEqual(r1.before.absent.includes('color'), true);
    assert.deepEqual(r2.before.absent.includes('title'), true);
    mock.timers.tick(10);
    const u = await finish(undoUpdates(a.store, [r1, r2]));
    assert.equal(u.status, 'written');
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(Object.hasOwn(stored[0], 'color'), false);
    assert.equal(stored[1].title, '');
  });

  test('the attachment cross undone: the reference is back and its file is still held (no due queue entry deletes it)', async () => {
    const two = { id: 'f_2', name: 'two.txt', type: 'text/plain' };
    const one = { id: 'f_1', name: 'one.txt', type: 'text/plain' };
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [one, two] }))), files: ['f_1', 'f_2'] });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { attachments: [one] }, { removeAttachmentIds: ['f_2'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(w.queue().map((e) => e.id), ['f_2']);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    assert.deepEqual(readJSON(w, 'hw.tasks')[0].attachments, [one, two]);
    mock.timers.tick(25 * 3_600_000);
    await finish(a.store.maintain());
    assert.ok(w.record('f_2') !== undefined, 'the processor keeps a file that a restored reference holds again');
    assert.ok(w.record('f_1') !== undefined);
  });

  test('attachments added are undone: the new references go and their files are queued', async () => {
    const one = { id: 'f_1', name: 'one.txt', type: 'text/plain' };
    const added = { id: 'f_new', name: 'new.txt', type: 'text/plain' };
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [one] }))), files: ['f_1', 'f_new'] });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { attachments: [one, added] }));
    assert.equal(r.status, 'written');
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    assert.deepEqual(readJSON(w, 'hw.tasks')[0].attachments, [one]);
    assert.deepEqual(w.queue().map((e) => e.id), ['f_new']);
    assert.equal(u.queue.status, 'written');
  });

  test('§7 test 17: another tab changed the color after a title edit: the title goes back and the color is kept', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { title: 'a', color: '#111111' }))) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { title: 'x', color: '#222222' }));
    const mine = readJSON(w, 'hw.tasks');
    otherTab(w, [{ ...mine[0], color: '#333333' }]);
    await settle(400);
    mock.timers.tick(10);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.restored, [{ id: 't_a', fields: ['title'] }]);
    assert.deepEqual(u.skipped, [{ id: 't_a', fields: [{ name: 'color', reason: 'changed' }] }]);
    const t = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual([t.title, t.color], ['a', '#333333']);
  });

  test('§7 test 17: another tab changed the title: the title is skipped changed and nothing is written (noop)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { title: 'a' }))) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { title: 'x' }));
    otherTab(w, [{ ...readJSON(w, 'hw.tasks')[0], title: 'by another tab' }]);
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.skipped, [{ id: 't_a', fields: [{ name: 'title', reason: 'changed' }] }]);
    assert.deepEqual(u.restored, []);
    assert.equal(storeWrites(w).length, n);
    assert.equal(readJSON(w, 'hw.tasks')[0].title, 'by another tab');
  });

  test('the item gone is missing; the item inline again is skipped inline and nothing is written for it', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }))) });
    const a = await openTab(w);
    const ra = await finish(a.store.updateItem('t_a', { title: 'x' }));
    const rb = await finish(a.store.updateItem('t_b', { title: 'y' }));
    const mine = readJSON(w, 'hw.tasks');
    const inlineAgain = { ...mine[1], attachments: [{ name: 'n.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,aGk=' }] };
    otherTab(w, [inlineAgain]); // t_a is gone, t_b holds inline data again
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoUpdates(a.store, [ra, rb]));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.missing, ['t_a']);
    assert.deepEqual(u.skipped, [{ id: 't_b', fields: [{ name: 'title', reason: 'inline' }] }]);
    assert.equal(storeWrites(w).length, n);
  });

  test('three results are one write', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }))) });
    const a = await openTab(w);
    const rs = [];
    for (const id of ['t_a', 't_b', 't_c']) rs.push(await finish(a.store.updateItem(id, { title: `${id}!` })));
    const before = w.writesOf('hw.tasks').length;
    const u = await finish(undoUpdates(a.store, rs));
    assert.equal(u.status, 'written');
    assert.equal(w.writesOf('hw.tasks').length, before + 1);
    assert.deepEqual(readJSON(w, 'hw.tasks').map((t) => t.title), ['a', 'b', 'c']);
    assert.deepEqual(u.restored.map((e) => e.id), ['t_c', 't_b', 't_a'], 'handled in reverse order');
  });

  test('the same item edited twice is undone in reverse order, back to the first value', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { title: 'a' }))) });
    const a = await openTab(w);
    const r1 = await finish(a.store.updateItem('t_a', { title: 'b' }));
    mock.timers.tick(10);
    const r2 = await finish(a.store.updateItem('t_a', { title: 'c' }));
    const u = await finish(undoUpdates(a.store, [r1, r2]));
    assert.equal(u.status, 'written');
    assert.equal(readJSON(w, 'hw.tasks')[0].title, 'a');
    assert.deepEqual(u.skipped, []);
  });

  test('a TypeError from patchItem for one item skips its fields as refused and leaves it as read; the other results still go through', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }))), files: ['f_x'] });
    const a = await openTab(w);
    const ra = await finish(a.store.updateItem('t_a', { iconId: 'f_x' }));
    const rb = await finish(a.store.updateItem('t_b', { title: 'y' }));
    // another tab leaves an inline icon beside the stored one: putting iconId back to null would bring it back as inline data, which patchItem refuses
    const mine = readJSON(w, 'hw.tasks');
    const leftover = { ...mine[0], iconDataURL: 'data:image/png;base64,AAAA' };
    otherTab(w, [leftover, mine[1]]);
    await settle(400);
    const u = await finish(undoUpdates(a.store, [ra, rb]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.skipped, [{ id: 't_a', fields: [{ name: 'iconId', reason: 'refused' }] }]);
    assert.deepEqual(u.restored, [{ id: 't_b', fields: ['title'] }]);
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(JSON.stringify(stored[0]), JSON.stringify(leftover), 'the refused item is as read');
    assert.equal(stored[1].title, 'b');
  });

  test('a name no rule restores is skipped unknown; a leftover legacy key is skipped legacy', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { title: 'a' }))) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { title: 'x' }));
    const forged = {
      ...r,
      before: { values: { ...r.before.values, iconDataURL: 'data:,x', extraThing: 1 }, absent: ['mystery'] },
      after: { values: { ...r.after.values, iconDataURL: 'data:,x', extraThing: 1 }, absent: ['mystery'] },
    };
    const t = readJSON(w, 'hw.tasks')[0];
    otherTab(w, [{ ...t, extraThing: 1 }]);
    await settle(400);
    const u = await finish(undoUpdates(a.store, [forged]));
    assert.equal(u.status, 'written');
    const byName = Object.fromEntries(u.skipped[0].fields.map((f) => [f.name, f.reason]));
    assert.equal(byName.iconDataURL, 'legacy');
    assert.equal(byName.extraThing, 'unknown');
    assert.equal(byName.mystery, 'unknown');
  });

  test('arguments are TypeErrors that name the function', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    await assert.rejects(undoUpdates(a.store, 'x'), /undoUpdates: results must be an array/);
    await assert.rejects(undoUpdates(a.store, [{ status: 'noop', id: 't_a' }]), /undoUpdates: every result/);
    await assert.rejects(undoUpdates(a.store, [{ status: 'written', id: 't_a', before: { values: {}, absent: [] } }]), /undoUpdates: every result/);
    await assert.rejects(undoUpdates({}, []), /undoUpdates: store must be a store/);
    await assert.rejects(undoRemoval(a.store, 'x'), /undoRemoval: removed must be an array/);
    await assert.rejects(undoMoves(a.store, [{ status: 'written', id: 5, from: {} }]), /undoMoves: every result/);
    await assert.rejects(undoMoves(a.store, 'x'), /undoMoves: results must be an array/);
  });

  test('a refusal or a failure carries empty reports', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { title: 'a' }))) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { title: 'x' }));
    await a.store.close();
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'refused');
    assert.deepEqual([u.restored, u.skipped, u.missing], [[], [], []]);
  });
});

describe('attachmentsInverse (written out)', () => {
  const ref = (n) => ({ id: `f_${n}`, name: `${n}.txt`, type: 'text/plain' });

  test('a desired reference that is current is the fresh object; one that is not becomes a new reference with name and type when strings', () => {
    const cur = [ref(1), ref(2)];
    const out = attachmentsInverse(cur, [ref(2), ref(3), { id: 'f_4', name: 5 }]);
    assert.equal(out.entries[0], cur[1], 'the fresh object');
    assert.deepEqual(out.entries[1], ref(3));
    assert.deepEqual(out.entries[2], { id: 'f_4' });
    assert.deepEqual(out.removeAttachmentIds, ['f_1']);
  });

  test('the leftover current entries: references are named, empty objects are left out', () => {
    const cur = [ref(1), {}, { note: 'x' }, ref(2)];
    const out = attachmentsInverse(cur, [ref(2)]);
    assert.deepEqual(out.removeAttachmentIds, ['f_1']);
    assert.equal(out.entries.length, 1);
    const item = { id: 't', attachments: cur };
    assert.doesNotThrow(() => patchItem(item, { attachments: out.entries }, { removeAttachmentIds: out.removeAttachmentIds }), 'patchItem accepts the result');
  });

  test('an entry with both id and dataURL that is gone cannot come back: null; one that is still there is kept as the same object', () => {
    const both = { id: 'f_1', name: 'a', type: 't', dataURL: 'data:,x' };
    assert.equal(attachmentsInverse([], [both]), null);
    const cur = [both];
    const out = attachmentsInverse(cur, [JSON.parse(JSON.stringify(both))]);
    assert.equal(out.entries[0], cur[0]);
  });

  test('inline and non-object entries come back only as an equal current entry; a current inline entry that is not desired is not droppable', () => {
    const inline = { name: 'n', type: 't', dataURL: 'data:,x' };
    assert.equal(attachmentsInverse([], [inline]), null);
    assert.equal(attachmentsInverse([inline], []), null);
    const cur = [5, 'str', null];
    const out = attachmentsInverse(cur, [5, 'str', null]);
    assert.deepEqual(out.entries, [5, 'str', null]);
    assert.equal(attachmentsInverse([5], []), null, 'a non-object is never dropped');
    assert.equal(attachmentsInverse([], [5]), null);
  });

  test('a truthy non-string id among the leftovers is not droppable; a falsy id with other fields is left out; a non-array current counts as empty', () => {
    assert.equal(attachmentsInverse([{ id: 7, name: 'x' }], []), null);
    assert.deepEqual(attachmentsInverse([{ other: 1 }], []), { entries: [], removeAttachmentIds: [] });
    assert.deepEqual(attachmentsInverse('nope', [ref(1)]).entries, [ref(1)]);
    assert.deepEqual(attachmentsInverse(undefined, []), { entries: [], removeAttachmentIds: [] });
    assert.throws(() => attachmentsInverse([], 'x'), /attachmentsInverse: desired must be an array/);
  });

  test('two desired entries with one id take two current entries in order', () => {
    const cur = [ref(1), ref(1)];
    const out = attachmentsInverse(cur, [ref(1), ref(1)]);
    assert.equal(out.entries[0], cur[0]);
    assert.equal(out.entries[1], cur[1]);
  });
});

describe('a Dismiss and its Undo, an event Clear and its Undo (v1.4.0, items 3 and 4)', () => {
  const EV = item('t_ev', { kind: 'event', due: '2026-12-22', dueTime: '14:00', endTime: '16:00', location: 'Room 4', reminders: [10], x_future: { a: [1] } });
  const EVNOSTAMP = without(EV, 'completedAt');

  test('the Undo of a Dismiss gives back completed and completedAt, every other field equal, and a fresh updatedAt no earlier than the dismiss\'s', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(EV, { ...EVNOSTAMP, id: 't_ev2' })) });
    const a = await openTab(w);
    mock.timers.tick(5000);
    const r1 = await finish(a.store.updateItem('t_ev', { completed: true }));
    const r2 = await finish(a.store.updateItem('t_ev2', { completed: true }));
    const dismissAt = readJSON(w, 'hw.tasks')[0].updatedAt;
    assert.equal(dismissAt, NOW + 5000);
    mock.timers.tick(7000);
    const u = await finish(undoUpdates(a.store, [r1, r2]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.restored, [{ id: 't_ev2', fields: ['completed', 'completedAt'] }, { id: 't_ev', fields: ['completed', 'completedAt'] }]);
    const [first, second] = readJSON(w, 'hw.tasks');
    assert.deepEqual({ ...first, updatedAt: 0 }, { ...EV, updatedAt: 0 }, 'every field but updatedAt as before the dismiss');
    assert.deepEqual({ ...second, updatedAt: 0 }, { ...EVNOSTAMP, id: 't_ev2', updatedAt: 0 });
    assert.equal(Object.hasOwn(second, 'completedAt'), false, 'an absent completedAt is absent again');
    assert.ok(first.updatedAt >= dismissAt, 'no earlier than the dismiss');
    assert.equal(first.updatedAt, NOW + 12000, 'a fresh stamp: an undo is a content change');
  });

  test('an Undo after classic un-completed the event meanwhile reports changed and writes nothing', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(EV)) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_ev', { completed: true }));
    otherTab(w, [{ ...readJSON(w, 'hw.tasks')[0], completed: false, completedAt: null, title: 'classic edit' }]); // classic's un-complete and an edit
    await settle(400);
    const before = w.read('hw.tasks');
    const writes = storeWrites(w).length;
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.skipped[0].fields.map((f) => [f.name, f.reason]).sort(), [['completed', 'changed'], ['completedAt', 'changed']]);
    assert.equal(storeWrites(w).length, writes);
    assert.equal(w.read('hw.tasks'), before);
  });

  test('an Undo after another tab edited only the title restores completed and completedAt and leaves the title', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(EV)) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_ev', { completed: true }));
    otherTab(w, [{ ...readJSON(w, 'hw.tasks')[0], title: 'classic edit' }]);
    await settle(400);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    const t = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual([t.title, t.completed, t.completedAt], ['classic edit', false, null]);
  });

  test('the Undo of Clear past & dismissed events restores hw.tasks byte for byte (order and every field)', async () => {
    const list = [
      item('t_a'), { ...EV, id: 't_d1', completed: true, completedAt: 9 }, item('t_b', { completed: true, completedAt: 3 }),
      { ...EV, id: 't_o1', due: '2026-12-01' }, { ...EV, id: 't_keep' }, { ...EV, id: 't_d2', completed: true, completedAt: 11 },
    ];
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)) });
    mock.timers.setTime(new Date(2026, 11, 19, 10, 0).getTime());
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const c = await finish(a.store.clearPastEvents({ targets: ['t_d1', 't_o1', 't_keep', 't_d2'] }));
    assert.deepEqual(c.removed.map((x) => x.id), ['t_d1', 't_o1', 't_d2']);
    assert.notEqual(w.read('hw.tasks'), before);
    mock.timers.tick(1000);
    const u = await finish(undoRemoval(a.store, c.removed));
    assert.equal(u.status, 'written');
    assert.equal(w.read('hw.tasks'), before);
    assert.equal(w.read('hw.tasksSeal'), sealOf(before));
  });
});

describe('undoRemoval', () => {
  const L = listOf(item('t_a'), item('t_b'), item('t_c'), item('t_d'));

  test('a delete of two items undone: hw.tasks is byte for byte what it was before the delete', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const d = await finish(a.store.deleteItems(['t_b', 't_c']));
    assert.equal(d.status, 'written');
    mock.timers.tick(1000);
    const u = await finish(undoRemoval(a.store, d.removed));
    assert.equal(u.status, 'written');
    assert.equal(w.read('hw.tasks'), before);
  });

  test('Clear completed and several results concatenated in removal order', async () => {
    const lc = listOf(item('t_a', { completed: true, completedAt: 1 }), item('t_b'), item('t_c', { completed: true, completedAt: 2 }));
    const w = storeWorld({ initial: sealedLocal(lc) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const c = await finish(a.store.clearCompleted({ targets: ['t_a', 't_c'] }));
    const d = await finish(a.store.deleteItems(['t_b']));
    const u = await finish(undoRemoval(a.store, [...c.removed, ...d.removed]));
    assert.equal(u.status, 'written');
    assert.equal(w.read('hw.tasks'), before);
  });

  test('it goes back at the recorded neighbour after another tab removed one neighbour', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const d = await finish(a.store.deleteItems(['t_b']));
    const now = readJSON(w, 'hw.tasks'); // t_a, t_c, t_d
    otherTab(w, now.filter((t) => t.id !== 't_c')); // t_c (the item's nearest neighbour after it) is gone too
    await settle(400);
    const u = await finish(undoRemoval(a.store, d.removed));
    assert.equal(u.status, 'written');
    assert.deepEqual(readJSON(w, 'hw.tasks').map((t) => t.id), ['t_a', 't_b', 't_d']);
  });

  test('a confirmed delete of an inline item and its undo are byte for byte', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const d = await finish(a.store.deleteItems(['t_inline001'], { confirmedInline: ['t_inline001'] }));
    assert.equal(d.status, 'written');
    const u = await finish(undoRemoval(a.store, d.removed));
    assert.equal(u.status, 'written');
    assert.equal(w.read('hw.tasks'), before);
  });

  test('an item another tab added back with the same id is skipped', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const d = await finish(a.store.deleteItems(['t_b']));
    const back = [...readJSON(w, 'hw.tasks'), item('t_b', { title: 'a new t_b' })];
    otherTab(w, back);
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoRemoval(a.store, d.removed));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.skipped, ['t_b']);
    assert.equal(storeWrites(w).length, n);
  });
});

describe('undoMoves', () => {
  const L = listOf(item('t_a'), item('t_b'), item('t_c'), item('t_d'));

  test('an item goes back to its original index, byte for byte, with no stamp', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const m = await finish(a.store.moveItem('t_a', { after: ['t_c'] }));
    assert.equal(m.status, 'written');
    assert.notEqual(w.read('hw.tasks'), before);
    const u = await finish(undoMoves(a.store, [m]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.moved, ['t_a']);
    assert.equal(w.read('hw.tasks'), before, 'order only: nothing stamped');
  });

  test('two moves are undone in reverse order', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const m1 = await finish(a.store.moveItem('t_a', { after: ['t_d'] }));
    const m2 = await finish(a.store.moveItem('t_b', { after: ['t_d'] }));
    const u = await finish(undoMoves(a.store, [m1, m2]));
    assert.deepEqual(u.moved, ['t_b', 't_a']);
    assert.equal(w.read('hw.tasks'), before);
  });

  test('the neighbour it was before is gone: classic\'s rule puts it before the next one that is still there', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const m = await finish(a.store.moveItem('t_b', { after: ['t_d'] })); // t_a, t_c, t_d, t_b; from: before [t_c, t_d], after [t_a]
    otherTab(w, readJSON(w, 'hw.tasks').filter((t) => t.id !== 't_c'));
    await settle(400);
    const u = await finish(undoMoves(a.store, [m]));
    assert.equal(u.status, 'written');
    assert.deepEqual(readJSON(w, 'hw.tasks').map((t) => t.id), ['t_a', 't_b', 't_d']);
  });

  test('an item gone is missing; a result with id null is missing as null and nothing is written (noop)', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const m = await finish(a.store.moveItem('t_a', { after: ['t_c'] }));
    otherTab(w, readJSON(w, 'hw.tasks').filter((t) => t.id !== 't_a'));
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoMoves(a.store, [m, { status: 'written', id: null, from: { before: ['t_b'], after: [] } }]));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.missing, [null, 't_a']);
    assert.deepEqual(u.moved, []);
    assert.equal(storeWrites(w).length, n);
  });

  test('an inline item is skipped (the store\'s guard does not see a move)', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const u = await finish(undoMoves(a.store, [{ status: 'written', id: 't_inline001', from: { before: [], after: [] } }]));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.skipped, ['t_inline001']);
  });
});

describe('undoMoves of a top or bottom (v1.4.2, item 1)', () => {
  const L = () => [item('t_a'), item('t_x', { completed: true, completedAt: 5 }), item('t_b'), item('t_y', { completed: true, completedAt: 5 }), item('t_c')];
  for (const [name, id, place] of [['top', 't_c', { top: true }], ['bottom', 't_a', { bottom: true }]]) {
    test(`the Undo of a move to the ${name} restores the list byte for byte, nothing stamped`, async () => {
      const w = storeWorld({ initial: sealedLocal(L()) });
      const a = await openTab(w);
      const before = w.read('hw.tasks');
      const m = await finish(a.store.moveItem(id, place));
      assert.equal(m.status, 'written');
      assert.notEqual(w.read('hw.tasks'), before);
      const u = await finish(undoMoves(a.store, [m]));
      assert.deepEqual([u.status, u.moved], ['written', [id]]);
      assert.equal(w.read('hw.tasks'), before);
    });
  }

  // v1.4.2 fix loop 1 (FX12-1): the result records `edge`, `index` and `size`, and the Undo splices the item back to `index` while it still stands
  // at that edge in a list of that length; the neighbour rule (`from`) cannot name an id-less or `null` entry
  const MIXED = () => [item('t_a'), item('t_x'), { title: 'anon' }, item('t_b')];
  const NULLY = () => [item('t_a'), null, item('t_x'), { title: 'anon' }, null, item('t_b')];
  for (const [label, list, id] of [['[A, X, anon, B]', MIXED, 't_x'], ['[A, null, X, anon, null, B]', NULLY, 't_x'], ['[A, X, anon, B] at the end', MIXED, 't_b'], ['[A, X, anon, B] at the start', MIXED, 't_a']]) {
    for (const [name, place] of [['top', { top: true }], ['bottom', { bottom: true }]]) {
      test(`exact Undo of a move to the ${name} on ${label} for ${id}: byte for byte, one write`, async () => {
        const w = storeWorld({ initial: sealedLocal(list()) });
        const a = await openTab(w);
        const before = w.read('hw.tasks');
        const m = await finish(a.store.moveItem(id, place));
        if (m.status === 'noop') return; // already at that edge: nothing to undo
        assert.equal(m.status, 'written');
        assert.deepEqual([m.edge, m.index, m.size], [name, list().findIndex((e) => e !== null && e.id === id), list().length]);
        const n = storeWrites(w).length;
        const u = await finish(undoMoves(a.store, [m]));
        assert.deepEqual([u.status, u.moved], ['written', [id]]);
        assert.equal(w.read('hw.tasks'), before, 'byte for byte');
        assert.equal(storeWrites(w).length - n, 2, 'one write: the seal and the list');
      });
    }
  }

  test('another writer added an entry at index 0 after a move to the top: the item is not at the edge, the neighbour rule puts it back', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_x'), item('t_b')]) });
    const a = await openTab(w);
    const m = await finish(a.store.moveItem('t_x', { top: true })); // [X, A, B]
    otherTab(w, [item('t_n'), ...readJSON(w, 'hw.tasks')]); // [N, X, A, B]
    await settle(400);
    const u = await finish(undoMoves(a.store, [m]));
    assert.deepEqual([u.status, u.moved], ['written', ['t_x']]);
    assert.deepEqual(readJSON(w, 'hw.tasks').map((e) => e.id), ['t_n', 't_a', 't_x', 't_b']);
  });

  test('the list is longer after the move to the top although the item is still first: the neighbour rule, not the old index', async () => {
    const w = storeWorld({ initial: sealedLocal(MIXED()) });
    const a = await openTab(w);
    const m = await finish(a.store.moveItem('t_x', { top: true })); // [X, A, anon, B]
    otherTab(w, [...readJSON(w, 'hw.tasks'), item('t_n')]); // [X, A, anon, B, N]
    await settle(400);
    const u = await finish(undoMoves(a.store, [m]));
    assert.equal(u.status, 'written');
    assert.deepEqual(readJSON(w, 'hw.tasks').map((e) => e.id ?? 'anon'), ['t_a', 'anon', 't_x', 't_b', 't_n']); // the old rule's place, pinned
  });

  test('a twin of the moved id added since the move: skipped, nothing moved, nothing written (FX12-2)', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_x'), item('t_b')]) });
    const a = await openTab(w);
    const m = await finish(a.store.moveItem('t_x', { top: true })); // [X, A, B]
    otherTab(w, [item('t_x', { title: 'TWIN' }), ...readJSON(w, 'hw.tasks')]); // [TWIN, X, A, B]
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoMoves(a.store, [m]));
    assert.deepEqual([u.status, u.moved, u.skipped], ['noop', [], ['t_x']]);
    assert.equal(storeWrites(w).length, n);
  });

  test('a twin of a drag\'s moved id is skipped too (the neighbour rule path)', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_b'), item('t_c')]) });
    const a = await openTab(w);
    const m = await finish(a.store.moveItem('t_c', { before: ['t_a'] })); // [C, A, B]
    otherTab(w, [...readJSON(w, 'hw.tasks'), item('t_c', { title: 'TWIN' })]);
    await settle(400);
    const u = await finish(undoMoves(a.store, [m]));
    assert.deepEqual([u.status, u.moved, u.skipped], ['noop', [], ['t_c']]);
  });
});

describe('undoSwap (v1.4.2, item 3)', () => {
  const NULLISH = () => [item('t_a'), null, { title: 'plain' }, item('t_b'), item('t_c', { completed: true, completedAt: 5 }), item('t_d')];
  const order = (w) => readJSON(w, 'hw.tasks').map((e) => (e === null ? null : (e.id ?? 'idless')));

  const pairs = [];
  for (const x of ['t_a', 't_b', 't_c', 't_d']) for (const y of ['t_a', 't_b', 't_c', 't_d']) if (x !== y) pairs.push([x, y]);
  for (const [x, y] of pairs) {
    test(`no other writer: swap ${x} and ${y} then undo is the list byte for byte (id-less, null and completed entries between), nothing else written`, async () => {
      const w = storeWorld({ initial: sealedLocal(NULLISH()) });
      const a = await openTab(w);
      const before = w.read('hw.tasks');
      const r = await finish(a.store.swapItems(x, y));
      assert.equal(r.status, 'written');
      assert.notEqual(w.read('hw.tasks'), before);
      const n = storeWrites(w).length;
      const u = await finish(undoSwap(a.store, r));
      assert.deepEqual([u.status, u.moved, u.skipped, u.missing], ['written', [x, y], [], []]);
      assert.equal(w.read('hw.tasks'), before, 'byte for byte');
      assert.equal(storeWrites(w).length - n, 2, 'one write: the seal and the list');
      assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
    });
  }

  test('case 1: swap A and B, another tab moves C to the top: the Undo gives C, A, B (the current positions exchanged)', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_b'), item('t_c')]) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_a', 't_b'));
    assert.deepEqual(order(w), ['t_b', 't_a', 't_c']);
    const cur = readJSON(w, 'hw.tasks');
    otherTab(w, [cur[2], cur[0], cur[1]]);
    await settle(400);
    const u = await finish(undoSwap(a.store, r));
    assert.equal(u.status, 'written');
    assert.deepEqual(order(w), ['t_c', 't_a', 't_b']);
  });

  test('case 2: swap A and C over [A, null, C], another tab (classic) adds N at index 0: the Undo gives N, A, null, C', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), null, item('t_c')]) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_a', 't_c'));
    assert.deepEqual(order(w), ['t_c', null, 't_a']);
    otherTab(w, [item('t_n'), ...readJSON(w, 'hw.tasks')]);
    await settle(400);
    const u = await finish(undoSwap(a.store, r));
    assert.equal(u.status, 'written');
    assert.deepEqual(order(w), ['t_n', 't_a', null, 't_c']);
  });

  test('a classic-style add at index 0 on the 6-entry list: the Undo restores the list byte for byte apart from the added entry', async () => {
    const w = storeWorld({ initial: sealedLocal(NULLISH()) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_a', 't_d'));
    const added = item('t_new', { title: 'classic add' });
    otherTab(w, [added, ...readJSON(w, 'hw.tasks')]);
    await settle(400);
    const u = await finish(undoSwap(a.store, r));
    assert.equal(u.status, 'written');
    assert.equal(w.read('hw.tasks'), JSON.stringify([added, ...NULLISH()]));
  });

  test('another tab renames or completes one of them meanwhile: the exchange keeps the fresh objects and stamps nothing', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_b'), item('t_c')]) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_a', 't_c'));
    otherTab(w, readJSON(w, 'hw.tasks').map((e) => (e.id === 't_a' ? { ...e, title: 'Renamed', updatedAt: 77 } : e)));
    await settle(400);
    const u = await finish(undoSwap(a.store, r));
    assert.equal(u.status, 'written');
    assert.deepEqual(readJSON(w, 'hw.tasks'), [item('t_a', { title: 'Renamed', updatedAt: 77 }), item('t_b'), item('t_c')]);
  });

  test('the fallback: another writer moved one past the other: each goes back by its recorded place (undoMoves\' rule), a then b, pinned', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_b'), item('t_c'), item('t_d')]) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const r = await finish(a.store.swapItems('t_a', 't_c')); // [C, B, A, D]
    assert.deepEqual(r.at, [0, 2]);
    otherTab(w, (() => { const [c, b, aa, d] = readJSON(w, 'hw.tasks'); return [aa, c, b, d]; })()); // another tab: A before C
    await settle(400);
    const u = await finish(undoSwap(a.store, r));
    assert.deepEqual([u.status, u.moved], ['written', ['t_a', 't_c']]);
    // a before [B, C, D] (the first one present is B), then c before D: [A, C, B, D] -> [C, A, B, D] -> [A, B, C, D]
    assert.deepEqual(order(w), ['t_a', 't_b', 't_c', 't_d']);
    assert.equal(w.read('hw.tasks'), before);
    assert.notDeepEqual(order(w), ['t_c', 't_a', 't_b', 't_d'], 'not the exchange of the current positions');
  });

  test('the fallback when the swap\'s order is the other way (a was the later one): the same rule', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_b'), item('t_c'), item('t_d')]) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const r = await finish(a.store.swapItems('t_c', 't_a')); // at [2, 0]; [C, B, A, D]; after the swap c stands before a
    assert.deepEqual(r.at, [2, 0]);
    otherTab(w, (() => { const [c, b, aa, d] = readJSON(w, 'hw.tasks'); return [aa, c, b, d]; })());
    await settle(400);
    const u = await finish(undoSwap(a.store, r));
    assert.equal(u.status, 'written');
    assert.equal(w.read('hw.tasks'), before);
  });

  test('one deleted: it is missing and the other goes back to its place', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_b'), item('t_c'), item('t_d')]) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_a', 't_c')); // [C, B, A, D]
    otherTab(w, readJSON(w, 'hw.tasks').filter((e) => e.id !== 't_c'));
    await settle(400);
    const u = await finish(undoSwap(a.store, r));
    assert.deepEqual([u.status, u.moved, u.missing, u.skipped], ['written', ['t_a'], ['t_c'], []]);
    assert.deepEqual(order(w), ['t_a', 't_b', 't_d']);
  });

  test('both deleted: noop, nothing written, both missing', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_b'), item('t_c')]) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_a', 't_c'));
    otherTab(w, readJSON(w, 'hw.tasks').filter((e) => e.id === 't_b'));
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoSwap(a.store, r));
    assert.deepEqual([u.status, u.moved, u.missing], ['noop', [], ['t_a', 't_c']]);
    assert.equal(storeWrites(w).length, n);
  });

  test('an inline item is skipped and the other goes back by its place; both inline is a noop', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const ids = INL.map((e) => e.id);
    const one = { status: 'written', ids: [ids[0], ids[2]], at: [0, 2], from: [{ before: [ids[1], ids[2]], after: [] }, { before: [ids[0]], after: [] }] };
    const u = await finish(undoSwap(a.store, one));
    assert.deepEqual([u.status, u.skipped, u.moved], ['written', [ids[0]], [ids[2]]]);
    assert.deepEqual(readJSON(w, 'hw.tasks').map((e) => e.id), [ids[2], ids[0], ids[1]]);
    const both = { status: 'written', ids: [ids[0], ids[1]], at: [0, 1], from: [{ before: [ids[1]], after: [] }, { before: [], after: [ids[0]] }] };
    const n = storeWrites(w).length;
    const u2 = await finish(undoSwap(a.store, both));
    assert.deepEqual([u2.status, u2.skipped, u2.moved], ['noop', [ids[0], ids[1]], []]);
    assert.equal(storeWrites(w).length, n);
  });

  test('an inline item blocks the exchange even when the two stand in the swap\'s order: it is skipped, never moved, the other goes back by its place', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const ids = INL.map((e) => e.id);
    // a = the inline ids[1], b = the plain ids[2]; at [2, 1]: b stands after a, as the swap left them, so the exchange would move the inline item
    const r = { status: 'written', ids: [ids[1], ids[2]], at: [2, 1], from: [{ before: [], after: [ids[2]] }, { before: [ids[0]], after: [] }] };
    const u = await finish(undoSwap(a.store, r));
    assert.deepEqual([u.status, u.skipped, u.moved], ['written', [ids[1]], [ids[2]]]);
    assert.deepEqual(readJSON(w, 'hw.tasks').map((e) => e.id), [ids[2], ids[0], ids[1]]);
    assert.equal(JSON.stringify(readJSON(w, 'hw.tasks')[2]), JSON.stringify(INL[1]), 'the inline item is byte for byte');
  });

  test('FX12-3: b inline (a plain) while the two stand in the swap\'s order: b is skipped and byte for byte in place, a goes back by its place', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const ids = INL.map((e) => e.id);
    // a = the plain ids[2], b = the inline ids[1]; at [0, 1] (a < b): b stands before a, as the swap left them, so the exchange would move the inline item
    const r = { status: 'written', ids: [ids[2], ids[1]], at: [0, 1], from: [{ before: [ids[0]], after: [] }, { before: [ids[2]], after: [] }] };
    const u = await finish(undoSwap(a.store, r));
    assert.deepEqual([u.status, u.skipped, u.moved], ['written', [ids[1]], [ids[2]]]);
    assert.deepEqual(readJSON(w, 'hw.tasks').map((e) => e.id), [ids[2], ids[0], ids[1]]);
    assert.equal(JSON.stringify(readJSON(w, 'hw.tasks')[2]), JSON.stringify(INL[1]), 'the inline item is byte for byte');
  });

  test('FX12-2: a twin of b added since the swap, standing so that the exchange would pick it: the twin is skipped, never moved, and a goes back', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_x'), item('t_b'), item('t_c')]) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_a', 't_b')); // [B, X, A, C]
    otherTab(w, [item('t_b', { title: 'TWIN' }), ...readJSON(w, 'hw.tasks')]); // [TWIN, B, X, A, C]
    await settle(400);
    const before = w.read('hw.tasks');
    const u = await finish(undoSwap(a.store, r));
    assert.deepEqual(u.skipped, ['t_b']);
    assert.deepEqual(u.missing, []);
    const now = readJSON(w, 'hw.tasks');
    assert.equal(now[0].title, 'TWIN', 'the twin stays first');
    assert.deepEqual(now.map((e) => e.id).slice(0, 2), ['t_b', 't_b']);
    assert.deepEqual(u.moved, ['t_a']);
    assert.notEqual(w.read('hw.tasks'), before);
  });

  test('FX12-2: a twin of a, the swap\'s first id: a is skipped and b still goes back by its place', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_x'), item('t_b'), item('t_c')]) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_a', 't_b')); // [B, X, A, C]
    otherTab(w, [item('t_a', { title: 'TWIN' }), ...readJSON(w, 'hw.tasks')]); // [TWIN, B, X, A, C]
    await settle(400);
    const u = await finish(undoSwap(a.store, r));
    assert.deepEqual([u.skipped, u.moved], [['t_a'], ['t_b']]);
    const now = readJSON(w, 'hw.tasks');
    assert.equal(now[0].title, 'TWIN');
    assert.deepEqual(now.map((e) => e.id), ['t_a', 't_x', 't_a', 't_b', 't_c']);
    assert.deepEqual(now.map((e) => e.title === 'TWIN'), [true, false, false, false, false], 'both a entries stay where they were, b before c');
  });

  test('nothing stamped: every entry\'s JSON is unchanged by the swap and its Undo', async () => {
    const w = storeWorld({ initial: sealedLocal(NULLISH()) });
    const a = await openTab(w);
    const r = await finish(a.store.swapItems('t_b', 't_d'));
    await finish(undoSwap(a.store, r));
    assert.deepEqual(readJSON(w, 'hw.tasks'), JSON.parse(JSON.stringify(NULLISH())));
  });

  test('a result that is not a written swapItems result is a TypeError naming undoSwap, nothing written; a stand-in that refuses or fails reports nothing', async () => {
    const w = storeWorld({ initial: sealedLocal([item('t_a'), item('t_b')]) });
    const a = await openTab(w);
    const good = { status: 'written', ids: ['t_a', 't_b'], at: [0, 1], from: [{ before: [], after: [] }, { before: [], after: [] }] };
    const n = storeWrites(w).length;
    const bad = [
      undefined, null, 'x', {}, { ...good, status: 'noop' }, { ...good, ids: ['t_a'] }, { ...good, ids: ['t_a', 't_a'] }, { ...good, ids: ['t_a', ''] }, { ...good, ids: [1, 2] },
      { ...good, at: [0] }, { ...good, at: [0, 0] }, { ...good, at: [-1, 1] }, { ...good, at: [0.5, 1] }, { ...good, from: [{}] }, { ...good, from: [{}, 5] },
      { ...good, from: [{ before: 'x' }, {}] }, { status: 'written', id: 't_a', from: { before: [], after: [] } },
    ];
    for (const r of bad) await assert.rejects(undoSwap(a.store, r), (e) => e instanceof TypeError && /undoSwap/.test(e.message), JSON.stringify(r));
    await assert.rejects(undoSwap({}, good), /undoSwap: store must be a store/);
    assert.equal(storeWrites(w).length, n);
    for (const status of ['refused', 'failed']) {
      const standIn = { mutateTasks: async (apply) => { assert.notEqual(apply([item('t_a'), item('t_b')]), null); return { status, reason: 'x' }; } };
      const u = await undoSwap(standIn, good);
      assert.deepEqual([u.status, u.moved, u.skipped, u.missing], [status, [], [], []]);
    }
  });
});

describe('fix loop 1 (C4-3): the written defaults, an id the action gave, an unmoved item, a hostile throw, a refused write, a removed field', () => {
  test('a classic-shaped item with no iconId, completed or description: the undo writes null, false and \'\' (not removals)', async () => {
    const classicShaped = without(item('t_c', { title: 'c' }), 'iconId', 'completed', 'description');
    const w = storeWorld({ initial: sealedLocal(listOf(classicShaped)) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_c', { iconId: 'f_ic1', completed: true, description: 'new' }));
    assert.equal(r.status, 'written');
    assert.deepEqual([...r.before.absent].sort(), ['completed', 'description', 'iconId']);
    mock.timers.tick(1000);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.skipped, []);
    assert.deepEqual([...u.restored[0].fields].sort(), ['completed', 'completedAt', 'description', 'iconId']);
    const t = readJSON(w, 'hw.tasks')[0];
    assert.equal(Object.hasOwn(t, 'iconId') && t.iconId, null, 'iconId is null');
    assert.equal(Object.hasOwn(t, 'completed') && t.completed, false, 'completed is false');
    assert.equal(Object.hasOwn(t, 'description') && t.description, '', 'description is an empty string');
    assert.equal(t.updatedAt, NOW + 1000);
  });

  test('an id-less item the action gave an id keeps it: the undo restores the title and never tries the id', async () => {
    const idless = without(item('t_x', { title: 'plain' }), 'id');
    const w = storeWorld({ initial: sealedLocal(listOf(idless)) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem({ index: 0 }, { title: 'changed' }));
    assert.equal(r.status, 'written');
    assert.match(r.id, /^t_/);
    assert.equal(r.before.absent.includes('id'), true, 'the action gave the item its id');
    mock.timers.tick(1000);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.restored, [{ id: r.id, fields: ['title'] }]);
    assert.deepEqual(u.skipped, [], 'the id is not a field the undo skips either');
    const t = readJSON(w, 'hw.tasks')[0];
    assert.equal(t.id, r.id);
    assert.equal(t.title, 'plain');
  });

  test('a field the action removed comes back while it is still absent, and stays skipped when another tab set it again', async () => {
    const L = listOf(item('t_a', { color: '#111111' }), item('t_b', { color: '#222222' }));
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const r1 = await finish(a.store.updateItem('t_a', {}, { remove: ['color'] }));
    const r2 = await finish(a.store.updateItem('t_b', {}, { remove: ['color'] }));
    assert.equal(r1.status, 'written');
    assert.deepEqual(r1.after.absent, ['color']);
    const now = readJSON(w, 'hw.tasks');
    otherTab(w, [now[0], { ...now[1], color: '#abcdef' }]);
    await settle(400);
    mock.timers.tick(1000);
    const u = await finish(undoUpdates(a.store, [r1, r2]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.restored, [{ id: 't_a', fields: ['color'] }]);
    assert.deepEqual(u.skipped, [{ id: 't_b', fields: [{ name: 'color', reason: 'changed' }] }]);
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(stored[0].color, '#111111');
    assert.equal(stored[1].color, '#abcdef', 'the other tab\'s later color stays');
  });

  test('undoMoves: an item already at its place is not moved, nothing is written and the result is a noop', async () => {
    const L = listOf(item('t_a'), item('t_b'), item('t_c'), item('t_d'));
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const m = await finish(a.store.moveItem('t_a', { after: ['t_c'] }));
    assert.equal(m.status, 'written');
    otherTab(w, JSON.parse(L)); // another tab put the order back by itself
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoMoves(a.store, [m]));
    assert.equal(u.status, 'noop');
    assert.deepEqual([u.moved, u.skipped, u.missing], [[], [], []]);
    assert.equal(storeWrites(w).length, n, 'no write');
  });

  test('an error that is not a TypeError from patchItem is rethrown, not turned into a refusal', async () => {
    // a stored item can't hold a throwing getter, so the store is a stand-in that hands the undo one
    const hostile = { id: 't_h', title: 'a' };
    Object.defineProperty(hostile, 'color', { enumerable: true, get() { throw new RangeError('hostile item'); } });
    const standIn = { mutateTasks: async (apply) => { apply([hostile]); return { status: 'written' }; } };
    const result = { status: 'written', id: 't_h', before: { values: { title: 'old' }, absent: [] }, after: { values: { title: 'a' }, absent: [] } };
    await assert.rejects(undoUpdates(standIn, [result]), (err) => err instanceof RangeError && err.message === 'hostile item');
  });

  test('a refused or failed write reports nothing restored, skipped, moved or missing, though the apply ran', async () => {
    const list = () => [{ id: 't_a', title: 'a' }, { id: 't_b', title: 'b' }, { id: 't_c', title: 'c' }];
    const result = { status: 'written', id: 't_a', before: { values: { title: 'old' }, absent: [] }, after: { values: { title: 'a' }, absent: [] } };
    const move = { status: 'written', id: 't_c', from: { before: ['t_a'], after: [] } };
    for (const status of ['refused', 'failed']) {
      let ran = 0;
      const standIn = { mutateTasks: async (apply) => { ran += 1; assert.notEqual(apply(list()), null, 'the undo had something to write'); return { status, reason: 'x' }; } };
      const upd = await undoUpdates(standIn, [result, { ...result, id: 't_zz' }]);
      assert.equal(upd.status, status);
      assert.deepEqual([upd.restored, upd.skipped, upd.missing], [[], [], []]);
      const mov = await undoMoves(standIn, [move, { ...move, id: 't_zz' }]);
      assert.equal(mov.status, status);
      assert.deepEqual([mov.moved, mov.skipped, mov.missing], [[], [], []]);
      assert.equal(ran, 2);
    }
  });
});

describe('undoDuplicate (v1.3.6, item 2)', () => {
  const L = () => listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }), item('t_c', { title: 'c' }));

  test('an unchanged copy is removed, and hw.tasks is byte for byte the state before the duplicate', async () => {
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const d = await finish(a.store.duplicateItem('t_b'));
    assert.equal(d.status, 'written');
    assert.notEqual(w.read('hw.tasks'), before);
    const u = await finish(undoDuplicate(a.store, d));
    assert.equal(u.status, 'written');
    assert.deepEqual([u.removed, u.kept, u.missing], [[d.id], [], []]);
    assert.equal(w.read('hw.tasks'), before);
  });

  test('a copy another writer changed since is kept (kept, noop, nothing written); mutation: no compare-and-swap', async () => {
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    const d = await finish(a.store.duplicateItem('t_b'));
    const list = readJSON(w, 'hw.tasks');
    list.find((x) => x.id === d.id).title = 'renamed elsewhere';
    otherTab(w, list);
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoDuplicate(a.store, d));
    assert.equal(u.status, 'noop');
    assert.deepEqual([u.removed, u.kept, u.missing], [[], [d.id], []]);
    assert.equal(storeWrites(w).length, n, 'no write');
    assert.equal(readJSON(w, 'hw.tasks').find((x) => x.id === d.id).title, 'renamed elsewhere');
  });

  test('a copy that is gone is missing (noop); a copy another tab changed beside an unrelated edit still keeps the others', async () => {
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    const d = await finish(a.store.duplicateItem('t_b'));
    otherTab(w, readJSON(w, 'hw.tasks').filter((x) => x.id !== d.id));
    await settle(400);
    const u = await finish(undoDuplicate(a.store, d));
    assert.deepEqual([u.status, u.removed, u.kept, u.missing], ['noop', [], [], [d.id]]);
    assert.deepEqual(readJSON(w, 'hw.tasks').map((x) => x.id), ['t_a', 't_b', 't_c']);
  });

  test('an edit to another item does not stop the undo; it removes only the copy and stamps nothing', async () => {
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    const d = await finish(a.store.duplicateItem('t_b'));
    const list = readJSON(w, 'hw.tasks');
    list.find((x) => x.id === 't_c').title = 'c2';
    otherTab(w, list);
    await settle(400);
    const u = await finish(undoDuplicate(a.store, d));
    assert.equal(u.status, 'written');
    const after = readJSON(w, 'hw.tasks');
    assert.deepEqual(after.map((x) => x.id), ['t_a', 't_b', 't_c']);
    assert.equal(after[2].title, 'c2');
    assert.equal(after[2].updatedAt, item('t_c').updatedAt, 'nothing is stamped');
  });

  test('a refused or failed write reports nothing removed, kept or missing, though the apply ran', async () => {
    const result = { status: 'written', id: 't_cp', json: JSON.stringify({ id: 't_cp', title: 'x' }) };
    for (const status of ['refused', 'failed']) {
      const standIn = { mutateTasks: async (apply) => { assert.notEqual(apply([{ id: 't_cp', title: 'x' }]), null); return { status, reason: 'x' }; } };
      const u = await undoDuplicate(standIn, result);
      assert.equal(u.status, status);
      assert.deepEqual([u.removed, u.kept, u.missing], [[], [], []]);
    }
  });

  test('an item too deeply nested to print is kept, not thrown', async () => {
    const deep = {};
    let cur = deep;
    for (let i = 0; i < 10000; i++) { cur.n = {}; cur = cur.n; }
    const standIn = { mutateTasks: async (apply) => ({ status: 'noop', applied: apply([{ id: 't_cp', deep }]) }) };
    const u = await undoDuplicate(standIn, { status: 'written', id: 't_cp', json: '{"id":"t_cp"}' });
    assert.deepEqual([u.removed, u.kept, u.missing], [[], ['t_cp'], []]);
    assert.equal(u.applied, null);
  });

  test('the name of the write is undo-duplicate, and the arguments are checked: a TypeError naming the function, never a value', async () => {
    let name = null;
    const standIn = { mutateTasks: async (apply, opts) => { name = opts.name; return { status: 'noop' }; } };
    await undoDuplicate(standIn, { status: 'written', id: 't_x', json: '{}' });
    assert.equal(name, 'undo-duplicate');
    const good = { status: 'written', id: 't_x', json: '{}' };
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    for (const bad of [null, 'x', {}, { ...good, status: 'noop' }, { ...good, id: '' }, { ...good, id: 5 }, { ...good, json: 5 }, { status: 'written', id: 't_x' }]) {
      await assert.rejects(undoDuplicate(a.store, bad), (err) => err instanceof TypeError && /^undoDuplicate: /.test(err.message) && !err.message.includes('t_x'));
    }
    for (const badStore of [null, {}, { mutateTasks: 1 }]) {
      await assert.rejects(undoDuplicate(badStore, good), (err) => err instanceof TypeError && /undoDuplicate/.test(err.message));
    }
  });
});

describe('undoAdd (v1.3.7, item 4)', () => {
  const L = () => listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }));
  const ref = { id: 'f_new0000001', name: 'n.txt', type: 'text/plain' };

  test('an unchanged new item is removed and hw.tasks is byte for byte the state before the add; its file is queued by the store for 24 h', async () => {
    const w = storeWorld({ initial: sealedLocal(L()), files: [ref.id] });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const d = await finish(a.store.addItem({ title: 'fresh' }, { before: ['t_a'] }, { attachmentChanges: { add: [ref] } }));
    assert.equal(d.status, 'written');
    assert.notEqual(w.read('hw.tasks'), before);
    const u = await finish(undoAdd(a.store, d));
    assert.equal(u.status, 'written');
    assert.deepEqual([u.removed, u.kept, u.missing], [[d.id], [], []]);
    assert.equal(w.read('hw.tasks'), before);
    assert.deepEqual(w.queue().map((e) => e.id), [ref.id], 'the new item\'s file is freed by the store');
  });

  test('an item another writer changed since is kept (noop, nothing written); mutation: no compare-and-swap', async () => {
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    const d = await finish(a.store.addItem({ title: 'fresh' }));
    const list = readJSON(w, 'hw.tasks');
    list.find((x) => x.id === d.id).title = 'renamed elsewhere';
    otherTab(w, list);
    await settle(400);
    const n = storeWrites(w).length;
    const u = await finish(undoAdd(a.store, d));
    assert.equal(u.status, 'noop');
    assert.deepEqual([u.removed, u.kept, u.missing], [[], [d.id], []]);
    assert.equal(storeWrites(w).length, n, 'no write');
    assert.equal(readJSON(w, 'hw.tasks').find((x) => x.id === d.id).title, 'renamed elsewhere');
  });

  test('an item that is gone is missing; an edit to another item does not stop the undo and nothing is stamped', async () => {
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    const d = await finish(a.store.addItem({ title: 'fresh' }));
    otherTab(w, readJSON(w, 'hw.tasks').filter((x) => x.id !== d.id));
    await settle(400);
    const u = await finish(undoAdd(a.store, d));
    assert.deepEqual([u.status, u.removed, u.kept, u.missing], ['noop', [], [], [d.id]]);
    const d2 = await finish(a.store.addItem({ title: 'again' }));
    const list = readJSON(w, 'hw.tasks');
    list.find((x) => x.id === 't_b').title = 'b2';
    otherTab(w, list);
    await settle(400);
    const u2 = await finish(undoAdd(a.store, d2));
    assert.equal(u2.status, 'written');
    const after = readJSON(w, 'hw.tasks');
    assert.deepEqual(after.map((x) => x.id), ['t_a', 't_b']);
    assert.equal(after[1].updatedAt, item('t_b').updatedAt, 'nothing is stamped');
  });

  test('a Save as new result (from) is undone the same way', async () => {
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    const d = await finish(a.store.addItem({}, {}, { from: JSON.stringify(item('t_gone', { title: 'was deleted', future: 1 })) }));
    const u = await finish(undoAdd(a.store, d));
    assert.deepEqual([u.status, u.removed], ['written', [d.id]]);
    assert.deepEqual(readJSON(w, 'hw.tasks').map((x) => x.id), ['t_a', 't_b']);
  });

  test('the name of the write is undo-add; a refused or failed write reports nothing; the arguments are checked: a TypeError naming undoAdd, never a value', async () => {
    let name = null;
    const standIn = { mutateTasks: async (apply, opts) => { name = opts.name; return { status: 'noop' }; } };
    await undoAdd(standIn, { status: 'written', id: 't_x', json: '{}' });
    assert.equal(name, 'undo-add');
    for (const status of ['refused', 'failed']) {
      const refusing = { mutateTasks: async (apply) => { assert.notEqual(apply([{ id: 't_cp', title: 'x' }]), null); return { status, reason: 'x' }; } };
      const u = await undoAdd(refusing, { status: 'written', id: 't_cp', json: JSON.stringify({ id: 't_cp', title: 'x' }) });
      assert.deepEqual([u.status, u.removed, u.kept, u.missing], [status, [], [], []]);
    }
    const good = { status: 'written', id: 't_x', json: '{}' };
    const w = storeWorld({ initial: sealedLocal(L()) });
    const a = await openTab(w);
    for (const bad of [null, 'x', {}, { ...good, status: 'noop' }, { ...good, id: '' }, { ...good, id: 5 }, { ...good, json: 5 }, { status: 'written', id: 't_x' }]) {
      await assert.rejects(undoAdd(a.store, bad), (err) => err instanceof TypeError && /^undoAdd: /.test(err.message) && !err.message.includes('t_x'));
    }
    for (const badStore of [null, {}, { mutateTasks: 1 }]) {
      await assert.rejects(undoAdd(badStore, good), (err) => err instanceof TypeError && /^undoAdd: /.test(err.message));
    }
  });
});

describe('an Undo of a task\'s dueTime and reminders edit (v1.4.1, item 1)', () => {
  const PLAIN = item('t_p', { title: 'Plain', due: '2026-12-24', updatedAt: NOW - 8000 });
  const TIMED = item('t_t', { title: 'Timed', due: '2026-12-24', dueTime: '09:30', reminders: [60, 1440], updatedAt: NOW - 8000 });

  test('the edit stamps updatedAt, and its Undo removes the two keys it added (the item as before but for a fresh stamp)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(PLAIN)) });
    const a = await openTab(w);
    mock.timers.tick(5000);
    const r = await finish(a.store.updateItem('t_p', { dueTime: '09:30', reminders: [60] }));
    assert.equal(r.status, 'written');
    assert.equal(readJSON(w, 'hw.tasks')[0].updatedAt, NOW + 5000, 'a due time and a lead list are content changes');
    mock.timers.tick(2000);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    assert.deepEqual(u.restored, [{ id: 't_p', fields: ['dueTime', 'reminders'] }]);
    const back = readJSON(w, 'hw.tasks')[0];
    assert.equal(Object.hasOwn(back, 'dueTime'), false, 'an added key is removed, not set to ""');
    assert.equal(Object.hasOwn(back, 'reminders'), false);
    assert.deepEqual({ ...back, updatedAt: 0 }, { ...PLAIN, updatedAt: 0 });
    assert.equal(back.updatedAt, NOW + 7000, 'a fresh stamp: an undo is a content change');
  });

  test('the Undo of clearing them (dueTime "" and reminders []) puts the old values back', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(TIMED)) });
    const a = await openTab(w);
    mock.timers.tick(5000);
    const r = await finish(a.store.updateItem('t_t', { dueTime: '', reminders: [] }));
    assert.equal(r.status, 'written');
    const cleared = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual([cleared.dueTime, cleared.reminders, cleared.updatedAt], ['', [], NOW + 5000]);
    mock.timers.tick(2000);
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'written');
    const back = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual({ ...back, updatedAt: 0 }, { ...TIMED, updatedAt: 0 });
    assert.equal(back.updatedAt, NOW + 7000);
  });

  test('an Undo after another tab changed the reminders meanwhile skips that field as changed and writes nothing for it', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(PLAIN)) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_p', { reminders: [60] }));
    otherTab(w, [{ ...readJSON(w, 'hw.tasks')[0], reminders: [5] }]);
    await settle(400);
    const before = w.read('hw.tasks');
    const u = await finish(undoUpdates(a.store, [r]));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.skipped[0].fields.map((f) => [f.name, f.reason]), [['reminders', 'changed']]);
    assert.equal(w.read('hw.tasks'), before);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the Undo of a move to another day (rescheduleItem, v1.5.2 item 1)', () => {
  const EV = item('t_ev', {
    title: 'overnight', kind: 'event', due: '2026-12-24', dueTime: '22:00', endTime: '02:00', location: 'Room 4', reminders: [60], x_future: { a: [1] },
  });
  const LIST = listOf(EV, item('t_b', { due: '2026-12-21' }));
  const MOVE = { from: '2026-12-24', to: '2026-12-28' };

  async function moved(list = LIST, id = 't_ev', move = MOVE) {
    const w = storeWorld({ initial: sealedLocal(list) });
    const a = await openTab(w);
    const r = await finish(a.store.rescheduleItem(id, move));
    assert.equal(r.status, 'written');
    mock.timers.tick(5000);
    return { w, a, r };
  }

  for (const unique of [true, false]) {
    test(`the round trip leaves every other field byte for byte, with a fresh updatedAt (unique ${unique})`, async () => {
      const { w, a, r } = await moved();
      const u = await finish(undoUpdates(a.store, [r], { unique }));
      assert.equal(u.status, 'written');
      assert.deepEqual(u.restored, [{ id: 't_ev', fields: ['due'] }]);
      assert.equal(w.read('hw.tasks'), JSON.stringify([{ ...EV, updatedAt: NOW + 5000 }, JSON.parse(LIST)[1]]));
      assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
    });
  }

  test("an absent date comes back as ''", async () => {
    const bare = without(item('t_c'), 'due');
    const { w, a, r } = await moved(listOf(bare), 't_c', { from: '', to: '2026-12-28' });
    const u = await finish(undoUpdates(a.store, [r], { unique: true }));
    assert.equal(u.status, 'written');
    assert.equal(readJSON(w, 'hw.tasks')[0].due, '');
  });

  test('re-dated since: skipped, and nothing is written', async () => {
    const { w, a, r } = await moved();
    otherTab(w, [{ ...readJSON(w, 'hw.tasks')[0], due: '2026-12-30' }, JSON.parse(LIST)[1]]);
    await settle(400);
    const before = w.read('hw.tasks');
    const writes = storeWrites(w).length;
    const u = await finish(undoUpdates(a.store, [r], { unique: true }));
    assert.equal(u.status, 'noop');
    assert.deepEqual(u.skipped, [{ id: 't_ev', fields: [{ name: 'due', reason: 'changed' }] }]);
    assert.equal(storeWrites(w).length, writes);
    assert.equal(w.read('hw.tasks'), before);
  });

  test('retitled since: the date goes back and the new title stays', async () => {
    const { w, a, r } = await moved();
    otherTab(w, [{ ...readJSON(w, 'hw.tasks')[0], title: 'retitled' }, JSON.parse(LIST)[1]]);
    await settle(400);
    const u = await finish(undoUpdates(a.store, [r], { unique: true }));
    assert.equal(u.status, 'written');
    const stored = readJSON(w, 'hw.tasks')[0];
    assert.deepEqual([stored.title, stored.due], ['retitled', '2026-12-24']);
  });

  test('a twin added ahead: unique writes nothing; without the option today\'s result (the first entry is compared)', async () => {
    const run = async (opts) => {
      const { w, a, r } = await moved();
      const now = readJSON(w, 'hw.tasks');
      const twin = { ...now[0], title: 'twin' }; // holds the date the move wrote, so only the twin rule tells it apart
      otherTab(w, [twin, ...now]);
      await settle(400);
      const before = w.read('hw.tasks');
      const writes = storeWrites(w).length;
      const u = await finish(undoUpdates(a.store, [r], ...opts));
      return { w, u, before, writes };
    };
    const skipped = await run([{ unique: true }]);
    assert.equal(skipped.u.status, 'noop');
    assert.deepEqual(skipped.u.skipped, [{ id: 't_ev', fields: [{ name: 'due', reason: 'repeated' }] }]);
    assert.equal(storeWrites(skipped.w).length, skipped.writes);
    assert.equal(skipped.w.read('hw.tasks'), skipped.before);
    for (const opts of [[], [{}], [{ unique: false }]]) {
      const today = await run(opts);
      assert.equal(today.u.status, 'written', JSON.stringify(opts));
      assert.deepEqual(readJSON(today.w, 'hw.tasks').map((t) => t.due), ['2026-12-24', '2026-12-28', '2026-12-21']);
    }
  });

  test('the options are checked', async () => {
    const { a, r } = await moved();
    for (const bad of [null, 'x', [], 5]) await assert.rejects(undoUpdates(a.store, [r], bad), /undoUpdates: options must be an object/, JSON.stringify(bad));
    await assert.rejects(undoUpdates(a.store, [r], { unique: 1 }), /undoUpdates: options\.unique must be a boolean/);
  });
});
