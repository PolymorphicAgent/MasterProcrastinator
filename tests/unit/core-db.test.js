// tests/unit/core-db.test.js (v1.2.2, brief items 5 and 6): src/core/db.js, the file store, over v1.2.1's fake IndexedDB with the real adapters.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): `fresh: false` in putFile; `fresh: true`
// on a kv put; `addedAt` left out; a preview putFile into masterProcrastinator; `abortOnDeadline: true` for a clean-up delete; Math.ceil in
// putDeadlineMs. v1.3.1 (brief item 10): `replacePreview` without the `files` clear (the b_ record stays); `kv.write` as one transaction per key
// (the atomic case fails). v1.7.3: `listFileIds` without its `isFileId` filter, with the prefix 'b_', and without its deadline.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import { DB_LAYOUTS, FILES_DB, OPEN_TIMEOUT_MS, OP_DEADLINE_MS, PREVIEW_DB, createIdbAdapter, createPreviewCopyAdapter } from '../../src/core/adapters.js';
import { FILE_PUT_STEP_BYTES, openFileStore, openPreviewCopy, putDeadlineMs } from '../../src/core/db.js';
import { COPIED_AT_KEY, DELETE_AFTER_KEY } from '../../src/core/preview.js';

const NOW = 1_800_000_000_000;
const MIB = 1024 * 1024;

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(() => mock.timers.reset());

const flush = () => new Promise((r) => setImmediate(r));

// Let every microtask run, then the timers due within `ms`, and again until nothing more is due now (the small settle of core-adapters.test.js).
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

/** Settle, then give the value or throw the error; a promise still pending fails the test. */
async function done(promise) {
  const t = track(promise);
  await settle();
  if (t.state === 'pending') assert.fail('the call is still pending');
  if (t.state === 'rejected') throw t.error;
  return t.value;
}

const LAYOUT = [{ name: 'files', keyPath: 'id' }];

/** The recipe of the brief (item 5): the adapters of a mode over one tab of a fake. */
function adaptersOf(fake, mode) {
  const factory = fake.factory();
  return mode === 'real'
    ? { mode: 'real', idb: createIdbAdapter({ factory }), preview: null }
    : { mode: 'preview', idb: createIdbAdapter({ factory, readOnly: true }), preview: createIdbAdapter({ factory, names: [PREVIEW_DB] }) };
}

async function setup(mode, { fake = createFakeIndexedDB(), seedReal = null } = {}) {
  if (seedReal !== null) fake.seed(FILES_DB, 1, LAYOUT, seedReal.map((r) => ['files', r]));
  const adapters = adaptersOf(fake, mode);
  const files = await done(openFileStore(adapters));
  return { fake, adapters, files };
}

const blob = (text = 'x', type = 'text/plain') => new Blob([text], { type });
const writesOn = (fake, db) => fake.log.filter((e) => e.mode === 'readwrite' && e.db === db);
const recordIds = (fake, db) => fake.records(db, 'files').map(([k]) => k);

