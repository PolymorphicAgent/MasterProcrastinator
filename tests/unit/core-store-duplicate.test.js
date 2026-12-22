// tests/unit/core-store-duplicate.test.js (v1.3.6, item 1; roadmap section 4.3, B13): the store's `duplicateItem(target)` over v1.2.1's fakes
// with the real adapters (tests/helpers/store-world.js), `mock.timers` driving every timer.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the copy inserted at the end of the
// list; `completed` copied from the original; `createdAt` copied from the original; the `remove` option of the patch dropped.
// v1.4.1 (item 1's core rows): a task's `dueTime` and `reminders` are copied; a mutation that drops `reminders` or `dueTime` from the copy fails it.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicLoad, finish, item, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';

const NOW = 1_800_000_000_000;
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
  return t;
}

const listOf = (...items) => JSON.stringify(items);
const readList = (w) => JSON.parse(w.read('hw.tasks'));
const ids = (w) => readList(w).map((x) => x.id);
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const without = (o, ...names) => Object.fromEntries(Object.entries(o).filter(([k]) => !names.includes(k)));
const INL = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', 'v1-classic-legacy-inline.json'), 'utf8')).local['hw.tasks'];
const FILE_ICON = 'f_icon0000001';

describe('duplicateItem: the copy', () => {
  test('a title gets " (copy)"; the copy is never completed, has a fresh t_ id, createdAt = updatedAt = now and completedAt null; the result carries id, json and source', async () => {
    const original = item('t_a', { title: 'Essay', completed: true, completedAt: NOW - 5000, createdAt: NOW - 90000, updatedAt: NOW - 8000, color: '#112233', due: '2026-12-24' });
    const w = storeWorld({ initial: sealedLocal(listOf(original, item('t_b'))) });
    const a = await openTab(w);
    const r = await finish(a.store.duplicateItem('t_a'));
    assert.equal(r.status, 'written');
    assert.match(r.id, /^t_[a-z0-9]{12}$/);
    assert.equal(r.source, 't_a');
    const stored = readList(w);
    const copy = stored[1];
    assert.equal(copy.id, r.id);
    assert.deepEqual(copy, { ...original, id: r.id, title: 'Essay (copy)', completed: false, completedAt: null, createdAt: NOW, updatedAt: NOW });
    assert.equal(r.json, JSON.stringify(copy), 'json is the copy as written');
    assert.deepEqual(stored[0], original, 'the original is untouched');
  });

  test('an empty title is " (copy)" after the empty string; a title that is not a string is "(copy)"', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_e', { title: '' }), { id: 't_n', title: 7 })) });
    const a = await openTab(w);
    const r1 = await finish(a.store.duplicateItem('t_e'));
    const r2 = await finish(a.store.duplicateItem('t_n'));
    const byId = Object.fromEntries(readList(w).map((x) => [x.id, x]));
    assert.equal(byId[r1.id].title, ' (copy)');
    assert.equal(byId[r2.id].title, '(copy)');
  });

  test('every other field is copied byte for byte: reminders, kind, unknown fields and the attachment entries, so the copy shares the original\'s files', async () => {
    const original = item('t_a', {
      title: 'x', kind: 'event', dueTime: '10:00', reminders: [{ n: 1, unit: 'day' }], future: { deep: [1, { a: null }] }, iconId: FILE_ICON,
      attachments: [{ id: 'f_att0000001', name: 'a.txt', type: 'text/plain' }, { id: 'f_att0000002', name: 'b.png', type: 'image/png', extra: 1 }],
    });
    const w = storeWorld({ initial: sealedLocal(listOf(original)), files: [FILE_ICON, 'f_att0000001', 'f_att0000002'] });
    const a = await openTab(w);
    const r = await finish(a.store.duplicateItem('t_a'));
    assert.equal(r.status, 'written');
    const copy = readList(w)[1];
    for (const name of ['kind', 'dueTime', 'reminders', 'future', 'iconId', 'attachments', 'due', 'description', 'color']) {
      assert.equal(JSON.stringify(copy[name]), JSON.stringify(original[name]), name);
    }
    assert.deepEqual(Object.keys(copy), Object.keys(original), 'the keys keep their order');
  });
});

