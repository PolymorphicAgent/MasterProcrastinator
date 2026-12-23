// tests/unit/core-refs.test.js (v1.2.2, brief items 10 and 11): src/core/refs.js, the holder set, the protected set and protection before
// removal, over v1.2.1's fakes with the real adapters. The queue and the processor are tests/unit/core-deletes.test.js.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): union with the stored set on a
// complete view (never shrinks); skip the scan for a malformed `mp.tiles`; treat `files === null` as "no backups" (complete); read the
// backup listing before the lock (B's recompute drops `f_new`); call `commit` before `protectFiles`; let `withProtection` call `commit`
// after a failed protect; replace an unreadable stored set on an incomplete view (the brief's earlier rule); `protectFiles` writing its
// ids over an unreadable stored set; a throwing read of `mp.protectedFiles` treated as an empty unreadable value; a `ReadOnlyError`
// turned into a `'failed'` result (the read-only case finds a result, not a throw); (fix loop 1, FX2-2) a throwing read of `hw.tasks`, `mp.tiles`
// or `mp.settings` taken as an absent key (`return holders(null)` in `recomputeProtected`'s read helper); (FX2-8) an argument spread over a stored
// array in `readBackupHolders` (`ids.push(...record.fileIds)`: the 200,000-id case throws a RangeError); (v1.2.3, item 22b) `runFileMaintenance` calling
// `withTasksLock` without `local` (the stale-view case finds the record deleted).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { loadStore } from '../helpers/store-vm.js';
import {
  FILES_DB, FRESH_READ_MS, OPEN_TIMEOUT_MS, PREVIEW_DB, StaleReadError, createIdbAdapter, createLocalAdapter, withTasksLock,
} from '../../src/core/adapters.js';
import { createBackup } from '../../src/core/backups.js';
import { openFileStore } from '../../src/core/db.js';
import { backupIdOf } from '../../src/core/ids.js';
import {
  HOLDERS, holdFiles, protectFiles, readBackupHolders, readProtected, recomputeProtected, runFileMaintenance, scanFileIds, settingsHolders,
  taskFileIds, taskRefs, tasksHolders, tilesHolders, withProtection,
} from '../../src/core/refs.js';

const NOW = 1_800_000_000_000;

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const flush = () => new Promise((r) => setImmediate(r));

async function settle(ms = 0) {
  await flush();
  mock.timers.tick(ms);
  await flush();
  mock.timers.tick(0);
  await flush();
  mock.timers.tick(0);
  await flush();
}

function track(promise) {
  const t = { state: 'pending', value: undefined, error: undefined };
  promise.then(
    (v) => { t.state = 'resolved'; t.value = v; },
    (e) => { t.state = 'rejected'; t.error = e; },
  );
  return t;
}

/**
 * Drive a promise to its end: settle until it ends, and while it is still pending after a few rounds (a lock to win, then a timer to
 * wait for) advance the mocked clock by `advanceMs` once. A call still pending after that fails the test.
 */
async function finish(promise, advanceMs = 0) {
  const t = track(promise);
  let advanced = false;
  for (let i = 0; i < 60 && t.state === 'pending'; i++) {
    await settle(0);
    if (i === 10 && advanceMs > 0 && t.state === 'pending' && !advanced) {
      advanced = true;
      await settle(advanceMs);
    }
  }
  if (t.state === 'pending') assert.fail('the call is still pending');
  if (t.state === 'rejected') throw t.error;
  return t.value;
}

const LAYOUT = [{ name: 'files', keyPath: 'id' }];

function adaptersOf(fake, mode) {
  const factory = fake.factory();
  return mode === 'real'
    ? { mode: 'real', idb: createIdbAdapter({ factory }), preview: null }
    : { mode: 'preview', idb: createIdbAdapter({ factory, readOnly: true }), preview: createIdbAdapter({ factory, names: [PREVIEW_DB] }) };
}

/** One origin and one fake IndexedDB, shared by every "tab" made with `tab()`. */
function world({ initial = {}, quotaChars = Infinity, records = [] } = {}) {
  const origin = createFakeOrigin({ initial, quotaChars });
  const fake = createFakeIndexedDB();
  fake.seed(FILES_DB, 1, LAYOUT, records.map((r) => ['files', r])); // `records` are raw (a test may need a record putBackup would refuse)
  return {
    origin,
    fake,
    /** A tab: its own storage handle and its own file store (own connection), as `{ env, local, files }`. */
    async tab(label = 'A', { mode = 'real', local = null } = {}) {
      const t = origin.tab(label);
      const adapter = local ?? createLocalAdapter({ storage: t.storage, events: t.events });
      const files = await finish(openFileStore(adaptersOf(fake, mode)));
      return { env: { local: adapter, files }, local: adapter, files, storage: t.storage };
    },
    /** A tab with no file store (`files: null`). */
    nullTab(label = 'N') {
      const t = origin.tab(label);
      const adapter = createLocalAdapter({ storage: t.storage, events: t.events });
      return { env: { local: adapter, files: null }, local: adapter, files: null, storage: t.storage };
    },
    read: (key) => origin.map.get(key) ?? null,
    set: (key, value) => origin.write(key, value),
    stored: () => new Set(fake.records(FILES_DB, 'files').map(([k]) => k)),
    /** The writes a tab's own code made to `key` (a seed through `set()` is the origin's, with tab null). */
    writesOf: (key) => origin.log.filter((e) => e.key === key && e.tab !== null && e.op === 'set'),
  };
}

const blob = (text = '{}', type = 'application/json') => new Blob([text], { type });

/** A backup record as part 3 seeds one: through `putBackup`. The stand-in of `createBackup` protects first, then puts (item 15's order). */
function backupRecord(kind, createdAt, fileIds, extra = {}) {
  const text = JSON.stringify({ format: 'mp-backup', version: 1, kind, createdAt, keys: {} });
  return {
    id: backupIdOf(kind, createdAt), blob: blob(text), name: `todo-backup-${kind}.json`, type: 'application/json', kind, createdAt,
    app: '1.2.2', build: 'test', size: text.length, fileIds: [...fileIds].sort(), ...extra,
  };
}

const inLock = (fn) => finish(withTasksLock(fn));

const taskList = (...items) => JSON.stringify(items);
const fileTask = (id, iconId, attachments = []) => ({ id, title: id, iconId, attachments });

