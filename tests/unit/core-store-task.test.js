// tests/unit/core-store-task.test.js (v1.3.7, items 1 to 3; roadmap sections 4.2, 4.3, 4.4, 4.8): the store's `attachmentChanges` option of
// `updateItem` and `addItem`, `addItem`'s `from` option and `json` extra, and `itemJSON`, over v1.2.1's fakes with the real adapters
// (tests/helpers/store-world.js), `mock.timers` driving every timer.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): `kept` worked out from the list the
// caller saw when it called instead of the fresh item (the "another tab" cases); `completedAt` copied from `from`; `json` made of the item
// before the stamps.
// v1.4.1 (item 1's core rows, no code): a task's `dueTime` and `reminders` through `updateItem` and `saveTask`. Mutations (scratch copy): `dueTime`
// and `reminders` left out of the content-change stamp (the `updatedAt` rows); the dry run of `saveTask` skipped (the unsorted row); the item
// rebuilt through `itemView` on a write (the stored invalid `reminders` row).
// v1.4.4 (item 4): `needFiles` on `addItem` and `updateItem`. Mutations (scratch copy): `holdFiles` after the fresh read (the "another tab" rows);
// no `needsFiles` on the pipeline; no recompute when the protect wrote; a recompute on every call; the option not passed on by one operation.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';
import { saveTask } from '../../src/core/tasksave.js';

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
const readList = (w) => JSON.parse(w.read('hw.tasks'));
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const INL = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'v1-classic-legacy-inline.json'), 'utf8')).local['hw.tasks'];

/** Another writer (an old or foreign tab) replaces the list, with its seal, and every tab hears it. */
function otherTab(w, list) {
  const sealed = sealedLocal(JSON.stringify(list));
  w.origin.write('hw.tasksSeal', sealed['hw.tasksSeal']);
  w.origin.write('hw.tasks', sealed['hw.tasks']);
}

const ref = (n, extra = {}) => ({ id: `f_att000000${n}`, name: `a${n}.txt`, type: 'text/plain', ...extra });
const A1 = ref(1);
const A2 = ref(2);
const A3 = ref(3);
const NEW1 = { id: 'f_new0000001', name: 'new1.png', type: 'image/png' };
const NEW2 = { id: 'f_new0000002', name: 'new2.txt', type: 'text/plain' };
const idsOf = (it) => it.attachments.map((a) => a.id);

