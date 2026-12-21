// tests/unit/core-inline-move.test.js (v1.2.4, part 4, brief items 18, 5, 6): the move of inline data in src/core/inline.js (`moveInlineFiles`,
// `putPlan`, `cleanUp`) over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), `mock.timers` driving every timer. The stores
// are loaded with no hooks (this part never imports migrate.js).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the puts made inside the lock (test 13's
// edit doesn't save at once); the clean-up of the item's earlier records left out (test 10's record set); the move not ending on a timeout
// (test 13's put count); the summary resolved before the clean-ups settled (the `idle`/`cleanups` case); a rejection of `moveInlineItem` treated
// as a failure (the job's ids deleted: the rejection case); `'stale'` mapped to `'unavailable'` (the `'stale'` stub case); the closed check between
// items only (the close-between-files case).
// Fix loop 1 (M4-2, C4-4): `putPlan` storing another entry's bytes under an id (the bytes cases), a `missing` result of `moveInlineItem` not counted
// as lost (the removed-target case).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY, PREVIEW_DB, createLocalAdapter } from '../../src/core/adapters.js';
import { cleanUp, moveInlineFiles, putPlan } from '../../src/core/inline.js';
import { holdsInlineData, parseJSON } from '../../src/core/schema.js';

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

function tabOf(w, label, opts) {
  const t = w.tab(label, opts);
  stores.push(t.store);
  return t;
}

/** A loaded store with no hooks (a fixture with inline data stays inline until the move). */
async function openTab(w, label = 'A', opts) {
  const t = tabOf(w, label, opts);
  await finish(t.store.load(), 400);
  await t.store.idle();
  return t;
}

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', name), 'utf8'));
const LEG = fixture('v1-inline-legacy.json').local['hw.tasks'];
const LEG_RAW = JSON.stringify(LEG);
const NEAR = fixture('v1-inline-near-quota.json');
const readJSON = (w, key) => JSON.parse(w.read(key));
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const fKeys = (w) => w.records().map(([k]) => k).filter((k) => k.startsWith('f_')).sort();
const putsOf = (w, prefix = 'f_') => w.fake.log.filter((e) => e.ops?.includes('put') && (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith(prefix)));
const deletesOf = (w, prefix = 'f_') => w.fake.log.filter((e) => e.ops?.includes('delete') && (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith(prefix)));

/** A deterministic file id source: f_mv1, f_mv2, ... */
function counter(prefix = 'f_mv') {
  let n = 0;
  return () => `${prefix}${++n}`;
}

/** The file ids a stored list references (icons and attachment references). */
function referenced(list) {
  const out = [];
  for (const it of list) {
    if (typeof it.iconId === 'string') out.push(it.iconId);
    for (const a of it.attachments ?? []) if (a.id) out.push(a.id);
  }
  return out.sort();
}

const quotaOn = (name) => ({ op, value }) => (op === 'put' && value?.name === name ? { kind: 'error', name: 'QuotaExceededError' } : undefined);

/** A written-out inline item: a text attachment of `n` and an icon-less body. */
const inlineItem = (id, n, extra = {}) => item(id, {
  attachments: [{ name: `${id}.txt`, type: 'text/plain', dataURL: `data:text/plain;base64,${Buffer.from(`body ${n}`).toString('base64')}` }],
  ...extra,
});

describe('§7 test 10: a put that fails leaves its item byte for byte and no record behind', () => {
  test('a quota fault on the third file of t_leg_1: its two earlier records are cleaned up, the others move', async () => {
    const w = storeWorld({ initial: sealedLocal(LEG) });
    const a = await openTab(w);
    w.fake.onRequest = quotaOn('blue.png');
    const gen = w.read(LOCK_GEN_KEY);
    const summary = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    w.fake.onRequest = undefined;
    await a.store.idle();
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(JSON.stringify(stored[0]), JSON.stringify(LEG[0]), 'the failed item keeps its inline data byte for byte');
    for (const it of stored.slice(1)) assert.equal(holdsInlineData(it), false, `${it.id} holds references only`);
    assert.deepEqual(summary.moved, ['t_leg_2', 't_leg_3', 't_leg_4']);
    assert.deepEqual(summary.failed, [{ id: 't_leg_1', cause: 'full' }]);
    assert.deepEqual(summary.lost, []);
    assert.equal(summary.status, 'done');
    assert.deepEqual(a.store.state().inline.causes, ['full']);
    assert.equal(a.store.state().inline.count, 1);
    assert.deepEqual(fKeys(w), referenced(stored), 'the f_ records are exactly the moved items\' references');
    assert.equal(summary.cleanups.started, 3, 'red.png, notes.txt and the failed id are cleaned up');
    assert.equal(summary.cleanups.failed, 0);
    assert.notEqual(w.read(LOCK_GEN_KEY), gen, 'a hold that wrote moved the counter');
  });

  test('the moved items hold the names and types of the plan: t_leg_3\'s unnamed file is \'file\', the stored type or the decoded one', async () => {
    const w = storeWorld({ initial: sealedLocal(LEG) });
    const a = await openTab(w);
    await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    await a.store.idle();
    const t3 = readJSON(w, 'hw.tasks')[2];
    assert.equal(t3.attachments[0].name, 'file');
    assert.match(t3.attachments[0].id, /^f_mv\d+$/);
    const rec = w.record(t3.attachments[0].id);
    assert.equal(rec.name, 'file');
    assert.equal(rec.blob.size > 0, true);
  });
});

