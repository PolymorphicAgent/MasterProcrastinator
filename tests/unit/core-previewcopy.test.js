// tests/unit/core-previewcopy.test.js (v1.3.8, brief item 4): src/core/previewcopy.js, the preview copy's lifecycle seen from real mode, over the
// fake IndexedDB (with `databases()` and `deleteDatabase`), the real copy adapter, db.js' openPreviewCopy and the lock helper's in-page queue.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the 30 days counted from `preview.copiedAt`
// instead of now; the deletion made without the `mp.preview` lock; the upper bound (a date later than now + 30 days) removed; the handle left open
// on the `present` path.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import {
  DB_LAYOUTS, FILES_DB, LOCK_PREVIEW, LOCK_TASKS, PREVIEW_DB, createIdbAdapter, createLocks, createPreviewCopyAdapter,
} from '../../src/core/adapters.js';
import { openFileStore } from '../../src/core/db.js';
import { COPIED_AT_KEY, DELETE_AFTER_KEY } from '../../src/core/preview.js';
import { PREVIEW_COPY_KEEP_MS, createPreviewCopy } from '../../src/core/previewcopy.js';

const NOW = 1_800_000_000_000;
const DAY = 86400000;
const LAYOUT = [{ name: 'files', keyPath: 'id' }];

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
  promise.then((v) => { t.state = 'resolved'; t.value = v; }, (e) => { t.state = 'rejected'; t.error = e; });
  return t;
}
async function done(promise) {
  const t = track(promise);
  await settle();
  if (t.state === 'pending') assert.fail('the call is still pending');
  if (t.state === 'rejected') throw t.error;
  return t.value;
}

const kv = (key, value) => ['kv', { key, value }];

/**
 * A page of real mode over a fake: the copy seeded with `records` (null: no copy), the real database with `real` file records, the real copy
 * adapter wrapped to count its calls, a lock helper of this page's queue (a spy on its requests) and an io spy.
 */
async function world({ records = null, real = [], databases = true, withFiles = false, io } = {}) {
  const fake = createFakeIndexedDB({ databases });
  if (records !== null) fake.seed(PREVIEW_DB, 1, DB_LAYOUTS[PREVIEW_DB], records);
  fake.seed(FILES_DB, 1, LAYOUT, real.map((r) => ['files', r]));
  const factory = fake.factory();
  const base = createPreviewCopyAdapter({ factory });
  const calls = { exists: 0, open: 0, remove: 0 };
  let removeHook = null;
  const copyAdapter = Object.freeze({
    exists: (o) => { calls.exists++; return base.exists(o); },
    open: (o) => { calls.open++; return base.open(o); },
    remove: async (o) => { calls.remove++; if (removeHook !== null) await removeHook(); return base.remove(o); },
  });
  const native = createLocks(null);
  const requests = [];
  const locks = { kind: native.kind, request: (...args) => { requests.push(args.slice(0, 2)); return native.request(...args); } };
  const realStore = withFiles ? await done(openFileStore({ mode: 'real', idb: createIdbAdapter({ factory: fake.factory() }), preview: null })) : null;
  const ioSpy = io ?? { exportPreviewCopy: async (copy) => ({ status: 'ok', entries: [...(await copy.entries())].map((e) => [...e]) }) };
  const options = { adapters: { mode: 'real', locks }, copyAdapter, files: () => realStore, io: ioSpy, now: () => NOW };
  return {
    fake, calls, requests, locks, native, options, realStore, copyAdapter, base,
    onRemove: (fn) => { removeHook = fn; },
    make: (extra = {}) => createPreviewCopy({ ...options, ...extra }),
    storedDate: () => fake.records(PREVIEW_DB, 'kv').find(([k]) => k === DELETE_AFTER_KEY)?.[1].value ?? null,
    previewWrites: () => fake.log.filter((e) => e.mode === 'readwrite' && e.db === PREVIEW_DB),
    allClosed: () => fake.connections(PREVIEW_DB).every((c) => c.closed),
    exists: () => fake.names().includes(PREVIEW_DB),
  };
}