describe('updateItem: attachmentChanges, on the fresh item', () => {
  test('add and remove are applied to the item\'s own list: the removed one goes, the new ones come last, an updatedAt stamp is the edit\'s', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [A1, A2] }), item('t_b'))) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { add: [NEW1, NEW2], remove: [A1.id] } }));
    assert.equal(r.status, 'written');
    const it = readList(w)[0];
    assert.deepEqual(it.attachments, [A2, NEW1, NEW2]);
    assert.equal(it.updatedAt, NOW, 'an attachment change is a content change (4.3)');
    assert.deepEqual(r.before.values.attachments, [A1, A2]);
    assert.deepEqual(r.after.values.attachments, [A2, NEW1, NEW2]);
    assert.deepEqual(readList(w)[1], item('t_b'), 'the neighbour is untouched');
  });

  test('an entry another tab added while the dialog was open is kept (mutation: kept from the list the caller saw)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [A1] }))) });
    const a = await openTab(w);
    otherTab(w, [item('t_a', { attachments: [A1, A3] })]); // not settled: the store's memory still shows [A1]
    const r = await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { add: [NEW1], remove: [A1.id] } }));
    assert.equal(r.status, 'written');
    assert.deepEqual(readList(w)[0].attachments, [A3, NEW1], 'A3 survives, A1 is gone, NEW1 comes last');
  });

  test('an entry another tab removed is not brought back, and the file it released is not queued twice by this save', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [A1, A2] }))), files: [A1.id, A2.id] });
    const a = await openTab(w);
    otherTab(w, [item('t_a', { attachments: [A1] })]); // another tab removed A2
    const r = await finish(a.store.updateItem('t_a', { title: 'kept going' }, { attachmentChanges: { add: [], remove: [A1.id] } }));
    assert.equal(r.status, 'written');
    const it = readList(w)[0];
    assert.deepEqual(it.attachments, [], 'A2 stays removed');
    assert.equal(it.title, 'kept going');
    assert.deepEqual(w.queue().map((e) => e.id), [A1.id], 'only the file this save released');
  });

  test('an id in remove that is already gone changes nothing: noop, no write, no stamp', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [A1] }))) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const n = storeWrites(w).length;
    const r = await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { remove: ['f_gone0000001'], add: [] } }));
    assert.equal(r.status, 'noop');
    assert.equal(r.id, 't_a');
    assert.equal(w.read('hw.tasks'), before);
    assert.equal(storeWrites(w).length, n);
    const r2 = await finish(a.store.updateItem('t_a', {}, { attachmentChanges: {} }));
    assert.equal(r2.status, 'noop', 'an empty change is no change');
  });

  test('non-object entries stay in place and order', async () => {
    const entries = [null, A1, 5, A2, 'text'];
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: entries }))) });
    const a = await openTab(w);
    await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { add: [NEW1], remove: [A1.id] } }));
    assert.deepEqual(readList(w)[0].attachments, [null, 5, A2, 'text', NEW1]);
  });

  test('an empty object is dropped only when the attachments change, and left alone when they are untouched', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [{}, A1] }), item('t_b', { attachments: [{}, A1] }))) });
    const a = await openTab(w);
    await finish(a.store.updateItem('t_a', { title: 'untouched list' }, { attachmentChanges: { add: [], remove: ['f_gone0000001'] } }));
    assert.deepEqual(readList(w)[0].attachments, [{}, A1], 'nothing to remove or add: the attachments are not rebuilt');
    await finish(a.store.updateItem('t_b', {}, { attachmentChanges: { add: [], remove: [A1.id] } }));
    assert.deepEqual(readList(w)[1].attachments, [], 'the list changed: the empty object goes with it');
  });

  test('a rebuilt list writes each reference as exactly { id, name, type }', async () => {
    const odd = ref(2, { extra: 'kept?', size: 12 });
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [A1, odd] }))) });
    const a = await openTab(w);
    await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { add: [{ ...NEW1, extra: 1 }], remove: [A1.id] } }));
    assert.deepEqual(readList(w)[0].attachments, [A2, NEW1]);
  });

  test('a non-array attachments field is replaced only when add is non-empty', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: 'junk' }), item('t_b', { attachments: { x: 1 } }))) });
    const a = await openTab(w);
    const r1 = await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { add: [], remove: [A1.id] } }));
    assert.equal(r1.status, 'noop');
    assert.equal(readList(w)[0].attachments, 'junk');
    const r2 = await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { add: [NEW1], remove: [] } }));
    assert.equal(r2.status, 'written');
    assert.deepEqual(readList(w)[0].attachments, [NEW1]);
    await finish(a.store.updateItem('t_b', {}, { attachmentChanges: { add: [NEW2] } }));
    assert.deepEqual(readList(w)[1].attachments, [NEW2]);
  });

  test('the released file is queued by the store for 24 h; a file another item still references is not', async () => {
    const w = storeWorld({
      initial: sealedLocal(listOf(item('t_a', { attachments: [A1, A2] }), item('t_b', { attachments: [A2] }))),
      files: [A1.id, A2.id],
    });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { add: [NEW1], remove: [A1.id, A2.id] } }));
    assert.equal(r.status, 'written');
    assert.deepEqual(w.queue(), [{ id: A1.id, notBefore: NOW + DAY }], 'A2 is still on t_b');
    assert.ok(w.queue()[0].notBefore >= NOW + DAY);
  });

  test('a reference that is both removed and added (a put id that was already there) is not queued, the new entry stays', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [A1] }))), files: [A1.id] });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', {}, { attachmentChanges: { add: [A1], remove: [A1.id] } }));
    assert.equal(r.status, 'noop', 'the same list');
    assert.deepEqual(w.queue(), []);
  });

  test('the title and a field patch go with it in one write; an untouched color stays', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [A1], color: '#abc', future: { x: 1 } }))) });
    const a = await openTab(w);
    await finish(a.store.updateItem('t_a', { title: 'both' }, { attachmentChanges: { add: [NEW1] } }));
    const it = readList(w)[0];
    assert.equal(it.title, 'both');
    assert.deepEqual(it.attachments, [A1, NEW1]);
    assert.equal(it.color, '#abc');
    assert.deepEqual(it.future, { x: 1 });
    assert.equal(storeWrites(w).filter((e) => e.key === 'hw.tasks').length, 1);
  });

  test('an item that holds inline data is refused, whatever the changes say', async () => {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(INL)) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const target = INL.find((t) => (t.attachments ?? []).some((e) => e && e.dataURL && !e.id)) ?? INL[0];
    const r = await finish(a.store.updateItem({ index: INL.indexOf(target) }, {}, { attachmentChanges: { add: [NEW1] } }));
    assert.equal(r.status, 'refused');
    assert.equal(r.reason, 'inline');
    assert.equal(w.read('hw.tasks'), before);
  });
});