describe('duplicateItem: a task\'s dueTime and reminders (v1.4.1, item 1)', () => {
  test('a task\'s dueTime and reminders are copied as stored, a stored invalid list and time too, byte for byte', async () => {
    const timed = item('t_a', { title: 'Timed', due: '2026-12-24', dueTime: '09:30', reminders: [60, 1440], x_future: { a: 1 } });
    const odd = item('t_o', { title: 'Odd', due: '2026-12-24', dueTime: '9:30', reminders: [1440, 60, 60] });
    const zero = item('t_z', { title: 'Zero', due: '2026-12-24', dueTime: '09:00', reminders: [0] });
    const w = storeWorld({ initial: sealedLocal(listOf(timed, odd, zero)) });
    const a = await openTab(w);
    for (const [id, original] of [['t_a', timed], ['t_o', odd], ['t_z', zero]]) {
      const r = await finish(a.store.duplicateItem(id));
      assert.equal(r.status, 'written', id);
      const copy = readList(w).find((x) => x.id === r.id);
      assert.equal(JSON.stringify(copy.dueTime), JSON.stringify(original.dueTime), `${id}: dueTime`);
      assert.equal(JSON.stringify(copy.reminders), JSON.stringify(original.reminders), `${id}: reminders`);
      assert.deepEqual(Object.keys(copy), Object.keys(original), `${id}: the keys keep their order`);
    }
  });
});

describe('duplicateItem: the place', () => {
  test('the copy lands right after the original, which keeps its index (mutation: the copy at the end)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), item('t_b'), item('t_c'))) });
    const a = await openTab(w);
    const r = await finish(a.store.duplicateItem('t_b'));
    assert.deepEqual(ids(w), ['t_a', 't_b', r.id, 't_c']);
    const r2 = await finish(a.store.duplicateItem('t_c'));
    assert.deepEqual(ids(w), ['t_a', 't_b', r.id, 't_c', r2.id]);
  });

  test('non-object entries around the item are kept in place', async () => {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify([null, item('t_a'), 5, item('t_b')])) });
    const a = await openTab(w);
    const r = await finish(a.store.duplicateItem('t_a'));
    const list = readList(w);
    assert.equal(list.length, 5);
    assert.deepEqual([list[0], list[2], list[3]].map((x) => (x === null || typeof x === 'number' ? x : x.id)), [null, r.id, 5]);
    assert.equal(list[1].id, 't_a');
    assert.equal(list[4].id, 't_b');
  });

  test('{ index } of an item with no id: the copy gets a t_ id, source is null, and it lands right after', async () => {
    const noId = without(item('x', { title: 'anon' }), 'id');
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), noId, item('t_b'))) });
    const a = await openTab(w);
    const r = await finish(a.store.duplicateItem({ index: 1 }));
    assert.equal(r.status, 'written');
    assert.equal(r.source, null);
    const list = readList(w);
    assert.equal(list.length, 4);
    assert.equal(list[1].title, 'anon');
    assert.equal('id' in list[1], false, 'the original keeps having no id');
    assert.equal(list[2].id, r.id);
    assert.equal(list[2].title, 'anon (copy)');
  });

  test('{ index } of an item with an id resolves to it; a gone item, an unknown id and a non-object index are missing; a bad target is a TypeError', async () => {
    const w = storeWorld({ initial: sealedLocal(JSON.stringify([null, item('t_a')])) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    for (const target of [{ index: 0 }, { index: 40 }, 't_zz']) {
      const r = await finish(a.store.duplicateItem(target));
      assert.equal(r.status, 'missing', JSON.stringify(target));
    }
    assert.equal(w.read('hw.tasks'), before, 'nothing written');
    const ok = await finish(a.store.duplicateItem({ index: 1 }));
    assert.equal(ok.source, 't_a');
    for (const bad of ['', 5, null, { index: -1 }, { index: 1.5 }, { index: 0, x: 1 }, {}]) {
      await assert.rejects(a.store.duplicateItem(bad), (err) => err instanceof TypeError && /duplicateItem/.test(err.message));
    }
  });
});