describe('createPreviewCopy: arguments', () => {
  test('it is a frozen { status, refresh, remove, exportCopy }; PREVIEW_COPY_KEEP_MS is 30 days', async () => {
    const w = await world();
    const copy = w.make();
    assert.deepEqual(Object.keys(copy), ['status', 'refresh', 'remove', 'exportCopy']);
    assert.equal(Object.isFrozen(copy), true);
    assert.equal(PREVIEW_COPY_KEEP_MS, 30 * DAY);
  });

  test('preview mode is a TypeError (the lifecycle never runs there), and so is every other wrong argument', async () => {
    const w = await world();
    const bad = (extra) => assert.throws(() => createPreviewCopy({ ...w.options, ...extra }), (e) => e instanceof TypeError && /createPreviewCopy/.test(e.message), JSON.stringify(Object.keys(extra)));
    bad({ adapters: { mode: 'preview', locks: w.locks } });
    bad({ adapters: { mode: 'REAL', locks: w.locks } });
    bad({ adapters: { locks: w.locks } });
    bad({ adapters: null });
    bad({ adapters: { mode: 'real' } });
    bad({ copyAdapter: null });
    bad({ copyAdapter: { exists() {}, open() {} } });
    bad({ files: undefined });
    bad({ files: {} });
    bad({ io: {} });
    bad({ io: null });
    bad({ now: 5 });
    assert.throws(() => createPreviewCopy(), TypeError);
    assert.throws(() => createPreviewCopy(null), TypeError);
    assert.doesNotThrow(() => createPreviewCopy({ ...w.options, now: undefined }));
  });
});