const ids = (...list) => JSON.stringify(list);

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the holder set and the scan', () => {
  test('HOLDERS is the frozen four-name set', () => {
    // A new holder needs a section 9 decision, and the rollback floor's refs.js must be able to see it (§4.8): changing this list changes
    // what a deletion may do in both apps.
    assert.deepEqual([...HOLDERS], ['hw.tasks', 'mp.tiles.icons', 'mp.settings.defaultIconId', 'b_.fileIds']);
    assert.equal(Object.isFrozen(HOLDERS), true);
  });

  test('scanFileIds: null and empty give nothing; unique and sorted; reads the raw text', () => {
    assert.deepEqual(scanFileIds(null), []);
    assert.deepEqual(scanFileIds(''), []);
    assert.deepEqual(scanFileIds('{"icons":"f_a"}'), ['f_a']);
    assert.deepEqual(scanFileIds('xf_b f_b f_a'), ['f_a', 'f_b']);
    assert.deepEqual(scanFileIds('f_abc_def F_X f_ f_Z9'), ['f_abc'], 'an id ends at the first character outside a-z0-9');
    assert.deepEqual(scanFileIds('"f_\\u0061"'), [], 'a JSON-escaped id is not found (accepted: no app writes one)');
    assert.throws(() => scanFileIds(5), (e) => e instanceof TypeError && /scanFileIds/.test(e.message));
  });
});

describe('taskRefs, taskFileIds: classic\'s fileRefsOf', () => {
  const FIXTURES = new URL('../fixtures/', import.meta.url);

  function itemLists() {
    const lists = [];
    for (const file of fs.readdirSync(FIXTURES).filter((f) => /^v[12]-.*\.json$/.test(f))) {
      const data = JSON.parse(fs.readFileSync(new URL(file, FIXTURES), 'utf8'));
      if (data !== null && typeof data === 'object' && data.local && Array.isArray(data.local['hw.tasks'])) lists.push([file, data.local['hw.tasks']]);
      if (data !== null && typeof data === 'object' && Array.isArray(data.tasks)) lists.push([file, data.tasks]);
    }
    return lists;
  }

  const WRITTEN_OUT = [
    { id: 't_1', iconId: 'b_pre2_1', attachments: [{ id: 'f_a' }, null, [], { id: 5 }, { id: '' }, { id: 'f_b', dataURL: 'x' }] },
    { id: 7, iconId: 'f_num', attachments: 'f_nope' },
    null, 5, 'f_string', [], { id: 't_2', iconId: '', attachments: [{ dataURL: 'data:x' }] },
    { id: 't_3', iconId: 4, attachments: [{ id: 'f_b' }, { id: 'f_c' }] },
  ];

  const classicRefs = (list) => {
    const s = loadStore();
    s.sandbox.__list = list;
    return [...s.run('Array.from(fileRefsOf(__list))')].sort(); // out of the vm: an Array of another realm
  };

  test('taskRefs equals classic on every item list of every v1 and v2 fixture, and on a written-out list', () => {
    const lists = itemLists();
    assert.ok(lists.length >= 30, 'the fixtures were found');
    let withRefs = 0;
    for (const [file, list] of lists) {
      const mine = [...taskRefs(list)].sort();
      assert.deepEqual(mine, classicRefs(list), file);
      if (mine.length > 0) withRefs++;
    }
    assert.ok(withRefs >= 5, 'several fixtures have references');
    assert.deepEqual([...taskRefs(WRITTEN_OUT)].sort(), classicRefs(WRITTEN_OUT));
    assert.deepEqual([...taskRefs(WRITTEN_OUT)].sort(), ['b_pre2_1', 'f_a', 'f_b', 'f_c', 'f_num']);
  });

  test('taskFileIds gives the file ids among them, sorted (a b_ iconId is not one)', () => {
    assert.deepEqual(taskFileIds(WRITTEN_OUT), ['f_a', 'f_b', 'f_c', 'f_num']);
    assert.deepEqual(taskFileIds([]), []);
  });
});