describe('attachmentChanges: the argument checks', () => {
  const bads = [
    ['a string', 'x'], ['null', null], ['an array', []], ['an unknown name', { added: [] }], ['add not an array', { add: NEW1 }],
    ['remove not an array', { remove: A1.id }], ['remove with a non-string', { remove: [A1.id, 5] }], ['an add entry that is a string', { add: ['f_x'] }],
    ['an add id that is not a file id', { add: [{ ...NEW1, id: 'F_x' }] }], ['an add id that is missing', { add: [{ name: 'a', type: 't' }] }],
    ['an add name that is not a string', { add: [{ ...NEW1, name: 5 }] }], ['an add type that is missing', { add: [{ id: NEW1.id, name: 'a' }] }],
    ['a repeated add id', { add: [NEW1, { ...NEW2, id: NEW1.id }] }],
  ];

  test('updateItem: each is a TypeError that names the function and never a value', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const n = storeWrites(w).length;
    for (const [label, bad] of bads) {
      await assert.rejects(a.store.updateItem('t_a', {}, { attachmentChanges: bad }), (err) => err instanceof TypeError && /^updateItem: /.test(err.message) && !/secret|f_new|f_att/.test(err.message), label);
    }
    assert.equal(storeWrites(w).length, n, 'nothing written');
  });

  test('addItem: each is a TypeError that names the function', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    for (const [label, bad] of bads) {
      await assert.rejects(a.store.addItem({}, {}, { attachmentChanges: bad }), (err) => err instanceof TypeError && /^addItem: /.test(err.message), label);
    }
    assert.equal(readList(w).length, 1);
  });

  test('patch.attachments or removeAttachmentIds beside attachmentChanges is a TypeError, and so is fields.attachments in addItem', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [A1] }))) });
    const a = await openTab(w);
    await assert.rejects(a.store.updateItem('t_a', { attachments: [A1] }, { attachmentChanges: { add: [] } }), (e) => e instanceof TypeError && /^updateItem: /.test(e.message));
    await assert.rejects(a.store.updateItem('t_a', {}, { removeAttachmentIds: [A1.id], attachmentChanges: { add: [] } }), (e) => e instanceof TypeError && /^updateItem: /.test(e.message));
    await assert.rejects(a.store.addItem({ attachments: [] }, {}, { attachmentChanges: { add: [] } }), (e) => e instanceof TypeError && /^addItem: /.test(e.message));
    // beside nothing, today's options still work
    const r = await finish(a.store.updateItem('t_a', { attachments: [] }, { removeAttachmentIds: [A1.id] }));
    assert.equal(r.status, 'written');
  });
});

describe('addItem: place.top', () => {
  const anon = (title) => ({ title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 1, completedAt: null });

  test('top puts the item at index 0 of the fresh list: before id-less items, a non-object entry and ids alike (mutation: top ignored)', async () => {
    for (const start of [[anon('one'), anon('two')], [anon('one'), item('t_a')], [null, anon('one')], ['x', item('t_a')], []]) {
      const w = storeWorld({ initial: sealedLocal(JSON.stringify(start)) });
      const a = await openTab(w);
      const r = await finish(a.store.addItem({ title: 'NEW' }, { top: true }));
      assert.equal(r.status, 'written');
      const list = readList(w);
      assert.equal(list[0].id, r.id);
      assert.equal(list[0].title, 'NEW');
      assert.deepEqual(list.slice(1), start, 'the rest is as it was, in order');
    }
  });

  test('top works with from (Save as new) and resolves against the list the lock reads, not the shown one', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(anon('one'), item('t_a'))) });
    const a = await openTab(w);
    otherTab(w, [item('t_z'), anon('one'), item('t_a')]);
    await settle(500);
    otherTab(w, [anon('p'), item('t_z'), anon('one'), item('t_a')]);
    const r = await finish(a.store.addItem({ title: 'COPY' }, { top: true }, { from: JSON.stringify(item('t_src', { title: 'Src' })) }));
    assert.equal(r.status, 'written');
    assert.deepEqual(readList(w).map((x) => x.title), ['COPY', 'p', 't_z', 'one', 't_a']);
  });

  test('a place that is not an object, top that is not a boolean or that is beside before or after is a TypeError naming addItem', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    for (const place of [null, { top: 1 }, { top: 'yes' }, { top: true, before: ['t_a'] }, { top: true, after: [] }]) {
      await assert.rejects(a.store.addItem({}, place), (err) => err instanceof TypeError && /^addItem: /.test(err.message), JSON.stringify(place));
    }
    assert.equal((await finish(a.store.addItem({ title: 'ok' }, { top: false }))).status, 'written', 'top false is the end, as no place');
    assert.equal(readList(w).at(-1).title, 'ok');
  });
});