describe('status: the check', () => {
  test('no copy: none, and nothing is opened, written or created', async () => {
    const w = await world();
    assert.deepEqual(await done(w.make().status()), { state: 'none' });
    assert.deepEqual(w.calls, { exists: 1, open: 0, remove: 0 });
    assert.equal(w.exists(), false);
    assert.equal(w.fake.connections(PREVIEW_DB).length, 0);
  });

  test('a copy with no date: the 30 days start now (the first real load that finds it): the date is written and the state is present', async () => {
    const w = await world({ records: [kv('hw.tasks', '[]'), kv(COPIED_AT_KEY, String(NOW - 90 * DAY))] });
    assert.deepEqual(await done(w.make().status()), { state: 'present', deleteAfter: NOW + 30 * DAY });
    assert.equal(w.storedDate(), String(NOW + 30 * DAY), 'counted from now, not from preview.copiedAt');
    assert.equal(w.previewWrites().length, 1);
    assert.equal(w.allClosed(), true);
    assert.equal(w.calls.remove, 0);
  });

  test('a date that is not due: present with that date, nothing written', async () => {
    const w = await world({ records: [kv('hw.tasks', '[]'), kv(DELETE_AFTER_KEY, String(NOW + 5 * DAY))] });
    assert.deepEqual(await done(w.make().status()), { state: 'present', deleteAfter: NOW + 5 * DAY });
    assert.equal(w.previewWrites().length, 0);
    assert.equal(w.allClosed(), true);
    assert.equal(w.exists(), true);
  });

  test('a date of exactly now + 30 days is kept (the bound is "later than")', async () => {
    const w = await world({ records: [kv(DELETE_AFTER_KEY, String(NOW + 30 * DAY))] });
    assert.deepEqual(await done(w.make().status()), { state: 'present', deleteAfter: NOW + 30 * DAY });
    assert.equal(w.previewWrites().length, 0);
  });

  test('a date later than now + 30 days (a clock that was wrong, or another build) is brought back to now + 30 days: the 30 days never grow', async () => {
    const w = await world({ records: [kv(DELETE_AFTER_KEY, String(NOW + 400 * DAY))] });
    assert.deepEqual(await done(w.make().status()), { state: 'present', deleteAfter: NOW + 30 * DAY });
    assert.equal(w.storedDate(), String(NOW + 30 * DAY));
    assert.equal(w.allClosed(), true);
  });

  test('a date that is not a decimal safe integer counts as absent and is rewritten', async () => {
    for (const bad of ['abc', '', '-5', '1.5', '9007199254740993']) {
      const w = await world({ records: [kv(DELETE_AFTER_KEY, bad)] });
      assert.deepEqual(await done(w.make().status()), { state: 'present', deleteAfter: NOW + 30 * DAY }, JSON.stringify(bad));
      assert.equal(w.storedDate(), String(NOW + 30 * DAY));
    }
  });

  test('a due copy (now at or after its date) is deleted by this check: deleted, the database is gone, and the handle was closed first', async () => {
    for (const date of [NOW - 1, NOW, NOW - 100 * DAY]) {
      const w = await world({ records: [kv('hw.tasks', '[1]'), kv(DELETE_AFTER_KEY, String(date))] });
      assert.deepEqual(await done(w.make().status()), { state: 'deleted' }, String(date));
      assert.equal(w.exists(), false);
      assert.equal(w.allClosed(), true);
      assert.equal(w.calls.remove, 1);
      assert.deepEqual(w.fake.names(), [FILES_DB], 'masterProcrastinator untouched');
    }
  });

  test('the deletion runs inside mp.preview, taken with ifAvailable; the lock is held while the database is deleted', async () => {
    const w = await world({ records: [kv(DELETE_AFTER_KEY, String(NOW - 1))] });
    let heldDuring = null;
    w.onRemove(async () => {
      heldDuring = await w.native.request(LOCK_PREVIEW, { ifAvailable: true }, (lock) => lock === null);
    });
    assert.deepEqual(await done(w.make().status()), { state: 'deleted' });
    assert.deepEqual(w.requests, [[LOCK_PREVIEW, { ifAvailable: true }]]);
    assert.equal(heldDuring, true, 'a second ifAvailable request found the lock taken while the database was being deleted');
  });

  test('a due copy while a preview tab holds mp.preview: it stays, present with its date', async () => {
    const w = await world({ records: [kv('hw.tasks', '[1]'), kv(DELETE_AFTER_KEY, String(NOW - DAY))] });
    let release;
    const holding = w.native.request(LOCK_PREVIEW, () => new Promise((r) => { release = r; }));
    await settle();
    assert.deepEqual(await done(w.make().status()), { state: 'present', deleteAfter: NOW - DAY });
    assert.equal(w.exists(), true);
    assert.equal(w.calls.remove, 0, 'the database was never asked to go');
    assert.equal(w.allClosed(), true);
    release();
    await done(holding);
  });

  test('a failing date write: present with deleteAfter null; the handle is closed', async () => {
    const w = await world({ records: [kv('hw.tasks', '[1]')] });
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    assert.deepEqual(await done(w.make().status()), { state: 'present', deleteAfter: null });
    assert.equal(w.storedDate(), null);
    assert.equal(w.allClosed(), true);
  });

  test('every rejection becomes unknown with a cause, never a rejection: exists, open, a read, and the deletion', async () => {
    const reject = (name) => () => Promise.reject(Object.assign(new Error('x'), { name }));
    const w1 = await world({ records: [kv('hw.tasks', '[]')] });
    assert.deepEqual(await done(w1.make({ copyAdapter: { ...w1.copyAdapter, exists: reject('TimeoutError') } }).status()), { state: 'unknown', cause: 'timeout' });
    assert.deepEqual(await done(w1.make({ copyAdapter: { ...w1.copyAdapter, exists: reject('SecurityError') } }).status()), { state: 'unknown', cause: 'unavailable' });
    assert.deepEqual(await done(w1.make({ copyAdapter: { ...w1.copyAdapter, exists: reject('QuotaExceededError') } }).status()), { state: 'unknown', cause: 'full' });
    const w2 = await world({ records: [kv('hw.tasks', '[]')] });
    assert.deepEqual(await done(w2.make({ copyAdapter: { ...w2.copyAdapter, open: reject('TimeoutError') } }).status()), { state: 'unknown', cause: 'timeout' });
    const w3 = await world({ records: [kv('hw.tasks', '[]')] });
    w3.fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'error', name: 'UnknownError' } : undefined);
    assert.deepEqual(await done(w3.make().status()), { state: 'unknown', cause: 'unavailable' });
    assert.equal(w3.fake.connections(PREVIEW_DB).length, 1, 'the date read failed after the open');
    assert.equal(w3.allClosed(), true, 'and the handle it opened is closed');
    const w4 = await world({ records: [kv(DELETE_AFTER_KEY, String(NOW - 1))] });
    w4.fake.onDelete = () => ({ kind: 'error', name: 'SecurityError' });
    assert.deepEqual(await done(w4.make().status()), { state: 'unknown', cause: 'unavailable' });
    assert.equal(w4.exists(), true);
    assert.equal(w4.allClosed(), true);
  });

  test('the deletion that times out is unknown (timeout), the copy stays', async () => {
    const w = await world({ records: [kv(DELETE_AFTER_KEY, String(NOW - 1))] });
    w.fake.onDelete = () => ({ kind: 'never' });
    const t = track(w.make().status());
    await settle(10000);
    assert.deepEqual(t.value, { state: 'unknown', cause: 'timeout' });
    assert.equal(w.exists(), true);
  });

  test('the older-browser path (no databases()): the check opens nothing it leaves open and creates nothing when there is no copy', async () => {
    const none = await world({ databases: false });
    assert.deepEqual(await done(none.make().status()), { state: 'none' });
    assert.equal(none.exists(), false);
    assert.equal(none.fake.connections(PREVIEW_DB).every((c) => c.closed), true);
    const some = await world({ databases: false, records: [kv('hw.tasks', '[]'), kv(DELETE_AFTER_KEY, String(NOW + DAY))] });
    assert.deepEqual(await done(some.make().status()), { state: 'present', deleteAfter: NOW + DAY });
    assert.equal(some.allClosed(), true);
  });

  test('the clock is looked up at each call: the default is Date.now', async () => {
    const w = await world({ records: [kv('hw.tasks', '[]')] });
    const copy = createPreviewCopy({ ...w.options, now: undefined });
    assert.deepEqual(await done(copy.status()), { state: 'present', deleteAfter: NOW + 30 * DAY });
    mock.timers.setTime(NOW + 31 * DAY);
    assert.deepEqual(await done(copy.refresh()), { state: 'deleted' });
  });
});