describe('every moved reference points at the record that holds the bytes of the entry it replaced (M4-2)', () => {
  /** The bytes a seeded data URL carries: its base64 payload decoded here, not by the code under test. */
  const payloadOf = (dataURL) => Buffer.from(dataURL.slice(dataURL.indexOf(',') + 1), 'base64');
  const bytesOf = async (rec) => Buffer.from(await rec.blob.arrayBuffer());

  test('v1-inline-legacy: each icon and attachment record holds the payload of the seeded entry at the same place, with its name and type', async () => {
    const w = storeWorld({ initial: sealedLocal(LEG) });
    const a = await openTab(w);
    const summary = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    await a.store.idle();
    assert.deepEqual(summary.moved, ['t_leg_1', 't_leg_2', 't_leg_3', 't_leg_4']);
    const stored = readJSON(w, 'hw.tasks');
    let checked = 0;
    const distinct = new Set();
    for (let i = 0; i < LEG.length; i++) {
      const seeded = LEG[i];
      const now = stored[i];
      if (typeof seeded.iconDataURL === 'string') {
        const rec = w.record(now.iconId);
        assert.notEqual(rec, undefined, `${seeded.id}: the icon's record exists`);
        const want = payloadOf(seeded.iconDataURL);
        assert.deepEqual(await bytesOf(rec), want, `${seeded.id}: the icon's record holds the seeded icon's bytes`);
        distinct.add(want.toString('base64'));
        checked++;
      }
      const seededAtts = seeded.attachments ?? [];
      assert.equal(now.attachments.length, seededAtts.length, `${seeded.id}: every attachment entry is still there`);
      for (let j = 0; j < seededAtts.length; j++) {
        const ref = now.attachments[j];
        const rec = w.record(ref.id);
        assert.notEqual(rec, undefined, `${seeded.id}[${j}]: the record exists`);
        const want = payloadOf(seededAtts[j].dataURL);
        assert.deepEqual(await bytesOf(rec), want, `${seeded.id}[${j}]: the record holds the bytes of the entry it replaced`);
        assert.equal(rec.name, ref.name, `${seeded.id}[${j}]: the record's name is the reference's`);
        assert.equal(rec.type, ref.type, `${seeded.id}[${j}]: the record's type is the reference's`);
        distinct.add(want.toString('base64'));
        checked++;
      }
    }
    assert.equal(checked, 9, 'all nine entries (four icons and five files, the moved ones) are checked');
    assert.equal(distinct.size >= 6, true, 'the seeded payloads differ from one another, so a swap changes a record');
  });

  test('an item with three entries of different content (an icon and two files): reversing or shifting the records fails', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const mk = (s) => `data:text/plain;base64,${Buffer.from(s).toString('base64')}`;
    const one = item('t_three', {
      iconDataURL: `data:image/png;base64,${png}`,
      iconName: 'one.png',
      iconType: 'image/png',
      attachments: [
        { name: 'a.txt', type: 'text/plain', dataURL: mk('first file') },
        { name: 'b.txt', type: 'text/plain', dataURL: mk('second file, longer') },
        { name: 'c.txt', type: 'text/plain', dataURL: mk('third') },
      ],
    });
    const w = storeWorld({ initial: sealedLocal([one]) });
    const a = await openTab(w);
    const summary = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    await a.store.idle();
    assert.deepEqual(summary.moved, ['t_three']);
    const [now] = readJSON(w, 'hw.tasks');
    assert.deepEqual(await bytesOf(w.record(now.iconId)), Buffer.from(png, 'base64'));
    const texts = [];
    for (const ref of now.attachments) texts.push((await bytesOf(w.record(ref.id))).toString('utf8'));
    assert.deepEqual(texts, ['first file', 'second file, longer', 'third']);
    assert.deepEqual(now.attachments.map((r) => r.name), ['a.txt', 'b.txt', 'c.txt']);
  });
});

