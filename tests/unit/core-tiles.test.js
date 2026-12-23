// tests/unit/core-tiles.test.js (v1.4.4, brief items 1 to 3): src/core/tiles.js, the one writer of the saved tiles and the defaults, over the
// real store with two tabs, the real adapters and v1.2.1's fakes (tests/helpers/store-world.js), `mock.timers` driving every timer, and
// classic 1.1's own delete for the file-lifetime cases.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): no recompute after a write that did
// not land; no queue on a removal (the store's `queueFileDeletes` for a key write off); the icon calls without `needsFiles`; a put before
// the tiles are checked; the record not cleaned up after a tile that was not written; the default cleared in a second hold; an Undo that
// puts the default over a new one; a present tile ending the whole Undo; an Undo that sets the default after removing a tile that was not it.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicCommit, finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';
import {
  removeColorTile, removeIconTile, restoreColorTile, restoreIconTile, saveColorTile, saveIconTile, setDefaultColor, setDefaultIcon,
} from '../../src/core/tiles.js';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const DAY = 24 * 3_600_000;
const ICON = 'f_icon0000001';
const ICON2 = 'f_icon0000002';
const ICON3 = 'f_icon0000003';
const GONE = 'f_gone0000001';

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

/** A world with a sealed list and `initial` keys, and tab A loaded. */
async function setup({ list = [item('t_a')], initial = {}, files = [] } = {}) {
  const w = storeWorld({ initial: { ...sealedLocal(JSON.stringify(list)), ...initial }, files });
  const a = await openTab(w, 'A');
  await settle(0);
  return { w, a };
}

const json = (w, key) => JSON.parse(w.read(key) ?? 'null');
const tiles = (w) => json(w, 'mp.tiles');
const settings = (w) => json(w, 'mp.settings');
const fKeys = (w) => w.records().map(([k]) => k).filter((k) => k.startsWith('f_')).sort();
const putsOf = (w) => w.fake.log.filter((e) => e.ops?.includes('put') && (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith('f_')));
const protectedWrites = (w) => w.writesOf('mp.protectedFiles').length;
const queued = (w, id) => w.queue().filter((e) => e.id === id);
const run = (promise) => finish(promise, 400);
const picture = (name = 'cat.png', type = 'image/png') => new File([name], name, { type });
const failKey = (w, key) => w.origin.failWrites((e) => e.key === key);
/** The named fields of a result that are set. */
const pick = (r, ...names) => Object.fromEntries(names.filter((n) => r[n] !== undefined).map((n) => [n, r[n]]));
const holdPuts = (afterMs) => ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') ? { kind: 'late', afterMs } : undefined);
const snapshot = (w) => ['mp.tiles', 'mp.settings', 'mp.pendingDeletes', 'mp.protectedFiles'].map((k) => w.read(k));