describe('status: memo and refresh', () => {
  test('one check per page: two status() calls give the same promise and check once; refresh() checks again', async () => {
    const w = await world({ records: [kv(DELETE_AFTER_KEY, String(NOW + DAY))] });
    const copy = w.make();
    const a = copy.status();
    const b = copy.status();
    assert.equal(a, b);
    await done(a);
    assert.equal(await done(copy.status()), await done(a));
    assert.equal(w.calls.exists, 1);
    await done(w.base.remove());
    assert.deepEqual(await done(copy.status()), { state: 'present', deleteAfter: NOW + DAY }, 'still the memo');
    assert.deepEqual(await done(copy.refresh()), { state: 'none' });
    assert.equal(w.calls.exists, 2);
    assert.deepEqual(await done(copy.status()), { state: 'none' });
  });
});

describe('remove', () => {
  test('it takes mp.preview with ifAvailable, deletes only mpPreview and answers deleted; the memo becomes none', async () => {
    const w = await world({ records: [kv('hw.tasks', '[1]'), kv(DELETE_AFTER_KEY, String(NOW + DAY))] });
    const copy = w.make();
    assert.equal((await done(copy.status())).state, 'present');
    assert.deepEqual(await done(copy.remove()), { status: 'deleted' });
    assert.deepEqual(w.requests, [[LOCK_PREVIEW, { ifAvailable: true }]]);
    assert.equal(w.exists(), false);
    assert.deepEqual(w.fake.names(), [FILES_DB]);
    assert.deepEqual(await done(copy.status()), { state: 'none' });
  });

  test('a preview tab holds mp.preview: refused held, nothing deleted, the memo stays; once it closes the delete goes', async () => {
    const w = await world({ records: [kv('hw.tasks', '[1]'), kv(DELETE_AFTER_KEY, String(NOW + DAY))] });
    const copy = w.make();
    await done(copy.status());
    let release;
    const holding = w.native.request(LOCK_PREVIEW, () => new Promise((r) => { release = r; }));
    await settle();
    assert.deepEqual(await done(copy.remove()), { status: 'refused', reason: 'held' });
    assert.equal(w.exists(), true);
    assert.equal(w.calls.remove, 0);
    assert.equal((await done(copy.status())).state, 'present');
    release();
    await done(holding);
    assert.deepEqual(await done(copy.remove()), { status: 'deleted' });
    assert.equal(w.exists(), false);
  });

  test('a lock of another name does not postpone it (only mp.preview does)', async () => {
    const w = await world({ records: [kv('hw.tasks', '[1]')] });
    let release;
    const holding = w.native.request(LOCK_TASKS, () => new Promise((r) => { release = r; }));
    await settle();
    assert.deepEqual(await done(w.make().remove()), { status: 'deleted' });
    release();
    await done(holding);
  });

  test('a deletion that times out is failed timeout, any other error failed unavailable; neither changes the memo or deletes anything', async () => {
    const w = await world({ records: [kv('hw.tasks', '[1]'), kv(DELETE_AFTER_KEY, String(NOW + DAY))] });
    const copy = w.make();
    await done(copy.status());
    w.fake.onDelete = () => ({ kind: 'never' });
    const t = track(copy.remove());
    await settle(10000);
    assert.deepEqual(t.value, { status: 'failed', cause: 'timeout' });
    w.fake.onDelete = () => ({ kind: 'error', name: 'SecurityError' });
    assert.deepEqual(await done(copy.remove()), { status: 'failed', cause: 'unavailable' });
    assert.equal(w.exists(), true);
    assert.equal((await done(copy.status())).state, 'present');
  });
});