describe('§7 test 11: a failed move is retried by the next load, in the real database and in the preview copy', () => {
  test('one item\'s put fails, the store is closed, a new store with the fault cleared moves it, and an edit of it writes', async () => {
    const w = storeWorld({ initial: sealedLocal(LEG) });
    const a = await openTab(w);
    w.fake.onRequest = quotaOn('blue.png');
    await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    await a.store.idle();
    assert.equal(holdsInlineData(readJSON(w, 'hw.tasks')[0]), true);
    await finish(a.store.close(), 400);
    w.fake.onRequest = undefined;
    const b = await openTab(w, 'B');
    assert.equal(b.store.state().inline.count, 1);
    const refused = await finish(b.store.updateItem('t_leg_1', { title: 'edited' }));
    assert.deepEqual([refused.status, refused.reason], ['refused', 'inline']);
    const summary = await finish(moveInlineFiles(b.store, { newId: counter('f_rt') }), 400);
    assert.deepEqual([summary.status, summary.moved, summary.failed], ['done', ['t_leg_1'], []]);
    const edited = await finish(b.store.updateItem('t_leg_1', { title: 'edited' }));
    assert.equal(edited.status, 'written');
    assert.equal(readJSON(w, 'hw.tasks')[0].title, 'edited');
    assert.equal(b.store.state().inline.count, 0);
  });

  test('the same in preview mode on a copy: the records are in mpPreview, the real database and origin are untouched', async () => {
    const w = storeWorld({ initial: sealedLocal(LEG) });
    const copy = createFakeOrigin({ initial: sealedLocal(LEG) });
    const ct = copy.tab('P');
    const local = createLocalAdapter({ storage: ct.storage, events: ct.events });
    const realBefore = JSON.stringify([...w.origin.map]);
    const idbBefore = w.records().map(([k]) => k);
    const a = await openTab(w, 'P', { mode: 'preview', local });
    assert.equal(a.store.state().inline.count, 4);
    w.fake.onRequest = quotaOn('blue.png');
    await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    await a.store.idle();
    assert.equal(holdsInlineData(JSON.parse(copy.map.get('hw.tasks'))[0]), true);
    await finish(a.store.close(), 400);
    w.fake.onRequest = undefined;
    const b = await openTab(w, 'P2', { mode: 'preview', local });
    const summary = await finish(moveInlineFiles(b.store, { newId: counter('f_rt') }), 400);
    assert.deepEqual([summary.status, summary.moved], ['done', ['t_leg_1']]);
    const edited = await finish(b.store.updateItem('t_leg_1', { title: 'edited' }));
    assert.equal(edited.status, 'written');
    const copyList = JSON.parse(copy.map.get('hw.tasks'));
    assert.equal(copyList.some((it) => holdsInlineData(it)), false);
    const previewKeys = w.fake.records(PREVIEW_DB, 'files').map(([k]) => k).filter((k) => k.startsWith('f_'));
    assert.deepEqual(previewKeys.sort(), referenced(copyList));
    assert.equal(JSON.stringify([...w.origin.map]), realBefore, 'the real origin is unchanged');
    assert.deepEqual(w.records().map(([k]) => k), idbBefore, 'the real database is unchanged');
  });
});

describe('§7 test 12: two stores move the same item at once', () => {
  test('one write moves it, the other\'s patch is a noop and its records are deleted', async () => {
    const w = storeWorld({ initial: sealedLocal([LEG[1]]) });
    const a = await openTab(w, 'A');
    const b = await openTab(w, 'B');
    const pa = moveInlineFiles(a.store, { newId: counter('f_aa') });
    const pb = moveInlineFiles(b.store, { newId: counter('f_bb') });
    const [sa, sb] = await Promise.all([finish(pa, 400), finish(pb, 400)]);
    await a.store.idle();
    await b.store.idle();
    const results = [sa, sb];
    assert.equal(results.filter((s) => s.moved.length === 1).length, 1, 'exactly one store moved it');
    assert.equal(results.filter((s) => s.lost.length === 1).length, 1, 'the other lost the compare-and-swap');
    const stored = readJSON(w, 'hw.tasks');
    assert.deepEqual(fKeys(w), referenced(stored), 'the item\'s references are one set of records');
    assert.equal(fKeys(w).length, 1, 't_leg_2 holds one file, its icon');
  });

  test('variant: another tab wrote the moved item first, so this store\'s result is a noop and its records are deleted', async () => {
    const w = storeWorld({ initial: sealedLocal([LEG[1]]) });
    const a = await openTab(w, 'A');
    const moved = { ...LEG[1], iconId: 'f_other1' };
    delete moved.iconDataURL;
    const p = moveInlineFiles(a.store, { newId: counter() });
    sealedWriteRaw(w, JSON.stringify([moved]));
    const s = await finish(p, 400);
    await a.store.idle();
    assert.deepEqual([s.moved, s.lost], [[], ['t_leg_2']]);
    assert.deepEqual(fKeys(w), [], 'its records are deleted');
  });
});

