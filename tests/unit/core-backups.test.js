// tests/unit/core-backups.test.js (v1.2.2, brief items 14 to 16): src/core/backups.js, the backup format, create, copy, list, delete and
// retention, over v1.2.1's fakes with the real adapters (db.js's file store, refs.js's queue and processor).
//
// Also the two cases of the brief's §7 list that need `createBackup` and `deleteBackup` (moved here from core-deletes.test.js): "a backup
// holding a file that a task dropped" and "fileIds and an unparseable hw.tasks".
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): put before protect; keep the
// record after a failed protect; queue every `fileIds` id on delete; roll off by id order instead of `createdAt`; count a `createdAt` from
// the future as older than 30 days; roll off `pre2`; read the keys before the listing; delete the record before queuing (the failed-append
// test finds the record gone); stop on a `get` that fails `NotReadableError`; read the other backups once before the loop (`f_s` never
// queued); default `mayShrink` in the recompute `createBackup`'s retention runs; stop on a `preimport` whose `fileIds` came from a scan;
// (fix loop 1, FX2-1) drop the queue half of `protectedAndQueued` (`if (false && verdict.state === 'ok')`), drop its stored-set half (`if (false && stored.ok)`), drop the
// default-icon subtraction in `onlyHeldBy` (the `attempt(KEYS.settings, ...)` loop); (FX2-3) go on to the next record after a `TimeoutError` or
// `AbortError` of another record's read or of the listing in `removeBackups` (the `isStuck` returns); (FX2-4) remove the `isHeld` check after the
// other backups are read in `removeBackups`, remove the one before the recompute in `deleteBackup`; (FX2-8) an argument spread over a stored array
// in `backupFileIds`, `removeBackups`' others or queued ids (`push(...x)`); (FX2-6) drop `source.type !== BACKUP_TYPE` from
// `copyBackup`, (v1.2.3, item 22b) leave `EXCLUDED` as it was (without `LOCK_GEN_KEY`: the `isBackedUpKey`, the blob and the overrides cases fail), (FX2-10) remove the `Number.isSafeInteger(createdAt)` returns of `createBackup` and `copyBackup` (and, for the first, restore the
// `if (err instanceof TypeError) throw err` of its step 3 catch), make `backupName` use the UTC date (`toISOString().slice(0, 10)`) instead of `localDate`; (fix loop 1, FX5-1) drop `keep` from `createBackup`'s `retentionAfter` call.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { sealedLocal } from '../helpers/seal.js';
import { FILES_DB, PREVIEW_DB, createIdbAdapter, createLocalAdapter, withTasksLock } from '../../src/core/adapters.js';
import {
  BACKUP_KINDS, RETENTION, applyRetention, backupFileIds, copyBackup, createBackup, deleteBackup, isBackedUpKey, listBackups,
  removeBackups, retainedBy,
} from '../../src/core/backups.js';
import { openFileStore } from '../../src/core/db.js';
import { backupIdOf } from '../../src/core/ids.js';
import { processDueDeletes, protectFiles, recomputeProtected } from '../../src/core/refs.js';
import { localDate } from '../../src/core/time.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const APP = '1.2.2';
const BUILD = 'test-build';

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

/** Settle until the promise ends; while it is still pending after a few rounds, advance the mocked clock by `advanceMs` once. */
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

const fileRecord = (id) => ({ id, blob: new Blob([id]), name: id, type: 'text/plain' });

/** A storage whose reads are recorded, for the tests that say "nothing is read". */
function countingStorage(storage) {
  const calls = [];
  return {
    calls,
    storage: {
      getItem: (k) => { calls.push(k); return storage.getItem(k); },
      setItem: (k, v) => storage.setItem(k, v),
      removeItem: (k) => storage.removeItem(k),
      key: (i) => { calls.push('#key'); return storage.key(i); },
      get length() { calls.push('#length'); return storage.length; },
    },
  };
}

/** One origin and one fake IndexedDB shared by every "tab"; `files` are file ids to seed, `backups` raw `b_` records. */
function world({ initial = {}, files = [], backups = [], quotaChars = Infinity } = {}) {
  const origin = createFakeOrigin({ initial, quotaChars });
  const fake = createFakeIndexedDB();
  fake.seed(FILES_DB, 1, LAYOUT, [...files.map((id) => ['files', fileRecord(id)]), ...backups.map((r) => ['files', r])]);
  return {
    origin,
    fake,
    async tab(label = 'A', { mode = 'real', local = null, wrap = null } = {}) {
      const t = origin.tab(label);
      const storage = wrap === null ? t.storage : wrap(t.storage);
      const adapter = local ?? createLocalAdapter({ storage, events: t.events });
      const filesStore = await finish(openFileStore(adaptersOf(fake, mode)));
      return { env: { local: adapter, files: filesStore }, local: adapter, files: filesStore };
    },
    nullTab(label = 'N') {
      const t = origin.tab(label);
      return { env: { local: createLocalAdapter({ storage: t.storage, events: t.events }), files: null } };
    },
    read: (key) => origin.map.get(key) ?? null,
    set: (key, value) => origin.write(key, value),
    stored: () => new Set(fake.records(FILES_DB, 'files').map(([k]) => k)),
    record: (id) => fake.records(FILES_DB, 'files').find(([k]) => k === id)?.[1],
    backupKeys: () => fake.records(FILES_DB, 'files').map(([k]) => k).filter((k) => k.startsWith('b_')).sort(),
    queue: () => JSON.parse(origin.map.get('mp.pendingDeletes') ?? '[]'),
    protectedSet: () => JSON.parse(origin.map.get('mp.protectedFiles') ?? '[]'),
    writesOf: (key) => origin.log.filter((e) => e.key === key && e.tab !== null && e.op === 'set'),
    fileWrites: () => fake.log.filter((e) => e.db === FILES_DB && e.mode === 'readwrite'),
  };
}

const inLock = (fn, advanceMs = 0) => finish(withTasksLock(fn), advanceMs);
const create = (tab, kind, extra = {}, advanceMs = 0) => inLock((held) => createBackup(held, tab.env, { kind, app: APP, build: BUILD, ...extra }), advanceMs);
const retention = (tab, options = {}) => inLock((held) => applyRetention(held, tab.env, options));
const remove = (tab, id, options = {}) => inLock((held) => deleteBackup(held, tab.env, id, options));
const processNow = (tab, options = {}) => inLock((held) => processDueDeletes(held, tab.env, options));
const setNow = (ms) => mock.timers.setTime(ms);

const taskItem = (id, iconId, attachments = []) => ({ id, title: id, iconId, attachments });
const att = (id) => ({ id, name: id, type: 'text/plain' });
const tasksOf = (...items) => sealedLocal(items);
const putSealed = (w, ...items) => {
  const s = sealedLocal(items);
  w.set('hw.tasks', s['hw.tasks']);
  w.set('hw.tasksSeal', s['hw.tasksSeal']);
};

/** A backup record as a test seeds one straight into the fake (raw: a test may need one `putBackup` would refuse). */
function rawBackup(kind, createdAt, fileIds = [], extra = {}) {
  const text = JSON.stringify({ format: 'mp-backup', version: 1, kind, createdAt, app: APP, build: BUILD, keys: {} });
  return {
    id: backupIdOf(kind, createdAt), blob: new Blob([text], { type: 'application/json' }), name: `todo-backup-${kind}.json`, type: 'application/json',
    kind, createdAt, app: APP, build: BUILD, size: text.length, fileIds: [...fileIds].sort(), ...extra,
  };
}

/** Seed a backup through the file store (the way v2 writes one), with its ids protected first. */
const seedBackup = (tab, kind, createdAt, fileIds) => inLock(async (held) => {
  protectFiles(held, tab.env, fileIds);
  await tab.files.putBackup(rawBackup(kind, createdAt, fileIds));
});