describe('addItem: from', () => {
  const SRC = item('t_src', {
    title: 'Source', due: '2026-12-24', description: 'd', color: '#112233', iconId: 'f_icon0000001', attachments: [A1, A2], completed: false, createdAt: NOW - 90_000,
    updatedAt: NOW - 8_000, kind: 'event', dueTime: '10:00', reminders: [{ n: 1, unit: 'day' }], future: { deep: [1, { a: null }] },
  });

  test('every field of the source is kept, with a fresh id and the stamps of now; the result carries id and json', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), item('t_b'))) });
    const a = await openTab(w);
    const r = await finish(a.store.addItem({}, { before: ['t_a'] }, { from: JSON.stringify(SRC) }));
    assert.equal(r.status, 'written');
    assert.match(r.id, /^t_[a-z0-9]{12}$/);
    const list = readList(w);
    assert.deepEqual(list.map((x) => x.id), [r.id, 't_a', 't_b'], 'the place is the caller\'s');
    const copy = list[0];
    assert.deepEqual(copy, { ...SRC, id: r.id, createdAt: NOW, updatedAt: NOW, completedAt: null });
    assert.deepEqual(Object.keys(copy), Object.keys(SRC), 'the keys keep their order');
    assert.equal(r.json, JSON.stringify(copy), 'json is the item as written (mutation: made before the stamps)');
  });

  test('fields are applied over the source; a field not named keeps the source\'s value', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const r = await finish(a.store.addItem({ title: 'Renamed', due: '' }, {}, { from: JSON.stringify(SRC) }));
    const copy = readList(w).find((x) => x.id === r.id);
    assert.equal(copy.title, 'Renamed');
    assert.equal(copy.due, '');
    assert.equal(copy.description, 'd');
    assert.equal(copy.color, '#112233');
    assert.equal(copy.iconId, 'f_icon0000001');
  });

  test('a completed source gives a completed copy with completedAt now (mutation: copied from the source); an uncompleted one gets null', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const done = { ...SRC, completed: true, completedAt: NOW - 5_000 };
    const r1 = await finish(a.store.addItem({}, {}, { from: JSON.stringify(done) }));
    const c1 = readList(w).find((x) => x.id === r1.id);
    assert.deepEqual([c1.completed, c1.completedAt, c1.createdAt, c1.updatedAt], [true, NOW, NOW, NOW]);
    const r2 = await finish(a.store.addItem({}, {}, { from: JSON.stringify({ ...SRC, completedAt: NOW - 1 }) }));
    assert.equal(readList(w).find((x) => x.id === r2.id).completedAt, null);
    const r3 = await finish(a.store.addItem({ completed: true }, {}, { from: JSON.stringify(SRC) }));
    assert.equal(readList(w).find((x) => x.id === r3.id).completedAt, NOW, 'fields can complete it too');
  });

  test('the legacy inline keys are dropped, so a leftover icon beside a stored icon does not come back', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const leftover = { ...SRC, iconDataURL: 'data:image/png;base64,AAAA', iconName: 'i.png', iconType: 'image/png' };
    const r = await finish(a.store.addItem({}, {}, { from: JSON.stringify(leftover) }));
    const copy = readList(w).find((x) => x.id === r.id);
    for (const name of ['iconDataURL', 'iconName', 'iconType']) assert.equal(name in copy, false, name);
    assert.equal(copy.iconId, 'f_icon0000001');
    const r2 = await finish(a.store.addItem({ iconId: null }, {}, { from: JSON.stringify(leftover) }));
    const c2 = readList(w).find((x) => x.id === r2.id);
    assert.equal(c2.iconId, null);
    assert.equal('iconDataURL' in c2, false, 'an icon removal with a leftover saves too');
  });

  test('attachmentChanges apply to the source\'s own list, and fields.attachments beside them is refused', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const r = await finish(a.store.addItem({}, {}, { from: JSON.stringify(SRC), attachmentChanges: { add: [NEW1], remove: [A1.id] } }));
    assert.deepEqual(readList(w).find((x) => x.id === r.id).attachments, [A2, NEW1]);
    const r2 = await finish(a.store.addItem({}, {}, { from: JSON.stringify(SRC), attachmentChanges: { remove: ['f_gone0000001'] } }));
    assert.deepEqual(readList(w).find((x) => x.id === r2.id).attachments, [A1, A2], 'nothing to change: the source\'s list as it is');
  });

  test('without from: today\'s defaults, and the changes make its list; json is the item as written', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const r = await finish(a.store.addItem({ title: 'New' }, {}, { attachmentChanges: { add: [NEW1, NEW2] } }));
    const it = readList(w).at(-1);
    assert.equal(it.id, r.id);
    assert.deepEqual(it, { id: r.id, title: 'New', due: '', description: '', iconId: null, attachments: [NEW1, NEW2], completed: false, createdAt: NOW, updatedAt: NOW, completedAt: null });
    assert.equal(r.json, JSON.stringify(it));
    const r2 = await finish(a.store.addItem({ title: 'Plain' }));
    assert.equal(r2.json, JSON.stringify(readList(w).at(-1)));
    const r3 = await finish(a.store.addItem({ title: 'Null from' }, {}, { from: null }));
    assert.equal(readList(w).at(-1).id, r3.id, 'from: null is no from');
  });

  test('a bad or inline from is a TypeError naming addItem, with nothing written', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const n = storeWrites(w).length;
    const inline = { ...item('t_i'), attachments: [{ name: 'x.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' }] };
    const inlineIcon = { ...item('t_j'), iconDataURL: 'data:image/png;base64,AAAA' };
    for (const bad of ['', 'not json {', '5', 'null', '[]', '"str"', JSON.stringify(inline), JSON.stringify(inlineIcon), 5, {}, []]) {
      await assert.rejects(a.store.addItem({}, {}, { from: bad }), (err) => err instanceof TypeError && /^addItem: /.test(err.message) && !err.message.includes('t_i'), String(bad));
    }
    await assert.rejects(a.store.addItem({}, {}, { fromm: '{}' }), (err) => err instanceof TypeError && /^addItem: /.test(err.message));
    await assert.rejects(a.store.addItem({}, {}, null), (err) => err instanceof TypeError && /^addItem: /.test(err.message));
    assert.equal(storeWrites(w).length, n);
  });

  test('a source with a hostile key is parsed as data: __proto__ never reaches the new item', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const r = await finish(a.store.addItem({}, {}, { from: '{"id":"t_h","title":"h","__proto__":{"polluted":1},"x":1}' }));
    assert.equal(r.status, 'written');
    assert.equal(({}).polluted, undefined);
    assert.equal(readList(w).find((x) => x.id === r.id).x, 1);
  });
});