function sealedWriteRaw(w, raw) {
  const sealed = sealedLocal(raw);
  w.origin.write('hw.tasksSeal', sealed['hw.tasksSeal']);
  w.origin.write('hw.tasks', raw);
}

describe('a target another tab removed between the puts and the patch (C4-4: a missing result is lost)', () => {
  test('t_leg_2 is deleted by another tab while its file is put: it is lost, its records are deleted, and the run goes on to t_leg_4', async () => {
    const w = storeWorld({ initial: sealedLocal([LEG[1], LEG[3]]) });
    const a = await openTab(w);
    const p = moveInlineFiles(a.store, { newId: counter() });
    sealedWriteRaw(w, JSON.stringify([LEG[3]]));
    const s = await finish(p, 400);
    await a.store.idle();
    assert.deepEqual([s.status, s.moved, s.lost, s.failed], ['done', ['t_leg_4'], ['t_leg_2'], []]);
    const stored = readJSON(w, 'hw.tasks');
    assert.deepEqual(stored.map((t) => t.id), ['t_leg_4'], 'the removed item did not come back');
    assert.equal(holdsInlineData(stored[0]), false);
    assert.deepEqual(fKeys(w), referenced(stored), 'the removed item\'s record is gone: the f_ records are the references of t_leg_4');
    assert.equal(s.cleanups.started >= 1, true);
    assert.deepEqual(a.store.state().inline.causes, []);
  });
});

describe('§7 test 13: puts that never settle', () => {
  const MANY = [item('t_plain', { title: 'plain' }), ...Array.from({ length: 10 }, (_, i) => inlineItem(`t_in${i}`, i))];
  const MANY_RAW = JSON.stringify(MANY);

  test('the shown list stays usable, an edit of a plain item writes at once, the first deadline ends the move with no further put', async () => {
    const w = storeWorld({ initial: sealedLocal(MANY) });
    const a = await openTab(w);
    w.fake.onRequest = ({ op, key }) => (op === 'put' && key.startsWith('f_') ? { kind: 'never' } : undefined);
    const p = moveInlineFiles(a.store, { newId: counter() });
    await settle(0);
    assert.equal(a.store.state().inline.moving, true);
    assert.equal(a.store.tasks().views.length, 11, 'the list shows while the move runs');
    const edit = await finish(a.store.updateItem('t_plain', { title: 'edited at once' }));
    assert.equal(edit.status, 'written', 'the edit is not held up by the move');
    assert.equal(putsOf(w).length, 1, 'one put so far');
    await settle(10_000);
    const summary = await finish(p, 400);
    assert.equal(putsOf(w).length, 1, 'no put after the first deadline');
    assert.equal(summary.status, 'ended');
    assert.equal(summary.failed.length, 10);
    assert.ok(summary.failed.every((f) => f.cause === 'unavailable'));
    assert.deepEqual(summary.moved, []);
    assert.deepEqual(a.store.state().inline.causes, ['unavailable']);
    assert.equal(a.store.state().inline.moving, false);
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(stored[0].title, 'edited at once');
    for (let i = 1; i <= 10; i++) assert.equal(JSON.stringify(stored[i]), JSON.stringify(MANY[i]), 'every inline item is byte for byte');
    const refused = await finish(a.store.updateItem('t_in3', { title: 'x' }));
    assert.deepEqual([refused.status, refused.reason], ['refused', 'inline']);
    void MANY_RAW;
  });
});

describe('§7 test 14: a put that commits late, past its deadline', () => {
  test('the item stays inline and byte for byte, and the record that landed late is cleaned up', async () => {
    const w = storeWorld({ initial: sealedLocal([inlineItem('t_late', 1), item('t_plain')]) });
    const a = await openTab(w);
    w.fake.onRequest = ({ op, key }) => (op === 'put' && key.startsWith('f_') ? { kind: 'commitLate', afterMs: 12_000 } : undefined);
    const p = moveInlineFiles(a.store, { newId: counter() });
    await settle(10_000);
    const summary = await finish(p, 400);
    w.fake.onRequest = undefined;
    await settle(15_000);
    await a.store.idle();
    assert.equal(summary.status, 'ended');
    assert.equal(JSON.stringify(readJSON(w, 'hw.tasks')[0]), JSON.stringify(inlineItem('t_late', 1)));
    assert.deepEqual(fKeys(w), [], 'the set of f_ records is unchanged once the clean-up has run');
  });
});