describe('tasksHolders, tilesHolders, settingsHolders, readProtected', () => {
  test('tasksHolders: readable is complete with no ids; unreadable is incomplete with the scan', () => {
    for (const raw of [null, '', '[]', '[{"id":"t_1","iconId":"f_a"}]', '[null,5]']) assert.deepEqual(tasksHolders(raw), { complete: true, ids: [] }, String(raw));
    assert.deepEqual(tasksHolders('[{"id":"t_1","iconId":"f_keep"'), { complete: false, ids: ['f_keep'] });
    assert.deepEqual(tasksHolders('{"a":"f_x"}'), { complete: false, ids: ['f_x'] }, 'an object is not a list');
    assert.deepEqual(tasksHolders('nope'), { complete: false, ids: [] });
  });

  test('tilesHolders on its table', () => {
    const table = [
      [null, true, []],
      ['', true, []],
      ['{}', true, []],
      ['{"icons":[]}', true, []],
      ['{"icons":["f_b","f_a","f_a"]}', true, ['f_a', 'f_b']],
      ['{"other":"f_x"}', true, []],
      ['{"icons":["f_a",{"id":"f_b"}]}', false, ['f_a', 'f_b']],
      ['{"icons":"f_tile"}', false, ['f_tile']],
      ['{"icons":null}', false, []],
      ['{"icons":["b_x_1"]}', false, []],
      ['[]', false, []],
      ['nope f_z', false, ['f_z']],
    ];
    for (const [raw, complete, expected] of table) assert.deepEqual(tilesHolders(raw), { complete, ids: expected }, String(raw));
  });

  test('settingsHolders on its table', () => {
    const table = [
      [null, true, []],
      ['', true, []],
      ['{}', true, []],
      ['{"defaultIconId":null}', true, []],
      ['{"defaultIconId":"f_def"}', true, ['f_def']],
      ['{"defaultIconId":""}', false, []],
      ['{"defaultIconId":42,"x":"f_set"}', false, ['f_set']],
      ['{"defaultIconId":"b_x_1"}', false, []],
      ['{"defaultIconId":"f_ABC"}', false, []],
      ['[1]', false, []],
    ];
    for (const [raw, complete, expected] of table) assert.deepEqual(settingsHolders(raw), { complete, ids: expected }, String(raw));
  });

  test('readProtected: absent ok, "" and non-arrays not ok, only file ids count', () => {
    assert.deepEqual(readProtected(null), { ok: true, ids: [] });
    assert.deepEqual(readProtected(''), { ok: false, ids: [] });
    assert.deepEqual(readProtected('{}'), { ok: false, ids: [] });
    assert.deepEqual(readProtected('nope f_a'), { ok: false, ids: ['f_a'] });
    assert.deepEqual(readProtected('{"x":"f_a"}'), { ok: false, ids: ['f_a'] });
    assert.deepEqual(readProtected('["f_b","f_a","f_a","x",5,"b_x_1"]'), { ok: true, ids: ['f_a', 'f_b'] });
    assert.deepEqual(readProtected('[]'), { ok: true, ids: [] });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('readBackupHolders', () => {
  test('the union of the records\' fileIds, no blob read; files null is incomplete', async () => {
    const w = world({ records: [{ id: 'b_daily_6', blob: 'a string, never read', fileIds: ['f_b', 'f_c'] }] });
    const a = await w.tab();
    await finish(a.files.putBackup(backupRecord('daily', 5, ['f_a', 'f_b'])));
    const view = await finish(readBackupHolders(a.env));
    assert.equal(view.complete, true);
    assert.deepEqual(view.ids, ['f_a', 'f_b', 'f_c']);
    assert.deepEqual([...view.byId.keys()].sort(), ['b_daily_5', 'b_daily_6']);
    assert.deepEqual(view.byId.get('b_daily_5'), ['f_a', 'f_b']);
    const none = await readBackupHolders({ local: a.local, files: null });
    assert.deepEqual({ complete: none.complete, ids: none.ids, size: none.byId.size }, { complete: false, ids: [], size: 0 });
  });

  // FX2-8: no argument spread over a stored array (an engine's call-argument limit is far below what a record can hold).
  test('a record of 200,000 file ids gives a complete view and a complete recompute, no throw', async () => {
    const big = Array.from({ length: 200_000 }, (_, i) => `f_${i.toString(36).padStart(5, '0')}`);
    const w = world({ records: [backupRecord('daily', 5, big)] });
    const a = await w.tab();
    const view = await finish(readBackupHolders(a.env));
    assert.equal(view.complete, true);
    assert.equal(view.ids.length, 200_000);
    assert.equal(view.byId.get('b_daily_5').length, 200_000);
    const result = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(result.status, 'written');
    assert.equal(result.complete, true);
    assert.equal(JSON.parse(w.read('mp.protectedFiles')).length, 200_000);
  });

  test('a record with a string blob and a valid fileIds counts as readable; a bad fileIds makes the view incomplete', async () => {
    const readable = world({ records: [{ id: 'b_daily_1', blob: 'not a blob', fileIds: ['f_a'] }] });
    const view = await finish(readBackupHolders((await readable.tab()).env));
    assert.deepEqual(view, { complete: true, ids: ['f_a'], byId: new Map([['b_daily_1', ['f_a']]]) });
    for (const bad of ['f_a', ['f_a', 3], ['b_x_1'], null, undefined, { 0: 'f_a' }]) {
      const w = world({ records: [{ id: 'b_daily_1', fileIds: ['f_ok'] }, { id: 'b_daily_2', fileIds: bad }] });
      const broken = await finish(readBackupHolders((await w.tab()).env));
      assert.equal(broken.complete, false, JSON.stringify(bad));
      assert.deepEqual(broken.ids, ['f_ok'], 'nothing from the bad record, the good one still counts');
    }
  });

  test('a listing that fails, and a record read that fails, are incomplete', async () => {
    const w = world();
    const a = await w.tab();
    await finish(a.files.putBackup(backupRecord('daily', 5, ['f_a'])));
    await finish(a.files.putBackup(backupRecord('daily', 6, ['f_b'])));
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined);
    assert.equal((await finish(readBackupHolders(a.env))).complete, false);
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    const view = await finish(readBackupHolders(a.env));
    w.fake.onRequest = null;
    assert.equal(view.complete, false);
    assert.deepEqual(view.ids, ['f_b'], 'the readable record still counts');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('recomputeProtected: a complete view', () => {
  async function setup() {
    const w = world({
      initial: {
        'mp.tiles': JSON.stringify({ icons: ['f_tile'] }),
        'mp.settings': JSON.stringify({ defaultIconId: 'f_def' }),
        'hw.tasks': taskList(fileTask('t_1', 'f_task')),
      },
    });
    const a = await w.tab();
    return { w, a };
  }

  test('a tile icon, a default icon and two backups give exactly their union, sorted; the list\'s own references are not copied', async () => {
    const { w, a } = await setup();
    await finish(a.files.putBackup(backupRecord('daily', 5, ['f_b1', 'f_shared'])));
    await finish(a.files.putBackup(backupRecord('shadow', 6, ['f_shared', 'f_a1'])));
    const result = await inLock((held) => recomputeProtected(held, a.env));
    assert.deepEqual(result, { status: 'written', complete: true, ids: ['f_a1', 'f_b1', 'f_def', 'f_shared', 'f_tile'] });
    assert.equal(w.read('mp.protectedFiles'), '["f_a1","f_b1","f_def","f_shared","f_tile"]');
  });

  test('a stored set with an extra id shrinks; equal sets write nothing', async () => {
    const { w, a } = await setup();
    w.set('mp.protectedFiles', ids('f_def', 'f_extra', 'f_tile'));
    const first = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(first.status, 'written');
    assert.equal(w.read('mp.protectedFiles'), '["f_def","f_tile"]');
    const writes = w.origin.log.length;
    const second = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(second.status, 'noop');
    assert.equal(w.origin.log.length, writes, 'an equal set writes nothing');
    // a stored set of the same ids in another order counts as equal
    w.set('mp.protectedFiles', ids('f_tile', 'f_def'));
    const writes2 = w.origin.log.length;
    assert.equal((await inLock((held) => recomputeProtected(held, a.env))).status, 'noop');
    assert.equal(w.origin.log.length, writes2);
  });

  test('an absent key and an empty set write nothing (the key is never created for an empty result)', async () => {
    const w = world();
    const a = await w.tab();
    const before = w.origin.log.length;
    const result = await inLock((held) => recomputeProtected(held, a.env));
    assert.deepEqual(result, { status: 'noop', complete: true, ids: [] });
    assert.equal(w.origin.log.length, before);
    assert.equal(w.read('mp.protectedFiles'), null);
    // an existing key whose set is empty is left as it is too
    w.set('mp.protectedFiles', '[]');
    const writes = w.origin.log.length;
    assert.equal((await inLock((held) => recomputeProtected(held, a.env))).status, 'noop');
    assert.equal(w.origin.log.length, writes);
  });

  for (const stored of ['', '{}', 'nope']) {
    test(`a stored ${JSON.stringify(stored)} is replaced on a complete view`, async () => {
      const { w, a } = await setup();
      w.set('mp.protectedFiles', stored);
      const result = await inLock((held) => recomputeProtected(held, a.env));
      assert.deepEqual(result, { status: 'written', complete: true, ids: ['f_def', 'f_tile'] });
      assert.equal(w.read('mp.protectedFiles'), '["f_def","f_tile"]');
    });
  }

  test('a stored set is written as a sorted JSON array of file ids, and a member that is not a file id is dropped by a shrink', async () => {
    const { w, a } = await setup();
    w.set('mp.protectedFiles', '["f_tile","x",5,"f_def"]');
    const result = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(result.status, 'noop', 'the sets of file ids are equal: nothing to write');
    w.set('mp.protectedFiles', '["f_tile","x",5,"f_def","f_old"]');
    await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(w.read('mp.protectedFiles'), '["f_def","f_tile"]');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('an unreadable stored set is left alone without a complete view', () => {
  const STORED = ['', 'nope'];

  /** The set up of the brief: a stored unreadable value, a backup holding `f_bk`. Each case then breaks one thing. */
  async function setup(stored) {
    const w = world();
    const a = await w.tab();
    await finish(a.files.putBackup(backupRecord('daily', 5, ['f_bk'])));
    w.set('mp.protectedFiles', stored);
    return { w, a };
  }

  const untouched = (w, stored, label) => {
    assert.equal(w.read('mp.protectedFiles'), stored, `${label}: the key is byte for byte as stored`);
    assert.equal(w.writesOf('mp.protectedFiles').length, 0, `${label}: no write of the key in the log`);
  };

  for (const stored of STORED) {
    const name = JSON.stringify(stored);
    const expectNoop = (result) => assert.deepEqual({ status: result.status, complete: result.complete, unreadable: result.unreadable }, { status: 'noop', complete: false, unreadable: true });

    test(`from ${name}: a getAllKeys error`, async () => {
      const { w, a } = await setup(stored);
      w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined);
      expectNoop(await inLock((held) => recomputeProtected(held, a.env)));
      w.fake.onRequest = null;
      untouched(w, stored, 'listing');
    });

    test(`from ${name}: files is null`, async () => {
      const { w } = await setup(stored);
      const n = w.nullTab();
      expectNoop(await inLock((held) => recomputeProtected(held, n.env)));
      untouched(w, stored, 'files null');
    });

    test(`from ${name}: a backup whose get fails NotReadableError`, async () => {
      const { w, a } = await setup(stored);
      w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'error', name: 'NotReadableError' } : undefined);
      expectNoop(await inLock((held) => recomputeProtected(held, a.env)));
      w.fake.onRequest = null;
      untouched(w, stored, 'record read');
    });

    test(`from ${name}: a complete view with mayShrink false`, async () => {
      const { w, a } = await setup(stored);
      const result = await inLock((held) => recomputeProtected(held, a.env, { mayShrink: false }));
      assert.deepEqual({ status: result.status, complete: result.complete, unreadable: result.unreadable }, { status: 'noop', complete: true, unreadable: true });
      untouched(w, stored, 'mayShrink false');
    });

    test(`from ${name}: protectFiles and withProtection leave it byte for byte, and withProtection still commits`, async () => {
      const { w, a } = await setup(stored);
      const protect = await inLock((held) => protectFiles(held, a.env, ['f_new']));
      assert.deepEqual(protect, { status: 'noop', unreadable: true });
      untouched(w, stored, 'protectFiles');
      let calls = 0;
      const result = await inLock((held) => withProtection(held, a.env, ['f_new'], () => {
        calls++;
        w.origin.write('hw.tasks', '[]');
        return 'committed value';
      }));
      assert.equal(calls, 1, 'commit was called');
      assert.equal(result.status, 'committed');
      assert.equal(result.protect.unreadable, true);
      assert.equal(result.result, 'committed value');
      untouched(w, stored, 'withProtection');
    });
  }

  test('a complete view replaces it, and the processor-stopping value is gone', async () => {
    const { w, a } = await setup('');
    const result = await inLock((held) => recomputeProtected(held, a.env));
    assert.deepEqual(result, { status: 'written', complete: true, ids: ['f_bk'] });
    assert.equal(w.read('mp.protectedFiles'), '["f_bk"]');
  });
});

/** The tab's storage, wrapped so that getItem throws for one key only. */
function throwingFor(w, key) {
  const t = w.origin.tab('T');
  const storage = new Proxy(t.storage, {
    get(target, prop) {
      if (prop === 'getItem') return (k) => { if (k === key) throw new Error('storage is gone'); return target.getItem(k); };
      const v = target[prop];
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return createLocalAdapter({ storage, events: t.events });
}

describe('a read of mp.protectedFiles that throws', () => {
  async function setup() {
    const w = world({ initial: { 'mp.tiles': JSON.stringify({ icons: ['f_tile'] }) } });
    const local = throwingFor(w, 'mp.protectedFiles');
    const a = await w.tab('T', { local });
    return { w, a };
  }

  test('recomputeProtected (a complete view and an incomplete one) and protectFiles write nothing and fail unavailable', async () => {
    const { w, a } = await setup();
    const complete = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(complete.status, 'failed');
    assert.equal(complete.cause, 'unavailable');
    assert.equal(complete.error.message, 'storage is gone');
    const n = { env: { local: a.local, files: null } };
    const incomplete = await inLock((held) => recomputeProtected(held, n.env));
    assert.deepEqual({ status: incomplete.status, cause: incomplete.cause }, { status: 'failed', cause: 'unavailable' });
    const protect = await inLock((held) => protectFiles(held, a.env, ['f_new']));
    assert.deepEqual({ status: protect.status, cause: protect.cause }, { status: 'failed', cause: 'unavailable' });
    assert.equal(w.writesOf('mp.protectedFiles').length, 0);
    assert.equal(w.read('mp.protectedFiles'), null);
  });

  test('withProtection does not call commit', async () => {
    const { a } = await setup();
    let calls = 0;
    const result = await inLock((held) => withProtection(held, a.env, ['f_new'], () => { calls++; }));
    assert.equal(calls, 0);
    assert.deepEqual({ status: result.status, stage: result.stage, cause: result.cause }, { status: 'failed', stage: 'protect', cause: 'unavailable' });
    assert.equal(result.error.message, 'storage is gone');
  });
});

// FX2-2: item 11 step 2: a get of hw.tasks, mp.tiles or mp.settings that throws is an unreadable key with nothing to scan, never an
// absent one: the view is incomplete and the set can't shrink.
describe('a read of hw.tasks, mp.tiles or mp.settings that throws', () => {
  for (const key of ['hw.tasks', 'mp.tiles', 'mp.settings']) {
    test(`${key}: the view is incomplete, nothing is written and the stored set stays byte for byte`, async () => {
      const w = world({
        initial: { 'mp.protectedFiles': ids('f_def', 'f_old', 'f_tile'), 'mp.tiles': JSON.stringify({ icons: ['f_tile'] }), 'mp.settings': JSON.stringify({ defaultIconId: 'f_def' }), 'hw.tasks': '[]' },
      });
      const a = await w.tab('T', { local: throwingFor(w, key) });
      const stored = w.read('mp.protectedFiles');
      const result = await inLock((held) => recomputeProtected(held, a.env));
      assert.equal(result.complete, false, 'a throwing holder read is not an absent key');
      assert.equal(result.status, 'noop');
      assert.equal(w.writesOf('mp.protectedFiles').length, 0, 'no write of the key in the log');
      assert.equal(w.read('mp.protectedFiles'), stored, 'byte for byte');
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('an incomplete view never shrinks the stored set', () => {
  /** Each case starts from a stored `["f_old"]` that no holder holds and a backup holding `f_bk`. */
  async function setup(extra = {}) {
    const w = world({ initial: { 'mp.protectedFiles': ids('f_old'), ...extra } });
    const a = await w.tab();
    await finish(a.files.putBackup(backupRecord('daily', 5, ['f_bk'])));
    return { w, a };
  }

  test('a listing that fails', async () => {
    const { w, a } = await setup();
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined);
    const result = await inLock((held) => recomputeProtected(held, a.env));
    w.fake.onRequest = null;
    assert.equal(result.complete, false);
    assert.equal(w.read('mp.protectedFiles'), '["f_old"]', 'nothing to add, nothing dropped');
  });

  test('a backup whose record read throws', async () => {
    const { w, a } = await setup();
    await finish(a.files.putBackup(backupRecord('daily', 6, ['f_other'])));
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    const result = await inLock((held) => recomputeProtected(held, a.env));
    w.fake.onRequest = null;
    assert.equal(result.complete, false);
    assert.equal(w.read('mp.protectedFiles'), '["f_old","f_other"]', 'keeps f_old, adds what could be read');
  });

  test('an IndexedDB open that times out (files: null)', async () => {
    const { w } = await setup();
    w.fake.onOpen = () => ({ kind: 'never' });
    const opening = track(openFileStore(adaptersOf(w.fake, 'real')));
    await settle(OPEN_TIMEOUT_MS);
    assert.equal(opening.state, 'rejected');
    assert.equal(opening.error.name, 'TimeoutError');
    w.fake.onOpen = null;
    const n = w.nullTab();
    const result = await inLock((held) => recomputeProtected(held, n.env));
    assert.equal(result.complete, false);
    assert.equal(w.read('mp.protectedFiles'), '["f_old"]');
  });

  test('a malformed mp.tiles: the set keeps f_old and gains the tile\'s id through the raw scan', async () => {
    const { w, a } = await setup({ 'mp.tiles': '{"icons":"f_tile"}' });
    const result = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(result.complete, false);
    assert.deepEqual(readProtected(w.read('mp.protectedFiles')).ids, ['f_bk', 'f_old', 'f_tile']);
  });

  test('a malformed mp.settings', async () => {
    const { w, a } = await setup({ 'mp.settings': '{"defaultIconId":42,"x":"f_set"}' });
    const result = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(result.complete, false);
    assert.deepEqual(readProtected(w.read('mp.protectedFiles')).ids, ['f_bk', 'f_old', 'f_set']);
  });

  test('an unreadable hw.tasks adds its scanned ids', async () => {
    const { w, a } = await setup({ 'hw.tasks': '[{"id":"t_1","iconId":"f_keep"' });
    const result = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(result.complete, false);
    assert.deepEqual(readProtected(w.read('mp.protectedFiles')).ids, ['f_bk', 'f_keep', 'f_old']);
  });

  test('mayShrink false on a complete view keeps f_old and adds the new holders', async () => {
    const { w, a } = await setup();
    const result = await inLock((held) => recomputeProtected(held, a.env, { mayShrink: false }));
    assert.equal(result.complete, true);
    assert.deepEqual(readProtected(w.read('mp.protectedFiles')).ids, ['f_bk', 'f_old']);
    const shrinking = await inLock((held) => recomputeProtected(held, a.env));
    assert.equal(shrinking.status, 'written');
    assert.deepEqual(readProtected(w.read('mp.protectedFiles')).ids, ['f_bk'], 'the default shrinks, so the previous test saw mayShrink work');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('protection before removal', () => {
  test('a failed mp.protectedFiles write rolls the action back: commit is never called and hw.tasks is unchanged', async () => {
    const before = taskList(fileTask('t_1', 'f_a'));
    const w = world({ initial: { 'hw.tasks': before } });
    const a = await w.tab();
    w.origin.failWrites(({ key }) => key === 'mp.protectedFiles');
    let calls = 0;
    const result = await inLock((held) => withProtection(held, a.env, ['f_a'], () => { calls++; w.origin.write('hw.tasks', '[]'); }));
    w.origin.failWrites(null);
    assert.equal(result.status, 'failed');
    assert.equal(result.stage, 'protect');
    assert.equal(result.cause, 'full');
    assert.equal(result.error.name, 'QuotaExceededError');
    assert.equal(calls, 0, 'the commit never ran');
    assert.equal(w.read('hw.tasks'), before);
  });

  test('without the fault the union is written first, then the commit makes its write and its value is returned', async () => {
    const w = world({ initial: { 'mp.protectedFiles': ids('f_old') } });
    const a = await w.tab();
    const result = await inLock((held) => withProtection(held, a.env, ['f_new', 'f_old', 'junk'], () => {
      a.local.set('hw.tasksSeal', '0:00000000');
      a.local.set('hw.tasks', '[]');
      return 42;
    }));
    assert.deepEqual({ status: result.status, result: result.result, protect: result.protect.status }, { status: 'committed', result: 42, protect: 'written' });
    assert.equal(w.read('mp.protectedFiles'), '["f_new","f_old"]');
    const keys = w.origin.log.map((e) => e.key);
    assert.ok(keys.indexOf('mp.protectedFiles') >= 0 && keys.indexOf('mp.protectedFiles') < keys.indexOf('hw.tasks'), 'the protected set is written before hw.tasks');
  });

  test('a commit that throws passes its error through, and the protected set stays enlarged', async () => {
    const w = world();
    const a = await w.tab();
    const boom = new Error('commit failed');
    await assert.rejects(inLock((held) => withProtection(held, a.env, ['f_new'], () => { throw boom; })), (e) => e === boom);
    assert.equal(w.read('mp.protectedFiles'), '["f_new"]');
  });

  test('protectFiles: the stored set plus the file ids among ids; nothing written when nothing changes', async () => {
    const w = world({ initial: { 'mp.protectedFiles': ids('f_a') } });
    const a = await w.tab();
    assert.deepEqual(await inLock((held) => protectFiles(held, a.env, ['f_b', 'f_a', 'x', 5, 'b_x_1'])), { status: 'written' });
    assert.equal(w.read('mp.protectedFiles'), '["f_a","f_b"]');
    const writes = w.origin.log.length;
    assert.deepEqual(await inLock((held) => protectFiles(held, a.env, ['f_a', 'junk'])), { status: 'noop' });
    assert.deepEqual(await inLock((held) => protectFiles(held, a.env, [])), { status: 'noop' });
    assert.equal(w.origin.log.length, writes);
    const fresh = world();
    const b = await fresh.tab();
    assert.deepEqual(await inLock((held) => protectFiles(held, b.env, ['x'])), { status: 'noop' });
    assert.equal(fresh.read('mp.protectedFiles'), null, 'never created for nothing');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// v1.4.4, item 2. Mutations this block must fail on (scratch copy, never committed): the look before the protect.
describe('holdFiles (v1.4.4)', () => {
  const rec = (id) => ({ id, blob: blob(id), name: id, type: 'text/plain' });
  const hold = (a, list) => finish(withTasksLock((held) => holdFiles(held, a.env, list)), 11000);
  const gets = (w) => w.fake.log.filter((e) => e.ops?.includes('get')).flatMap((e) => e.keys);

  test('held: the protected set is written before the first get, and added says so', async () => {
    const w = world({ initial: { 'mp.protectedFiles': ids('f_old') }, records: [rec('f_a'), rec('f_b')] });
    const a = await w.tab();
    let atFirstGet;
    w.fake.onRequest = ({ op }) => {
      if (op === 'get' && atFirstGet === undefined) atFirstGet = w.read('mp.protectedFiles');
      return undefined;
    };
    assert.deepEqual(await hold(a, ['f_a', 'f_b']), { status: 'held', added: true });
    assert.equal(atFirstGet, '["f_a","f_b","f_old"]', 'protected before the first look');
    assert.deepEqual(gets(w), ['f_a', 'f_b']);
    assert.equal(w.read('mp.protectedFiles'), '["f_a","f_b","f_old"]');
    assert.deepEqual(await hold(a, ['f_a']), { status: 'held', added: false }, 'already protected: nothing written');
  });

  test('gone: the ids with no record, after every look; a stored set that is unreadable protects already and is left alone', async () => {
    const w = world({ records: [rec('f_a')] });
    const a = await w.tab();
    assert.deepEqual(await hold(a, ['f_x', 'f_a', 'f_y']), { status: 'gone', ids: ['f_x', 'f_y'], added: true });
    w.set('mp.protectedFiles', '{');
    assert.deepEqual(await hold(a, ['f_a']), { status: 'held', added: false });
    assert.equal(w.read('mp.protectedFiles'), '{');
  });

  test('a get that rejects or times out is a failed look, and the next id is not asked', async () => {
    const w = world({ records: [rec('f_a'), rec('f_b')] });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'error', name: 'UnknownError' } : undefined);
    const bad = await hold(a, ['f_a', 'f_b']);
    assert.deepEqual([bad.status, bad.stage, bad.cause, bad.added], ['failed', 'look', 'unavailable', true]);
    assert.equal(bad.error.name, 'UnknownError');
    w.fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'never' } : undefined);
    const slow = await hold(a, ['f_a', 'f_b']);
    assert.deepEqual([slow.status, slow.stage, slow.cause, slow.added], ['failed', 'look', 'timeout', false]);
    assert.equal(gets(w).filter((k) => k === 'f_b').length, 0);
  });

  test('a failed protect looks at nothing', async () => {
    const w = world({ records: [rec('f_a')] });
    const a = await w.tab();
    w.origin.failWrites(({ key }) => key === 'mp.protectedFiles');
    const result = await hold(a, ['f_a']);
    w.origin.failWrites(null);
    assert.deepEqual([result.status, result.stage, result.cause, result.added], ['failed', 'protect', 'full', false]);
    assert.deepEqual(gets(w), []);
  });

  test('a token that dies during a look: failed, cause lock', async () => {
    const w = world({ records: [rec('f_a')] });
    const a = await w.tab();
    let inner;
    await finish(withTasksLock((held) => {
      inner = holdFiles(held, a.env, ['f_a']); // not awaited: the token dies at once
    }));
    assert.deepEqual(await finish(inner), { status: 'failed', stage: 'look', cause: 'lock', added: true });
  });

  test('no file store is a failed look with nothing written; a bad id or token is a TypeError naming the function', async () => {
    const w = world();
    const n = w.nullTab();
    assert.deepEqual(await inLock((held) => holdFiles(held, n.env, ['f_a'])), { status: 'failed', stage: 'look', cause: 'unavailable', added: false });
    assert.equal(w.read('mp.protectedFiles'), null);
    const a = await w.tab();
    for (const bad of [['b_daily_5'], ['x'], 'f_a', [5]]) {
      await assert.rejects(inLock((held) => holdFiles(held, a.env, bad)), (e) => e instanceof TypeError && /holdFiles/.test(e.message));
    }
    await assert.rejects(holdFiles({}, a.env, ['f_a']), (e) => e instanceof TypeError && /holdFiles/.test(e.message));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('concurrent recomputes (several tabs, one lock manager)', () => {
  test('a maintenance run that waits behind a backup keeps the file the backup protected', async () => {
    const w = world({ initial: { 'hw.tasks': taskList(fileTask('t_1', 'f_new')) } });
    const a = await w.tab('A');
    const b = await w.tab('B');
    // A's own listing is held (the fake's late fault), so B asks while A holds the lock and before f_new is protected or its record written
    let lists = 0;
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' && lists++ === 0 ? { kind: 'late', afterMs: 3000 } : undefined);
    const aRun = track(withTasksLock((held) => createBackup(held, a.env, { kind: 'daily', app: '1.2.2', build: 'test' })));
    for (let i = 0; i < 10; i++) await settle(0);
    assert.equal(aRun.state, 'pending');
    const bRun = track(runFileMaintenance(b.env)); // B's listing, if it were read now, would be empty
    for (let i = 0; i < 10; i++) await settle(0);
    assert.equal(bRun.state, 'pending', 'B waits for the lock');
    await settle(3000);
    for (let i = 0; i < 60 && (aRun.state === 'pending' || bRun.state === 'pending'); i++) await settle(0);
    w.fake.onRequest = null;
    assert.equal(aRun.state, 'resolved');
    assert.equal(aRun.value.status, 'written');
    assert.equal(bRun.state, 'resolved');
    assert.equal(bRun.value.protect.complete, true);
    assert.equal(w.read('mp.protectedFiles'), '["f_new"]', 'B\'s recompute, run after A released, keeps f_new');
    assert.deepEqual(await finish(a.files.listBackupIds()), [aRun.value.id]);
  });

  test('ten interleaved recomputes and backups from three tabs end with the union of every backup and the tiles', async () => {
    const w = world({ initial: { 'mp.tiles': JSON.stringify({ icons: ['f_tile'] }), 'mp.protectedFiles': ids('f_stale') } });
    const tabs = [await w.tab('A'), await w.tab('B'), await w.tab('C')];
    const runs = [];
    for (let i = 0; i < 10; i++) {
      const tab = tabs[i % 3];
      runs.push(i % 2 === 0
        ? withTasksLock((held) => createBackup(held, tab.env, {
          kind: 'pre2', app: '1.2.2', build: 'test', overrides: { 'hw.tasks': taskList(fileTask('t_1', `f_b${i}`, [{ id: 'f_shared' }])) },
        }))
        : withTasksLock((held) => recomputeProtected(held, tab.env)));
    }
    await finish(Promise.all(runs));
    const records = w.fake.records(FILES_DB, 'files').filter(([k]) => k.startsWith('b_'));
    assert.equal(records.length, 5);
    const expected = [...new Set(['f_tile', ...records.flatMap(([, r]) => r.fileIds)])].sort();
    assert.deepEqual(readProtected(w.read('mp.protectedFiles')).ids, expected);
    assert.ok(!expected.includes('f_stale'));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the lock token, the mode and the read-only adapter', () => {
  async function deadToken() {
    let token;
    await withTasksLock((held) => { token = held; });
    return token;
  }

  test('every in-lock function called with a dead token or a look-alike is a TypeError naming it', async () => {
    const w = world();
    const a = await w.tab();
    const dead = await deadToken();
    for (const bad of [dead, {}, null, undefined, Object.freeze({ mode: 'real' })]) {
      await assert.rejects(recomputeProtected(bad, a.env), (e) => e instanceof TypeError && /recomputeProtected/.test(e.message));
      assert.throws(() => protectFiles(bad, a.env, []), (e) => e instanceof TypeError && /protectFiles/.test(e.message));
      assert.throws(() => withProtection(bad, a.env, [], () => {}), (e) => e instanceof TypeError && /withProtection/.test(e.message));
    }
  });

  test('a live preview token over a real-mode file store is a TypeError (and the reverse)', async () => {
    const w = world();
    const real = await w.tab('A');
    const preview = await w.tab('P', { mode: 'preview' });
    await withTasksLock(async (held) => {
      await assert.rejects(recomputeProtected(held, real.env), (e) => e instanceof TypeError && /recomputeProtected/.test(e.message));
      assert.throws(() => protectFiles(held, real.env, ['f_a']), TypeError);
      // the preview file store takes the preview token
      assert.deepEqual(protectFiles(held, preview.env, []), { status: 'noop' });
    }, { mode: 'preview' });
    await withTasksLock((held) => {
      assert.throws(() => protectFiles(held, preview.env, ['f_a']), (e) => e instanceof TypeError && /another mode/.test(e.message));
    });
  });

  test('a bad env or option is a TypeError with nothing read', async () => {
    const w = world();
    const a = await w.tab();
    const before = w.origin.log.length;
    await withTasksLock(async (held) => {
      assert.throws(() => protectFiles(held, null, []), TypeError);
      assert.throws(() => protectFiles(held, { local: {}, files: null }, []), TypeError);
      assert.throws(() => protectFiles(held, { local: a.local }, []), TypeError, 'files must be given (null or a store)');
      assert.throws(() => protectFiles(held, a.env, 'f_a'), TypeError);
      assert.throws(() => withProtection(held, a.env, [], 'nope'), TypeError);
      await assert.rejects(recomputeProtected(held, a.env, { mayShrink: 'no' }), TypeError);
      await assert.rejects(recomputeProtected(held, a.env, null), TypeError);
    });
    assert.equal(w.origin.log.length, before);
  });

  test('a token that dies during the recompute\'s listing: nothing is written and the cause is lock', async () => {
    const w = world({ initial: { 'mp.protectedFiles': ids('f_old'), 'mp.tiles': JSON.stringify({ icons: ['f_tile'] }) } });
    const a = await w.tab();
    await finish(a.files.putBackup(backupRecord('daily', 5, ['f_bk'])));
    let inner;
    await finish(withTasksLock((held) => {
      inner = recomputeProtected(held, a.env);
      // returns without awaiting: the token dies at once
    }));
    const result = await finish(inner);
    assert.deepEqual({ status: result.status, cause: result.cause }, { status: 'failed', cause: 'lock' });
    assert.equal(w.read('mp.protectedFiles'), '["f_old"]');
  });

  test('protectFiles, withProtection and recomputeProtected over a read-only local adapter throw ReadOnlyError, never a result', async () => {
    const w = world({ initial: { 'mp.tiles': JSON.stringify({ icons: ['f_tile'] }) } });
    const t = w.origin.tab('R');
    const local = createLocalAdapter({ storage: t.storage, events: t.events, readOnly: true });
    const a = await w.tab('R', { local });
    const readOnly = (e) => e.name === 'ReadOnlyError';
    await withTasksLock(async (held) => {
      assert.throws(() => protectFiles(held, a.env, ['f_new']), readOnly);
      let calls = 0;
      assert.throws(() => withProtection(held, a.env, ['f_new'], () => { calls++; }), readOnly);
      assert.equal(calls, 0);
      await assert.rejects(recomputeProtected(held, a.env), readOnly);
    });
    assert.equal(w.read('mp.protectedFiles'), null);
  });
});

describe('runFileMaintenance', () => {
  test('recomputes, then processes, in one lock; the processor runs whatever the recompute\'s status', async () => {
    const w = world({ initial: { 'mp.tiles': JSON.stringify({ icons: ['f_tile'] }) } });
    const a = await w.tab();
    const result = await finish(runFileMaintenance(a.env));
    assert.equal(result.protect.status, 'written');
    assert.deepEqual(result.process, { deleted: [], done: 0, dropped: 0, stopped: null, queueWrite: 'noop' });
    assert.equal(w.read('mp.protectedFiles'), '["f_tile"]');
    // files: null: the recompute is incomplete, the processor stops, neither throws
    const n = w.nullTab();
    const again = await finish(runFileMaintenance(n.env, { mayShrink: false, mayContinue: () => true }));
    assert.equal(again.protect.complete, false);
    assert.deepEqual(await finish(runFileMaintenance(a.env, { mode: 'real' })).then((r) => r.protect.status), 'noop');
    await assert.rejects(runFileMaintenance(a.env, null), TypeError);
  });

  test('in preview mode it takes the page-local queue and never navigator.locks', async () => {
    const w = world();
    const p = await w.tab('P', { mode: 'preview' });
    const request = mock.method(globalThis.navigator.locks, 'request');
    const result = await finish(runFileMaintenance(p.env, { mode: 'preview' }));
    assert.equal(request.mock.callCount(), 0);
    assert.equal(result.protect.status, 'noop');
    request.mock.restore();
  });
});

// v1.2.3, brief item 22b: `runFileMaintenance` takes the lock with `local: env.local`, so every read of the recompute and the processor follows
// `withTasksLock`'s fresh-read check (adapters.js). Mutation (scratch copy, never committed): call `withTasksLock` without `local` (the first case
// finds the record deleted and the queue emptied).
describe('runFileMaintenance and the fresh-read guard (v1.2.3, item 22b)', () => {
  const GEN = 'mp.lockGen';
  const gen = (n) => String(n).padStart(16, '0');

  async function ownGen() {
    const names = (await navigator.locks.query()).held.map((l) => l.name).filter((n) => n.startsWith('mp.tasks.gen:'));
    return names.reduce((m, n) => Math.max(m, Number(n.slice('mp.tasks.gen:'.length))), 0);
  }

  function holdReceipt(n) {
    return new Promise((resolve) => {
      let release;
      const kept = new Promise((r) => {
        release = r;
      });
      navigator.locks.request(`mp.tasks.gen:${gen(n)}`, () => {
        resolve({ release });
        return kept;
      });
    });
  }

  /** A page whose localStorage answers from `stale` until `reads` reads of the counter have been made (`Infinity`: for ever). */
  function lagging(real, stale, reads) {
    let counted = 0;
    return {
      reads: () => counted,
      storage: {
        getItem(k) {
          if (k === GEN) counted++;
          if (counted <= reads) return Object.hasOwn(stale, k) ? stale[k] : null;
          return real.getItem(k);
        },
        setItem: (k, v) => real.setItem(k, v),
        removeItem: (k) => real.removeItem(k),
        key: (i) => real.key(i),
        get length() {
          return real.length;
        },
      },
    };
  }

  async function advance(ms) {
    for (let left = ms; left > 0;) {
      const step = Math.min(16, left);
      left -= step;
      mock.timers.tick(step);
      await flush();
      await flush();
    }
  }

  const DUE = JSON.stringify([{ id: 'f_old', notBefore: NOW - 1000 }]);
  const oldRecord = { id: 'f_old', blob: new Blob(['x']), name: 'old', type: 'text/plain' };

  test('a receipt ahead of a counter that never arrives: it rejects StaleReadError at FRESH_READ_MS, deletes no record and leaves the queue as it was', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': DUE }, records: [oldRecord] });
    const T = (await ownGen()) + 5;
    w.set(GEN, gen(T));
    const view = lagging(w.origin.tab('S').storage, { 'mp.pendingDeletes': DUE, [GEN]: gen(T - 2) }, Infinity);
    const a = await w.tab('A', { local: createLocalAdapter({ storage: view.storage }) });
    const other = await holdReceipt(T);
    try {
      const logBefore = w.origin.log.length;
      const run = track(runFileMaintenance(a.env));
      for (let i = 0; i < 40 && view.reads() === 0; i++) await settle(0);
      await advance(FRESH_READ_MS - 1);
      assert.equal(run.state, 'pending', 'still waiting at FRESH_READ_MS - 1');
      await advance(1);
      await settle(0);
      assert.equal(run.state, 'rejected');
      assert.ok(run.error instanceof StaleReadError);
      assert.deepEqual([...w.stored()], ['f_old'], 'no record was deleted');
      assert.equal(w.read('mp.pendingDeletes'), DUE, 'the queue is unchanged');
      assert.equal(w.read('mp.protectedFiles'), null, 'the recompute wrote nothing');
      assert.equal(w.origin.log.length, logBefore, 'nothing was written');
    } finally {
      other.release();
    }
  });

  test('with the view caught up, the due entry is processed: the record is deleted and the queue emptied', async () => {
    const w = world({ initial: { 'mp.pendingDeletes': DUE }, records: [oldRecord] });
    const T = (await ownGen()) + 5;
    w.set(GEN, gen(T));
    const view = lagging(w.origin.tab('S').storage, { 'mp.pendingDeletes': DUE, [GEN]: gen(T - 2) }, 2);
    const a = await w.tab('A', { local: createLocalAdapter({ storage: view.storage }) });
    const other = await holdReceipt(T);
    try {
      const run = track(runFileMaintenance(a.env));
      for (let i = 0; i < 40 && run.state === 'pending'; i++) {
        await advance(16);
        await settle(0);
      }
      assert.equal(run.state, 'resolved');
      assert.deepEqual(run.value.process.deleted, ['f_old']);
      assert.deepEqual([...w.stored()], []);
      assert.equal(Number(w.read(GEN)), T + 1, 'the hold wrote, so it published its counter past the receipt');
    } finally {
      other.release();
    }
  });
});