describe('itemJSON', () => {
  test('the JSON of the shown entry at an index when it is an object, else null', async () => {
    const list = [null, item('t_a', { title: 'one' }), 5, item('t_b')];
    const w = storeWorld({ initial: sealedLocal(JSON.stringify(list)) });
    const a = await openTab(w);
    assert.equal(a.store.itemJSON(1), JSON.stringify(list[1]));
    assert.equal(a.store.itemJSON(3), JSON.stringify(list[3]));
    assert.deepEqual([0, 2, 4, 400].map((i) => a.store.itemJSON(i)), [null, null, null, null]);
  });

  test('before the load it is null; it follows the shown list after a write; a bad index is a TypeError', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const t = w.tab('A');
    stores.push(t.store);
    assert.equal(t.store.itemJSON(0), null);
    await finish(t.store.load(), 400);
    await t.store.idle();
    const first = t.store.itemJSON(0);
    await finish(t.store.updateItem('t_a', { title: 'changed' }));
    assert.notEqual(t.store.itemJSON(0), first);
    assert.equal(t.store.itemJSON(0), JSON.stringify(readList(w)[0]));
    for (const bad of [-1, 1.5, '0', null, undefined, NaN]) {
      assert.throws(() => t.store.itemJSON(bad), (err) => err instanceof TypeError && /^itemJSON: /.test(err.message));
    }
  });

  test('it is a read: no write, no stamp, and an entry too deeply nested to print is null, not a throw', async () => {
    let deep = '1';
    for (let i = 0; i < 20_000; i++) deep = `{"d":${deep}}`;
    const raw = `[{"id":"t_deep","title":"deep","d":${deep}},${JSON.stringify(item('t_ok'))}]`;
    const w = storeWorld({ initial: { 'hw.tasks': raw } });
    const t = w.tab('A');
    stores.push(t.store);
    await finish(t.store.load(), 400);
    await settle(400);
    const n = storeWrites(w).length;
    const r = t.store.itemJSON(0);
    assert.ok(r === null || typeof r === 'string');
    assert.equal(t.store.itemJSON(1), JSON.stringify(item('t_ok')));
    assert.equal(storeWrites(w).length, n);
  });
});