describe('exportCopy', () => {
  test('it opens the copy, hands it to io.exportPreviewCopy, closes it, and answers io\'s result', async () => {
    const seen = [];
    const io = { exportPreviewCopy: async (copy) => { seen.push(Object.keys(copy)); return { status: 'ok', name: 'todo-preview-copy-2027-01-15.json' }; } };
    const w = await world({ records: [kv('hw.tasks', '[1]')], io });
    assert.deepEqual(await done(w.make().exportCopy()), { status: 'ok', name: 'todo-preview-copy-2027-01-15.json' });
    assert.deepEqual(seen, [['entries', 'get', 'deleteAfter', 'setDeleteAfter', 'close']]);
    assert.equal(w.allClosed(), true);
    assert.equal(w.previewWrites().length, 0, 'it writes nothing');
  });

  test('a corrupt kv record is skipped, never a rejection: io sees the other records', async () => {
    const w = await world({
      records: [kv('hw.tasks', '[1]'), ['kv', { key: 'bad', value: 5 }], ['kv', { key: 'bad2' }], kv(DELETE_AFTER_KEY, '5'), kv('mp.settings', '{}')],
    });
    const r = await done(w.make().exportCopy());
    assert.deepEqual(r, { status: 'ok', entries: [['hw.tasks', '[1]'], ['mp.settings', '{}']] });
    assert.equal(w.allClosed(), true);
  });

  test('the copy no longer exists: refused gone (also when it vanishes between the check and the open); the files are the real store\'s through get', async () => {
    const none = await world();
    assert.deepEqual(await done(none.make().exportCopy()), { status: 'refused', reason: 'gone' });
    const w = await world({ records: [kv('hw.tasks', '[1]')] });
    assert.deepEqual(await done(w.make({ copyAdapter: { ...w.copyAdapter, open: async () => null } }).exportCopy()), { status: 'refused', reason: 'gone' });
    const real = { id: 'f_real', blob: new Blob(['r']), name: 'r.txt', type: 'text/plain' };
    let got;
    const io = { exportPreviewCopy: async (copy) => { got = await copy.get('f_real'); return { status: 'ok' }; } };
    const f = await world({ records: [kv('hw.tasks', '[1]')], real: [real], withFiles: true, io });
    assert.deepEqual(await done(f.make().exportCopy()), { status: 'ok' });
    assert.equal(got.name, 'r.txt', 'a file the copy lacks is read from the real store');
  });

  test('every rejection becomes failed with a cause, the handle is closed, and it never rejects', async () => {
    const boom = (name) => ({ exportPreviewCopy: async () => { throw Object.assign(new Error('x'), { name }); } });
    const w = await world({ records: [kv('hw.tasks', '[1]')], io: boom('TimeoutError') });
    assert.deepEqual(await done(w.make().exportCopy()), { status: 'failed', cause: 'timeout' });
    assert.equal(w.allClosed(), true);
    const w2 = await world({ records: [kv('hw.tasks', '[1]')], io: boom('DataCloneError') });
    assert.deepEqual(await done(w2.make().exportCopy()), { status: 'failed', cause: 'unavailable' });
    const w3 = await world({ records: [kv('hw.tasks', '[1]')] });
    assert.deepEqual(await done(w3.make({ copyAdapter: { ...w3.copyAdapter, exists: () => Promise.reject(Object.assign(new Error('x'), { name: 'SecurityError' })) } }).exportCopy()), { status: 'failed', cause: 'unavailable' });
    assert.deepEqual(await done(w3.make({ io: boom('QuotaExceededError') }).exportCopy()), { status: 'failed', cause: 'full' });
  });
});