describe('other outcomes of one item', () => {
  test('a decode failure is unreadable and the others move', async () => {
    const bad = item('t_bad', { attachments: [{ name: 'bad.txt', type: 'text/plain', dataURL: 'data:text/plain,%zz' }] });
    const w = storeWorld({ initial: sealedLocal([bad, inlineItem('t_ok', 1)]) });
    const a = await openTab(w);
    const s = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    assert.deepEqual(s.moved, ['t_ok']);
    assert.deepEqual(s.failed, [{ id: 't_bad', cause: 'unreadable' }]);
    assert.equal(s.status, 'done');
    assert.deepEqual(a.store.state().inline.causes, ['unreadable']);
    assert.equal(JSON.stringify(readJSON(w, 'hw.tasks')[0]), JSON.stringify(bad));
    assert.equal(putsOf(w).length, 1, 'nothing was put for the unreadable item');
  });

  test('a failing hw.tasks write on an item\'s patch: its records are deleted, the cause is full, the move ends', async () => {
    const w = storeWorld({ initial: sealedLocal([inlineItem('t_a', 1), inlineItem('t_b', 2)]) });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === 'hw.tasks');
    const s = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    w.origin.failWrites(null);
    await a.store.idle();
    assert.equal(s.status, 'ended');
    assert.equal(s.moved.length, 0);
    assert.equal(s.failed.length, 2);
    assert.deepEqual(s.failed, [{ id: 't_a', cause: 'full' }, { id: 't_b', cause: 'full' }], 'the second item is failed with the same cause, never tried');
    assert.deepEqual(a.store.state().inline.causes, ['full']);
    assert.deepEqual(fKeys(w), [], 'the failed item\'s records are deleted');
    assert.equal(putsOf(w).length, 1, 'the second item was never tried');
    assert.equal(w.read('hw.tasks'), JSON.stringify([inlineItem('t_a', 1), inlineItem('t_b', 2)]), 'hw.tasks is as it was');
  });

  test('a store that cannot adopt another tab\'s list (foreign-pending) before the patch: the records are deleted, the move ends with no cause', async () => {
    const two = [inlineItem('t_a', 1), inlineItem('t_b', 2)];
    const w = storeWorld({ initial: sealedLocal(two) });
    const a = await openTab(w);
    w.fake.onRequest = ({ op, key }) => (op === 'put' && key.startsWith('b_') ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    w.origin.write('hw.tasks', JSON.stringify([item('t_old', { title: 'an old tab wrote this' })])); // no seal, and no room for its backup
    await settle(1000);
    assert.ok(a.store.state().pendingForeign !== null, 'the store is ready but holds the other list back');
    w.fake.onRequest = undefined;
    const s = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    await a.store.idle();
    assert.equal(s.status, 'ended');
    assert.deepEqual(s.failed, [{ id: 't_a', cause: null }, { id: 't_b', cause: null }]);
    assert.deepEqual(a.store.state().inline.causes, []);
    assert.deepEqual(fKeys(w), []);
  });

  test('two items with one id: the first moves, the second stays inline and read-only (classic\'s R5)', async () => {
    const first = inlineItem('t_dup', 1);
    const second = inlineItem('t_dup', 2);
    const w = storeWorld({ initial: sealedLocal([first, second]) });
    const a = await openTab(w);
    const s = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    await a.store.idle();
    assert.deepEqual(s.moved, ['t_dup']);
    assert.deepEqual(s.lost, ['t_dup']);
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(holdsInlineData(stored[0]), false);
    assert.equal(JSON.stringify(stored[1]), JSON.stringify(second));
    assert.deepEqual(fKeys(w), referenced(stored));
  });

  test('an item with an id and a dataURL entry and nothing else inline is not an inline item', async () => {
    const both = item('t_both', { attachments: [{ id: 'f_there', name: 'a.txt', type: 'text/plain', dataURL: 'data:text/plain,x' }] });
    const w = storeWorld({ initial: sealedLocal([both]), files: ['f_there'] });
    const a = await openTab(w);
    assert.equal(a.store.state().inline.count, 0);
    assert.deepEqual(await finish(moveInlineFiles(a.store)), { status: 'none' });
    assert.equal(putsOf(w).length, 0);
  });

  test('an item with no id is moved and listed by the id the store gave it', async () => {
    const noId = { title: 'no id', due: '', description: '', attachments: [{ name: 'n.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,aGk=' }], completed: false, createdAt: 1_757_450_000_000 };
    const w = storeWorld({ initial: sealedLocal([noId]) });
    const a = await openTab(w);
    const s = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
    assert.equal(s.moved.length, 1);
    assert.match(s.moved[0], /^t_[a-z0-9]{12}$/);
    assert.equal(readJSON(w, 'hw.tasks')[0].id, s.moved[0]);
  });
});