// ---------------------------------------------------------------------------------------------------------------------------------
describe('saved colors', () => {
  test('save, the same color again, remove, remove again, restore, restore again', async () => {
    const { w, a } = await setup();
    assert.equal((await run(saveColorTile(a.store, '#ABC'))).status, 'written');
    assert.equal((await run(saveColorTile(a.store, '#123456'))).status, 'written');
    assert.deepEqual(tiles(w), { colors: ['#aabbcc', '#123456'] });
    assert.deepEqual(pick(await run(saveColorTile(a.store, '#AaBbCc')), 'status', 'why'), { status: 'noop', why: 'present' });

    const removed = await run(removeColorTile(a.store, '#abc'));
    assert.equal(removed.status, 'written');
    assert.deepEqual(removed.removed, { value: '#aabbcc', index: 0 });
    assert.deepEqual(tiles(w), { colors: ['#123456'] });
    assert.deepEqual(pick(await run(removeColorTile(a.store, '#abc')), 'status', 'why'), { status: 'noop', why: 'absent' });

    assert.equal((await run(restoreColorTile(a.store, removed.removed))).status, 'written');
    assert.deepEqual(tiles(w), { colors: ['#aabbcc', '#123456'] }, 'at its old place');
    assert.deepEqual(pick(await run(restoreColorTile(a.store, removed.removed)), 'status', 'why'), { status: 'noop', why: 'present' });
  });

  test('removing a saved color leaves the default color alone', async () => {
    const { w, a } = await setup({ initial: { 'mp.tiles': '{"colors":["#aabbcc"]}', 'mp.settings': '{"defaultColor":"#aabbcc"}' } });
    await run(removeColorTile(a.store, '#aabbcc'));
    assert.deepEqual(settings(w), { defaultColor: '#aabbcc' });
  });

  test('the default color: set, the same again, another, cleared; only its field is written', async () => {
    const { w, a } = await setup();
    assert.equal((await run(setDefaultColor(a.store, '#F00'))).status, 'written');
    assert.deepEqual(settings(w), { defaultColor: '#ff0000' });
    assert.equal((await run(setDefaultColor(a.store, '#ff0000'))).status, 'noop');
    assert.equal((await run(setDefaultColor(a.store, null))).status, 'written');
    assert.deepEqual(settings(w), { defaultColor: null });
    assert.equal((await run(setDefaultColor(a.store, null))).status, 'noop');
  });

  test('two tabs add at once, and one removes while the other adds: both act by value on the fresh list', async () => {
    const { w, a } = await setup();
    const b = await openTab(w, 'B');
    await run(Promise.all([saveColorTile(a.store, '#111111'), saveColorTile(b.store, '#222222')]));
    assert.deepEqual([...tiles(w).colors].sort(), ['#111111', '#222222']);
    await run(Promise.all([removeColorTile(a.store, '#111111'), saveColorTile(b.store, '#333333')]));
    assert.deepEqual([...tiles(w).colors].sort(), ['#222222', '#333333']);
  });

  test('a malformed key and unknown entries refuse without a write; a wrong argument is a TypeError naming the function', async () => {
    const { w, a } = await setup();
    w.set('mp.tiles', '{');
    w.set('mp.settings', '{');
    await settle(0);
    assert.deepEqual(pick(await run(saveColorTile(a.store, '#abc')), 'status', 'reason'), { status: 'refused', reason: 'malformed' });
    assert.deepEqual(pick(await run(setDefaultColor(a.store, '#abc')), 'status', 'reason'), { status: 'refused', reason: 'malformed' });
    w.set('mp.tiles', '{"colors":["red"]}');
    await settle(0);
    for (const call of [saveColorTile(a.store, '#abc'), removeColorTile(a.store, '#abc'), restoreColorTile(a.store, { value: '#abc', index: 0 })]) {
      assert.deepEqual(pick(await run(call), 'status', 'reason'), { status: 'refused', reason: 'unknown-entries' });
    }
    assert.equal(w.read('mp.tiles'), '{"colors":["red"]}');
    for (const [name, call] of [
      ['saveColorTile', () => saveColorTile(a.store, 'red')], ['removeColorTile', () => removeColorTile(a.store, null)],
      ['restoreColorTile', () => restoreColorTile(a.store, { value: '#abc' })], ['setDefaultColor', () => setDefaultColor(a.store, 'red')],
      ['saveColorTile', () => saveColorTile({}, '#abc')], ['saveIconTile', () => saveIconTile(a.store, { id: ICON, blob: picture() })],
      ['saveIconTile', () => saveIconTile(a.store, { id: 'b_daily_1' })], ['saveIconTile', () => saveIconTile(a.store, { blob: 'x' })],
      ['removeIconTile', () => removeIconTile(a.store, 'x')], ['restoreIconTile', () => restoreIconTile(a.store, { value: ICON, index: 0 })],
      ['setDefaultIcon', () => setDefaultIcon(a.store, 'x')],
    ]) {
      await assert.rejects(call(), (e) => e instanceof TypeError && e.message.startsWith(`${name}: `) && !e.message.includes('red'), name);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('saveIconTile', () => {
  test('{ id }: the tile is written, the record protected, no put; the same id again is present and protects nothing', async () => {
    const { w, a } = await setup({ files: [ICON] });
    const r = await run(saveIconTile(a.store, { id: ICON }));
    assert.deepEqual(pick(r, 'status', 'id'), { status: 'written', id: ICON });
    assert.deepEqual(tiles(w), { icons: [ICON] });
    assert.deepEqual(json(w, 'mp.protectedFiles'), [ICON]);
    const writes = protectedWrites(w);
    assert.deepEqual(pick(await run(saveIconTile(a.store, { id: ICON })), 'status', 'why', 'id'), { status: 'noop', why: 'present', id: ICON });
    assert.equal(protectedWrites(w), writes);
    assert.deepEqual(putsOf(w), []);
  });

  test('{ blob }: one put, the tile holds its id, the record stays; the call is counted once as a save', async () => {
    const { w, a } = await setup();
    w.fake.onRequest = holdPuts(1000);
    const pending = saveIconTile(a.store, { blob: picture() });
    await settle(100);
    assert.equal(a.store.pending().total, 1, 'counted while the put runs');
    assert.equal(a.store.pending().save, 1);
    const r = await finish(pending, 2000);
    w.fake.onRequest = null;
    assert.equal(r.status, 'written');
    assert.equal(a.store.pending().total, 0);
    assert.equal(putsOf(w).length, 1);
    assert.deepEqual(tiles(w), { icons: [r.id] });
    assert.deepEqual(fKeys(w), [r.id]);
    assert.deepEqual([w.record(r.id).name, w.record(r.id).type], ['cat.png', 'image/png']);
  });

  test('{ blob }: a failed tile write and a refused one clean the record up; a failed put writes no tile', async () => {
    const { w, a } = await setup();
    await run(saveIconTile(a.store, { blob: picture('one.png') }));
    const before = fKeys(w);
    const protectedBefore = w.read('mp.protectedFiles');

    failKey(w, 'mp.tiles');
    const failed = await run(saveIconTile(a.store, { blob: picture('two.png') }));
    w.origin.failWrites(null);
    await settle(100);
    assert.deepEqual(pick(failed, 'status', 'cause'), { status: 'failed', cause: 'full' });
    assert.deepEqual(fKeys(w), before);
    assert.equal(w.read('mp.protectedFiles'), protectedBefore, 'no protected id left over');

    // another tab makes the field unwritable while the put runs: refused in the hold
    w.fake.onRequest = holdPuts(1000);
    const pending = saveIconTile(a.store, { blob: picture('three.png') });
    await settle(100);
    w.set('mp.tiles', '{"icons":["b_x"]}');
    const refused = await finish(pending, 2000);
    w.fake.onRequest = null;
    await settle(100);
    assert.deepEqual(pick(refused, 'status', 'reason'), { status: 'refused', reason: 'unknown-entries' });
    assert.deepEqual(fKeys(w), before);

    w.set('mp.tiles', '{}');
    await settle(0);
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const put = await run(saveIconTile(a.store, { blob: picture('four.png') }));
    w.fake.onRequest = null;
    assert.deepEqual(pick(put, 'status', 'cause', 'stage'), { status: 'failed', cause: 'full', stage: 'files' });
    assert.equal(w.read('mp.tiles'), '{}');
    assert.deepEqual(fKeys(w), before);
  });

  test('no file is put for a write that cannot land: malformed, unknown entries', async () => {
    const { w, a } = await setup();
    for (const [raw, reason] of [['{', 'malformed'], ['{"icons":["b_x"]}', 'unknown-entries'], ['{"icons":"f_a"}', 'unknown-entries']]) {
      w.set('mp.tiles', raw);
      await settle(0);
      const writes = protectedWrites(w);
      assert.deepEqual(pick(await run(saveIconTile(a.store, { blob: picture() })), 'status', 'reason'), { status: 'refused', reason });
      assert.deepEqual(putsOf(w), [], raw);
      assert.equal(protectedWrites(w), writes, raw);
    }
  });

  test('for a malformed key, unknown entries and present, mp.protectedFiles gets no write at all', async () => {
    const { w, a } = await setup({ files: [ICON, ICON2], initial: { 'mp.tiles': JSON.stringify({ icons: [ICON] }), 'mp.settings': JSON.stringify({ defaultIconId: ICON }) } });
    const writes = protectedWrites(w);
    const none = async (call, expected) => {
      assert.deepEqual(pick(await run(call), 'status', 'why', 'reason'), expected);
      assert.equal(protectedWrites(w), writes);
    };
    await none(saveIconTile(a.store, { id: ICON }), { status: 'noop', why: 'present' });
    await none(setDefaultIcon(a.store, ICON), { status: 'noop', why: 'present' });
    await none(restoreIconTile(a.store, { value: ICON, index: 0, wasDefault: false }), { status: 'noop', why: 'present' });
    await none(restoreIconTile(a.store, { value: ICON, index: 0, wasDefault: true }), { status: 'noop', why: 'present' });
    w.set('mp.tiles', '{"icons":["b_x"]}');
    w.set('mp.settings', '{');
    await settle(0);
    await none(saveIconTile(a.store, { id: ICON2 }), { status: 'refused', reason: 'unknown-entries' });
    await none(restoreIconTile(a.store, { value: ICON2, index: 0, wasDefault: false }), { status: 'refused', reason: 'unknown-entries' });
    await none(setDefaultIcon(a.store, ICON2), { status: 'refused', reason: 'malformed' });
    w.set('mp.tiles', '{');
    await settle(0);
    await none(saveIconTile(a.store, { id: ICON2 }), { status: 'refused', reason: 'malformed' });
    await none(restoreIconTile(a.store, { value: ICON2, index: 0, wasDefault: false }), { status: 'refused', reason: 'malformed' });
  });

  test('a gone file and a failed mp.tiles write leave mp.protectedFiles as it was', async () => {
    const { w, a } = await setup({ files: [ICON, ICON2] });
    await run(saveIconTile(a.store, { id: ICON }));
    const before = w.read('mp.protectedFiles');
    assert.equal(before, JSON.stringify([ICON]));

    const gone = await run(saveIconTile(a.store, { id: GONE }));
    assert.deepEqual(pick(gone, 'status', 'reason', 'ids', 'id'), { status: 'refused', reason: 'file-gone', ids: [GONE], id: GONE });
    assert.equal(w.read('mp.protectedFiles'), before);
    assert.deepEqual(tiles(w), { icons: [ICON] });

    failKey(w, 'mp.tiles');
    const failed = await run(saveIconTile(a.store, { id: ICON2 }));
    w.origin.failWrites(null);
    assert.equal(failed.status, 'failed');
    assert.equal(w.read('mp.protectedFiles'), before);
  });

  test('a look that rejects is a failed look, and nothing is written', async () => {
    const { w, a } = await setup({ files: [ICON] });
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === ICON ? { kind: 'error', name: 'UnknownError' } : undefined);
    const r = await run(saveIconTile(a.store, { id: ICON }));
    w.fake.onRequest = null;
    assert.deepEqual(pick(r, 'status', 'cause', 'stage'), { status: 'failed', cause: 'unavailable', stage: 'look' });
    assert.equal(w.read('mp.tiles'), null);
    assert.equal(w.read('mp.protectedFiles'), '[]');
  });

  test('two tabs add icons at once, and one removes while the other adds', async () => {
    const { w, a } = await setup({ files: [ICON, ICON2, ICON3] });
    const b = await openTab(w, 'B');
    await run(Promise.all([saveIconTile(a.store, { id: ICON }), saveIconTile(b.store, { id: ICON2 })]));
    assert.deepEqual([...tiles(w).icons].sort(), [ICON, ICON2]);
    await run(Promise.all([removeIconTile(a.store, ICON), saveIconTile(b.store, { id: ICON3 })]));
    assert.deepEqual([...tiles(w).icons].sort(), [ICON2, ICON3]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('removeIconTile and restoreIconTile', () => {
  const both = { files: [ICON, ICON2], initial: { 'mp.tiles': JSON.stringify({ icons: [ICON2, ICON] }), 'mp.settings': JSON.stringify({ defaultIconId: ICON }) } };

  test('removing the default\'s tile clears both in one hold, and Undo brings both back', async () => {
    const { w, a } = await setup(both);
    const from = w.origin.log.length;
    const r = await run(removeIconTile(a.store, ICON));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.removed, { value: ICON, index: 1, wasDefault: true });
    assert.deepEqual(tiles(w), { icons: [ICON2] });
    assert.deepEqual(settings(w), { defaultIconId: null });
    const log = w.origin.log.slice(from).map((e) => e.key);
    const [first, last] = [log.indexOf('mp.tiles'), log.indexOf('mp.settings')];
    assert.ok(first >= 0 && last > first, 'the tile first, then the default');
    assert.equal(log.slice(first, last).includes(LOCK_GEN_KEY), false, 'no other holder got in between');

    const undo = await run(restoreIconTile(a.store, r.removed));
    assert.deepEqual(pick(undo, 'status', 'defaultRestored'), { status: 'written', defaultRestored: true });
    assert.deepEqual(tiles(w), { icons: [ICON2, ICON] });
    assert.deepEqual(settings(w), { defaultIconId: ICON });
  });

  test('removing another tile leaves the default; absent is a noop; its Undo restores nothing of the default', async () => {
    const { w, a } = await setup(both);
    const r = await run(removeIconTile(a.store, ICON2));
    assert.deepEqual(r.removed, { value: ICON2, index: 0, wasDefault: false });
    assert.deepEqual(settings(w), { defaultIconId: ICON });
    assert.deepEqual(pick(await run(removeIconTile(a.store, ICON2)), 'status', 'why'), { status: 'noop', why: 'absent' });
    const undo = await run(restoreIconTile(a.store, r.removed));
    assert.deepEqual(pick(undo, 'status', 'defaultRestored'), { status: 'written', defaultRestored: null });
    assert.deepEqual(tiles(w), { icons: [ICON2, ICON] });
  });

  test('with no default set, the Undo of a removal writes no default: mp.settings stays byte for byte', async () => {
    for (const [label, initial] of [['mp.settings absent', {}], ['defaultIconId null', { 'mp.settings': '{"defaultIconId":null}' }]]) {
      const { w, a } = await setup({ files: both.files, initial: { 'mp.tiles': both.initial['mp.tiles'], ...initial } });
      const before = w.read('mp.settings');
      const r = await run(removeIconTile(a.store, ICON2));
      assert.equal(r.removed.wasDefault, false, label);
      const undo = await run(restoreIconTile(a.store, r.removed));
      assert.deepEqual(pick(undo, 'status', 'defaultRestored'), { status: 'written', defaultRestored: null }, label);
      assert.deepEqual(tiles(w), { icons: [ICON2, ICON] }, label);
      assert.equal(w.read('mp.settings'), before, label);
    }
  });

  test('another tab picked a new default meanwhile: the Undo brings only the tile back', async () => {
    const { w, a } = await setup(both);
    const b = await openTab(w, 'B');
    const r = await run(removeIconTile(a.store, ICON));
    await run(setDefaultIcon(b.store, ICON2));
    const undo = await run(restoreIconTile(a.store, r.removed));
    assert.deepEqual(pick(undo, 'status', 'defaultRestored'), { status: 'written', defaultRestored: null });
    assert.deepEqual(tiles(w), { icons: [ICON2, ICON] });
    assert.deepEqual(settings(w), { defaultIconId: ICON2 });
  });

  test('a tile that is already there does not stop the default\'s step', async () => {
    const { w, a } = await setup(both);
    const b = await openTab(w, 'B');
    const r = await run(removeIconTile(a.store, ICON));
    await run(saveIconTile(b.store, { id: ICON }));
    const undo = await run(restoreIconTile(a.store, r.removed));
    assert.deepEqual(pick(undo, 'status', 'defaultRestored'), { status: 'written', defaultRestored: true });
    assert.deepEqual(tiles(w), { icons: [ICON2, ICON] });
    assert.deepEqual(settings(w), { defaultIconId: ICON });
  });

  test('a failed default write: the removal is still written (wasDefault false), and an Undo says defaultRestored false', async () => {
    const { w, a } = await setup(both);
    failKey(w, 'mp.settings');
    const r = await run(removeIconTile(a.store, ICON));
    w.origin.failWrites(null);
    assert.equal(r.status, 'written');
    assert.equal(r.removed.wasDefault, false);
    assert.deepEqual(settings(w), { defaultIconId: ICON }, 'the default keeps its own hold on the file');
    assert.ok(json(w, 'mp.protectedFiles').includes(ICON));

    const removed = await run(removeIconTile(a.store, ICON2));
    await run(setDefaultIcon(a.store, null));
    failKey(w, 'mp.settings');
    const undo = await run(restoreIconTile(a.store, { ...removed.removed, wasDefault: true }));
    w.origin.failWrites(null);
    assert.deepEqual(pick(undo, 'status', 'defaultRestored'), { status: 'written', defaultRestored: false });
    assert.deepEqual(tiles(w), { icons: [ICON2] });
    assert.deepEqual(settings(w), { defaultIconId: null });
  });

  test('a tile that was already there and a default that cannot be written: noop, defaultRestored false', async () => {
    const { w, a } = await setup(both);
    w.set('mp.settings', '{');
    await settle(0);
    const undo = await run(restoreIconTile(a.store, { value: ICON, index: 0, wasDefault: true }));
    assert.deepEqual(pick(undo, 'status', 'why', 'defaultRestored'), { status: 'noop', why: 'present', defaultRestored: false });
  });

  test('a failed tile write stops the Undo before the default', async () => {
    const { w, a } = await setup(both);
    const r = await run(removeIconTile(a.store, ICON));
    failKey(w, 'mp.tiles');
    const undo = await run(restoreIconTile(a.store, r.removed));
    w.origin.failWrites(null);
    assert.deepEqual(pick(undo, 'status', 'cause', 'defaultRestored'), { status: 'failed', cause: 'full', defaultRestored: null });
    assert.deepEqual(settings(w), { defaultIconId: null });
  });

  test('an Undo of a file that is gone is file-gone, with nothing written and nothing left protected', async () => {
    const { w, a } = await setup(both);
    const before = w.read('mp.protectedFiles');
    const undo = await run(restoreIconTile(a.store, { value: GONE, index: 0, wasDefault: false }));
    assert.deepEqual(pick(undo, 'status', 'reason', 'ids', 'defaultRestored'), { status: 'refused', reason: 'file-gone', ids: [GONE], defaultRestored: null });
    assert.equal(w.read('mp.protectedFiles'), before);
  });

  test('the queue holds one new entry for the id as soon as the removal resolves, two when it was the default', async () => {
    const { w, a } = await setup(both);
    assert.deepEqual(queued(w, ICON2), []);
    await run(removeIconTile(a.store, ICON2));
    assert.equal(queued(w, ICON2).length, 1);
    assert.equal(queued(w, ICON2)[0].notBefore >= NOW + DAY, true);
    await run(removeIconTile(a.store, ICON));
    assert.equal(queued(w, ICON).length, 2);
  });

  test('a tile saved and removed within 5 s is deleted after 24 h', async () => {
    const { w, a } = await setup();
    const saved = await run(saveIconTile(a.store, { blob: picture() }));
    const r = await run(removeIconTile(a.store, saved.id));
    assert.equal(r.status, 'written');
    await settle(6000);
    mock.timers.tick(DAY + MINUTE);
    await settle(0);
    await finish(a.store.maintain());
    assert.deepEqual(fKeys(w), []);
  });

  test('a tile keeps the record after classic deletes the last task that had it; removed, the file goes after 24 h', async () => {
    const { w, a } = await setup({ list: [item('t_a', { iconId: ICON })], files: [ICON] });
    await run(saveIconTile(a.store, { id: ICON }));
    await classicCommit(w, "(list) => list.filter((t) => t.id !== 't_a')");
    await run(saveColorTile(a.store, '#123456'));
    await settle(6000); // the shadow backup is rewritten without the task, so only the tile holds the record now
    mock.timers.tick(DAY + 60 * MINUTE);
    await settle(0);
    await finish(a.store.maintain());
    assert.deepEqual(fKeys(w), [ICON], 'the tile keeps it');

    const r = await run(removeIconTile(a.store, ICON));
    assert.equal(r.status, 'written');
    await settle(6000);
    mock.timers.tick(DAY - MINUTE);
    await settle(0);
    await finish(a.store.maintain());
    assert.deepEqual(fKeys(w), [ICON], 'not before 24 h');
    mock.timers.tick(2 * MINUTE);
    await settle(0);
    await finish(a.store.maintain());
    assert.deepEqual(fKeys(w), []);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('setDefaultIcon', () => {
  test('an id is looked at and protected; None writes null; a gone file is refused; a replaced default is queued', async () => {
    const { w, a } = await setup({ files: [ICON, ICON2] });
    assert.equal((await run(setDefaultIcon(a.store, ICON))).status, 'written');
    assert.deepEqual(settings(w), { defaultIconId: ICON });
    assert.deepEqual(json(w, 'mp.protectedFiles'), [ICON]);
    assert.equal((await run(setDefaultIcon(a.store, ICON2))).status, 'written');
    assert.equal(queued(w, ICON).length, 1);
    const gone = await run(setDefaultIcon(a.store, GONE));
    assert.deepEqual(pick(gone, 'status', 'reason'), { status: 'refused', reason: 'file-gone' });
    assert.deepEqual(settings(w), { defaultIconId: ICON2 });
    assert.equal(json(w, 'mp.protectedFiles').includes(GONE), false);
    assert.equal((await run(setDefaultIcon(a.store, null))).status, 'written');
    assert.deepEqual(settings(w), { defaultIconId: null });
    assert.equal((await run(setDefaultIcon(a.store, null))).status, 'noop');
  });

  test('None over a stored value the schema refuses writes null', async () => {
    const { w, a } = await setup({ initial: { 'mp.settings': '{"defaultIconId":"x"}' } });
    assert.equal((await run(setDefaultIcon(a.store, null))).status, 'written');
    assert.deepEqual(settings(w), { defaultIconId: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('with file storage down', () => {
  test('no icon tile and no default icon changes, byte for byte; colors still work', async () => {
    const w = storeWorld({
      initial: {
        ...sealedLocal(JSON.stringify([item('t_a')])), 'mp.tiles': JSON.stringify({ icons: [ICON] }), 'mp.settings': JSON.stringify({ defaultIconId: ICON }),
        'mp.pendingDeletes': '[]', 'mp.protectedFiles': JSON.stringify([ICON]),
      },
      files: [ICON],
    });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = await openTab(w, 'A');
    await settle(0);
    assert.equal(a.store.state().files, 'unavailable');
    const before = snapshot(w);
    for (const call of [
      () => removeIconTile(a.store, ICON), () => setDefaultIcon(a.store, null), () => setDefaultIcon(a.store, ICON2),
      () => saveIconTile(a.store, { id: ICON2 }), () => saveIconTile(a.store, { blob: picture() }),
      () => restoreIconTile(a.store, { value: ICON, index: 0, wasDefault: false }),
    ]) {
      assert.deepEqual(pick(await run(call()), 'status', 'reason'), { status: 'refused', reason: 'files' });
      assert.deepEqual(snapshot(w), before);
    }
    assert.equal((await run(saveColorTile(a.store, '#123456'))).status, 'written');
    assert.equal((await run(removeColorTile(a.store, '#123456'))).status, 'written');
    assert.equal((await run(setDefaultColor(a.store, '#123456'))).status, 'written');
  });
});