const blobKeys = async (record) => JSON.parse(await record.blob.text());

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the format: kinds, retention table, backed-up keys', () => {
  test('BACKUP_KINDS and RETENTION are the frozen tables of section 4.9', () => {
    assert.deepEqual([...BACKUP_KINDS], ['pre2', 'prerelease', 'daily', 'preimport', 'prerestore', 'foreign', 'shadow']);
    assert.ok(Object.isFrozen(BACKUP_KINDS) && Object.isFrozen(RETENTION));
    assert.deepEqual(RETENTION, {
      pre2: { keepAll: true },
      prerelease: { newest: 3, withinMs: 30 * 86400000 },
      daily: { newest: 3 },
      preimport: { newest: 3 },
      prerestore: { newest: 3 },
      foreign: { newest: 3 },
      shadow: { newest: 1 },
    });
    for (const row of Object.values(RETENTION)) assert.ok(Object.isFrozen(row));
  });

  // Changes on purpose in v1.2.3: `mp.lockGen` (the fresh-read guard's counter, adapters.js) is excluded too: four excluded keys are five, so no
  // restore can write an old counter back (roadmap §4.9).
  test('isBackedUpKey: hw. keys, the two exact names, and mp. keys but the five excluded', () => {
    for (const name of ['hw.tasks', 'hw.tasksSeal', 'hw.sort', 'hw.anything', 'noFirstVisit', 'lastLoadedVersion', 'mp.settings', 'mp.tiles', 'mp.reminders', 'mp.future', 'mp.classic', 'mp.lastBackupBuild']) {
      assert.equal(isBackedUpKey(name), true, name);
    }
    for (const name of ['mp.reminders.device', 'mp.pendingDeletes', 'mp.protectedFiles', 'mp.cleanupCandidates', 'mp.lockGen', 'other', 'noFirstVisitX', 'lastLoadedVersion.bak', 'HW.tasks', '', 'b_x_1']) {
      assert.equal(isBackedUpKey(name), false, name);
    }
    assert.equal(isBackedUpKey(5), false);
    assert.equal(isBackedUpKey(null), false);
  });

  test('retainedBy on its table: each kind, ranks 0 to 4, and createdAt 31 days ago, 29 days ago, an hour ahead', () => {
    const at = (kind, rank, createdAt) => retainedBy(RETENTION[kind], rank, createdAt, NOW);
    for (let rank = 0; rank < 5; rank++) {
      assert.equal(at('pre2', rank, NOW - 400 * DAY), true, `pre2 rank ${rank}`);
      assert.equal(at('daily', rank, NOW - 31 * DAY), rank < 3, `daily rank ${rank}`);
      assert.equal(at('preimport', rank, NOW - 31 * DAY), rank < 3);
      assert.equal(at('prerestore', rank, NOW - 31 * DAY), rank < 3);
      assert.equal(at('foreign', rank, NOW - 31 * DAY), rank < 3);
      assert.equal(at('shadow', rank, NOW - 31 * DAY), rank < 1);
      assert.equal(at('prerelease', rank, NOW - 31 * DAY), rank < 3, `prerelease 31 days, rank ${rank}`);
      assert.equal(at('prerelease', rank, NOW - 29 * DAY), true, `prerelease 29 days, rank ${rank}`);
      assert.equal(at('prerelease', rank, NOW + HOUR), true, `prerelease an hour ahead, rank ${rank}`);
      assert.equal(at('daily', rank, NOW + HOUR), rank < 3, 'a kind with no withinMs ignores the date');
    }
    assert.equal(retainedBy(RETENTION.prerelease, 5, NOW - 30 * DAY, NOW), false, 'exactly 30 days old is not within');
    assert.throws(() => retainedBy(null, 0, 0, 0), (e) => e instanceof TypeError && /retainedBy/.test(e.message));
    assert.throws(() => retainedBy(RETENTION.daily, -1, 0, 0), TypeError);
    assert.throws(() => retainedBy(RETENTION.daily, 0, 'x', 0), TypeError);
  });

  test('backupFileIds: tasks by their items, tiles and the default icon as holders, scans for what does not parse, no other key', () => {
    const tasks = JSON.stringify([
      { ...taskItem('t_1', 'f_icon', [att('f_a2'), att('f_a1'), att('b_pre2_1')]), description: 'see f_ghost' }, null, taskItem('t_2', 'f_icon'),
    ]);
    const keys = {
      'hw.tasks': tasks,
      'mp.tiles': JSON.stringify({ icons: ['f_t2', 'f_t1', 'f_t1'] }),
      'mp.settings': JSON.stringify({ defaultIconId: 'f_def' }),
      'mp.other': '{"icons":["f_x"]}',
    };
    assert.deepEqual(backupFileIds(keys), ['f_a1', 'f_a2', 'f_def', 'f_icon', 'f_t1', 'f_t2']);
    assert.deepEqual(backupFileIds({ 'hw.tasks': '[{"id":"t_1","iconId":"f_keep"' }), ['f_keep'], 'a cut-short list: the scan');
    assert.deepEqual(backupFileIds({ 'mp.tiles': '{"icons":"f_tile"}', 'mp.settings': '{"defaultIconId":42,"x":"f_set"}' }), ['f_set', 'f_tile'], 'malformed holders: the scan');
    assert.deepEqual(backupFileIds({}), []);
    assert.deepEqual(backupFileIds({ 'hw.tasks': '', 'mp.tiles': '' }), []);
    assert.throws(() => backupFileIds(null), (e) => e instanceof TypeError && /backupFileIds/.test(e.message));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('createBackup: the record, the blob and the arguments', () => {
  const STORAGE = {
    'hw.tasks': JSON.stringify([taskItem('t_1', 'f_icon')]),
    'hw.tasksSeal': '1:00000000',
    'hw.sort': 'manual',
    'hw.particles': '1',
    noFirstVisit: '1',
    lastLoadedVersion: '1.1',
    'mp.settings': JSON.stringify({ defaultIconId: 'f_def' }),
    'mp.tiles': JSON.stringify({ icons: ['f_tile'] }),
    'mp.reminders': '{"on":true}',
    'mp.future': '{"x":1}',
    'mp.reminders.device': 'dev',
    'mp.pendingDeletes': '[{"id":"f_q","notBefore":5}]',
    'mp.protectedFiles': '["f_p"]',
    'mp.cleanupCandidates': '[]',
    'mp.lockGen': '0000000000000007',
    other: 'x',
    noFirstVisitX: '1',
    'lastLoadedVersion.bak': '1.0',
  };

  test('the record has the section 4.9 fields in order plus addedAt, and the blob is the format of the brief', async () => {
    const w = world({ initial: STORAGE });
    const a = await w.tab();
    const result = await create(a, 'daily');
    assert.equal(result.status, 'written');
    const createdAt = NOW;
    assert.equal(result.id, `b_daily_${createdAt}`);
    assert.equal(result.createdAt, createdAt);
    assert.deepEqual(result.fileIds, ['f_def', 'f_icon', 'f_tile']);
    const rec = w.record(result.id);
    assert.deepEqual(Object.keys(rec), ['id', 'blob', 'name', 'type', 'kind', 'createdAt', 'app', 'build', 'size', 'fileIds', 'addedAt']);
    assert.equal(rec.type, 'application/json');
    assert.equal(rec.kind, 'daily');
    assert.equal(rec.app, APP);
    assert.equal(rec.build, BUILD);
    assert.equal(rec.addedAt, NOW);
    assert.equal(rec.name, `todo-backup-daily-${localDate(createdAt)}.json`);
    assert.equal(rec.size, rec.blob.size);
    assert.equal(result.size, rec.size);
    const parsed = await blobKeys(rec);
    assert.deepEqual(Object.keys(parsed), ['format', 'version', 'kind', 'createdAt', 'app', 'build', 'keys']);
    assert.deepEqual([parsed.format, parsed.version, parsed.kind, parsed.createdAt, parsed.app, parsed.build], ['mp-backup', 1, 'daily', createdAt, APP, BUILD]);
    assert.deepEqual(Object.keys(parsed.keys), Object.keys(parsed.keys).slice().sort(), 'keys in sorted order');
    assert.deepEqual(Object.keys(parsed.keys), [
      'hw.particles', 'hw.sort', 'hw.tasks', 'hw.tasksSeal', 'lastLoadedVersion', 'mp.future', 'mp.reminders', 'mp.settings', 'mp.tiles', 'noFirstVisit',
    ]);
    assert.equal(parsed.keys['hw.tasks'], STORAGE['hw.tasks'], 'the raw string, byte for byte');
    for (const left of ['mp.reminders.device', 'mp.pendingDeletes', 'mp.protectedFiles', 'mp.cleanupCandidates', 'mp.lockGen', 'other', 'noFirstVisitX', 'lastLoadedVersion.bak']) {
      assert.ok(!(left in parsed.keys), `${left} is left out`);
    }
    assert.deepEqual(rec.fileIds, [...rec.fileIds].sort());
  });

  test('overrides replace the stored value of a key, and null leaves it out', async () => {
    const w = world({ initial: STORAGE });
    const a = await w.tab();
    const result = await create(a, 'foreign', { overrides: { 'hw.tasks': '[{"id":"t_9","iconId":"f_over"}]', 'hw.sort': null, 'hw.newkey': 'n' } });
    const parsed = await blobKeys(w.record(result.id));
    assert.equal(parsed.keys['hw.tasks'], '[{"id":"t_9","iconId":"f_over"}]');
    assert.ok(!('hw.sort' in parsed.keys));
    assert.equal(parsed.keys['hw.newkey'], 'n');
    assert.deepEqual(result.fileIds, ['f_def', 'f_over', 'f_tile']);
  });

  test('a bad argument is a TypeError that names the function, with nothing read and no transaction', async () => {
    const w = world({ initial: STORAGE });
    const counter = countingStorage(w.origin.tab('A').storage);
    const a = await w.tab('A', { wrap: () => counter.storage });
    const before = w.fake.log.length;
    const bad = [
      { kind: 'weekly' }, { kind: 5 }, { kind: 'toString' }, { kind: 'daily', app: '1.2' }, { kind: 'daily', app: 12 }, { kind: 'daily', build: '' },
      { kind: 'daily', build: 7 }, { kind: 'daily', overrides: { other: 'x' } }, { kind: 'daily', overrides: { 'mp.pendingDeletes': 'x' } }, { kind: 'daily', overrides: { 'mp.lockGen': '0000000000000001' } },
      { kind: 'daily', overrides: { 'hw.tasks': 5 } }, { kind: 'daily', overrides: [] }, { kind: 'daily', overrides: null }, { kind: 'daily', mayShrink: 'no' },
    ];
    for (const extra of bad) {
      await assert.rejects(create(a, 'daily', extra), (e) => e instanceof TypeError && /createBackup/.test(e.message), JSON.stringify(extra));
    }
    await assert.rejects(inLock((held) => createBackup(held, a.env, null)), (e) => e instanceof TypeError && /createBackup/.test(e.message));
    assert.deepEqual(counter.calls, [], 'nothing was read');
    assert.equal(w.fake.log.length, before, 'no transaction');
    assert.equal(w.backupKeys().length, 0);
  });

  test('a dead token, a look-alike and a token of the other mode are TypeErrors; files null is a failed result', async () => {
    const w = world({ initial: STORAGE });
    const a = await w.tab();
    let dead;
    await withTasksLock((held) => { dead = held; });
    for (const bad of [dead, {}, null, Object.freeze({ mode: 'real' })]) {
      await assert.rejects(createBackup(bad, a.env, { kind: 'daily', app: APP, build: BUILD }), (e) => e instanceof TypeError && /createBackup/.test(e.message));
    }
    await withTasksLock(async (held) => {
      await assert.rejects(createBackup(held, a.env, { kind: 'daily', app: APP, build: BUILD }), (e) => e instanceof TypeError && /createBackup/.test(e.message));
    }, { mode: 'preview' });
    const n = w.nullTab();
    assert.deepEqual(await create(n, 'daily'), { status: 'failed', cause: 'unavailable' });
    assert.equal(w.backupKeys().length, 0);
  });

  test('a token that dies during the call writes nothing and gives cause lock (create, copy, delete, retention)', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_p')), backups: [rawBackup('shadow', 500, ['f_s']), rawBackup('daily', 9, ['f_d'])] });
    const a = await w.tab();
    const dying = async (call) => {
      let promise;
      await withTasksLock((held) => { promise = call(held); }); // the callback returns without awaiting: the token dies
      return finish(promise);
    };
    const writesBefore = w.origin.log.length;
    const made = await dying((held) => createBackup(held, a.env, { kind: 'daily', app: APP, build: BUILD }));
    assert.deepEqual(made, { status: 'failed', cause: 'lock' });
    const copied = await dying((held) => copyBackup(held, a.env, { from: 'b_shadow_500', kind: 'foreign' }));
    assert.deepEqual(copied, { status: 'failed', cause: 'lock' });
    const deleted = await dying((held) => deleteBackup(held, a.env, 'b_daily_9'));
    assert.equal(deleted.status, 'failed');
    assert.equal(deleted.cause, 'lock');
    const rolled = await dying((held) => applyRetention(held, a.env, {}));
    assert.equal(rolled.status, 'failed');
    assert.equal(rolled.cause, 'lock');
    assert.deepEqual(w.fileWrites(), [], 'no readwrite transaction on files');
    assert.equal(w.origin.log.length, writesBefore, 'no storage write');
    assert.deepEqual(w.backupKeys(), ['b_daily_9', 'b_shadow_500']);
  });

  test('a token that dies while the put is pending: the record is written, the retention reports cause lock and runs nothing', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_p')), backups: [10, 11, 12].map((t) => rawBackup('daily', t)) });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'late', afterMs: 1000 } : undefined);
    let promise;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const lock = withTasksLock(async (held) => {
      promise = createBackup(held, a.env, { kind: 'daily', app: APP, build: BUILD });
      await gate; // the callback ends while the put is pending
    });
    for (let i = 0; i < 10; i++) await settle(0);
    assert.equal(promise !== undefined, true, 'the call started');
    release();
    await finish(lock);
    const live = track(promise);
    await settle(1000);
    for (let i = 0; i < 60 && live.state === 'pending'; i++) await settle(0);
    w.fake.onRequest = null;
    assert.equal(live.state, 'resolved');
    assert.equal(live.value.status, 'written');
    assert.deepEqual(live.value.retention, { status: 'failed', rolledOff: [], queued: [], protect: null, cause: 'lock' });
    assert.equal(w.backupKeys().length, 4, 'nothing was rolled off');
  });

  test('a ReadOnlyError of a read-only local adapter is thrown as it is, not turned into a result', async () => {
    const w = world({ initial: { 'hw.tasks': JSON.stringify([taskItem('t_1', 'f_icon')]) } });
    const t = w.origin.tab('R');
    const local = createLocalAdapter({ storage: t.storage, events: t.events, readOnly: true });
    const a = await w.tab('R', { local });
    await assert.rejects(create(a, 'daily'), (e) => e.name === 'ReadOnlyError');
    assert.equal(w.backupKeys().length, 0, 'the ids could not be protected, so nothing was put');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('createBackup: fileIds, createdAt and ids', () => {
  test('fileIds come from tasks, tiles and the default icon, are fixed when the backup is written, and a scan serves a list that does not parse', async () => {
    const w = world({
      initial: {
        ...tasksOf(taskItem('t_1', 'f_b', [att('f_a')]), taskItem('t_2', 'f_b')),
        'mp.tiles': JSON.stringify({ icons: ['f_tile'] }),
        'mp.settings': JSON.stringify({ defaultIconId: 'f_def' }),
      },
    });
    const a = await w.tab();
    const first = await create(a, 'daily');
    assert.deepEqual(first.fileIds, ['f_a', 'f_b', 'f_def', 'f_tile']);
    putSealed(w, taskItem('t_3', 'f_other'));
    assert.deepEqual(w.record(first.id).fileIds, ['f_a', 'f_b', 'f_def', 'f_tile'], 'unchanged after hw.tasks changes');

    w.set('hw.tasks', '[{"id":"t_1","iconId":"f_keep"');
    w.set('mp.tiles', '{"icons":"f_scanned"}');
    const second = await create(a, 'preimport');
    assert.equal(second.status, 'written');
    assert.deepEqual(second.fileIds, ['f_def', 'f_keep', 'f_scanned'], 'the conservative scan');
  });

  test('a backup holding a file that a task dropped: its file is kept 25 h later, and deleted a day after the backup is deleted', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_x')), files: ['f_x'] });
    const a = await w.tab();
    const made = await create(a, 'daily');
    assert.deepEqual(made.fileIds, ['f_x']);
    // The task is removed and f_x queued, as classic does it.
    putSealed(w);
    w.set('mp.pendingDeletes', JSON.stringify([{ id: 'f_x', notBefore: NOW + DAY }]));

    mock.timers.tick(25 * HOUR);
    const first = await processNow(a);
    assert.deepEqual(first, { deleted: [], done: 1, dropped: 0, stopped: null, queueWrite: 'written' });
    assert.ok(w.stored().has('f_x'), 'the backup holds it');
    assert.deepEqual(w.queue(), []);

    const deleted = await remove(a, made.id);
    assert.equal(deleted.status, 'deleted');
    assert.deepEqual(deleted.queued, ['f_x']);
    assert.deepEqual(w.queue(), [{ id: 'f_x', notBefore: NOW + 25 * HOUR + DAY }]);
    assert.ok(w.stored().has('f_x'), 'queued, not deleted');
    assert.equal(w.backupKeys().length, 0);
    assert.deepEqual(w.protectedSet(), [], 'the recompute shrank the set');

    mock.timers.tick(25 * HOUR);
    const second = await processNow(a);
    assert.deepEqual(second.deleted, ['f_x']);
    assert.ok(!w.stored().has('f_x'));
  });

  test('a preimport taken over an unparseable hw.tasks holds the scanned ids and does not stop deletion', async () => {
    const w = world({ initial: { 'hw.tasks': '[{"id":"t_1","iconId":"f_keep"' }, files: ['f_keep', 'f_gone'] });
    const a = await w.tab();
    const made = await create(a, 'preimport');
    assert.equal(made.status, 'written');
    assert.deepEqual(made.fileIds, ['f_keep']);
    assert.deepEqual(w.record(made.id).fileIds, ['f_keep']);
    // hw.tasks is readable again (a sealed empty list); due entries for f_keep and f_gone
    putSealed(w);
    w.set('mp.pendingDeletes', JSON.stringify([{ id: 'f_keep', notBefore: NOW - 1000 }, { id: 'f_gone', notBefore: NOW - 1000 }]));
    const result = await processNow(a);
    assert.equal(result.stopped, null, 'the backup does not stop the run');
    assert.deepEqual(result.deleted, ['f_gone']);
    assert.ok(w.stored().has('f_keep'));
    assert.ok(!w.stored().has('f_gone'));
  });

  test('createdAt follows the read of the keys: a write during the listing is in the blob, and createdAt is not earlier than it', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_old')) });
    const a = await w.tab();
    let n = 0;
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' && n++ === 0 ? { kind: 'late', afterMs: 1000 } : undefined);
    const run = track(withTasksLock((held) => createBackup(held, a.env, { kind: 'daily', app: APP, build: BUILD })));
    for (let i = 0; i < 10; i++) await settle(0);
    assert.equal(run.state, 'pending', "A's listing is held");
    mock.timers.tick(400);
    const writeAt = Date.now();
    const newRaw = JSON.stringify([taskItem('t_2', 'f_new')]);
    w.set('hw.tasks', newRaw);
    await settle(700);
    for (let i = 0; i < 60 && run.state === 'pending'; i++) await settle(0);
    w.fake.onRequest = null;
    assert.equal(run.state, 'resolved');
    const result = run.value;
    assert.equal(result.status, 'written');
    const parsed = await blobKeys(w.record(result.id));
    assert.equal(parsed.keys['hw.tasks'], newRaw, 'the blob holds the write');
    assert.deepEqual(result.fileIds, ['f_new']);
    assert.ok(result.createdAt >= writeAt, 'createdAt is not earlier than the write');
    assert.equal(parsed.createdAt, result.createdAt);
  });

  test('two backups of one kind in one millisecond take t and t + 1; a pre2 and a daily in one millisecond share t', async () => {
    const w = world();
    const a = await w.tab();
    const one = await create(a, 'daily');
    const two = await create(a, 'daily');
    const three = await create(a, 'daily');
    assert.deepEqual([one.createdAt, two.createdAt, three.createdAt], [NOW, NOW + 1, NOW + 2]);
    assert.deepEqual([one.id, two.id], [`b_daily_${NOW}`, `b_daily_${NOW + 1}`]);
    const pre = await create(a, 'pre2');
    assert.equal(pre.createdAt, NOW, 'another kind starts at the clock');
    assert.equal(pre.id, `b_pre2_${NOW}`);
    assert.equal(w.record(two.id).createdAt, NOW + 1);
    assert.equal(w.record(two.id).id, two.id);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('createBackup: protect first, then put', () => {
  test('the mp.protectedFiles write happens before the put', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_p')) });
    const a = await w.tab();
    let seenAt = -1;
    w.origin.failWrites(({ key }) => {
      if (key === 'mp.protectedFiles') seenAt = w.fake.log.length;
      return false;
    });
    try {
      const result = await create(a, 'daily');
      assert.equal(result.status, 'written');
    } finally {
      w.origin.failWrites(null);
    }
    assert.ok(seenAt >= 0, 'the protected set was written');
    const before = w.fake.log.slice(0, seenAt).filter((e) => e.db === FILES_DB && e.mode === 'readwrite');
    assert.deepEqual(before, [], 'no readwrite transaction on files before the protected set is written');
    assert.ok(w.fake.log.slice(seenAt).some((e) => e.db === FILES_DB && e.mode === 'readwrite'), 'the put comes after');
    assert.deepEqual(w.protectedSet(), ['f_p']);
  });

  test('a failed protect is cause protect, and no b_ record exists', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_p')) });
    const a = await w.tab();
    w.origin.failWrites(({ key }) => key === 'mp.protectedFiles');
    try {
      const result = await create(a, 'daily');
      assert.equal(result.status, 'failed');
      assert.equal(result.cause, 'protect');
      assert.equal(result.error.name, 'QuotaExceededError');
    } finally {
      w.origin.failWrites(null);
    }
    assert.deepEqual(w.backupKeys(), []);
    assert.deepEqual(w.fileWrites(), [], 'no readwrite transaction on files at all');
  });

  test('a put that fails with QuotaExceededError is cause full and leaves the protected ids', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_p')) });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const result = await create(a, 'daily');
    w.fake.onRequest = null;
    assert.equal(result.status, 'failed');
    assert.equal(result.cause, 'full');
    assert.equal(result.error.name, 'QuotaExceededError');
    assert.deepEqual(w.backupKeys(), []);
    assert.deepEqual(w.protectedSet(), ['f_p'], 'the ids stay until the next complete recompute');
  });

  test('a put that never settles is cause timeout at 10 s, with a cleanup that resolves true', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_p')) });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const result = await create(a, 'daily', {}, 10000);
    w.fake.onRequest = null;
    assert.equal(result.status, 'failed');
    assert.equal(result.cause, 'timeout');
    assert.equal(result.error.name, 'TimeoutError');
    assert.ok(result.cleanup instanceof Promise);
    assert.equal(await finish(result.cleanup), true);
    assert.deepEqual(w.backupKeys(), []);
  });

  test('with the clean-up delete held too, the lock callback still settles at 10 s and the lock is released', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_p')) });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'put' || op === 'delete' ? { kind: 'never' } : undefined);
    const result = await create(a, 'daily', {}, 10000);
    assert.equal(result.cause, 'timeout');
    const cleanup = track(result.cleanup);
    await settle(0);
    assert.equal(cleanup.state, 'pending', 'the clean-up is held');
    w.fake.onRequest = null;
    // B takes the lock at once: the first call has released it
    assert.deepEqual(await inLock(() => 'got it'), 'got it');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the retention (roll-off)', () => {
  test('four daily backups: the oldest goes after the fourth is written, and only the ids it alone held are queued', async () => {
    const w = world({ initial: { ...tasksOf(taskItem('t_1', 'f_task')), 'mp.tiles': JSON.stringify({ icons: ['f_tile'] }) } });
    const a = await w.tab();
    const oldest = backupIdOf('daily', NOW - 3000);
    await seedBackup(a, 'daily', NOW - 3000, ['f_only1', 'f_shared', 'f_task', 'f_tile']);
    await seedBackup(a, 'daily', NOW - 2000, ['f_shared', 'f_two']);
    await seedBackup(a, 'daily', NOW - 1000, ['f_three']);
    assert.deepEqual(w.protectedSet(), ['f_only1', 'f_shared', 'f_task', 'f_three', 'f_tile', 'f_two']);
    // The fourth is written over a list with no task and no tile in it (an override), so it holds none of them.
    const fourth = await create(a, 'daily', { overrides: { 'hw.tasks': null, 'mp.tiles': null } });
    assert.equal(fourth.status, 'written');
    assert.deepEqual(fourth.fileIds, []);
    assert.equal(fourth.retention.status, 'written');
    assert.deepEqual(fourth.retention.rolledOff, [oldest]);
    assert.deepEqual(fourth.retention.queued, ['f_only1'], 'f_shared is held by a newer backup, f_task by a task, f_tile by a tile');
    assert.ok(!w.backupKeys().includes(oldest));
    assert.equal(w.backupKeys().length, 3);
    assert.deepEqual(w.queue().map((e) => e.id), ['f_only1']);
    assert.equal(w.queue()[0].notBefore, Date.now() + DAY);
    assert.deepEqual(w.protectedSet(), ['f_shared', 'f_three', 'f_tile', 'f_two'], 'the set shrank to the holders left');
    assert.equal(fourth.retention.protect.status, 'written');
  });

  test('daily backups whose createdAt crosses a digit boundary: the time order decides, not the id order', async () => {
    const w = world();
    const a = await w.tab();
    const made = [];
    for (const t of [9, 10, 11, 12]) {
      setNow(t);
      made.push(await create(a, 'daily'));
    }
    assert.deepEqual(made.map((m) => m.id), ['b_daily_9', 'b_daily_10', 'b_daily_11', 'b_daily_12']);
    assert.deepEqual(w.backupKeys(), ['b_daily_10', 'b_daily_11', 'b_daily_12'], 'b_daily_9 is the one rolled off');
    assert.deepEqual(made[3].retention.rolledOff, ['b_daily_9']);
  });

  test('prerelease: five over 40 days keep the newest 3 and every one from the last 30 days', async () => {
    const ages = [40, 38, 36, 20, 5];
    const w = world({ backups: ages.map((d) => rawBackup('prerelease', NOW - d * DAY)) });
    const a = await w.tab();
    const result = await retention(a, { kinds: ['prerelease'] });
    assert.equal(result.status, 'written');
    assert.deepEqual(result.rolledOff, [backupIdOf('prerelease', NOW - 40 * DAY), backupIdOf('prerelease', NOW - 38 * DAY)], 'oldest first');
    assert.deepEqual(w.backupKeys(), [36, 20, 5].map((d) => backupIdOf('prerelease', NOW - d * DAY)).sort());

    const w2 = world({ backups: [29, 28, 27, 26, 5].map((d) => rawBackup('prerelease', NOW - d * DAY)) });
    const b = await w2.tab();
    const noop = await retention(b, { kinds: ['prerelease'] });
    assert.equal(noop.status, 'noop');
    assert.equal(w2.backupKeys().length, 5, 'five within 30 days: all kept');
  });

  test('four prerelease records dated ahead of now and two older than 30 days: the four stay, the two go', async () => {
    const future = [1, 2, 3, 4].map((h) => rawBackup('prerelease', NOW + h * HOUR));
    const old = [rawBackup('prerelease', NOW - 40 * DAY), rawBackup('prerelease', NOW - 50 * DAY)];
    const w = world({ backups: [...future, ...old] });
    const a = await w.tab();
    const result = await retention(a, { kinds: ['prerelease'] });
    assert.deepEqual(result.rolledOff, [backupIdOf('prerelease', NOW - 50 * DAY), backupIdOf('prerelease', NOW - 40 * DAY)]);
    assert.deepEqual(w.backupKeys(), future.map((r) => r.id).sort());
  });

  test('shadow keeps 1, and the new record was written before the old one went', async () => {
    const w = world();
    const a = await w.tab();
    const first = await create(a, 'shadow');
    mock.timers.tick(1000);
    const second = await create(a, 'shadow');
    assert.deepEqual(second.retention.rolledOff, [first.id]);
    assert.deepEqual(w.backupKeys(), [second.id]);
    const writes = w.fileWrites();
    const putAt = writes.findIndex((e) => e.ops.includes('put') && e.keys.includes(second.id));
    const deleteAt = writes.findIndex((e) => e.ops.includes('delete') && e.keys.includes(first.id));
    assert.ok(putAt >= 0 && deleteAt > putAt, 'put of the new shadow, then delete of the old one');
  });

  test('five pre2 records are all kept, by the kind and by the default sweep', async () => {
    const w = world({ backups: [1, 2, 3, 4, 5].map((n) => rawBackup('pre2', n)) });
    const a = await w.tab();
    assert.equal((await retention(a, { kinds: ['pre2'] })).status, 'noop');
    assert.equal((await retention(a)).status, 'noop');
    assert.equal(w.backupKeys().length, 5);
    const more = await create(a, 'pre2');
    assert.equal(more.retention.status, 'noop');
    assert.equal(w.backupKeys().length, 6);
  });

  test('a record of an unknown kind and an unreadable record are never rolled off', async () => {
    const unreadable = rawBackup('daily', 100, [], { createdAt: 'x' });
    const w = world({
      backups: [
        rawBackup('future', 1, ['f_a']), { ...rawBackup('daily', 2), id: 'b_nonsense' }, unreadable,
        ...[10, 11, 12, 13].map((t) => rawBackup('daily', t)),
      ],
    });
    const a = await w.tab();
    const result = await retention(a);
    assert.deepEqual(result.rolledOff, ['b_daily_10']);
    assert.deepEqual(w.backupKeys(), ['b_daily_100', 'b_daily_11', 'b_daily_12', 'b_daily_13', 'b_future_1', 'b_nonsense']);
  });

  test('a listing that fails deletes nothing', async () => {
    const w = world({ backups: [10, 11, 12, 13].map((t) => rawBackup('daily', t)) });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined);
    const result = await retention(a);
    w.fake.onRequest = null;
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.rolledOff, []);
    assert.equal(w.backupKeys().length, 4);
    assert.deepEqual(w.fileWrites(), []);
  });

  test('two rolled-off backups that share f_s queue it once, after the second is gone', async () => {
    const ages = [60, 50, 40, 35, 34];
    const sets = [['f_s', 'f_o60'], ['f_s', 'f_o50'], ['f_k40'], ['f_k35'], ['f_k34']];
    const w = world({ initial: { 'mp.protectedFiles': JSON.stringify([...new Set(sets.flat())].sort()) }, backups: ages.map((d, i) => rawBackup('prerelease', NOW - d * DAY, sets[i])) });
    const a = await w.tab();
    const result = await retention(a, { kinds: ['prerelease'] });
    assert.equal(result.status, 'written');
    assert.deepEqual(result.rolledOff, [backupIdOf('prerelease', NOW - 60 * DAY), backupIdOf('prerelease', NOW - 50 * DAY)]);
    assert.deepEqual(result.queued, ['f_o60', 'f_o50', 'f_s']);
    assert.deepEqual(w.queue().map((e) => e.id), ['f_o60', 'f_o50', 'f_s'], 'f_s once');
    assert.deepEqual(w.protectedSet(), ['f_k34', 'f_k35', 'f_k40'], 'the set lost exactly the queued ids');
  });

  test('keep names a record that stays whatever its rank; kinds and keep are checked', async () => {
    const w = world({ backups: [10, 11, 12, 13].map((t) => rawBackup('daily', t)) });
    const a = await w.tab();
    const result = await retention(a, { kinds: ['daily'], keep: ['b_daily_10'] });
    assert.equal(result.status, 'noop');
    assert.equal(w.backupKeys().length, 4);
    await assert.rejects(retention(a, { kinds: ['bogus'] }), (e) => e instanceof TypeError && /applyRetention/.test(e.message));
    await assert.rejects(retention(a, { keep: 'b_daily_10' }), (e) => e instanceof TypeError && /applyRetention/.test(e.message));
    await assert.rejects(retention(a, { mayShrink: 1 }), (e) => e instanceof TypeError && /applyRetention/.test(e.message));
    assert.deepEqual(await retention(w.nullTab()).then((r) => r.status), 'failed');
  });

  test('createBackup\'s keep names a record its own retention never rolls off (fix loop 1, FX5-1); the default keeps none, and keep is checked', async () => {
    const w = world();
    const a = await w.tab();
    const first = await create(a, 'shadow');
    mock.timers.tick(1000);
    const second = await create(a, 'shadow', { keep: [first.id] });
    assert.deepEqual(second.retention.rolledOff, [], 'the kept shadow stays beside the new one');
    assert.deepEqual(w.backupKeys(), [first.id, second.id].sort());
    mock.timers.tick(1000);
    const third = await create(a, 'shadow');
    assert.deepEqual(third.retention.rolledOff, [first.id, second.id], 'a later create without keep rolls both off');
    assert.deepEqual(w.backupKeys(), [third.id]);
    await assert.rejects(create(a, 'shadow', { keep: 'b_shadow_1' }), (e) => e instanceof TypeError && /createBackup/.test(e.message));
    await assert.rejects(create(a, 'shadow', { keep: [1] }), (e) => e instanceof TypeError && /createBackup/.test(e.message));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('mayShrink reaches every recompute', () => {
  // A shadow that holds f_old (a file nothing else holds), then a newer shadow that rolls it off.
  async function twoShadows(second) {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_old')) });
    const a = await w.tab();
    const first = await create(a, 'shadow');
    putSealed(w);
    mock.timers.tick(1000);
    const result = await second(a, first);
    return { w, a, first, result };
  }

  test('a shadow created with mayShrink false keeps the old id in the stored set; with the default it shrinks', async () => {
    const keep = await twoShadows((a) => create(a, 'shadow', { mayShrink: false }));
    assert.deepEqual(keep.result.retention.queued, ['f_old']);
    assert.deepEqual(keep.w.protectedSet(), ['f_old']);
    const shrink = await twoShadows((a) => create(a, 'shadow'));
    assert.deepEqual(shrink.w.protectedSet(), []);
  });

  test('deleteBackup and applyRetention with mayShrink false likewise', async () => {
    const del = await twoShadows((a, first) => remove(a, first.id, { mayShrink: false }));
    assert.equal(del.result.status, 'deleted');
    assert.deepEqual(del.w.protectedSet(), ['f_old']);
    const delShrink = await twoShadows((a, first) => remove(a, first.id));
    assert.deepEqual(delShrink.w.protectedSet(), []);

    const ret = await twoShadows(async (a, first) => {
      await seedBackup(a, 'shadow', Date.now(), []);
      return retention(a, { kinds: ['shadow'], mayShrink: false });
    });
    assert.deepEqual(ret.result.rolledOff.length, 1);
    assert.deepEqual(ret.w.protectedSet(), ['f_old']);
  });

  test('copyBackup passes mayShrink to its retention too', async () => {
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_old')), backups: [] });
    const a = await w.tab();
    const shadow = await create(a, 'shadow');
    putSealed(w);
    await seedBackup(a, 'foreign', 1, ['f_gone']);
    await seedBackup(a, 'foreign', 2, []);
    await seedBackup(a, 'foreign', 3, []);
    await seedBackup(a, 'foreign', 4, []);
    // an old foreign backup holding f_gone rolls off when the copy is made; the set must keep f_gone under mayShrink false
    const result = await inLock((held) => copyBackup(held, a.env, { from: shadow.id, kind: 'foreign', mayShrink: false }));
    assert.equal(result.status, 'written');
    assert.ok(result.retention.rolledOff.includes('b_foreign_1'));
    assert.ok(w.protectedSet().includes('f_gone'));
  });
});

// FX2-10: a listed id whose timestamp is at the end of the safe integers is stored data: createdAt can't be the next one, and the call is a
// result, never a TypeError (only the argument checks at the top of a function throw).
describe('a listed id at the end of the safe integers', () => {
  const MAX = Number.MAX_SAFE_INTEGER; // 9007199254740991

  test('createBackup: failed unavailable, nothing written, no throw', async () => {
    const w = world({ backups: [rawBackup('daily', MAX, [])] });
    const a = await w.tab();
    const result = await create(a, 'daily');
    assert.deepEqual(result, { status: 'failed', cause: 'unavailable' });
    assert.deepEqual(w.backupKeys(), [`b_daily_${MAX}`]);
    assert.deepEqual(w.fileWrites(), []);
    assert.equal(w.read('mp.protectedFiles'), null);
    const other = await create(a, 'shadow');
    assert.equal(other.status, 'written', 'another kind is not affected');
  });

  test('one step short: the next backup is written at the last safe integer, and the one after it is a result too', async () => {
    const w = world({ backups: [rawBackup('daily', MAX - 1, [])] });
    const a = await w.tab();
    const first = await create(a, 'daily');
    assert.equal(first.status, 'written');
    assert.equal(first.id, `b_daily_${MAX}`);
    assert.deepEqual(await create(a, 'daily'), { status: 'failed', cause: 'unavailable' });
  });

  test('copyBackup: the free-id search stops at the end of the safe integers with a failed result', async () => {
    const w = world({ backups: [rawBackup('shadow', MAX, ['f_s']), rawBackup('foreign', MAX, [])] });
    const a = await w.tab();
    const before = w.backupKeys();
    const result = await inLock((held) => copyBackup(held, a.env, { from: `b_shadow_${MAX}`, kind: 'foreign' }));
    assert.deepEqual(result, { status: 'failed', cause: 'unavailable' });
    assert.deepEqual(w.backupKeys(), before);
    assert.deepEqual(w.fileWrites(), []);
    assert.equal(w.read('mp.protectedFiles'), null, 'nothing protected');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('copyBackup', () => {
  test('a shadow copied to foreign keeps its date, blob, fileIds, app and build; a second copy gets t0 + 1', async () => {
    const t0 = NOW;
    const w = world({ initial: tasksOf(taskItem('t_1', 'f_s')) });
    const a = await w.tab();
    const shadow = await create(a, 'shadow', { app: '1.2.2-rc.1', build: 'rc-build' });
    mock.timers.tick(3 * DAY);
    const copy = await inLock((held) => copyBackup(held, a.env, { from: shadow.id, kind: 'foreign' }));
    assert.equal(copy.status, 'written');
    assert.equal(copy.id, `b_foreign_${t0}`);
    assert.equal(copy.createdAt, t0);
    assert.deepEqual(copy.fileIds, ['f_s']);
    const src = w.record(shadow.id);
    const rec = w.record(copy.id);
    assert.deepEqual(Object.keys(rec), ['id', 'blob', 'name', 'type', 'kind', 'createdAt', 'app', 'build', 'size', 'fileIds', 'addedAt']);
    assert.equal(rec.kind, 'foreign');
    assert.equal(rec.createdAt, t0);
    assert.equal(rec.app, '1.2.2-rc.1');
    assert.equal(rec.build, 'rc-build');
    assert.equal(rec.name, `todo-backup-foreign-${localDate(t0)}.json`);
    assert.equal(rec.size, src.blob.size);
    assert.equal(await rec.blob.text(), await src.blob.text(), 'the same bytes');
    assert.equal(rec.addedAt, t0 + 3 * DAY, 'addedAt is the put');
    const listed = await listBackups(a.env);
    assert.equal(listed.backups.find((b) => b.id === copy.id).createdAt, t0, 'listed with the shadow date');
    assert.ok(w.stored().has(shadow.id), 'the source stays');
    const again = await inLock((held) => copyBackup(held, a.env, { from: shadow.id, kind: 'foreign' }));
    assert.equal(again.createdAt, t0 + 1);
    assert.equal(again.id, `b_foreign_${t0 + 1}`);
  });

  test('with three foreign records newer than t0 already stored the copy is kept, and the next createBackup of foreign rolls the oldest off', async () => {
    const w = world({ backups: [rawBackup('shadow', 500, ['f_s'])] });
    const a = await w.tab();
    for (const t of [1000, 2000, 3000]) await seedBackup(a, 'foreign', t, []);
    const copy = await inLock((held) => copyBackup(held, a.env, { from: 'b_shadow_500', kind: 'foreign' }));
    assert.equal(copy.status, 'written');
    assert.equal(copy.id, 'b_foreign_500');
    assert.deepEqual(copy.retention.rolledOff, [], 'the copy is never rolled off by the retention that follows it');
    assert.equal(w.backupKeys().filter((k) => k.startsWith('b_foreign_')).length, 4);
    const next = await create(a, 'foreign');
    assert.deepEqual(next.retention.rolledOff, ['b_foreign_500', 'b_foreign_1000'], 'the normal rule at the next retention');
  });

  test('a missing source is missing; an invalid fileIds is unreadable and writes nothing; bad arguments are TypeErrors', async () => {
    const w = world({ backups: [rawBackup('shadow', 500, ['f_s'], { fileIds: 'f_s' }), rawBackup('shadow', 600, [], { fileIds: ['f_b', 'f_a'] })] });
    const a = await w.tab();
    assert.deepEqual(await inLock((held) => copyBackup(held, a.env, { from: 'b_shadow_999', kind: 'foreign' })), { status: 'missing' });
    for (const from of ['b_shadow_500', 'b_shadow_600']) {
      const result = await inLock((held) => copyBackup(held, a.env, { from, kind: 'foreign' }));
      assert.deepEqual(result, { status: 'failed', cause: 'unreadable' }, from);
    }
    assert.deepEqual(w.backupKeys(), ['b_shadow_500', 'b_shadow_600']);
    assert.deepEqual(w.fileWrites(), []);
    for (const options of [{ from: 'f_a', kind: 'foreign' }, { from: 'b_shadow_500', kind: 'nope' }, { from: 5, kind: 'foreign' }, null]) {
      await assert.rejects(inLock((held) => copyBackup(held, a.env, options)), (e) => e instanceof TypeError && /copyBackup/.test(e.message));
    }
    assert.deepEqual(await inLock((held) => copyBackup(held, w.nullTab().env, { from: 'b_shadow_500', kind: 'foreign' })), { status: 'failed', cause: 'unavailable' });
  });

  // FX2-6: a source whose type isn't application/json is not a backup: unreadable, nothing written (the put would throw a TypeError).
  test('a source of type text/plain is unreadable and writes nothing', async () => {
    const w = world({ backups: [rawBackup('shadow', 500, ['f_s'], { type: 'text/plain' })] });
    const a = await w.tab();
    const result = await inLock((held) => copyBackup(held, a.env, { from: 'b_shadow_500', kind: 'foreign' }));
    assert.deepEqual(result, { status: 'failed', cause: 'unreadable' });
    assert.deepEqual(w.backupKeys(), ['b_shadow_500']);
    assert.deepEqual(w.fileWrites(), []);
    assert.equal(w.read('mp.protectedFiles'), null, 'nothing protected either');
  });

  // FX2-6: the record's name is the LOCAL date of createdAt (section 4.9), pinned with a literal. The instant is 23:30 local on 2027-01-15
  // west of UTC and 00:30 local east of it, so that the UTC date is another day in this test's own zone (in UTC itself there is no such
  // instant, and the literal still holds).
  const localInstant = (() => {
    const offset = new Date(2027, 0, 15, 12).getTimezoneOffset(); // minutes, positive west of UTC
    return offset < 0 ? new Date(2027, 0, 15, 0, 30).getTime() : new Date(2027, 0, 15, 23, 30).getTime();
  })();
  const LITERAL = 'todo-backup-foreign-2027-01-15.json';

  test('the copy\'s name is the local date of createdAt, as a literal', async () => {
    const w = world({ backups: [rawBackup('shadow', localInstant, ['f_s'])] });
    const a = await w.tab();
    const copy = await inLock((held) => copyBackup(held, a.env, { from: backupIdOf('shadow', localInstant), kind: 'foreign' }));
    assert.equal(copy.status, 'written');
    assert.equal(copy.createdAt, localInstant);
    assert.equal(w.record(copy.id).name, LITERAL);
  });

  test('createBackup\'s name is the local date of createdAt, as a literal', async () => {
    const w = world();
    const a = await w.tab();
    setNow(localInstant);
    const made = await create(a, 'foreign');
    assert.equal(made.status, 'written');
    assert.equal(made.createdAt, localInstant);
    assert.equal(w.record(made.id).name, LITERAL);
  });

  test('the copy protects its ids before the put; a failed protect writes nothing', async () => {
    const w = world({ backups: [rawBackup('shadow', 500, ['f_s'])] });
    const a = await w.tab();
    w.origin.failWrites(({ key }) => key === 'mp.protectedFiles');
    const result = await inLock((held) => copyBackup(held, a.env, { from: 'b_shadow_500', kind: 'foreign' }));
    w.origin.failWrites(null);
    assert.equal(result.status, 'failed');
    assert.equal(result.cause, 'protect');
    assert.deepEqual(w.backupKeys(), ['b_shadow_500']);
    const ok = await inLock((held) => copyBackup(held, a.env, { from: 'b_shadow_500', kind: 'foreign' }));
    assert.equal(ok.status, 'written');
    assert.deepEqual(w.protectedSet(), ['f_s']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('deleteBackup and removeBackups', () => {
  async function pair() {
    const w = world({ initial: { ...tasksOf(taskItem('t_1', 'f_1', [att('f_s')])), 'mp.tiles': JSON.stringify({ icons: ['f_t'] }) } });
    const a = await w.tab();
    const b1 = await create(a, 'daily');
    putSealed(w, taskItem('t_1', 'f_2', [att('f_s')]));
    mock.timers.tick(1000);
    const b2 = await create(a, 'prerelease');
    putSealed(w); // no task holds anything now
    return { w, a, b1, b2 };
  }

  test('deleting a backup queues only its own files', async () => {
    const { w, a, b1, b2 } = await pair();
    assert.deepEqual(w.protectedSet(), ['f_1', 'f_2', 'f_s', 'f_t']);
    const result = await remove(a, b1.id);
    assert.equal(result.status, 'deleted');
    assert.deepEqual(result.queued, ['f_1'], 'f_s is held by the other backup, f_t by the tile (and the other backup)');
    assert.deepEqual(w.queue().map((e) => e.id), ['f_1']);
    assert.deepEqual(w.backupKeys(), [b2.id]);
    assert.deepEqual(w.protectedSet(), ['f_2', 'f_s', 'f_t'], 'the recompute shrank the set by the queued id');
    assert.equal(result.protect.status, 'written');
    assert.equal(w.queue()[0].notBefore, Date.now() + DAY);
  });

  test('a missing id is missing and queues nothing; an f_ id and a non-string are TypeErrors', async () => {
    const { w, a } = await pair();
    const before = w.queue();
    const result = await remove(a, 'b_daily_77');
    assert.equal(result.status, 'missing');
    assert.deepEqual(result.queued, []);
    assert.deepEqual(w.queue(), before);
    for (const bad of ['f_1', 'f_', 5, null, '', 'x_b_1']) {
      await assert.rejects(remove(a, bad), (e) => e instanceof TypeError && /deleteBackup/.test(e.message), String(bad));
    }
    await assert.rejects(inLock((held) => removeBackups(held, a.env, ['f_1'])), (e) => e instanceof TypeError && /removeBackups/.test(e.message));
    await assert.rejects(inLock((held) => removeBackups(held, a.env, 'b_daily_1')), TypeError);
  });

  test('a delete that fails keeps the record, and its ids are already queued; the processor drops them while the record holds them', async () => {
    const { w, a, b1 } = await pair();
    w.fake.onRequest = ({ op, key }) => (op === 'delete' && key === b1.id ? { kind: 'error', name: 'UnknownError' } : undefined);
    const result = await remove(a, b1.id);
    w.fake.onRequest = null;
    assert.equal(result.status, 'failed');
    assert.equal(result.stage, 'delete');
    assert.equal(result.cause, 'unavailable');
    assert.equal(result.error.name, 'UnknownError');
    assert.equal(result.protect, null);
    assert.ok(w.backupKeys().includes(b1.id), 'the record stays');
    assert.deepEqual(w.queue().map((e) => e.id), ['f_1'], 'queued before the delete');
    mock.timers.tick(25 * HOUR);
    const run = await processNow(a);
    assert.equal(run.stopped, null);
    assert.deepEqual(run.deleted, [], 'the record still holds f_1 (and the protected set)');
  });

  test('a delete that never settles is aborted at 10 s: cause timeout, the record stays', async () => {
    const { w, a, b1 } = await pair();
    w.fake.onRequest = ({ op, key }) => (op === 'delete' && key === b1.id ? { kind: 'never' } : undefined);
    const result = await inLock((held) => deleteBackup(held, a.env, b1.id), 10000);
    w.fake.onRequest = null;
    assert.equal(result.status, 'failed');
    assert.equal(result.stage, 'delete');
    assert.equal(result.cause, 'timeout');
    assert.ok(w.backupKeys().includes(b1.id));
  });

  test('a queue append that fails keeps the record and leaves the protected set unchanged', async () => {
    const { w, a, b1 } = await pair();
    const setBefore = w.read('mp.protectedFiles');
    const queueBefore = w.read('mp.pendingDeletes');
    w.origin.failWrites(({ key }) => key === 'mp.pendingDeletes');
    const warn = mock.method(console, 'warn', () => {});
    let result;
    try {
      result = await remove(a, b1.id);
    } finally {
      warn.mock.restore();
      w.origin.failWrites(null);
    }
    assert.equal(result.status, 'failed');
    assert.equal(result.stage, 'queue');
    assert.equal(result.cause, 'full');
    assert.ok(w.backupKeys().includes(b1.id), 'the record is not deleted');
    assert.equal(w.read('mp.protectedFiles'), setBefore, 'byte for byte');
    assert.equal(w.read('mp.pendingDeletes'), queueBefore);
    assert.equal(result.protect, null);
  });

  test('with hw.tasks unreadable it still works and subtracts the scanned ids', async () => {
    const { w, a, b1 } = await pair();
    w.set('hw.tasks', '[{"id":"t_1","iconId":"f_1"'); // cut short: a task still references f_1
    const result = await remove(a, b1.id);
    assert.equal(result.status, 'deleted');
    assert.deepEqual(result.queued, [], 'f_1 is in the scan of the unreadable list');
    assert.ok(!w.backupKeys().includes(b1.id));
    assert.ok(w.protectedSet().includes('f_1'), 'an incomplete view only adds');
  });

  test('removeBackups: an empty list is noop, several ids in turn, a dead token is a failed lock result', async () => {
    const { w, a, b1, b2 } = await pair();
    assert.deepEqual(await inLock((held) => removeBackups(held, a.env, [])), { status: 'noop', removed: [], missing: [], queued: [] });
    const both = await inLock((held) => removeBackups(held, a.env, [b1.id, 'b_daily_5', b2.id, b1.id]));
    assert.equal(both.status, 'removed');
    assert.deepEqual(both.removed, [b1.id, b2.id]);
    assert.deepEqual(both.missing, ['b_daily_5']);
    assert.deepEqual(both.queued, ['f_1', 'f_2', 'f_s'], 'f_t is held by the tile');
    assert.deepEqual(w.backupKeys(), []);
    assert.equal(both.queued.filter((id) => id === 'f_s').length, 1, 'f_s once, after the second record is gone');
    assert.deepEqual(await inLock((held) => removeBackups(held, a.env, ['b_daily_9'])).then((r) => r.status), 'missing');
    assert.equal((await inLock((held) => removeBackups(held, w.nullTab().env, ['b_daily_1']))).cause, 'unavailable');
    // a token that dies during the call: the test lets its lock callback return without awaiting
    let result;
    await withTasksLock((held) => { result = removeBackups(held, a.env, ['b_daily_1']); });
    const late = await finish(result);
    assert.equal(late.status, 'failed');
    assert.equal(late.cause, 'lock');
  });
});

// FX2-4: the token dies at one specific await (the lock callback returns after a few rounds while a `late` request is in flight), so only the
// isHeld check that follows that await can catch it.
describe('a token that dies at one await', () => {
  const seeded = () => world({
    initial: { 'mp.protectedFiles': JSON.stringify(['f_1']), ...tasksOf() },
    files: ['f_1'],
    backups: [rawBackup('daily', 10, ['f_1'])],
  });
  /** Start `start(held)` inside the lock, let the callback return while the late request is in flight, then let the request end. */
  async function dieDuring(w, a, onRequest, start) {
    w.fake.onRequest = onRequest;
    let inner;
    await finish(withTasksLock(async (held) => {
      inner = start(held, a.env);
      for (let i = 0; i < 12; i++) await settle(0);
    }));
    const result = await finish(inner, 500);
    w.fake.onRequest = null;
    return result;
  }
  const late = (op, key) => (req) => (req.op === op && (key === undefined || req.key === key) ? { kind: 'late', afterMs: 500 } : undefined);

  test('during the read of the other backups: the call stops with lock before anything is queued or deleted', async () => {
    const w = seeded();
    const a = await w.tab();
    const result = await dieDuring(w, a, late('getAllKeys'), (held, env) => removeBackups(held, env, ['b_daily_10']));
    assert.equal(result.status, 'failed');
    assert.equal(result.stage, 'read');
    assert.equal(result.cause, 'lock');
    assert.deepEqual(w.backupKeys(), ['b_daily_10'], 'the record stays');
    assert.equal(w.read('mp.pendingDeletes'), null, 'nothing queued');
  });

  test('during the delete of the record: deleteBackup returns a lock result and runs no recompute', async () => {
    const w = seeded();
    const a = await w.tab();
    const setBefore = w.read('mp.protectedFiles');
    const result = await dieDuring(w, a, late('delete', 'b_daily_10'), (held, env) => deleteBackup(held, env, 'b_daily_10'));
    assert.equal(result.status, 'deleted', 'the delete itself went through');
    assert.deepEqual(result.protect, { status: 'failed', cause: 'lock', complete: false, ids: [] });
    assert.equal(w.read('mp.protectedFiles'), setBefore, 'the recompute did not run');
    assert.equal(w.writesOf('mp.protectedFiles').length, 0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a record that can not be read is deleted', () => {
  const held = ['f_b'];
  const seeded = (extra = {}) => world({
    initial: { 'mp.protectedFiles': JSON.stringify(held), ...tasksOf(), 'mp.pendingDeletes': JSON.stringify([{ id: 'f_b', notBefore: NOW - 2 * DAY }]) },
    files: ['f_b'],
    backups: [rawBackup('daily', 5, held, extra)],
  });

  test('NotReadableError on the get: the record is deleted, its files keep their 24 h, and the next recompute shrinks', async () => {
    const w = seeded();
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    // while the record can't be read the processor stops, and the set can't shrink
    const stopped = await processNow(a);
    assert.equal(stopped.stopped, 'backups');
    const result = await remove(a, 'b_daily_5');
    assert.equal(result.status, 'deleted');
    assert.deepEqual(result.queued, ['f_b'], 'the stored set and the queue name it, and nothing else holds it');
    assert.deepEqual(w.backupKeys(), []);
    assert.equal(result.protect.complete, true);
    assert.deepEqual(w.protectedSet(), [], 'a complete view: the set shrinks');
    assert.deepEqual(w.queue().length, 2, 'the older entry stays, a fresh one is appended');
    const run = await processNow(a);
    assert.notEqual(run.stopped, 'backups', 'no longer stopped by a backup');
    assert.deepEqual(run.deleted, [], 'f_b survives: its later entry is in the future');
    assert.ok(w.stored().has('f_b'));
    assert.deepEqual(w.queue(), [{ id: 'f_b', notBefore: NOW + DAY }]);
    mock.timers.tick(25 * HOUR);
    const later = await processNow(a);
    assert.deepEqual(later.deleted, ['f_b'], 'deleted only after another 24 h');
    w.fake.onRequest = null;
  });

  test('a record with an invalid fileIds is deleted too, then the next recompute is complete', async () => {
    const w = seeded({ fileIds: 'f_a' });
    const a = await w.tab();
    const before = await inLock((held2) => recomputeProtected(held2, a.env));
    assert.equal(before.complete, false, 'the invalid record keeps the view incomplete');
    const result = await remove(a, 'b_daily_5');
    assert.equal(result.status, 'deleted');
    assert.deepEqual(result.queued, ['f_b']);
    assert.equal(result.protect.complete, true);
    assert.deepEqual(w.backupKeys(), []);
  });

  test('a get that fails TimeoutError stops with failed and keeps the record', async () => {
    const w = seeded();
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'never' } : undefined);
    const queueBefore = w.read('mp.pendingDeletes');
    const result = await inLock((held2) => deleteBackup(held2, a.env, 'b_daily_5'), 10000);
    w.fake.onRequest = null;
    assert.equal(result.status, 'failed');
    assert.equal(result.cause, 'timeout');
    assert.equal(result.stage, 'read');
    assert.deepEqual(w.backupKeys(), ['b_daily_5']);
    assert.equal(w.read('mp.pendingDeletes'), queueBefore, 'nothing queued');
  });

  test('an AbortError stops the call as a timeout does', async () => {
    const w = seeded();
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'error', name: 'AbortError' } : undefined);
    const result = await remove(a, 'b_daily_5');
    w.fake.onRequest = null;
    assert.equal(result.status, 'failed');
    assert.deepEqual(w.backupKeys(), ['b_daily_5']);
  });

  // FX2-1: an unreadable record's candidates are the file ids of the stored set PLUS those of the queue (item 16 step 2). Each half has its
  // own case, with the other source empty, so dropping either half fails exactly one of them.
  test('only the queue names the file (the stored set is unreadable): it is queued again, and survives the next run until 24 h have passed', async () => {
    const w = world({
      initial: { 'mp.protectedFiles': '', ...tasksOf(), 'mp.pendingDeletes': JSON.stringify([{ id: 'f_b', notBefore: NOW - HOUR }]) },
      files: ['f_b'],
      backups: [rawBackup('daily', 5, ['f_b'])],
    });
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    const result = await remove(a, 'b_daily_5');
    w.fake.onRequest = null;
    assert.equal(result.status, 'deleted');
    assert.deepEqual(result.queued, ['f_b'], 'the queue alone names it: queued again');
    assert.deepEqual(w.queue(), [{ id: 'f_b', notBefore: NOW - HOUR }, { id: 'f_b', notBefore: NOW + DAY }]);
    const run = await processNow(a);
    assert.deepEqual(run.deleted, [], 'the older due entry is overridden by the later one');
    assert.equal(w.stored().has('f_b'), true, 'still stored right after the next processor run');
    assert.deepEqual(w.queue(), [{ id: 'f_b', notBefore: NOW + DAY }]);
    mock.timers.tick(25 * HOUR);
    const later = await processNow(a);
    assert.deepEqual(later.deleted, ['f_b']);
    assert.equal(w.stored().has('f_b'), false, 'deleted only after 24 h');
  });

  test('only the stored set names the file (no queue entry): it is queued', async () => {
    const w = world({
      initial: { 'mp.protectedFiles': JSON.stringify(['f_c']), ...tasksOf() },
      files: ['f_c'],
      backups: [rawBackup('daily', 5, ['f_c'])],
    });
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    const result = await remove(a, 'b_daily_5');
    w.fake.onRequest = null;
    assert.equal(result.status, 'deleted');
    assert.deepEqual(result.queued, ['f_c']);
    assert.deepEqual(w.queue(), [{ id: 'f_c', notBefore: NOW + DAY }]);
  });
});

describe('deleting a backup whose file is also the default icon', () => {
  test('nothing is queued: mp.settings.defaultIconId is a holder, and the set keeps the id', async () => {
    const w = world({
      initial: { 'mp.protectedFiles': JSON.stringify(['f_d']), ...tasksOf(), 'mp.settings': JSON.stringify({ defaultIconId: 'f_d' }) },
      files: ['f_d'],
      backups: [rawBackup('daily', 5, ['f_d'])],
    });
    const a = await w.tab();
    const result = await remove(a, 'b_daily_5');
    assert.equal(result.status, 'deleted');
    assert.deepEqual(result.queued, []);
    assert.equal(w.read('mp.pendingDeletes'), null, 'the queue is not written');
    assert.deepEqual(w.protectedSet(), ['f_d']);
  });
});

// FX2-3: a deadline or an abort while the other holders are read stops the call before anything is queued or deleted for that id (item 17:
// an operation under the lock that reaches its deadline fails the step), so the lock is held for one deadline, not one per record.
describe('a stuck store while the other backups are read', () => {
  const seeded = () => world({
    initial: { 'mp.protectedFiles': JSON.stringify(['f_1', 'f_2', 'f_3']), ...tasksOf() },
    files: ['f_1', 'f_2', 'f_3'],
    backups: [rawBackup('daily', 10, ['f_1']), rawBackup('daily', 11, ['f_2']), rawBackup('daily', 12, ['f_3']), rawBackup('daily', 13, [])],
  });
  const nothingDone = (w, result) => {
    assert.equal(result.status, 'failed');
    assert.equal(result.stage, 'read');
    assert.deepEqual(result.queued, []);
    assert.deepEqual(w.backupKeys(), ['b_daily_10', 'b_daily_11', 'b_daily_12', 'b_daily_13'], 'every record stays');
    assert.equal(w.read('mp.pendingDeletes'), null, 'nothing queued');
    assert.equal(w.writesOf('mp.protectedFiles').length, 0, 'and no recompute ran');
  };

  test('two gets of other records that never settle: the call ends after one deadline, the records stay', async () => {
    const w = seeded();
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key !== 'b_daily_10' ? { kind: 'never' } : undefined);
    const t0 = Date.now();
    const result = await inLock((held) => deleteBackup(held, a.env, 'b_daily_10'), 10000);
    w.fake.onRequest = null;
    assert.ok(Date.now() - t0 <= 10000, 'one deadline of mocked time, not one per record');
    assert.equal(result.cause, 'timeout');
    assert.equal(result.protect, null);
    nothingDone(w, result);
  });

  test('a listing that never settles (the other-backups listing)', async () => {
    const w = seeded();
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'never' } : undefined);
    const result = await inLock((held) => deleteBackup(held, a.env, 'b_daily_10'), 10000);
    w.fake.onRequest = null;
    assert.equal(result.cause, 'timeout');
    nothingDone(w, result);
  });

  test('an AbortError of another record\'s get stops the call too', async () => {
    const w = seeded();
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_12' ? { kind: 'error', name: 'AbortError' } : undefined);
    const result = await remove(a, 'b_daily_10');
    w.fake.onRequest = null;
    assert.equal(result.cause, 'unavailable', 'an AbortError is not a deadline');
    nothingDone(w, result);
  });

  test('a record whose get fails some other way only subtracts less: the call goes on', async () => {
    const w = seeded();
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_12' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    const result = await remove(a, 'b_daily_10');
    w.fake.onRequest = null;
    assert.equal(result.status, 'deleted');
    assert.deepEqual(result.queued, ['f_1']);
    assert.deepEqual(w.backupKeys(), ['b_daily_11', 'b_daily_12', 'b_daily_13']);
  });

  test('applyRetention: the first roll-off stops the run after one deadline, nothing rolled off', async () => {
    const w = seeded();
    const a = await w.tab();
    // the listing reads b_daily_12 once, fine; the read of the other backups under the roll-off meets the stuck store
    let reads = 0;
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_12' && reads++ > 0 ? { kind: 'never' } : undefined);
    const t0 = Date.now();
    // daily keeps the newest 3: b_daily_10 is the one to roll off
    const result = await inLock((held) => applyRetention(held, a.env, { kinds: ['daily'] }), 10000);
    w.fake.onRequest = null;
    assert.ok(Date.now() - t0 <= 10000);
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.rolledOff, []);
    assert.equal(result.cause, 'timeout');
    assert.deepEqual(w.backupKeys(), ['b_daily_10', 'b_daily_11', 'b_daily_12', 'b_daily_13']);
    assert.equal(w.read('mp.pendingDeletes'), null);
  });
});

// FX2-8: no argument spread over a stored array: a record, a list or a tile set of 200,000 ids is a result, never a RangeError.
describe('200,000 file ids', () => {
  const N = 200_000;
  const big = Array.from({ length: N }, (_, i) => `f_${i.toString(36).padStart(5, '0')}`);

  test('backupFileIds over a task list, tiles and settings of that size', () => {
    const attachments = big.map((id) => att(id));
    const keys = { 'hw.tasks': JSON.stringify([taskItem('t_1', 'f_icon', attachments)]), 'mp.tiles': JSON.stringify({ icons: big }), 'mp.settings': JSON.stringify({ defaultIconId: 'f_def' }) };
    const ids = backupFileIds(keys);
    assert.equal(ids.length, N + 2);
    assert.ok(ids.includes('f_icon') && ids.includes('f_def'));
    const scanned = backupFileIds({ 'hw.tasks': `[{"x":"${big.join(' ')}"` }); // unreadable: the scan of the same size
    assert.equal(scanned.length, N);
  });

  test('deleting a small record subtracts the big one as another holder; deleting the big one queues all of its ids', async () => {
    const bigIds = [...big, 'f_shared'];
    const w = world({
      initial: { 'mp.protectedFiles': JSON.stringify([...bigIds, 'f_own']), ...tasksOf() },
      files: [...bigIds, 'f_own'],
      backups: [rawBackup('daily', 5, bigIds), rawBackup('daily', 6, ['f_own', 'f_shared', big[3]])],
    });
    const a = await w.tab();
    const small = await remove(a, 'b_daily_6');
    assert.equal(small.status, 'deleted');
    assert.deepEqual(small.queued, ['f_own'], 'f_shared and the id of big[3] are held by the big record');
    const bigResult = await remove(a, 'b_daily_5');
    assert.equal(bigResult.status, 'deleted');
    assert.equal(bigResult.queued.length, N + 1, 'every id of the big record, once');
    assert.equal(bigResult.protect.complete, true);
  });

  test('an unreadable record whose candidates are a stored set of that size: all of them are queued', async () => {
    const w = world({ initial: { 'mp.protectedFiles': JSON.stringify(big), ...tasksOf() }, files: [], backups: [rawBackup('daily', 5, ['f_x'])] });
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_5' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    const result = await remove(a, 'b_daily_5');
    w.fake.onRequest = null;
    assert.equal(result.status, 'deleted');
    assert.equal(result.queued.length, N);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('an unreadable stored set', () => {
  test('with a failing listing the record is still written and the key stays byte for byte; with a complete view the recompute replaces it', async () => {
    const make = () => world({ initial: { ...tasksOf(taskItem('t_1', 'f_t')), 'mp.protectedFiles': '' } });
    const w = make();
    const a = await w.tab();
    let lists = 0;
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' && lists++ > 0 ? { kind: 'error', name: 'UnknownError' } : undefined);
    const result = await create(a, 'daily');
    w.fake.onRequest = null;
    assert.equal(result.status, 'written', 'the record is still put');
    assert.equal(result.retention.status, 'failed');
    assert.equal(w.read('mp.protectedFiles'), '', 'byte for byte');
    assert.equal(w.backupKeys().length, 1);

    const w2 = make();
    const b = await w2.tab();
    const ok = await create(b, 'daily');
    assert.equal(ok.status, 'written');
    assert.equal(w2.read('mp.protectedFiles'), '["f_t"]', 'a complete view replaces it by the computed set');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('listBackups', () => {
  test('newest first, metadata only, unreadable for a record with a string createdAt', async () => {
    const w = world({
      backups: [
        rawBackup('daily', 30, ['f_a']), rawBackup('shadow', 10), rawBackup('daily', 20), rawBackup('foreign', 20, [], { app: '1.1.0' }),
        rawBackup('daily', 40, [], { createdAt: '40' }), rawBackup('daily', 41, [], { fileIds: 'f_a' }), rawBackup('daily', 42, [], { blob: 'text' }),
      ],
    });
    const a = await w.tab();
    const listed = await listBackups(a.env);
    assert.equal(listed.complete, true);
    assert.deepEqual(listed.backups.map((b) => b.id), ['b_daily_30', 'b_foreign_20', 'b_daily_20', 'b_shadow_10'], 'by createdAt, then id descending');
    assert.deepEqual(Object.keys(listed.backups[0]), ['id', 'kind', 'createdAt', 'app', 'build', 'size', 'name', 'fileIds']);
    assert.deepEqual(listed.backups[0].fileIds, ['f_a']);
    assert.deepEqual([...listed.unreadable].sort(), ['b_daily_40', 'b_daily_41', 'b_daily_42']);
    assert.ok(listed.backups.every((b) => !('blob' in b)));
    assert.equal(listed.backups.find((b) => b.id === 'b_foreign_20').app, '1.1.0');
  });

  test('complete false with both lists empty when there is no file store or the listing fails', async () => {
    const w = world({ backups: [rawBackup('daily', 1)] });
    assert.deepEqual(await listBackups(w.nullTab().env), { complete: false, backups: [], unreadable: [] });
    const a = await w.tab();
    w.fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined);
    assert.deepEqual(await listBackups(a.env), { complete: false, backups: [], unreadable: [] });
    w.fake.onRequest = null;
    await assert.rejects(listBackups(null), (e) => e instanceof TypeError && /listBackups/.test(e.message));
  });

  test('a record whose read fails is listed as unreadable and the others are still read', async () => {
    const w = world({ backups: [rawBackup('daily', 1), rawBackup('daily', 2), rawBackup('daily', 3)] });
    const a = await w.tab();
    w.fake.onRequest = ({ op, key }) => (op === 'get' && key === 'b_daily_2' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    const listed = await listBackups(a.env);
    w.fake.onRequest = null;
    assert.equal(listed.complete, true);
    assert.deepEqual(listed.backups.map((b) => b.id), ['b_daily_3', 'b_daily_1']);
    assert.deepEqual(listed.unreadable, ['b_daily_2']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('preview mode', () => {
  test('createBackup with a preview token writes its record into mpPreview only, over a local adapter of its own', async () => {
    const real = world({ initial: tasksOf(taskItem('t_1', 'f_real')) });
    await real.tab('R'); // the real database exists; a real tab's storage is never touched by the preview
    const previewOrigin = createFakeOrigin({ initial: { ...tasksOf(taskItem('t_1', 'f_prev')), 'mp.tiles': '{"icons":["f_pt"]}' } });
    const pt = previewOrigin.tab('P');
    const local = createLocalAdapter({ storage: pt.storage, events: pt.events });
    const files = await finish(openFileStore(adaptersOf(real.fake, 'preview')));
    const env = { local, files };
    const realWritesBefore = real.origin.log.length;
    const result = await finish(withTasksLock((held) => createBackup(held, env, { kind: 'daily', app: APP, build: BUILD }), { mode: 'preview' }));
    assert.equal(result.status, 'written');
    assert.deepEqual(result.fileIds, ['f_prev', 'f_pt']);
    const dbs = new Set(real.fake.log.filter((e) => e.mode === 'readwrite').map((e) => e.db));
    assert.deepEqual([...dbs], [PREVIEW_DB], 'every readwrite transaction is on mpPreview');
    assert.deepEqual(real.backupKeys(), [], 'masterProcrastinator holds no backup');
    assert.deepEqual(real.fake.records(PREVIEW_DB, 'files').map(([k]) => k), [result.id]);
    assert.equal(real.origin.log.length, realWritesBefore, "the real tab's storage is untouched");
    assert.equal(previewOrigin.map.get('mp.protectedFiles'), '["f_prev","f_pt"]');
    // a real-mode token over the preview file store is a TypeError
    await withTasksLock(async (held) => {
      await assert.rejects(createBackup(held, env, { kind: 'daily', app: APP, build: BUILD }), (e) => e instanceof TypeError && /createBackup/.test(e.message));
    });
  });
});