describe('an item that cannot be printed', () => {
  test('an item with no id that is nested too deeply to print is unreadable: nothing is put and moveInlineItem is not called', async () => {
    const depth = 200_000;
    const raw = `[{"attachments":[{"dataURL":"data:text/plain;base64,aGk=","name":"n.txt","type":"text/plain"}],"deep":${'['.repeat(depth)}${']'.repeat(depth)}}]`;
    const reported = [];
    const calls = [];
    const stub = {
      state: () => ({ phase: 'ready', files: 'available' }),
      fileStore: () => ({ putFile: async (r) => { calls.push(['put', r.id]); }, delete: async (id) => { calls.push(['delete', id]); } }),
      tasks: () => ({ raw }),
      trackInlineMove: (p) => p,
      reportInlineFailure: (cause) => reported.push(cause),
      moveInlineItem: async () => { throw new Error('must not be called'); },
    };
    const s = await moveInlineFiles(stub, { newId: counter() });
    assert.deepEqual(s.failed, [{ id: null, cause: 'unreadable' }]);
    assert.deepEqual(reported, ['unreadable']);
    assert.deepEqual(calls, []);
    assert.equal(s.status, 'done');
  });
});

describe('runs', () => {
  test('skipped while loading and with files unavailable (not a run); none with no inline item', async () => {
    const w = storeWorld({ initial: sealedLocal([inlineItem('t_a', 1)]) });
    const t = tabOf(w, 'A');
    assert.deepEqual(await finish(moveInlineFiles(t.store)), { status: 'skipped', reason: 'not-ready' });
    await finish(t.store.load(), 400);
    await t.store.idle();
    const s = await finish(moveInlineFiles(t.store, { newId: counter() }), 400);
    assert.equal(s.status, 'done', 'a skipped call was not a run');

    const w2 = storeWorld({ initial: sealedLocal([inlineItem('t_a', 1)]) });
    w2.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const u = await openTab(w2, 'U');
    assert.equal(u.store.state().files, 'unavailable');
    assert.deepEqual(await finish(moveInlineFiles(u.store)), { status: 'skipped', reason: 'files' });

    const w3 = storeWorld({ initial: sealedLocal([item('t_plain')]) });
    const n = await openTab(w3, 'N');
    assert.deepEqual(await finish(moveInlineFiles(n.store)), { status: 'none' });
  });

  test('one run per store: a call during the run gets its promise, a call after it gets its summary; moving is true during the run', async () => {
    const w = storeWorld({ initial: sealedLocal([inlineItem('t_a', 1)]) });
    const a = await openTab(w);
    const ids = counter();
    const p1 = moveInlineFiles(a.store, { newId: ids });
    assert.equal(a.store.state().inline.moving, true);
    const p2 = moveInlineFiles(a.store, { newId: ids });
    assert.equal(p1, p2, 'the same promise while it runs');
    const s1 = await finish(p1, 400);
    assert.equal(a.store.state().inline.moving, false);
    const s2 = await finish(moveInlineFiles(a.store), 400);
    assert.equal(s2, s1, 'the same summary afterwards');
    assert.equal(putsOf(w).length, 1);
  });

  test('the run settles only after every clean-up it started has settled (a lost compare-and-swap, a late delete)', async () => {
    const w = storeWorld({ initial: sealedLocal([inlineItem('t_a', 1)]) });
    const a = await openTab(w);
    w.fake.onRequest = ({ op, key }) => (op === 'delete' && key.startsWith('f_') ? { kind: 'late', afterMs: 3000 } : undefined);
    let settled = false;
    const p = moveInlineFiles(a.store, { newId: counter() }).then((s) => {
      settled = true;
      return s;
    });
    sealedWriteRaw(w, JSON.stringify([inlineItem('t_a', 99)])); // another tab changed the file: the compare-and-swap loses
    await settle(500);
    assert.equal(settled, false, 'the summary waits for the late clean-up delete');
    assert.equal(a.store.pending().background > 0, true, 'and idle() covers it');
    await settle(3000);
    const s = await finish(p, 400);
    assert.deepEqual([s.moved, s.lost, s.cleanups], [[], ['t_a'], { started: 1, failed: 0 }]);
    assert.deepEqual(fKeys(w), []);
  });

  test('close() during the run ends it with no further put, including between two files of one item (putPlan\'s mayContinue)', async () => {
    const w = storeWorld({ initial: sealedLocal(LEG) });
    const a = await openTab(w);
    const ids = counter();
    let closing = null;
    const base = w.fake.onRequest;
    w.fake.onRequest = (req) => {
      // the first put's request is made; close the store once it has been requested (it resolves, then the second put is about to start)
      if (req.op === 'put' && req.key.startsWith('f_') && closing === null) closing = Promise.resolve().then(() => a.store.close());
      return base?.(req);
    };
    const s = await finish(moveInlineFiles(a.store, { newId: ids }), 400);
    await finish(closing, 400);
    assert.equal(putsOf(w).length, 1, 'no second put');
    assert.equal(s.status, 'ended');
    assert.deepEqual(s.moved, []);
    assert.equal(s.failed.length, 4);
    assert.ok(s.failed.every((f) => f.cause === null));
    assert.deepEqual(fKeys(w), [], 'the record put first is cleaned up');
    assert.equal(a.store.state().inline.moving, false);
  });
});