describe('a task\'s dueTime and reminders (v1.4.1, item 1)', () => {
  const TASK = item('t_a', { title: 'Essay', due: '2026-12-24', createdAt: NOW - 90_000, updatedAt: NOW - 8_000 });
  const TIMED = item('t_t', { title: 'Timed', due: '2026-12-24', dueTime: '09:30', reminders: [60, 1440], updatedAt: NOW - 8_000, x_future: { a: [1] } });
  const edit = (target, rest = {}) => ({ mode: 'edit', target, fields: {}, ...rest });

  test('setting dueTime and reminders on a task that has neither writes both, stamps updatedAt, and reports the added keys as absent before', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(TASK, item('t_b'))) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { dueTime: '09:30', reminders: [60, 1440] }));
    assert.equal(r.status, 'written');
    const it = readList(w)[0];
    assert.deepEqual([it.dueTime, it.reminders, it.updatedAt], ['09:30', [60, 1440], NOW], 'a due time and a lead list are content changes (4.3)');
    assert.deepEqual(r.before.absent.sort(), ['dueTime', 'reminders']);
    assert.deepEqual(r.after.values.reminders, [60, 1440]);
    assert.deepEqual(readList(w)[1], item('t_b'), 'the neighbour is untouched');
  });

  test('clearing them (dueTime "" and reminders []) writes the empty values, stamps updatedAt, and keeps the keys', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(TIMED)) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_t', { dueTime: '', reminders: [] }));
    assert.equal(r.status, 'written');
    const it = readList(w)[0];
    assert.deepEqual([it.dueTime, it.reminders, it.updatedAt], ['', [], NOW]);
    assert.deepEqual(it.x_future, { a: [1] }, 'an unknown field stays');
    assert.deepEqual(r.before.values, { dueTime: '09:30', reminders: [60, 1440], updatedAt: NOW - 8_000 });
    assert.deepEqual(r.before.absent, []);
  });

  test('a stored invalid reminders list and a stored invalid dueTime survive an unrelated edit byte for byte', async () => {
    const odd = item('t_o', { title: 'Odd', due: '2026-12-24', dueTime: '9:30', reminders: [1440, 60, 60], updatedAt: NOW - 8_000 });
    const zero = item('t_z', { title: 'Zero', due: '2026-12-24', dueTime: '09:00', reminders: [0] });
    const w = storeWorld({ initial: sealedLocal(listOf(odd, zero)) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_o', { title: 'Renamed' }));
    assert.equal(r.status, 'written');
    assert.equal(w.read('hw.tasks'), JSON.stringify([{ ...odd, title: 'Renamed', updatedAt: NOW }, zero]), 'the whole stored text but the title and the stamp');
    const r2 = await finish(a.store.updateItem('t_z', { title: 'Zero 2' }));
    assert.equal(r2.status, 'written');
    assert.equal(w.read('hw.tasks'), JSON.stringify([{ ...odd, title: 'Renamed', updatedAt: NOW }, { ...zero, title: 'Zero 2', updatedAt: NOW }]));
  });

  test('FX11-8: the hostile x_future of v2-task-dates.json (markup, a markup-like key, bidi, method-named keys) is kept as data by an updateItem and a saveTask: byte for byte, never shown, never run', async () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'v2-task-dates.json'), 'utf8'));
    const seeded = fixture.local['hw.tasks'].find((t) => t.id === 't_td_today_1400');
    assert.match(JSON.stringify(seeded.x_future), /onerror=.*<\/script>.*<b>key<\/b>/s, 'the fixture is hostile');
    const w = storeWorld({ initial: sealedLocal(listOf(seeded, item('t_b'))) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_td_today_1400', { title: 'Renamed' }));
    assert.equal(r.status, 'written');
    assert.equal(w.read('hw.tasks'), JSON.stringify([{ ...seeded, title: 'Renamed', updatedAt: NOW }, item('t_b')]), 'the whole text but the title and the stamp');
    const r2 = await finish(saveTask(a.store, edit('t_td_today_1400', { fields: { dueTime: '15:00', reminders: [30] } })));
    assert.equal(r2.status, 'written');
    const stored = readList(w)[0];
    assert.equal(JSON.stringify(stored.x_future), JSON.stringify(seeded.x_future), 'the unknown field after a saveTask');
    assert.deepEqual([stored.dueTime, stored.reminders], ['15:00', [30]]);
    assert.equal(globalThis.__xfuture, undefined, 'nothing ran');
  });

  test('saveTask throws a TypeError for a reminders list that is not strictly ascending, or not whole non-negative numbers, and writes nothing (mutation: the dry run skipped)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(TIMED)) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    for (const bad of [[1440, 60], [60, 60], [-1], [1.5], ['60'], 'x', null]) {
      await assert.rejects(finish(saveTask(a.store, edit('t_t', { fields: { reminders: bad } }))), (e) => e instanceof TypeError && /^saveTask: /.test(e.message), JSON.stringify(bad));
    }
    assert.equal(w.read('hw.tasks'), before);
    const ok = await finish(saveTask(a.store, edit('t_t', { fields: { reminders: [0, 60, 1440] } })));
    assert.equal(ok.status, 'written');
    assert.deepEqual(readList(w)[0].reminders, [0, 60, 1440], 'a valid list, 0 included, is written');
  });

  test('saveTask sets and clears dueTime and reminders in one write and stamps updatedAt once', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(TASK)) });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit('t_a', { fields: { dueTime: '18:00', reminders: [60] } })));
    assert.equal(r.status, 'written');
    assert.deepEqual([readList(w)[0].dueTime, readList(w)[0].reminders, readList(w)[0].updatedAt], ['18:00', [60], NOW]);
    mock.timers.tick(1000);
    const r2 = await finish(saveTask(a.store, edit('t_a', { fields: { dueTime: '', reminders: [] } })));
    assert.equal(r2.status, 'written');
    assert.deepEqual([readList(w)[0].dueTime, readList(w)[0].reminders, readList(w)[0].updatedAt], ['', [], NOW + 1000]);
  });
});