describe('duplicateItem: the stored result', () => {
  test('the seal is written first, matches the list, and classic\'s own load accepts it with no write and no question', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), item('t_b'))) });
    const a = await openTab(w);
    const r = await finish(a.store.duplicateItem('t_a'));
    assert.equal(r.status, 'written');
    assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
    assert.deepEqual(storeWrites(w).slice(-2).map((e) => e.key), ['hw.tasksSeal', 'hw.tasks'], 'the seal is written first');
    const s = await classicLoad(w);
    assert.deepEqual(s.log.filter((e) => !e.failed && (e.key === 'hw.tasks' || e.key === 'hw.tasksSealBroken')), []);
    assert.equal(s.questions.length, 0);
  });

  test('an item with a file iconId and a leftover iconDataURL, iconName and iconType: the copy has none of the three, the original keeps them (mutation: remove dropped)', async () => {
    const original = item('t_a', { title: 'x', iconId: FILE_ICON, iconDataURL: 'data:image/png;base64,AAAA', iconName: 'i.png', iconType: 'image/png' });
    const w = storeWorld({ initial: sealedLocal(listOf(original)), files: [FILE_ICON] });
    const a = await openTab(w);
    const r = await finish(a.store.duplicateItem('t_a'));
    assert.equal(r.status, 'written', 'a leftover beside a stored icon does not hold inline data');
    const [orig, copy] = readList(w);
    assert.deepEqual(orig, original, 'the original keeps its three keys byte for byte');
    for (const name of ['iconDataURL', 'iconName', 'iconType']) assert.equal(name in copy, false, name);
    assert.equal(copy.iconId, FILE_ICON);
    assert.equal(r.json, JSON.stringify(copy));
  });

  test('an item that holds inline data is refused (inline, with its ids) and nothing is written', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const writes = storeWrites(w).length;
    const r = await finish(a.store.duplicateItem('t_inline001'));
    assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'inline', ['t_inline001']]);
    assert.equal(w.read('hw.tasks'), before);
    assert.equal(storeWrites(w).length, writes);
  });

  test('an item too deeply nested to print: failed stringify (not a throw), nothing written, the lock free', async () => {
    const DEPTH = 10000;
    const deep = '['.repeat(DEPTH) + ']'.repeat(DEPTH);
    const raw = `[{"id":"t_deep","title":"d","deep":${deep}},{"id":"t_ok","title":"ok"}]`;
    const w = storeWorld({ initial: sealedLocal(raw) });
    const a = await openTab(w);
    const writes = storeWrites(w).length;
    const r = await finish(a.store.duplicateItem('t_deep'));
    assert.deepEqual([r.status, r.cause], ['failed', 'stringify']);
    assert.equal(storeWrites(w).length, writes);
    const dropped = await finish(a.store.mutateTasks((l) => l.slice(1)));
    assert.equal(dropped.status, 'written', 'the lock was released (a write that drops the poisoned item goes through)');
    assert.deepEqual(ids(w), ['t_ok']);
  });

  test('a repeated id: the first item with that id is the one copied (classic\'s find)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_r', { title: 'one' }), item('t_x'), item('t_r', { title: 'two' }))) });
    const a = await openTab(w);
    const r = await finish(a.store.duplicateItem('t_r'));
    assert.deepEqual(readList(w).map((x) => x.title), ['one', 'one (copy)', 't_x', 'two']);
    assert.equal(readList(w)[1].id, r.id);
  });
});

describe('duplicateItem: mutations the tests above catch (documented)', () => {
  test('a completed original does not make a completed copy, and createdAt is the clock\'s, not the original\'s', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { completed: true, completedAt: NOW - 1, createdAt: 5, updatedAt: 6 }))) });
    const a = await openTab(w);
    await finish(a.store.duplicateItem('t_a'));
    const copy = readList(w)[1];
    assert.deepEqual([copy.completed, copy.completedAt, copy.createdAt, copy.updatedAt], [false, null, NOW, NOW]);
  });
});