describe('how a moveInlineItem result ends the move (a store wrapper whose moveInlineItem is replaced)', () => {
  const two = () => [inlineItem('t_a', 1), inlineItem('t_b', 2)];
  const withStub = (store, moveInlineItem) => ({ ...store, moveInlineItem });

  test('close() while the real moveInlineItem waits for another tab\'s hold: { id, cause: null }, causes unchanged, the job\'s records deleted', async () => {
    const w = storeWorld({ initial: sealedLocal(two()) });
    const a = await openTab(w, 'A');
    let release;
    const gate = new Promise((r) => { release = r; });
    const holder = navigator.locks.request('mp.tasks', () => gate);
    try {
      const p = moveInlineFiles(a.store, { newId: counter() });
      await settle(200);
      const closing = a.store.close();
      const s = await finish(p, 400);
      assert.equal(s.status, 'ended');
      assert.deepEqual(s.failed, [{ id: 't_a', cause: null }, { id: 't_b', cause: null }]);
      assert.deepEqual(a.store.state().inline.causes, []);
      release();
      await holder;
      await finish(closing, 400);
      assert.deepEqual(fKeys(w), [], 'the job\'s records are deleted');
    } finally {
      release();
    }
  });

  test('a \'stale\' failure ends the move with no cause and deletes the records (not \'unavailable\')', async () => {
    const w = storeWorld({ initial: sealedLocal(two()) });
    const a = await openTab(w);
    const stub = async (job) => ({ status: 'failed', cause: 'stale', ctx: {}, used: [], unused: [job.icon?.id, ...job.attachments.map((x) => x.ref.id)].filter(Boolean) });
    const s = await finish(moveInlineFiles(withStub(a.store, stub), { newId: counter() }), 400);
    await a.store.idle();
    assert.equal(s.status, 'ended');
    assert.deepEqual(s.failed, [{ id: 't_a', cause: null }, { id: 't_b', cause: null }]);
    assert.deepEqual(a.store.state().inline.causes, []);
    assert.deepEqual(fKeys(w), []);
  });

  test('every cause that is not full or unavailable ends the move with no cause', async () => {
    for (const cause of ['unstable', 'lock', 'stringify', 'closed']) {
      const w = storeWorld({ initial: sealedLocal(two()) });
      const a = await openTab(w, `A${cause}`);
      const stub = async (job) => ({ status: 'failed', cause, ctx: {}, used: [], unused: job.attachments.map((x) => x.ref.id) });
      const s = await finish(moveInlineFiles(withStub(a.store, stub), { newId: counter() }), 400);
      assert.deepEqual(s.failed.map((f) => f.cause), [null, null], cause);
      assert.deepEqual(a.store.state().inline.causes, [], cause);
    }
  });

  test('a rejection of moveInlineItem deletes nothing for that item, ends the move with no cause and rejects the run with the error', async () => {
    const w = storeWorld({ initial: sealedLocal(two()) });
    const a = await openTab(w);
    const boom = new Error('publish failed');
    const stub = async () => { throw boom; };
    await assert.rejects(finish(moveInlineFiles(withStub(a.store, stub), { newId: counter() }), 400), (err) => err === boom);
    await a.store.idle();
    assert.equal(deletesOf(w).length, 0, 'no delete of the item\'s ids');
    assert.equal(fKeys(w).length, 1, 'its record is left for the later cleanup');
    assert.equal(a.store.state().inline.moving, false);
    assert.equal(putsOf(w).length, 1, 'the second item was never tried');
  });
});

describe('a store near its quota', () => {
  test('v1-inline-near-quota.json sealed with quotaChars a little above its size: the load and the move succeed and hw.tasks gets smaller', async () => {
    const raw = typeof NEAR.local['hw.tasks'] === 'string' ? NEAR.local['hw.tasks'] : JSON.stringify(NEAR.local['hw.tasks']);
    const sealed = sealedLocal(raw);
    const size = raw.length + sealed['hw.tasksSeal'].length + 'hw.tasks'.length + 'hw.tasksSeal'.length;
    const w = storeWorld({ initial: sealed, quotaChars: size + 400_000 });
    const a = await openTab(w);
    const s = await finish(moveInlineFiles(a.store, { newId: counter() }), 4000);
    await a.store.idle();
    assert.equal(s.status, 'done');
    assert.ok(s.moved.length > 0);
    assert.ok(w.read('hw.tasks').length < raw.length, 'hw.tasks got smaller');
    assert.equal(parseJSON(w.read('hw.tasks')).some((it) => holdsInlineData(it)), false);
  });
});