describe('needFiles: a task takes a file that is already stored (v1.4.4, item 4)', () => {
  const ICON = 'f_icon0000001';
  const GONE = 'f_gone0000001';
  const protectedIds = (w) => JSON.parse(w.read('mp.protectedFiles') ?? '[]');
  const tasksAndSeal = (w) => [w.read('hw.tasks'), w.read('hw.tasksSeal')];
  const logged = (w, from) => w.origin.log.slice(from).filter((e) => e.tab !== null);
  const getsOf = (w, id) => w.fake.log.filter((e) => e.ops?.includes('get') && (e.keys ?? []).includes(id)).length;
  const backupListings = (w) => w.fake.log.filter((e) => e.ops?.includes('getAllKeys')).length;
  const onGet = (id, rule) => ({ op, key }) => (op === 'get' && key === id ? rule : undefined);
  /** The two operations, each giving the item that holds `ids`' first file as its icon. */
  const BOTH = [
    ['addItem', (store, needFiles) => store.addItem({ title: 'new', iconId: needFiles[0] }, {}, { needFiles })],
    ['updateItem', (store, needFiles) => store.updateItem('t_a', { iconId: needFiles[0] }, { needFiles })],
  ];
  const withIcon = (w) => readList(w).filter((t) => t.iconId === ICON).length;

  async function setup(initial = {}) {
    const w = storeWorld({ initial: { ...sealedLocal(listOf(item('t_a'), item('t_b'))), ...initial }, files: [ICON] });
    const a = await openTab(w);
    return { w, a };
  }

  for (const [name, call] of BOTH) {
    test(`${name}: a held file is written in one hold, protected before the list is written`, async () => {
      const { w, a } = await setup();
      const from = w.origin.log.length;
      const r = await finish(call(a.store, [ICON]));
      assert.equal(r.status, 'written');
      assert.equal(withIcon(w), 1);
      const writes = logged(w, from);
      const protect = writes.findIndex((e) => e.key === 'mp.protectedFiles' && e.value.includes(ICON));
      const list = writes.findIndex((e) => e.key === 'hw.tasks');
      assert.ok(protect >= 0 && protect < list, 'protect first');
      assert.equal(protectedIds(w).includes(ICON), false, 'the recompute in the same hold: the task in hw.tasks holds it now');
      assert.equal(writes.filter((e) => e.key === LOCK_GEN_KEY).length, 1, 'one hold');
      assert.equal(getsOf(w, ICON), 1, 'the record was looked at');
    });

    test(`${name}: a gone file is refused file-gone with its ids, with no list, seal or queue write and no id left protected`, async () => {
      const { w, a } = await setup();
      const before = tasksAndSeal(w);
      const r = await finish(call(a.store, [GONE]));
      assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'file-gone', [GONE]]);
      assert.deepEqual(tasksAndSeal(w), before);
      assert.deepEqual(w.queue(), []);
      assert.equal(protectedIds(w).includes(GONE), false, 'recomputed before the hold ended');
      const two = await finish(call(a.store, [ICON, GONE]));
      assert.deepEqual([two.status, two.ids], ['refused', [GONE]], 'one gone file of two refuses the whole write');
      assert.deepEqual(tasksAndSeal(w), before);
      assert.equal(protectedIds(w).includes(ICON), false);
    });

    test(`${name}: with file storage down it is refused / files and nothing is written; without the option it still saves`, async () => {
      const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))), files: [ICON] });
      w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
      const a = await openTab(w);
      const before = tasksAndSeal(w);
      const n = storeWrites(w).length;
      const r = await finish(call(a.store, [ICON]));
      assert.deepEqual([r.status, r.reason], ['refused', 'files']);
      assert.deepEqual(tasksAndSeal(w), before);
      assert.equal(storeWrites(w).length, n);
      const plain = await finish(a.store.updateItem('t_a', { title: 'x' }));
      assert.equal(plain.status, 'written');
    });

    for (const [how, rule, advance] of [['rejects', { kind: 'error', name: 'UnknownError' }, 0], ['times out', { kind: 'never' }, 120_000]]) {
      test(`${name}: a look that ${how} is failed / look: nothing written and no id left protected`, async () => {
        const { w, a } = await setup();
        const before = tasksAndSeal(w);
        w.fake.onRequest = onGet(ICON, rule);
        const r = await finish(call(a.store, [ICON]), advance);
        w.fake.onRequest = undefined;
        assert.deepEqual([r.status, r.stage], ['failed', 'look']);
        assert.equal(typeof r.cause, 'string');
        assert.deepEqual(tasksAndSeal(w), before);
        assert.equal(protectedIds(w).includes(ICON), false);
      });
    }

    test(`${name}: a failed protect is failed / protect with the write-failed notice, and looks at nothing`, async () => {
      const { w, a } = await setup();
      const before = tasksAndSeal(w);
      w.origin.failWrites(({ key }) => key === 'mp.protectedFiles');
      const r = await finish(call(a.store, [ICON]));
      w.origin.failWrites(null);
      assert.deepEqual([r.status, r.cause, r.stage], ['failed', 'full', 'protect']);
      assert.deepEqual(tasksAndSeal(w), before);
      assert.equal(getsOf(w, ICON), 0);
      assert.ok(a.store.state().notices.some((x) => x.id === 'write-failed'));
    });

    test(`${name}: a list write that fails after the hold leaves no id protected`, async () => {
      const { w, a } = await setup();
      const before = tasksAndSeal(w);
      w.origin.failWrites(({ key }) => key === 'hw.tasks');
      const r = await finish(call(a.store, [ICON]));
      w.origin.failWrites(null);
      assert.equal(r.status, 'failed');
      assert.deepEqual(tasksAndSeal(w), before);
      assert.equal(protectedIds(w).includes(ICON), false);
    });

    test(`${name}: what another tab wrote while the record was looked at is in the fresh read (mutation: the look after the read)`, async () => {
      const { w, a } = await setup();
      w.fake.onRequest = onGet(ICON, { kind: 'late', afterMs: 300 });
      const p = call(a.store, [ICON]);
      await settle(50);
      otherTab(w, [item('t_a'), item('t_b', { title: 'by the other tab' }), item('t_c')]);
      const r = await finish(p, 1000);
      w.fake.onRequest = undefined;
      assert.equal(r.status, 'written');
      const titles = readList(w).map((t) => t.title);
      assert.ok(titles.includes('by the other tab') && titles.includes('t_c'), titles.join());
      assert.equal(withIcon(w), 1);
    });

    test(`${name}: a tile's icon, already protected, stays protected and reads no backup; an id the hold added recomputes`, async () => {
      const { w, a } = await setup({ 'mp.tiles': JSON.stringify({ icons: [ICON] }) });
      await finish(a.store.maintain(), 1000);
      assert.ok(protectedIds(w).includes(ICON), 'the tile holds it');
      const listed = backupListings(w);
      const r = await finish(call(a.store, [ICON]));
      assert.equal(r.status, 'written');
      assert.equal(backupListings(w), listed, 'nothing was added, so nothing is recomputed');
      assert.ok(protectedIds(w).includes(ICON));

      const other = await setup();
      const n = backupListings(other.w);
      assert.equal((await finish(call(other.a.store, [ICON]))).status, 'written');
      assert.ok(backupListings(other.w) > n, 'the control: an added id recomputes');
    });
  }

  test('updateItem: a target that is not there is missing, and the id the hold added does not stay protected', async () => {
    const { w, a } = await setup();
    const r = await finish(a.store.updateItem('t_nobody', { iconId: ICON }, { needFiles: [ICON] }));
    assert.equal(r.status, 'missing');
    assert.equal(protectedIds(w).includes(ICON), false);
  });

  test('needFiles that is not an array of distinct file ids is a TypeError naming the function, never a value, and writes nothing', async () => {
    const { w, a } = await setup();
    const n = storeWrites(w).length;
    const bad = [null, ICON, [], [ICON, ICON], ['b_secret1'], ['secret'], [5], new Array(1), { length: 1, 0: ICON }];
    for (const needFiles of bad) {
      for (const [name, call] of [
        ['addItem', () => a.store.addItem({ title: 'x' }, {}, { needFiles })],
        ['updateItem', () => a.store.updateItem('t_a', { title: 'x' }, { needFiles })],
      ]) {
        await assert.rejects(finish(call()), (e) => e instanceof TypeError && e.message.startsWith(`${name}: needFiles`) && !/secret|f_icon/.test(e.message), `${name} ${JSON.stringify(needFiles)}`);
      }
    }
    assert.equal(storeWrites(w).length, n);
    assert.equal(a.store.pending().save, 0);
  });
});