function backupRecord(extra = {}) {
  return {
    id: 'b_daily_1700000000000',
    blob: blob('{"format":1}', 'application/json'),
    name: 'mp-backup-daily.json',
    type: 'application/json',
    kind: 'daily',
    createdAt: 1700000000000,
    app: 'mp',
    build: '1.2.2',
    size: 12,
    fileIds: ['f_a', 'f_b'],
    ...extra,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe('openFileStore', () => {
  test('real mode creates masterProcrastinator v1 with files on a fresh fake, and nothing else', async () => {
    const { fake, files } = await setup('real');
    assert.deepEqual(fake.names(), [FILES_DB]);
    assert.deepEqual(fake.records(FILES_DB, 'files'), [], 'the files store exists and is empty');
    assert.equal(files.mode, 'real');
    assert.equal(files.kv, null);
    assert.equal(Object.isFrozen(files), true);
    // Changes on purpose in v1.3.1: `replacePreview` joins the members (null in real mode, like `kv`); v1.2.2 listed `kv` and `close` only.
    // Changes on purpose in v1.7.3: `listFileIds` joins them (cleanup.js' listing).
    assert.deepEqual(Object.keys(files), ['mode', 'get', 'putFile', 'putBackup', 'delete', 'listBackupIds', 'listFileIds', 'kv', 'replacePreview', 'close']);
    assert.equal(files.replacePreview, null);
    assert.equal(fake.connections(FILES_DB).length, 1);
  });

  test('preview mode creates mpPreview v1 with kv and files and no masterProcrastinator', async () => {
    const { fake, files } = await setup('preview');
    assert.deepEqual(fake.names(), [PREVIEW_DB]);
    assert.deepEqual(fake.records(PREVIEW_DB, 'files'), []);
    assert.deepEqual(fake.records(PREVIEW_DB, 'kv'), []);
    assert.equal(files.mode, 'preview');
    assert.equal(Object.isFrozen(files), true);
    assert.equal(Object.isFrozen(files.kv), true);
    // Changes on purpose in v1.3.1: `kv` gains `entries` and `write` (the copy's read and its write-back); v1.2.2 listed get, put, delete, keys.
    assert.deepEqual(Object.keys(files.kv), ['get', 'put', 'delete', 'keys', 'entries', 'write']);
    assert.equal(typeof files.replacePreview, 'function');
    assert.equal(writesOn(fake, FILES_DB).length, 0);
  });

  test('preview mode with a real database present opens it too (read-only), and closes both handles on close()', async () => {
    const { fake, files } = await setup('preview', { seedReal: [{ id: 'f_real', name: 'r' }] });
    assert.equal(fake.connections(FILES_DB).length, 1);
    assert.equal(fake.connections(PREVIEW_DB).length, 1);
    files.close();
    assert.equal(fake.connections(FILES_DB)[0].closed, true);
    assert.equal(fake.connections(PREVIEW_DB)[0].closed, true);
    const real = await setup('real');
    real.files.close();
    assert.equal(real.fake.connections(FILES_DB)[0].closed, true);
  });

  test('an open that never settles rejects TimeoutError at 5 s, and not before; timeoutMs overrides it', async () => {
    const fake = createFakeIndexedDB();
    fake.onOpen = () => ({ kind: 'never' });
    const t = track(openFileStore(adaptersOf(fake, 'real')));
    await settle(OPEN_TIMEOUT_MS - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    const short = track(openFileStore(adaptersOf(fake, 'real'), { timeoutMs: 300 }));
    await settle(300);
    assert.equal(short.state, 'rejected');
    assert.equal(short.error.name, 'TimeoutError');
  });

  test('a rejected open passes its own error on (VersionError, SecurityError), real mode and preview mode', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(FILES_DB, 2, LAYOUT, []);
    await assert.rejects(done(openFileStore(adaptersOf(fake, 'real'))), (e) => e.name === 'VersionError');
    await assert.rejects(done(openFileStore(adaptersOf(fake, 'preview'))), (e) => e.name === 'VersionError');
    const other = createFakeIndexedDB();
    other.onOpen = () => ({ kind: 'error', name: 'SecurityError' });
    await assert.rejects(done(openFileStore(adaptersOf(other, 'real'))), (e) => e.name === 'SecurityError');
  });

  test('a preview open whose real side fails closes the mpPreview connection that arrives', async () => {
    const fake = createFakeIndexedDB();
    fake.onOpen = (name) => (name === FILES_DB ? { kind: 'error', name: 'SecurityError' } : undefined);
    await assert.rejects(done(openFileStore(adaptersOf(fake, 'preview'))), (e) => e.name === 'SecurityError');
    const conns = fake.connections(PREVIEW_DB);
    assert.equal(conns.length, 1);
    assert.equal(conns[0].closed, true, 'the mpPreview connection was left open');
  });

  test('a preview open whose own side fails closes the real connection, also one that arrives late', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(FILES_DB, 1, LAYOUT, []);
    fake.onOpen = (name) => (name === PREVIEW_DB ? { kind: 'error', name: 'SecurityError' } : { kind: 'late', afterMs: 2000 });
    const t = track(openFileStore(adaptersOf(fake, 'preview')));
    await settle();
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'SecurityError');
    await settle(2000);
    const conns = fake.connections(FILES_DB);
    assert.equal(conns.length, 1);
    assert.equal(conns[0].closed, true, 'the late real connection was left open');
  });

  test('a bad `adapters` is a TypeError that names the function', async () => {
    const fake = createFakeIndexedDB();
    const real = adaptersOf(fake, 'real');
    const preview = adaptersOf(fake, 'preview');
    const bad = [
      undefined, null, 'real', 5, {},
      { mode: 'x', idb: real.idb, preview: null },
      { mode: 'REAL', idb: real.idb, preview: null },
      { mode: 'real', preview: null },
      { mode: 'real', idb: {}, preview: null },
      { mode: 'real', idb: real.idb, preview: preview.preview },
      { mode: 'real', idb: real.idb }, // preview undefined is not null
      { mode: 'real', idb: preview.idb, preview: null }, // read-only idb in real mode
      { mode: 'preview', idb: preview.idb, preview: null },
      { mode: 'preview', idb: preview.idb },
      { mode: 'preview', idb: real.idb, preview: preview.preview }, // writable idb in preview mode
      { mode: 'preview', idb: preview.idb, preview: preview.idb }, // the read-only adapter as the preview's own
    ];
    for (const a of bad) {
      await assert.rejects(openFileStore(a), (e) => e instanceof TypeError && /openFileStore/.test(e.message), JSON.stringify(a));
    }
    assert.deepEqual(fake.names(), [], 'a refused call opened a database');
  });

  test('any object { mode, idb, preview } is accepted, a hand-built one included (only those three fields are read)', async () => {
    const fake = createFakeIndexedDB();
    const a = adaptersOf(fake, 'real');
    const files = await done(openFileStore({ mode: a.mode, idb: a.idb, preview: a.preview, locks: 'ignored', local: 'ignored' }));
    assert.equal(files.mode, 'real');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('ids and arguments: get, putFile, putBackup, delete', () => {
  test('get accepts a file id and any b_ key, and refuses everything else with a TypeError and no transaction', async () => {
    const { fake, files } = await setup('real');
    for (const id of ['f_ok', 'b_anything', 'b_', 'b_daily_1']) assert.equal(await done(files.get(id)), undefined, id);
    const before = fake.log.length;
    for (const id of ['x', 'F_A', '', 5, null, undefined, {}, ['f_a'], 'f_', 'f_A', 'f_a_b', 'B_x', ' b_x', 'f_a\n']) {
      await assert.rejects(files.get(id), (e) => e instanceof TypeError && /files\.get/.test(e.message), String(id));
    }
    assert.equal(fake.log.length, before);
  });

  test('putFile writes exactly { id, blob, name, type, addedAt } in that order, with addedAt the clock\'s Date.now()', async () => {
    const { fake, files } = await setup('real');
    mock.timers.setTime(NOW + 123);
    const b = blob('hello');
    const stored = await done(files.putFile({ id: 'f_one', blob: b, name: 'a.txt', type: 'text/plain' }));
    assert.deepEqual(Object.keys(stored), ['id', 'blob', 'name', 'type', 'addedAt']);
    assert.equal(stored.addedAt, NOW + 123);
    assert.equal(stored.id, 'f_one');
    const [[key, record]] = fake.records(FILES_DB, 'files');
    assert.equal(key, 'f_one');
    assert.deepEqual(Object.keys(record), ['id', 'blob', 'name', 'type', 'addedAt']);
    assert.equal(record.addedAt, NOW + 123);
    assert.equal(record.name, 'a.txt');
    assert.equal(record.type, 'text/plain');
    assert.equal(await record.blob.text(), 'hello');
    assert.deepEqual(await done(files.get('f_one')).then((r) => Object.keys(r)), ['id', 'blob', 'name', 'type', 'addedAt']);
  });

  test('putFile refuses a b_ id, a non-file id, a non-Blob, a non-string name or type, a non-object: TypeError, no transaction', async () => {
    const { fake, files } = await setup('real');
    const before = fake.log.length;
    const good = { id: 'f_one', blob: blob(), name: 'n', type: 't' };
    const cases = [
      null, undefined, 'f_one', 5,
      { ...good, id: 'b_daily_1' }, { ...good, id: 'f_ONE' }, { ...good, id: '' }, { ...good, id: undefined },
      { ...good, blob: 'text' }, { ...good, blob: undefined }, { ...good, blob: { size: 1 } }, { ...good, blob: new Uint8Array(2) },
      { ...good, name: 5 }, { ...good, name: undefined }, { ...good, name: null },
      { ...good, type: 5 }, { ...good, type: undefined },
    ];
    for (const c of cases) await assert.rejects(files.putFile(c), (e) => e instanceof TypeError && /files\.putFile/.test(e.message), JSON.stringify(c));
    assert.equal(fake.log.length, before, 'a refused putFile made a transaction');
    // an empty name and type are strings, so they are accepted (classic stores whatever the picker gave)
    await done(files.putFile({ ...good, name: '', type: '' }));
  });

  test('putFile ignores extra fields of its argument: only the five fields are written', async () => {
    const { fake, files } = await setup('real');
    await done(files.putFile({ id: 'f_x', blob: blob(), name: 'n', type: 't', addedAt: 1, extra: 'no', kind: 'daily' }));
    const [[, record]] = fake.records(FILES_DB, 'files');
    assert.deepEqual(Object.keys(record), ['id', 'blob', 'name', 'type', 'addedAt']);
    assert.equal(record.addedAt, NOW, 'addedAt is the put\'s time, not the caller\'s');
  });

  test('putBackup writes the section 4.9 fields in order, then addedAt', async () => {
    const { fake, files } = await setup('real');
    const stored = await done(files.putBackup(backupRecord()));
    const order = ['id', 'blob', 'name', 'type', 'kind', 'createdAt', 'app', 'build', 'size', 'fileIds', 'addedAt'];
    assert.deepEqual(Object.keys(stored), order);
    assert.equal(stored.addedAt, NOW);
    const [[key, record]] = fake.records(FILES_DB, 'files');
    assert.equal(key, 'b_daily_1700000000000');
    assert.deepEqual(Object.keys(record), order);
    assert.deepEqual(record.fileIds, ['f_a', 'f_b']);
    assert.equal(record.createdAt, 1700000000000);
    assert.equal(await record.blob.text(), '{"format":1}');
    // the stored fileIds are a copy: the caller's array is not shared
    const ids = ['f_a'];
    const second = await done(files.putBackup(backupRecord({ id: 'b_daily_1700000000001', createdAt: 1700000000001, fileIds: ids })));
    assert.notEqual(second.fileIds, ids);
  });

  test('putBackup refuses each wrong field with a TypeError that names the field, and makes no transaction', async () => {
    const { fake, files } = await setup('real');
    const before = fake.log.length;
    const cases = [
      ['record', null], ['record', 'b_daily_1'],
      ['id', { id: 'f_abc' }], ['id', { id: 'b_daily_01' }], ['id', { id: 'b_Daily_1' }], ['id', { id: undefined }],
      ['blob', { blob: 'text' }], ['blob', { blob: undefined }],
      ['type', { type: 'text/plain' }], ['type', { type: undefined }],
      ['name', { name: '' }], ['name', { name: 5 }],
      ['kind', { kind: 'pre2' }], ['kind', { kind: '' }], ['kind', { kind: undefined }],
      ['createdAt', { createdAt: 1700000000001 }], ['createdAt', { createdAt: '1700000000000' }], ['createdAt', { createdAt: undefined }],
      ['app', { app: '' }], ['app', { app: 5 }],
      ['build', { build: '' }], ['build', { build: undefined }],
      ['size', { size: -1 }], ['size', { size: 1.5 }], ['size', { size: '12' }], ['size', { size: Number.MAX_SAFE_INTEGER + 1 }],
      ['fileIds', { fileIds: ['f_b', 'f_a'] }], // unsorted
      ['fileIds', { fileIds: ['f_a', 'f_a'] }], // duplicated
      ['fileIds', { fileIds: ['f_a', 'b_x_1'] }], // a non-file id
      ['fileIds', { fileIds: ['f_a', 5] }], ['fileIds', { fileIds: 'f_a' }], ['fileIds', { fileIds: undefined }], ['fileIds', { fileIds: null }],
    ];
    for (const [field, change] of cases) {
      const arg = field === 'record' ? change : backupRecord(change);
      await assert.rejects(files.putBackup(arg), (e) => e instanceof TypeError && /files\.putBackup/.test(e.message) && e.message.includes(field), `${field} ${JSON.stringify(change)}`);
    }
    assert.equal(fake.log.length, before, 'a refused putBackup made a transaction');
    // an empty fileIds array is valid (a backup of a list that references no file)
    await done(files.putBackup(backupRecord({ fileIds: [] })));
  });

  test('delete refuses ids that are neither a file id nor a b_ key; options must be an object', async () => {
    const { fake, files } = await setup('real');
    const before = fake.log.length;
    for (const id of ['x', '', 5, null, undefined, 'F_a', 'f_']) await assert.rejects(files.delete(id), (e) => e instanceof TypeError && /files\.delete/.test(e.message), String(id));
    await assert.rejects(files.delete('f_a', null), TypeError);
    assert.equal(fake.log.length, before);
  });

  test('the TypeErrors never hold a value', async () => {
    const { files } = await setup('real');
    const secret = 'secret-user-text';
    const attempts = [
      () => files.putFile({ id: 'f_ok', blob: secret, name: 'n', type: 't' }),
      () => files.putFile({ id: secret, blob: blob(), name: 'n', type: 't' }),
      () => files.putBackup(backupRecord({ build: 5, app: secret })),
      () => files.get(secret),
      () => files.delete(secret),
    ];
    for (const a of attempts) await assert.rejects(a(), (e) => e instanceof TypeError && !e.message.includes(secret));
  });

  test('putFile, putBackup and delete create their transaction in the same synchronous step as the call', async () => {
    const { fake, files } = await setup('real');
    let before = fake.log.length;
    const p1 = files.putFile({ id: 'f_s1', blob: blob(), name: 'n', type: 't' });
    assert.equal(fake.log.length, before + 1, 'putFile');
    assert.equal(fake.log.at(-1).mode, 'readwrite');
    before = fake.log.length;
    const p2 = files.putBackup(backupRecord());
    assert.equal(fake.log.length, before + 1, 'putBackup');
    before = fake.log.length;
    const p3 = files.delete('f_s1');
    assert.equal(fake.log.length, before + 1, 'delete');
    before = fake.log.length;
    const p4 = files.delete('f_s2', { cleanup: true });
    assert.equal(fake.log.length, before + 1, 'delete, clean-up');
    await Promise.all([p1, p2, p3, p4].map(done));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('putDeadlineMs', () => {
  test('10 s up to 10 MiB, one more second for every whole 10 MiB', () => {
    assert.equal(FILE_PUT_STEP_BYTES, 10 * MIB);
    assert.equal(OP_DEADLINE_MS, 10000);
    assert.equal(putDeadlineMs(0), 10000);
    assert.equal(putDeadlineMs(1), 10000);
    assert.equal(putDeadlineMs(10 * MIB - 1), 10000);
    assert.equal(putDeadlineMs(10 * MIB), 11000);
    assert.equal(putDeadlineMs(25 * MIB), 12000);
    assert.equal(putDeadlineMs(100 * MIB), 20000);
  });

  test('a size that is not a non-negative finite number counts as 0', () => {
    for (const bad of [NaN, -1, '5', null, undefined, Infinity, -Infinity, {}, 5n, '10485760']) assert.equal(putDeadlineMs(bad), 10000, String(typeof bad === 'bigint' ? 'bigint' : bad));
  });

  test('a put of a Blob of 10 MiB is still pending at 10,999 ms and rejected at 11,000; a small one is rejected at 10,000', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const big = track(files.putFile({ id: 'f_big', blob: new Blob([new Uint8Array(10 * MIB)]), name: 'big', type: 't' }));
    const small = track(files.putFile({ id: 'f_small', blob: blob(), name: 'small', type: 't' }));
    fake.onRequest = null;
    await settle(9999);
    assert.equal(small.state, 'pending');
    await settle(1);
    assert.equal(small.state, 'rejected');
    assert.equal(small.error.name, 'TimeoutError');
    assert.equal(big.state, 'pending');
    await settle(999);
    assert.equal(big.state, 'pending', 'still pending at 10,999 ms');
    await settle(1);
    assert.equal(big.state, 'rejected');
    assert.equal(big.error.name, 'TimeoutError');
  });

  test('an explicit deadlineMs wins over the size rule', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(files.putFile({ id: 'f_d', blob: blob(), name: 'n', type: 't' }, { deadlineMs: 300 }));
    fake.onRequest = null;
    await settle(300);
    assert.equal(t.state, 'rejected');
    await assert.rejects(files.putFile({ id: 'f_e', blob: blob(), name: 'n', type: 't' }, { deadlineMs: 0 }), TypeError);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the fresh rule (section 4.4, 7): a put of a file or a backup is fresh, a kv put never', () => {
  test('a putFile under never rejects TimeoutError at its deadline with a cleanup promise that resolves true, and no record is left', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(files.putFile({ id: 'f_n', blob: blob(), name: 'n', type: 't' }));
    fake.onRequest = null;
    await settle(OP_DEADLINE_MS - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.ok(t.error.cleanup instanceof Promise, 'a fresh put has a cleanup promise');
    const cleanup = track(t.error.cleanup);
    await settle();
    assert.equal(cleanup.value, true);
    assert.deepEqual(recordIds(fake, FILES_DB), []);
    assert.deepEqual(writesOn(fake, FILES_DB).map((e) => [e.ops[0], e.outcome]), [['put', 'abort'], ['delete', 'complete']]);
  });

  test('a putBackup under never does the same', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(files.putBackup(backupRecord()));
    fake.onRequest = null;
    await settle(OP_DEADLINE_MS);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.ok(t.error.cleanup instanceof Promise);
    const cleanup = track(t.error.cleanup);
    await settle();
    assert.equal(cleanup.value, true);
    assert.deepEqual(recordIds(fake, FILES_DB), []);
    assert.deepEqual(fake.log.filter((e) => e.ops?.[0] === 'delete').map((e) => e.keys), [['b_daily_1700000000000']]);
  });

  test('under committing the value lands after afterMs and the clean-up removes it: the final record set is unchanged', async () => {
    const { fake, files } = await setup('real', { seedReal: [{ id: 'f_keep', name: 'k' }] });
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'committing', afterMs: 2000 } : undefined);
    const t = track(files.putFile({ id: 'f_c', blob: blob(), name: 'n', type: 't' }, { deadlineMs: 1000 }));
    await settle();
    fake.onRequest = null;
    await settle(1000);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    const cleanup = track(t.error.cleanup);
    await settle(1000); // the commit lands, then the clean-up delete runs after it
    await settle();
    assert.equal(cleanup.state, 'resolved');
    assert.equal(cleanup.value, true);
    assert.deepEqual(recordIds(fake, FILES_DB), ['f_keep']);
  });

  test('a kv put under never of a key that holds a value rejects TimeoutError with no cleanup property, makes no second transaction, and the old value stays', async () => {
    const { fake, files } = await setup('preview');
    await done(files.kv.put('hw.sort', 'manual'));
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(files.kv.put('hw.sort', 'due'));
    fake.onRequest = null;
    const before = writesOn(fake, PREVIEW_DB).length;
    await settle(OP_DEADLINE_MS);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.equal('cleanup' in t.error, false);
    await settle();
    assert.equal(writesOn(fake, PREVIEW_DB).length, before, 'a second readwrite transaction was created');
    assert.equal(await done(files.kv.get('hw.sort')), 'manual');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('delete', () => {
  test('without cleanup a never delete rejects TimeoutError at 10 s and its transaction ends abort', async () => {
    const { fake, files } = await setup('real', { seedReal: [{ id: 'f_a', name: 'a' }] });
    fake.onRequest = ({ op }) => (op === 'delete' ? { kind: 'never' } : undefined);
    const t = track(files.delete('f_a'));
    fake.onRequest = null;
    await settle(OP_DEADLINE_MS - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    const entry = writesOn(fake, FILES_DB).at(-1);
    assert.deepEqual([entry.ops[0], entry.outcome], ['delete', 'abort']);
    assert.deepEqual(recordIds(fake, FILES_DB), ['f_a'], 'the record stays');
  });

  test('with cleanup: true it is still pending after 60 s of mocked time and never aborted', async () => {
    const { fake, files } = await setup('real', { seedReal: [{ id: 'f_a', name: 'a' }] });
    fake.onRequest = ({ op }) => (op === 'delete' ? { kind: 'never' } : undefined);
    const t = track(files.delete('f_a', { cleanup: true }));
    fake.onRequest = null;
    await settle(60 * 1000);
    assert.equal(t.state, 'pending');
    const entry = writesOn(fake, FILES_DB).at(-1);
    assert.deepEqual([entry.ops[0], entry.outcome], ['delete', 'pending']);
  });

  test('a delete removes a file record or a b_ record, and a missing id resolves', async () => {
    const { fake, files } = await setup('real');
    await done(files.putFile({ id: 'f_a', blob: blob(), name: 'a', type: 't' }));
    await done(files.putBackup(backupRecord()));
    assert.equal(await done(files.delete('f_a')), undefined);
    assert.equal(await done(files.delete('b_daily_1700000000000')), undefined);
    assert.equal(await done(files.delete('f_never')), undefined);
    assert.equal(await done(files.delete('f_never', { cleanup: true })), undefined);
    assert.deepEqual(recordIds(fake, FILES_DB), []);
  });

  test('a delete with an explicit deadlineMs aborts at it', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'delete' ? { kind: 'never' } : undefined);
    const t = track(files.delete('f_a', { deadlineMs: 300 }));
    fake.onRequest = null;
    await settle(300);
    assert.equal(t.state, 'rejected');
    assert.deepEqual([writesOn(fake, FILES_DB).at(-1).outcome], ['abort']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('preview mode', () => {
  test('get of a file id finds mpPreview\'s record first, falls back to the real one, and gives undefined when neither has it', async () => {
    const { fake, files } = await setup('preview', { seedReal: [{ id: 'f_both', name: 'real both' }, { id: 'f_real', name: 'real only' }] });
    await done(files.putFile({ id: 'f_both', blob: blob(), name: 'preview both', type: 't' }));
    await done(files.putFile({ id: 'f_own', blob: blob(), name: 'preview only', type: 't' }));
    assert.equal((await done(files.get('f_both'))).name, 'preview both');
    assert.equal((await done(files.get('f_own'))).name, 'preview only');
    assert.equal((await done(files.get('f_real'))).name, 'real only');
    assert.equal(await done(files.get('f_nowhere')), undefined);
    assert.deepEqual(recordIds(fake, FILES_DB), ['f_both', 'f_real'], 'the real database is as it was seeded');
  });

  test('get of a file id with no real database gives undefined, and creates none', async () => {
    const { fake, files } = await setup('preview');
    assert.equal(await done(files.get('f_x')), undefined);
    assert.deepEqual(fake.names(), [PREVIEW_DB]);
  });

  test('get of a b_ key never reads the real database', async () => {
    const { fake, files } = await setup('preview', { seedReal: [{ id: 'b_daily_5', name: 'a real backup' }] });
    const before = fake.log.length;
    assert.equal(await done(files.get('b_daily_5')), undefined);
    const reads = fake.log.slice(before).filter((e) => e.db !== undefined);
    assert.ok(reads.length > 0);
    assert.ok(reads.every((e) => e.db === PREVIEW_DB), 'a read touched masterProcrastinator');
    assert.deepEqual(await done(files.listBackupIds()), [], 'the preview never lists the real backups');
  });

  test('putFile, putBackup, delete and kv never create a readwrite transaction on masterProcrastinator, whatever is called', async () => {
    const { fake, files } = await setup('preview', { seedReal: [{ id: 'f_real', name: 'r' }, { id: 'b_daily_5', name: 'b' }] });
    await done(files.putFile({ id: 'f_real', blob: blob('new'), name: 'new', type: 't' })); // the same id as a real record: written in mpPreview
    await done(files.putBackup(backupRecord()));
    await done(files.delete('f_real'));
    await done(files.delete('b_daily_5'));
    await done(files.delete('f_real', { cleanup: true }));
    await done(files.kv.put('hw.sort', 'x'));
    await done(files.kv.delete('hw.sort'));
    assert.equal(writesOn(fake, FILES_DB).length, 0, 'a write reached masterProcrastinator');
    assert.deepEqual(recordIds(fake, FILES_DB), ['b_daily_5', 'f_real']);
    assert.equal(fake.records(FILES_DB, 'files').find(([k]) => k === 'f_real')[1].name, 'r', 'the real record is unchanged');
    assert.ok(writesOn(fake, PREVIEW_DB).length >= 7);
  });

  test('a timed-out fresh put in preview mode starts its clean-up in mpPreview', async () => {
    const { fake, files } = await setup('preview', { seedReal: [{ id: 'f_real', name: 'r' }] });
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(files.putFile({ id: 'f_new', blob: blob(), name: 'n', type: 't' }));
    fake.onRequest = null;
    await settle(OP_DEADLINE_MS);
    assert.equal(t.error.name, 'TimeoutError');
    assert.equal(await done(t.error.cleanup), true);
    assert.equal(writesOn(fake, FILES_DB).length, 0);
    assert.deepEqual(recordIds(fake, PREVIEW_DB), []);
  });

  test('putBackup and listBackupIds work on mpPreview\'s own backups only', async () => {
    const { files } = await setup('preview');
    await done(files.putBackup(backupRecord()));
    assert.deepEqual(await done(files.listBackupIds()), ['b_daily_1700000000000']);
    assert.equal((await done(files.get('b_daily_1700000000000'))).kind, 'daily');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('kv (preview mode only)', () => {
  test('put and get round trip a string value under { key, value }; a missing key and a non-string value give null', async () => {
    const { fake, files } = await setup('preview');
    assert.equal(await done(files.kv.get('hw.sort')), null);
    assert.equal(await done(files.kv.put('hw.sort', 'manual')), undefined);
    assert.equal(await done(files.kv.get('hw.sort')), 'manual');
    assert.deepEqual(fake.records(PREVIEW_DB, 'kv'), [['hw.sort', { key: 'hw.sort', value: 'manual' }]]);
    await done(files.kv.put('hw.sort', ''));
    assert.equal(await done(files.kv.get('hw.sort')), '', 'an empty string is a value');
  });

  test('a record whose value is not a string reads null', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(PREVIEW_DB, 1, [{ name: 'kv', keyPath: 'key' }, { name: 'files', keyPath: 'id' }], [['kv', { key: 'bad', value: 5 }], ['kv', { key: 'none' }], ['kv', { key: 'ok', value: 'v' }]]);
    const { files } = await setup('preview', { fake });
    assert.equal(await done(files.kv.get('bad')), null);
    assert.equal(await done(files.kv.get('none')), null);
    assert.equal(await done(files.kv.get('ok')), 'v');
  });

  test('keys lists the stored keys; delete removes one and an absent key resolves', async () => {
    const { files } = await setup('preview');
    await done(files.kv.put('b', '2'));
    await done(files.kv.put('a', '1'));
    await done(files.kv.put('#own', 'x'));
    assert.deepEqual(await done(files.kv.keys()), ['#own', 'a', 'b']);
    assert.equal(await done(files.kv.delete('a')), undefined);
    assert.equal(await done(files.kv.delete('absent')), undefined);
    assert.deepEqual(await done(files.kv.keys()), ['#own', 'b']);
  });

  test('a kv delete is aborted at its deadline', async () => {
    const { fake, files } = await setup('preview');
    await done(files.kv.put('a', '1'));
    fake.onRequest = ({ op }) => (op === 'delete' ? { kind: 'never' } : undefined);
    const t = track(files.kv.delete('a'));
    fake.onRequest = null;
    await settle(OP_DEADLINE_MS);
    assert.equal(t.error.name, 'TimeoutError');
    assert.equal(writesOn(fake, PREVIEW_DB).at(-1).outcome, 'abort');
    assert.equal(await done(files.kv.get('a')), '1');
  });

  test('a bad key or value is a TypeError with no transaction', async () => {
    const { fake, files } = await setup('preview');
    const before = fake.log.length;
    for (const key of ['', 5, null, undefined, {}]) {
      await assert.rejects(files.kv.get(key), TypeError);
      await assert.rejects(files.kv.put(key, 'v'), TypeError);
      await assert.rejects(files.kv.delete(key), TypeError);
    }
    for (const value of [5, null, undefined, {}, ['a']]) await assert.rejects(files.kv.put('k', value), (e) => e instanceof TypeError && /files\.kv\.put/.test(e.message));
    assert.equal(fake.log.length, before);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the copy: kv.entries, kv.write and replacePreview (v1.3.1, brief item 10)', () => {
  const PREVIEW_LAYOUT = [{ name: 'kv', keyPath: 'key' }, { name: 'files', keyPath: 'id' }];
  const kvIds = (fake) => fake.records(PREVIEW_DB, 'kv').map(([k, v]) => [k, v.value]);

  async function seeded(kvRecords = [], fileRecords = [], extra = {}) {
    const fake = createFakeIndexedDB();
    fake.seed(PREVIEW_DB, 1, PREVIEW_LAYOUT, [...kvRecords.map((r) => ['kv', r]), ...fileRecords.map((r) => ['files', r])]);
    return setup('preview', { fake, ...extra });
  }

  test('in real mode replacePreview and kv are null', async () => {
    const { files } = await setup('real');
    assert.equal(files.replacePreview, null);
    assert.equal(files.kv, null);
  });

  test('entries: every record as a frozen array of frozen { key, value }, sorted by code unit, a record whose value is not a string left out', async () => {
    const { files } = await seeded([
      { key: 'hw.b', value: '2' }, { key: 'hw.a', value: '1' }, { key: 'hw.bad', value: 5 }, { key: 'hw.none' }, { key: 'Z', value: 'upper' }, { key: 'preview.copiedAt', value: '7' },
    ]);
    const got = await done(files.kv.entries());
    assert.deepEqual(got, [
      { key: 'Z', value: 'upper' }, { key: 'hw.a', value: '1' }, { key: 'hw.b', value: '2' }, { key: 'preview.copiedAt', value: '7' },
    ]);
    assert.equal(Object.isFrozen(got), true);
    assert.equal(got.every((r) => Object.isFrozen(r)), true);
    assert.deepEqual(await done((await setup('preview')).files.kv.entries()), [], 'an empty store gives an empty array');
  });

  test('entries: a key removed between the listing and its read is left out', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(PREVIEW_DB, 1, PREVIEW_LAYOUT, [['kv', { key: 'a', value: '1' }], ['kv', { key: 'b', value: '2' }]]);
    const { files } = await setup('preview', { fake });
    const other = await done(openFileStore(adaptersOf(fake, 'preview'))); // another tab: its delete is created after the listing, before the reads
    const t = track(files.kv.entries());
    other.kv.delete('a');
    await settle();
    assert.equal(t.state, 'resolved');
    assert.deepEqual(t.value, [{ key: 'b', value: '2' }]);
  });

  test('entries: a read that never settles rejects TimeoutError at the deadline (default 10 s, deadlineMs overrides)', async () => {
    const { fake, files } = await seeded([{ key: 'a', value: '1' }]);
    fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'never' } : undefined);
    const t = track(files.kv.entries());
    const s = track(files.kv.entries({ deadlineMs: 100 }));
    await settle(); // the listings are done, the reads (made later, under the fault rule) are pending: their deadlines start here
    fake.onRequest = null;
    await settle(100);
    assert.equal(s.error?.name, 'TimeoutError');
    assert.equal(t.state, 'pending');
    await settle(OP_DEADLINE_MS - 100);
    assert.equal(t.error.name, 'TimeoutError');
  });

  test('write: puts and deletes land as ONE transaction on kv, created in the call\'s synchronous step; empty lists make none', async () => {
    const { fake, files } = await seeded([{ key: 'hw.a', value: '1' }, { key: 'hw.b', value: '2' }, { key: 'hw.c', value: '3' }]);
    const before = fake.log.length;
    const p = files.kv.write({ puts: [['hw.a', 'A'], ['hw.new', 'N']], deletes: ['hw.b'] });
    assert.equal(fake.log.length, before + 1, 'the transaction exists when write() returns');
    assert.equal(await done(p), undefined);
    assert.equal(fake.log.length, before + 1);
    const entry = fake.log.at(-1);
    assert.deepEqual([entry.db, entry.store, entry.mode, entry.outcome], [PREVIEW_DB, 'kv', 'readwrite', 'complete']);
    assert.deepEqual(entry.ops, ['put', 'put', 'delete']);
    assert.deepEqual(kvIds(fake), [['hw.a', 'A'], ['hw.c', '3'], ['hw.new', 'N']]);
    const n = fake.log.length;
    assert.equal(await done(files.kv.write({})), undefined);
    assert.equal(await done(files.kv.write({ puts: [], deletes: [] })), undefined);
    assert.equal(await done(files.kv.write()), undefined);
    assert.equal(fake.log.length, n, 'no transaction for empty lists');
  });

  test('write is atomic: a fault on its second put leaves the first unwritten and the delete undone', async () => {
    const { fake, files } = await seeded([{ key: 'hw.a', value: '1' }, { key: 'hw.gone', value: 'g' }]);
    fake.onRequest = ({ op, key }) => (op === 'put' && key === 'hw.second' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const t = track(files.kv.write({ puts: [['hw.first', 'F'], ['hw.second', 'S']], deletes: ['hw.gone'] }));
    fake.onRequest = null;
    await settle();
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'QuotaExceededError', "the browser's error, unchanged");
    assert.deepEqual(kvIds(fake), [['hw.a', '1'], ['hw.gone', 'g']]);
  });

  test('write: the deadline is putDeadlineMs of twice the keys and values (10 s for a small write, 1 s more per whole 10 MiB), deadlineMs overrides', async () => {
    const { fake, files } = await seeded([{ key: 'hw.a', value: '1' }]);
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const small = track(files.kv.write({ puts: [['hw.small', 'x']] }));
    const big = track(files.kv.write({ puts: [['hw.big', 'x'.repeat(6 * MIB)]] })); // 2 x 6 MiB = 12 MiB of bytes: 11 s
    const short = track(files.kv.write({ puts: [['hw.short', 'x']] }, { deadlineMs: 50 }));
    fake.onRequest = null;
    await settle(50);
    assert.equal(short.error?.name, 'TimeoutError');
    await settle(OP_DEADLINE_MS - 50 - 1);
    assert.equal(small.state, 'pending');
    await settle(1);
    assert.equal(small.error?.name, 'TimeoutError');
    assert.equal(big.state, 'pending', 'still pending at 10 s');
    await settle(999);
    assert.equal(big.state, 'pending');
    await settle(1);
    assert.equal(big.error?.name, 'TimeoutError', 'rejected at 11 s');
    assert.deepEqual(kvIds(fake), [['hw.a', '1']]);
  });

  test('write: a meta key, a duplicate across both lists, a non-string and every malformed shape are TypeErrors naming files.kv.write, with no transaction', async () => {
    const { fake, files } = await seeded([{ key: 'hw.a', value: '1' }]);
    const before = fake.log.length;
    const bad = [
      [{ puts: [['preview.copiedAt', '1']] }, /meta/],
      [{ puts: [['preview.x', '1']] }, /meta/],
      [{ deletes: ['preview.copiedAt'] }, /meta/],
      [{ puts: [['hw.a', '1'], ['hw.a', '2']] }, /twice/],
      [{ puts: [['hw.a', '1']], deletes: ['hw.a'] }, /twice/],
      [{ deletes: ['hw.a', 'hw.a'] }, /twice/],
      [{ puts: [['hw.a', 5]] }, /value/],
      [{ puts: [['hw.a', null]] }, /value/],
      [{ puts: [['', 'v']] }, /key/],
      [{ puts: [[5, 'v']] }, /key/],
      [{ deletes: [''] }, /key/],
      [{ deletes: [7] }, /key/],
      [{ puts: ['hw.a'] }, /pair/],
      [{ puts: [['hw.a']] }, /pair/],
      [{ puts: 'x' }, /puts/],
      [{ deletes: 'x' }, /deletes/],
    ];
    for (const [arg, re] of bad) {
      await assert.rejects(files.kv.write(arg), (e) => e instanceof TypeError && /files\.kv\.write/.test(e.message) && re.test(e.message), JSON.stringify(arg));
    }
    await assert.rejects(files.kv.write({ puts: [['hw.a', 'v']] }, null), TypeError);
    assert.equal(fake.log.length, before, 'no transaction for any of them');
  });

  test('replacePreview replaces everything: kv, an f_ record and a b_ record of mpPreview are gone, copiedAt is stored, masterProcrastinator is untouched', async () => {
    const { fake, files } = await seeded(
      [{ key: 'hw.old', value: 'o' }, { key: 'mp.settings', value: '{}' }, { key: COPIED_AT_KEY, value: '5' }],
      [{ id: 'f_ownold', name: 'x' }, { id: 'b_pre2_100', name: 'old backup' }],
      { seedReal: [{ id: 'f_real', name: 'real' }, { id: 'b_pre2_9', name: 'a real b_ record' }] },
    );
    const realBefore = JSON.stringify(fake.records(FILES_DB, 'files'));
    const before = fake.log.length;
    const p = files.replacePreview([['hw.tasks', '[]'], ['noFirstVisit', 'true']], { copiedAt: 1234567 });
    assert.equal(fake.log.length, before + 1, 'created in the call\'s synchronous step');
    assert.equal(await done(p), undefined);
    assert.equal(fake.log.length, before + 1, 'one transaction');
    const entry = fake.log.at(-1);
    assert.deepEqual([entry.db, entry.store, entry.mode, entry.outcome], [PREVIEW_DB, ['kv', 'files'], 'readwrite', 'complete']);
    assert.deepEqual(entry.ops, ['clear', 'clear', 'put', 'put', 'put']);
    assert.deepEqual(kvIds(fake), [['hw.tasks', '[]'], ['noFirstVisit', 'true'], [COPIED_AT_KEY, '1234567']]);
    assert.deepEqual(recordIds(fake, PREVIEW_DB), [], 'the preview\'s f_ and b_ records went with the old copy');
    assert.equal(JSON.stringify(fake.records(FILES_DB, 'files')), realBefore, 'masterProcrastinator is untouched');
    assert.equal(writesOn(fake, FILES_DB).length, 0);
    // and an empty copy is a copy: just the date
    assert.equal(await done(files.replacePreview([], { copiedAt: 0 })), undefined);
    assert.deepEqual(kvIds(fake), [[COPIED_AT_KEY, '0']]);
  });

  test('a fault in the middle of replacePreview leaves the old copy whole', async () => {
    const { fake, files } = await seeded([{ key: 'hw.old', value: 'o' }, { key: COPIED_AT_KEY, value: '5' }], [{ id: 'f_ownold', name: 'x' }, { id: 'b_pre2_100', name: 'b' }]);
    fake.onRequest = ({ op, key }) => (op === 'put' && key === 'hw.two' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const t = track(files.replacePreview([['hw.one', '1'], ['hw.two', '2'], ['hw.three', '3']], { copiedAt: 99 }));
    fake.onRequest = null;
    await settle();
    assert.equal(t.error?.name, 'QuotaExceededError');
    assert.deepEqual(kvIds(fake), [['hw.old', 'o'], [COPIED_AT_KEY, '5']]);
    assert.deepEqual(recordIds(fake, PREVIEW_DB), ['b_pre2_100', 'f_ownold']);
  });

  test('a replacePreview that passes its deadline leaves the old copy whole (default 10 s, deadlineMs overrides)', async () => {
    const { fake, files } = await seeded([{ key: 'hw.old', value: 'o' }, { key: COPIED_AT_KEY, value: '5' }], [{ id: 'b_pre2_100', name: 'b' }]);
    fake.onRequest = ({ op, key }) => (op === 'put' && key === 'hw.one' ? { kind: 'late', afterMs: 60000 } : undefined);
    const t = track(files.replacePreview([['hw.one', '1']], { copiedAt: 99 }));
    const s = track(files.replacePreview([['hw.one', '1']], { copiedAt: 99, deadlineMs: 20 }));
    fake.onRequest = null;
    await settle(20);
    assert.equal(s.error?.name, 'TimeoutError');
    await settle(OP_DEADLINE_MS - 20 - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.error?.name, 'TimeoutError');
    await settle(70000);
    assert.deepEqual(kvIds(fake), [['hw.old', 'o'], [COPIED_AT_KEY, '5']]);
    assert.deepEqual(recordIds(fake, PREVIEW_DB), ['b_pre2_100']);
  });

  test('replacePreview: entries and copiedAt are checked first (a TypeError naming files.replacePreview, no transaction)', async () => {
    const { fake, files } = await seeded([{ key: 'hw.old', value: 'o' }]);
    const before = fake.log.length;
    const ok = { copiedAt: 1 };
    const bad = [
      ['x', ok, /entries/],
      [[['mp.settings', '{}']], ok, /copied key/],
      [[['preview.copiedAt', '1']], ok, /copied key/],
      [[['hw.a', '1'], ['hw.a', '2']], ok, /twice/],
      [[['hw.a', 5]], ok, /value/],
      [[['hw.a']], ok, /pair/],
      [['hw.a'], ok, /pair/],
      [[], {}, /copiedAt/],
      [[], { copiedAt: -1 }, /copiedAt/],
      [[], { copiedAt: 1.5 }, /copiedAt/],
      [[], { copiedAt: '5' }, /copiedAt/],
      [[], { copiedAt: Number.MAX_SAFE_INTEGER + 1 }, /copiedAt/],
    ];
    for (const [entries, options, re] of bad) {
      await assert.rejects(files.replacePreview(entries, options), (e) => e instanceof TypeError && /files\.replacePreview/.test(e.message) && re.test(e.message), JSON.stringify([entries, options]));
    }
    await assert.rejects(files.replacePreview([]), (e) => e instanceof TypeError && /copiedAt/.test(e.message), 'no options at all');
    assert.equal(fake.log.length, before);
    assert.deepEqual(kvIds(fake), [['hw.old', 'o']]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('listBackupIds', () => {
  test('lists only b_ keys, in IndexedDB order, of the mode\'s own database', async () => {
    const { files } = await setup('real', {
      seedReal: [{ id: 'f_a' }, { id: 'b_daily_1' }, { id: 'b_x' }, { id: 'c_y' }, { id: 'B_z' }],
    });
    assert.deepEqual(await done(files.listBackupIds()), ['b_daily_1', 'b_x']);
  });

  test('an empty store lists nothing, and a getAllKeys fault rejects', async () => {
    const { fake, files } = await setup('real');
    assert.deepEqual(await done(files.listBackupIds()), []);
    fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    await assert.rejects(done(files.listBackupIds()), (e) => e.name === 'NotReadableError');
  });

  test('a listing that never settles rejects TimeoutError at 10 s; deadlineMs overrides', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'never' } : undefined);
    const t = track(files.listBackupIds());
    const s = track(files.listBackupIds({ deadlineMs: 100 }));
    fake.onRequest = null;
    await settle(100);
    assert.equal(s.error.name, 'TimeoutError');
    assert.equal(t.state, 'pending');
    await settle(OP_DEADLINE_MS - 100);
    assert.equal(t.error.name, 'TimeoutError');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('listFileIds (v1.7.3)', () => {
  // Changes on purpose in v1.7.3: "nothing lists f_ records" until then.
  test('only listFileIds lists f_ records, and it is the one method beside listBackupIds that lists', async () => {
    const { files } = await setup('real');
    assert.deepEqual(Object.keys(files).filter((k) => /list|keys|all/i.test(k)), ['listBackupIds', 'listFileIds']);
  });

  test('it lists the file ids and no other key: not a backup, not a key that only starts with f_', async () => {
    const { fake, files } = await setup('real', {
      seedReal: [{ id: 'f_a' }, { id: 'f_odd_x' }, { id: 'f_' }, { id: 'f_UP' }, { id: 'b_daily_1' }, { id: 'c_f_y' }, { id: '__proto__' }, { id: 'f_zz9' }],
    });
    const before = fake.log.length;
    assert.deepEqual(await done(files.listFileIds()), ['f_a', 'f_zz9']);
    assert.deepEqual(fake.log.slice(before).map((e) => [e.mode, e.ops]), [['readonly', ['getAllKeys']]], 'keys only: no record is read');
  });

  test('preview mode lists the ids of its own database only', async () => {
    const { files } = await setup('preview', { seedReal: [{ id: 'f_real' }] });
    await done(files.putFile({ id: 'f_own', blob: new Blob(['x']), name: 'x', type: '' }));
    assert.deepEqual(await done(files.listFileIds()), ['f_own']);
  });

  test('a getAllKeys fault rejects; one that never settles rejects TimeoutError at 10 s; deadlineMs overrides', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    await assert.rejects(done(files.listFileIds()), (e) => e.name === 'NotReadableError');
    fake.onRequest = ({ op }) => (op === 'getAllKeys' ? { kind: 'never' } : undefined);
    const t = track(files.listFileIds());
    const s = track(files.listFileIds({ deadlineMs: 100 }));
    fake.onRequest = null;
    await settle(100);
    assert.equal(s.error.name, 'TimeoutError');
    assert.equal(t.state, 'pending');
    await settle(OP_DEADLINE_MS - 100);
    assert.equal(t.error.name, 'TimeoutError');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('get: deadlines and errors', () => {
  test('a get that never settles rejects TimeoutError at 10 s', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'never' } : undefined);
    const t = track(files.get('f_a'));
    fake.onRequest = null;
    await settle(OP_DEADLINE_MS - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.error.name, 'TimeoutError');
  });

  test('a request error passes the browser\'s own error on', async () => {
    const { fake, files } = await setup('real');
    fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'error', name: 'NotReadableError' } : undefined);
    await assert.rejects(done(files.get('f_a')), (e) => e.name === 'NotReadableError');
  });

  test('the record is returned as stored, with no check of its fields', async () => {
    const { files } = await setup('real', { seedReal: [{ id: 'f_odd', blob: 'not a blob', name: 5, extra: true }] });
    assert.deepEqual(await done(files.get('f_odd')), { id: 'f_odd', blob: 'not a blob', name: 5, extra: true });
  });
});

// v1.3.8 (brief item 2): the preview copy seen from real mode. Mutations shown in a scratch copy (the Log names them): `get` falling back for a `b_`
// key; the fallback test written `id.startsWith('f_')`.
describe('openPreviewCopy (v1.3.8, item 2)', () => {
  const PREVIEW_LAYOUT = DB_LAYOUTS[PREVIEW_DB];
  const kv = (key, value) => ['kv', { key, value }];
  /** A fake with the copy seeded (when `records` is given) and the real database seeded with `real` file records; the copy adapter and the real store over it. */
  async function copyWorld({ records = null, real = [], files = true } = {}) {
    const fake = createFakeIndexedDB({ databases: true });
    if (records !== null) fake.seed(PREVIEW_DB, 1, PREVIEW_LAYOUT, records);
    fake.seed(FILES_DB, 1, LAYOUT, real.map((r) => ['files', r]));
    const copyAdapter = createPreviewCopyAdapter({ factory: fake.factory() });
    const realStore = files ? await done(openFileStore({ mode: 'real', idb: createIdbAdapter({ factory: fake.factory() }), preview: null })) : null;
    return { fake, copyAdapter, realStore };
  }
  const writes = (fake) => fake.log.filter((e) => e.mode === 'readwrite' && e.db === PREVIEW_DB);

  test('there is no copy: it resolves null, and nothing is created', async () => {
    const { fake, copyAdapter, realStore } = await copyWorld();
    assert.equal(await done(openPreviewCopy(copyAdapter, { files: realStore })), null);
    assert.deepEqual(fake.names(), [FILES_DB]);
  });

  test('it is a frozen { entries, get, deleteAfter, setDeleteAfter, close }; its arguments are checked', async () => {
    const { copyAdapter, realStore } = await copyWorld({ records: [kv('hw.tasks', '[]')] });
    const copy = await done(openPreviewCopy(copyAdapter, { files: realStore }));
    assert.deepEqual(Object.keys(copy), ['entries', 'get', 'deleteAfter', 'setDeleteAfter', 'close']);
    assert.equal(Object.isFrozen(copy), true);
    copy.close();
    for (const bad of [undefined, null, {}, 5, { open: 1 }]) {
      await assert.rejects(openPreviewCopy(bad, { files: null }), (e) => e instanceof TypeError && /openPreviewCopy/.test(e.message), String(bad));
    }
    for (const options of [undefined, null, {}, { files: 5 }, { files: {} }]) {
      await assert.rejects(openPreviewCopy(copyAdapter, options), (e) => e instanceof TypeError && /openPreviewCopy/.test(e.message), JSON.stringify(options));
    }
    assert.equal(await done(openPreviewCopy(copyAdapter, { files: null })).then((c) => { c.close(); return 'ok'; }), 'ok', 'files may be null');
  });

  test('entries: [key, value] pairs by key, meta keys skipped, the preview store\'s own keys kept; a record that is not { key: string, value: string } is skipped, never a throw; nothing is written', async () => {
    const { fake, copyAdapter, realStore } = await copyWorld({
      records: [
        kv('hw.tasks', '[{"id":"t_1"}]'), kv('mp.settings', '{"view":"list"}'), kv(COPIED_AT_KEY, '1700000000000'), kv(DELETE_AFTER_KEY, '1800000000000'),
        kv('preview.other', 'x'), ['kv', { key: 'bad.number', value: 5 }], ['kv', { key: 'bad.null', value: null }], ['kv', { key: 'bad.missing' }],
        ['kv', { key: 'bad.object', value: { a: 1 } }], kv('hw.sort', 'manual'),
      ],
    });
    const copy = await done(openPreviewCopy(copyAdapter, { files: realStore }));
    const entries = await done(copy.entries());
    assert.deepEqual(entries.map((e) => [...e]), [['hw.sort', 'manual'], ['hw.tasks', '[{"id":"t_1"}]'], ['mp.settings', '{"view":"list"}']]);
    assert.equal(Object.isFrozen(entries) && entries.every((e) => Object.isFrozen(e)), true);
    assert.equal(writes(fake).length, 0, 'a read');
    copy.close();
  });

  test('get: the copy\'s own record (a file or a b_ backup), else the real store\'s record for a file id only; undefined when neither has it', async () => {
    const own = { id: 'f_own', blob: blob('own'), name: 'own.txt', type: 'text/plain' };
    const shared = { id: 'f_shared', blob: blob('real'), name: 'real.txt', type: 'text/plain' };
    const both = { id: 'f_both', blob: blob('their'), name: 'their.txt', type: 'text/plain' };
    const realBoth = { id: 'f_both', blob: blob('real-both'), name: 'real-both.txt', type: 'text/plain' };
    const backup = { id: 'b_daily_1', blob: blob('b'), name: 'b.json', type: 'application/json' };
    const realBackup = { id: 'b_daily_2', blob: blob('rb'), name: 'rb.json', type: 'application/json' };
    const { copyAdapter, realStore } = await copyWorld({
      records: [kv('hw.tasks', '[]'), ['files', own], ['files', both], ['files', backup]],
      real: [shared, realBoth, realBackup, { id: 'f_X!', blob: blob('odd'), name: 'odd', type: 'text/plain' }],
    });
    const copy = await done(openPreviewCopy(copyAdapter, { files: realStore }));
    assert.equal((await done(copy.get('f_own'))).name, 'own.txt');
    assert.equal((await done(copy.get('f_both'))).name, 'their.txt', 'the copy\'s own record wins');
    assert.equal((await done(copy.get('f_shared'))).name, 'real.txt', 'a file id the copy lacks falls back to the real store');
    assert.equal((await done(copy.get('b_daily_1'))).name, 'b.json', 'the copy\'s own backup');
    assert.equal(await done(copy.get('b_daily_2')), undefined, 'a b_ key never falls back to the real store');
    assert.equal(await done(copy.get('f_X!')), undefined, 'an id that is not a file id never falls back');
    assert.equal(await done(copy.get('f_missing')), undefined);
    for (const bad of ['', 5, null, undefined, {}]) await assert.rejects(copy.get(bad), (e) => e instanceof TypeError && /copy\.get/.test(e.message), String(bad));
    copy.close();
    const noFiles = await done(openPreviewCopy(copyAdapter, { files: null }));
    assert.equal(await done(noFiles.get('f_shared')), undefined, 'with no real store there is nothing to fall back to');
    noFiles.close();
  });

  test('deleteAfter: the date as a safe non-negative integer, else null (absent, not a decimal string, over 16 digits, unsafe, a non-string)', async () => {
    const dateOf = async (records) => {
      const { copyAdapter } = await copyWorld({ records, files: false });
      const copy = await done(openPreviewCopy(copyAdapter, { files: null }));
      try {
        return await done(copy.deleteAfter());
      } finally {
        copy.close();
      }
    };
    assert.equal(await dateOf([kv('hw.tasks', '[]')]), null, 'absent');
    assert.equal(await dateOf([kv(DELETE_AFTER_KEY, '1800000000000')]), 1800000000000);
    assert.equal(await dateOf([kv(DELETE_AFTER_KEY, '0')]), 0);
    for (const bad of ['', 'abc', '1.5', '-1', '01', ' 5', '5 ', '1e9', '0x10', '99999999999999999', '9007199254740993', 'null', '١٢٣']) {
      assert.equal(await dateOf([kv(DELETE_AFTER_KEY, bad)]), null, JSON.stringify(bad));
    }
    assert.equal(await dateOf([['kv', { key: DELETE_AFTER_KEY, value: 1800000000000 }]]), null, 'a number is not the string');
  });

  test('setDeleteAfter: one batch put of String(ms) into kv, nothing else touched; a TypeError for anything but a safe non-negative integer; a deadline of 10 s', async () => {
    const { fake, copyAdapter, realStore } = await copyWorld({ records: [kv('hw.tasks', '[1]'), kv(COPIED_AT_KEY, '1700000000000')] });
    const copy = await done(openPreviewCopy(copyAdapter, { files: realStore }));
    await done(copy.setDeleteAfter(1800000000000));
    const w = writes(fake);
    assert.equal(w.length, 1, 'one transaction');
    assert.deepEqual(w[0].ops, ['put']);
    assert.equal(w[0].store, 'kv');
    assert.deepEqual(fake.records(PREVIEW_DB, 'kv').map(([k, v]) => [k, v.value]), [
      ['hw.tasks', '[1]'], [COPIED_AT_KEY, '1700000000000'], [DELETE_AFTER_KEY, '1800000000000'],
    ]);
    assert.equal(await done(copy.deleteAfter()), 1800000000000);
    await done(copy.setDeleteAfter(0));
    assert.equal(await done(copy.deleteAfter()), 0);
    for (const bad of [-1, 1.5, NaN, Infinity, '5', null, undefined, 2 ** 53, {}]) {
      await assert.rejects(copy.setDeleteAfter(bad), (e) => e instanceof TypeError && /copy\.setDeleteAfter/.test(e.message), String(bad));
    }
    assert.equal(writes(fake).length, 2, 'a refused call wrote nothing');
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(copy.setDeleteAfter(5));
    await settle(OP_DEADLINE_MS - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    copy.close();
  });

  test('close closes its connection; real mode\'s file store still has kv and replacePreview null', async () => {
    const { fake, copyAdapter, realStore } = await copyWorld({ records: [kv('hw.tasks', '[]')] });
    assert.equal(realStore.kv, null);
    assert.equal(realStore.replacePreview, null);
    const copy = await done(openPreviewCopy(copyAdapter, { files: realStore }));
    assert.deepEqual(fake.connections(PREVIEW_DB).map((c) => c.closed), [false]);
    copy.close();
    assert.deepEqual(fake.connections(PREVIEW_DB).map((c) => c.closed), [true]);
    realStore.close();
  });
});