describe('putPlan and cleanUp', () => {
  const files = (calls) => ({
    putFile: async (r) => { calls.push(['put', r.id]); },
    delete: async (id, o) => { calls.push(['delete', id, o?.cleanup === true]); },
  });
  const plan = [{ blob: new Blob(['a']), name: 'a', type: 'text/plain' }, { blob: new Blob(['b']), name: 'b', type: 'text/plain' }];

  test('puts in order, then ok; mayContinue is asked before each put and a false answer cleans up what was put', async () => {
    const calls = [];
    assert.deepEqual(await putPlan(files(calls), plan, ['f_a1', 'f_a2']), { ok: true });
    assert.deepEqual(calls, [['put', 'f_a1'], ['put', 'f_a2']]);
    const c2 = [];
    let n = 0;
    const r = await putPlan(files(c2), plan, ['f_b1', 'f_b2'], { mayContinue: () => ++n < 2 });
    assert.deepEqual([r.ok, r.cause, r.ended], [false, null, true]);
    await Promise.all(r.cleanups);
    assert.deepEqual(c2, [['put', 'f_b1'], ['delete', 'f_b1', true]]);
  });

  test('a rejected put cleans up the earlier ids and the failed one (unless the error carries its own cleanup); a quota error is full', async () => {
    const c = [];
    const f = { ...files(c), putFile: async (r) => { if (r.id === 'f_c2') throw new DOMException('x', 'QuotaExceededError'); c.push(['put', r.id]); } };
    const r = await putPlan(f, plan, ['f_c1', 'f_c2']);
    assert.deepEqual([r.ok, r.cause, r.error.name], [false, 'full', 'QuotaExceededError']);
    await Promise.all(r.cleanups);
    assert.deepEqual(c.filter((x) => x[0] === 'delete').map((x) => x[1]).sort(), ['f_c1', 'f_c2']);

    const c2 = [];
    const own = Object.assign(new DOMException('t', 'TimeoutError'), { cleanup: Promise.resolve(true) });
    const g = { ...files(c2), putFile: async (r) => { if (r.id === 'f_d2') throw own; } };
    const r2 = await putPlan(g, plan, ['f_d1', 'f_d2']);
    assert.equal(r2.cause, 'unavailable');
    assert.deepEqual(await Promise.all(r2.cleanups), [true, true]);
    assert.deepEqual(c2.filter((x) => x[0] === 'delete').map((x) => x[1]), ['f_d1'], 'the failed id\'s delete is the adapter\'s own');
  });

  test('a TypeError from a put is thrown after its clean-ups have started', async () => {
    const c = [];
    const f = { ...files(c), putFile: async (r) => { if (r.id === 'f_e2') throw new TypeError('wiring'); } };
    const collect = [];
    await assert.rejects(putPlan(f, plan, ['f_e1', 'f_e2'], { collect }), TypeError);
    await Promise.all(collect);
    assert.deepEqual(c.filter((x) => x[0] === 'delete').map((x) => x[1]).sort(), ['f_e1', 'f_e2']);
  });

  test('cleanUp counts a failed delete as false and never rejects; arguments are TypeErrors that name the function', async () => {
    const f = { putFile: async () => {}, delete: async (id) => { if (id === 'f_x2') throw new Error('no'); } };
    assert.deepEqual(await Promise.all(cleanUp(f, ['f_x1', 'f_x2'])), [true, false]);
    assert.throws(() => cleanUp(f, 'f_x1'), /cleanUp: ids must be an array/);
    assert.throws(() => cleanUp({}, []), /cleanUp: files must be a file store/);
    await assert.rejects(putPlan(f, plan, ['f_x1']), /putPlan: ids must be unique file ids/);
    await assert.rejects(putPlan(f, plan, ['f_x1', 'f_x1']), /putPlan: ids must be unique file ids/);
    await assert.rejects(putPlan(f, plan, ['f_x1', 'nope']), /putPlan: ids must be unique file ids/);
    await assert.rejects(putPlan(f, 'plan', []), /putPlan: plan must be an array/);
    await assert.rejects(putPlan(f, plan, ['f_x1', 'f_x2'], { mayContinue: 5 }), /putPlan: options.mayContinue/);
    await assert.rejects(moveInlineFiles({}), /moveInlineFiles: store must be a store/);
    await assert.rejects(moveInlineFiles(null), /moveInlineFiles: store must be a store/);
  });
});
