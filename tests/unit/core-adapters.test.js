// tests/unit/core-adapters.test.js (v1.2.1, brief items 2 to 4): the local and IndexedDB adapters of src/core/adapters.js over the fakes of the
// browser API (tests/helpers/fake-storage.js, fake-indexeddb.js), beyond the contract of tests/harness/adapter-contract.js: every argument
// check, the open (timeouts, a late success, create: false, errors), the put (commit, deadline, clean-up delete, fresh or not), the read
// deadlines, read-only, the storage event filter and createAdapters. Timers are driven by node:test's mock.timers.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import {
  DB_LAYOUTS, FILES_DB, FILES_STORE, KV_STORE, LOCK_TASKS, OPEN_TIMEOUT_MS, OP_DEADLINE_MS, PREVIEW_DB, ReadOnlyError, assertHeld,
  createAdapters, createIdbAdapter, createLocalAdapter, createLocks, createPreviewCopyAdapter, isHeld, withTasksLock,
} from '../../src/core/adapters.js';

const LAYOUT = [{ name: 'files', keyPath: 'id' }];

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());

const flush = () => new Promise((r) => setImmediate(r));

// Let every microtask run, then the timers due within `ms`, and again until nothing more is due now.
async function settle(ms = 0) {
  await flush();
  mock.timers.tick(ms);
  await flush();
  mock.timers.tick(0);
  await flush();
  mock.timers.tick(0);
  await flush();
}

/** A promise's state, tracked, so a test can see "still pending" without awaiting it. */
function track(promise) {
  const t = { state: 'pending', value: undefined, error: undefined };
  promise.then(
    (v) => { t.state = 'resolved'; t.value = v; },
    (e) => { t.state = 'rejected'; t.error = e; },
  );
  return t;
}

function setupIdb(options = {}) {
  const fake = createFakeIndexedDB();
  const raw = fake.factory();
  const opens = [];
  const factory = {
    open(name, version) {
      opens.push([name, version]);
      return raw.open(name, version);
    },
  };
  return { fake, factory, opens, idb: createIdbAdapter({ factory, ...options }) };
}

/** Open the files database through the adapter and let the fake finish. */
async function openFiles(ctx, options) {
  const p = ctx.idb.open(FILES_DB, options);
  const t = track(p);
  await settle();
  assert.equal(t.state, 'resolved', 'the open did not resolve');
  return t.value;
}

const rec = (id, extra = {}) => ({ id, name: id, type: 'text/plain', ...extra });

const txOf = (fake, mode) => fake.log.filter((e) => e.mode === mode);

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the local adapter: arguments', () => {
  function setup(options = {}) {
    const origin = createFakeOrigin();
    const tab = origin.tab('A');
    return { origin, tab, local: createLocalAdapter({ storage: tab.storage, events: tab.events, ...options }) };
  }

  test('the adapter is frozen and says what it is', () => {
    const { local } = setup();
    assert.equal(Object.isFrozen(local), true);
    assert.equal(local.kind, 'local');
    assert.equal(local.readOnly, false);
    assert.equal(setup({ readOnly: true }).local.readOnly, true);
  });

  test('a key must be a non-empty string everywhere, and a set value must be a string: a TypeError that names the function and holds no value', () => {
    const { local, origin } = setup();
    for (const key of ['', null, undefined, 5, {}, ['k']]) {
      for (const [name, call] of [['get', () => local.get(key)], ['set', () => local.set(key, 'v')], ['remove', () => local.remove(key)]]) {
        assert.throws(call, (e) => e instanceof TypeError && e.message.includes(`local.${name}`), `${name} ${String(key)}`);
      }
    }
    for (const value of [null, undefined, 1, true, {}, [], ['x'], { toString: () => 'secret-value' }]) {
      assert.throws(() => local.set('k', value), (e) => e instanceof TypeError && /local\.set/.test(e.message) && !e.message.includes('secret-value'));
    }
    assert.equal(origin.log.length, 0, 'a refused call reached the storage');
    assert.throws(() => local.onChange('x'), (e) => e instanceof TypeError && /local\.onChange/.test(e.message));
  });

  test('set passes a full storage\'s QuotaExceededError on unchanged (same object name) and leaves the old value', () => {
    const origin = createFakeOrigin({ quotaChars: 30 });
    const tab = origin.tab('A');
    const local = createLocalAdapter({ storage: tab.storage, events: tab.events });
    local.set('k', 'old');
    let thrown = null;
    try {
      local.set('k', 'x'.repeat(100));
    } catch (e) {
      thrown = e;
    }
    assert.ok(thrown instanceof DOMException);
    assert.equal(thrown.name, 'QuotaExceededError');
    assert.equal(local.get('k'), 'old');
  });

  test('keys() is sorted by code unit, not by locale', () => {
    const { local } = setup();
    for (const k of ['b', 'a', 'é', 'Z', 'a.b', '_', 'B', '😀', '￿']) local.set(k, '1');
    assert.deepEqual(local.keys(), ['B', 'Z', '_', 'a', 'a.b', 'b', 'é', '😀', '￿']);
  });

  test('the storage and the event target default to the page\'s globals, looked up at each call; creating an adapter never throws', () => {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      });
      const local = createLocalAdapter(); // creating it does not touch the storage
      assert.throws(() => local.get('k'), (e) => e.name === 'SecurityError');
      assert.throws(() => local.set('k', 'v'), (e) => e.name === 'SecurityError');
      assert.throws(() => local.keys(), (e) => e.name === 'SecurityError');
      const origin = createFakeOrigin();
      const tab = origin.tab('A');
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: tab.storage });
      local.set('k', 'later');
      assert.equal(origin.map.get('k'), 'later', 'the adapter made before the global existed uses it now');
    } finally {
      if (had) Object.defineProperty(globalThis, 'localStorage', had);
      else delete globalThis.localStorage;
    }
  });
});

describe('the local adapter: onChange', () => {
  test('it hands over { key, oldValue, newValue } for another tab\'s write, with key null for a clear()', async () => {
    const origin = createFakeOrigin();
    const a = origin.tab('A');
    const b = origin.tab('B');
    const writer = createLocalAdapter({ storage: a.storage, events: a.events });
    const reader = createLocalAdapter({ storage: b.storage, events: b.events });
    const got = [];
    reader.onChange((e) => got.push(e));
    writer.set('k', 'one');
    writer.set('k', 'two');
    writer.remove('k');
    a.storage.clear(); // nothing left: no event
    writer.set('j', 'x');
    a.storage.clear();
    await settle();
    assert.deepEqual(got, [
      { key: 'k', oldValue: null, newValue: 'one' },
      { key: 'k', oldValue: 'one', newValue: 'two' },
      { key: 'k', oldValue: 'two', newValue: null },
      { key: 'j', oldValue: null, newValue: 'x' },
      { key: null, oldValue: null, newValue: null },
    ]);
    assert.equal(Object.getPrototypeOf(got[0]), Object.prototype, 'a plain object');
  });

  test('an event whose storageArea is another Storage, dispatched on the same events, is ignored', () => {
    const origin = createFakeOrigin();
    const mine = origin.tab('A');
    const other = createFakeOrigin().tab('X'); // another Storage
    const events = new EventTarget();
    const local = createLocalAdapter({ storage: mine.storage, events });
    const got = [];
    local.onChange((e) => got.push(e.key));
    const make = (area, key) => Object.assign(new Event('storage'), { key, oldValue: null, newValue: 'v', storageArea: area });
    events.dispatchEvent(make(other.storage, 'foreign'));
    events.dispatchEvent(make(mine.storage, 'mine'));
    events.dispatchEvent(make(null, 'sessionLike'));
    assert.deepEqual(got, ['mine']);
  });

  test('a listener that throws does not stop the next one, and its error is thrown again from a timer', () => {
    const origin = createFakeOrigin({ delivery: 'hold' });
    const a = origin.tab('A');
    const b = origin.tab('B');
    const writer = createLocalAdapter({ storage: a.storage, events: a.events });
    const reader = createLocalAdapter({ storage: b.storage, events: b.events });
    const boom = new Error('listener boom');
    const seen = [];
    reader.onChange(() => {
      throw boom;
    });
    reader.onChange((e) => seen.push(e.key));
    writer.set('k', 'v');
    origin.release(); // the dispatch itself does not throw
    assert.deepEqual(seen, ['k']);
    assert.throws(() => mock.timers.tick(0), (e) => e === boom, 'the error comes out of a timer');
  });

  test('unsubscribe stops the listener, twice is harmless, and other listeners stay', () => {
    const origin = createFakeOrigin({ delivery: 'hold' });
    const a = origin.tab('A');
    const b = origin.tab('B');
    const writer = createLocalAdapter({ storage: a.storage, events: a.events });
    const reader = createLocalAdapter({ storage: b.storage, events: b.events });
    const one = [];
    const two = [];
    const off = reader.onChange((e) => one.push(e.newValue));
    reader.onChange((e) => two.push(e.newValue));
    writer.set('k', '1');
    origin.release();
    off();
    off();
    writer.set('k', '2');
    origin.release();
    assert.deepEqual(one, ['1']);
    assert.deepEqual(two, ['1', '2']);
  });

  test('without an event target (a page-less host) onChange is a TypeError, not a crash at creation', () => {
    const origin = createFakeOrigin();
    const local = createLocalAdapter({ storage: origin.tab('A').storage, events: {} });
    assert.throws(() => local.onChange(() => {}), (e) => e instanceof TypeError && /local\.onChange/.test(e.message));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the IndexedDB adapter: constants and arguments', () => {
  test('the exported constants and the layout table (frozen: classic\'s row, and the preview\'s own)', () => {
    assert.equal(FILES_DB, 'masterProcrastinator');
    assert.equal(FILES_STORE, 'files');
    assert.equal(PREVIEW_DB, 'mpPreview');
    assert.equal(KV_STORE, 'kv');
    assert.equal(OPEN_TIMEOUT_MS, 5000);
    assert.equal(OP_DEADLINE_MS, 10000);
    // Changes on purpose in v1.2.2: v1.2.1 pinned one row (masterProcrastinator only); mpPreview's row is added (brief item 2, section 4.10).
    assert.deepEqual(DB_LAYOUTS, {
      masterProcrastinator: [{ name: 'files', keyPath: 'id' }],
      mpPreview: [{ name: 'kv', keyPath: 'key' }, { name: 'files', keyPath: 'id' }],
    });
    assert.deepEqual(Object.keys(DB_LAYOUTS), ['masterProcrastinator', 'mpPreview']);
    assert.deepEqual(DB_LAYOUTS.mpPreview.map((s) => s.name), ['kv', 'files'], 'the stores are in this order');
    assert.equal(Object.isFrozen(DB_LAYOUTS), true);
    for (const rows of Object.values(DB_LAYOUTS)) {
      assert.equal(Object.isFrozen(rows), true);
      for (const row of rows) assert.equal(Object.isFrozen(row), true);
    }
  });

  test('createIdbAdapter checks names, and the adapter is frozen', () => {
    assert.throws(() => createIdbAdapter({ names: 'masterProcrastinator' }), (e) => e instanceof TypeError && /createIdbAdapter/.test(e.message));
    assert.throws(() => createIdbAdapter({ names: [1] }), TypeError);
    const idb = createIdbAdapter();
    assert.equal(Object.isFrozen(idb), true);
    assert.equal(idb.kind, 'idb');
    assert.equal(idb.readOnly, false);
  });

  test('open with an unknown name, a name outside `names`, or a name of Object.prototype rejects TypeError and never calls factory.open', async () => {
    const ctx = setupIdb();
    for (const name of ['other', 'constructor', '__proto__', 'toString', 'hasOwnProperty', '', null, undefined, 5, {}]) {
      await assert.rejects(ctx.idb.open(name), (e) => e instanceof TypeError && /idb\.open/.test(e.message), String(name));
    }
    const narrow = setupIdb({ names: [] });
    await assert.rejects(narrow.idb.open(FILES_DB), TypeError); // in DB_LAYOUTS but not in `names`
    // Changes on purpose in v1.2.2: 'mpPreview' now has a layout row, so it opens through an adapter whose `names` include it;
    // a name that is in `names` but has no row ('other') still rejects.
    const extra = setupIdb({ names: [FILES_DB, 'other'] });
    await assert.rejects(extra.idb.open('other'), TypeError); // in `names` but not in DB_LAYOUTS
    const wrong = setupIdb(); // `names` is [FILES_DB]: mpPreview is in DB_LAYOUTS but not in `names`
    await assert.rejects(wrong.idb.open(PREVIEW_DB), TypeError);
    assert.deepEqual(wrong.opens, []);
    assert.deepEqual(ctx.opens, []);
    assert.deepEqual(narrow.opens, []);
    assert.deepEqual(extra.opens, []);
  });

  test('timeoutMs and deadlineMs must be positive numbers or Infinity, and nothing reaches the browser when they are not', async () => {
    const ctx = setupIdb();
    for (const bad of [0, -1, NaN, '5', null, {}]) {
      await assert.rejects(ctx.idb.open(FILES_DB, { timeoutMs: bad }), (e) => e instanceof TypeError && /idb\.open/.test(e.message), String(bad));
    }
    assert.deepEqual(ctx.opens, []);
    const db = await openFiles(ctx);
    const before = ctx.fake.log.length;
    for (const bad of [0, -5, NaN, '10', null]) {
      await assert.rejects(db.get('files', 'f_a', { deadlineMs: bad }), TypeError, `get ${String(bad)}`);
      await assert.rejects(db.keys('files', { deadlineMs: bad }), TypeError, `keys ${String(bad)}`);
      await assert.rejects(db.put('files', rec('f_a'), { deadlineMs: bad }), TypeError, `put ${String(bad)}`);
      await assert.rejects(db.delete('files', 'f_a', { deadlineMs: bad }), TypeError, `delete ${String(bad)}`);
    }
    assert.equal(ctx.fake.log.length, before, 'a refused call made a transaction');
  });

  test('store, key, prefix and record checks are TypeErrors that name the function and never the value', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    const before = ctx.fake.log.length;
    const secret = 'secret-user-text';
    const named = (fn) => (e) => e instanceof TypeError && e.message.includes(fn) && !e.message.includes(secret);
    await assert.rejects(db.get('', 'k'), named('idb.get'));
    await assert.rejects(db.get(5, 'k'), named('idb.get'));
    await assert.rejects(db.get('files', ''), named('idb.get'));
    await assert.rejects(db.get('files', 5), named('idb.get'));
    await assert.rejects(db.keys('', {}), named('idb.keys'));
    await assert.rejects(db.keys('files', { prefix: 5 }), named('idb.keys'));
    await assert.rejects(db.delete('files', ''), named('idb.delete'));
    await assert.rejects(db.delete('', 'k'), named('idb.delete'));
    for (const record of [null, undefined, 'string', 5, {}, { id: '' }, { id: 5 }, { id: null }, { id: ['f_a'] }, { name: secret }, [], [secret]]) {
      await assert.rejects(db.put('files', record), named('idb.put'));
    }
    await assert.rejects(db.put('nostore', rec('f_a')), named('idb.put')); // a store that is not in the layout
    await assert.rejects(db.put('', rec('f_a')), named('idb.put'));
    assert.equal(ctx.fake.log.length, before, 'a refused call made a transaction');
  });

  test('a handle is frozen and has name, readOnly and stores', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    assert.equal(Object.isFrozen(db), true);
    assert.equal(db.name, FILES_DB);
    assert.equal(db.readOnly, false);
    assert.deepEqual([...db.stores], ['files']);
    assert.equal(Object.isFrozen(db.stores), true);
    // Changes on purpose in v1.3.1: the handle gains `batch` (brief item 9); v1.2.1 listed get, keys, put, delete and close.
    for (const f of ['get', 'keys', 'put', 'delete', 'batch', 'close']) assert.equal(typeof db[f], 'function', f);
    assert.deepEqual(Object.keys(db), ['name', 'readOnly', 'stores', 'get', 'keys', 'put', 'delete', 'batch', 'close']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the IndexedDB adapter: the open', () => {
  test('the only call is factory.open(name, 1), with the literal 1, and a fresh open creates the store of the layout', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    assert.deepEqual(ctx.opens, [[FILES_DB, 1]]);
    assert.deepEqual([...db.stores], ['files']);
    assert.deepEqual(ctx.fake.names(), [FILES_DB]);
    const again = await openFiles(ctx);
    assert.deepEqual(ctx.opens, [[FILES_DB, 1], [FILES_DB, 1]]);
    assert.deepEqual([...again.stores], ['files']);
    assert.equal(txOf(ctx.fake, 'versionchange').length, 1, 'the second open upgraded');
  });

  test('mpPreview opens at version 1 with kv (keyPath key) and files (keyPath id), through an adapter whose names include it (v1.2.2)', async () => {
    const ctx = setupIdb({ names: [PREVIEW_DB] });
    const t = track(ctx.idb.open(PREVIEW_DB));
    await settle();
    assert.equal(t.state, 'resolved');
    const db = t.value;
    assert.equal(db.name, PREVIEW_DB);
    assert.deepEqual([...db.stores], ['files', 'kv'], 'objectStoreNames is sorted by name, as in a browser');
    assert.deepEqual(ctx.opens, [[PREVIEW_DB, 1]], 'the same one open call with the literal 1');
    assert.deepEqual(ctx.fake.names(), [PREVIEW_DB], 'no masterProcrastinator was created');
    await assert.rejects(ctx.idb.open(FILES_DB), TypeError, 'this adapter\'s names are [mpPreview] only');
    // a record of each store round-trips under its keyPath
    const putKv = track(db.put(KV_STORE, { key: 'hw.sort', value: 'manual' }));
    const putFile = track(db.put(FILES_STORE, rec('f_p')));
    await settle();
    assert.equal(putKv.state, 'resolved');
    assert.equal(putFile.state, 'resolved');
    assert.deepEqual(ctx.fake.records(PREVIEW_DB, 'kv').map(([k]) => k), ['hw.sort']);
    assert.deepEqual(ctx.fake.records(PREVIEW_DB, 'files').map(([k]) => k), ['f_p']);
    // a kv record with no string `key` is refused before any transaction
    const before = ctx.fake.log.length;
    await assert.rejects(db.put(KV_STORE, { id: 'hw.sort', value: 'x' }), TypeError);
    assert.equal(ctx.fake.log.length, before);
  });

  test('a read-only adapter over mpPreview on a fresh profile opens null and creates nothing', async () => {
    const ctx = setupIdb({ names: [PREVIEW_DB], readOnly: true });
    const t = track(ctx.idb.open(PREVIEW_DB));
    await settle();
    assert.equal(t.state, 'resolved');
    assert.equal(t.value, null);
    assert.deepEqual(ctx.fake.names(), []);
  });

  test('an open that never settles rejects with a TimeoutError at OPEN_TIMEOUT_MS, and not before', async () => {
    const ctx = setupIdb();
    ctx.fake.onOpen = () => ({ kind: 'never' });
    const t = track(ctx.idb.open(FILES_DB));
    await settle(OPEN_TIMEOUT_MS - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.ok(t.error instanceof DOMException);
  });

  test('timeoutMs overrides the timeout, and Infinity sets no timer', async () => {
    const ctx = setupIdb();
    ctx.fake.onOpen = () => ({ kind: 'never' });
    const short = track(ctx.idb.open(FILES_DB, { timeoutMs: 100 }));
    await settle(100);
    assert.equal(short.state, 'rejected');
    const forever = track(ctx.idb.open(FILES_DB, { timeoutMs: Infinity }));
    await settle(10 * 60 * 1000);
    assert.equal(forever.state, 'pending');
  });

  test('a success that comes after the timeout closes that connection at once, and the call stays rejected', async () => {
    const ctx = setupIdb();
    ctx.fake.onOpen = () => ({ kind: 'late', afterMs: OPEN_TIMEOUT_MS + 1000 });
    const t = track(ctx.idb.open(FILES_DB));
    await settle(OPEN_TIMEOUT_MS);
    assert.equal(t.state, 'rejected');
    assert.equal(ctx.fake.connections(FILES_DB).length, 0, 'not open yet');
    await settle(1000);
    const conns = ctx.fake.connections(FILES_DB);
    assert.equal(conns.length, 1);
    assert.equal(conns[0].closed, true, 'the late connection was left open');
    assert.equal(t.state, 'rejected');
  });

  test('create: false on a missing database resolves null, creates none, and leaves no transaction that wrote', async () => {
    const ctx = setupIdb();
    const t = track(ctx.idb.open(FILES_DB, { create: false }));
    await settle();
    assert.equal(t.state, 'resolved');
    assert.equal(t.value, null);
    assert.deepEqual(ctx.fake.names(), []);
    assert.deepEqual(ctx.opens, [[FILES_DB, 1]], 'still the literal 1');
  });

  test('create: false on an existing database opens it', async () => {
    const ctx = setupIdb();
    ctx.fake.seed(FILES_DB, 1, LAYOUT, [['files', rec('f_a')]]);
    const db = await openFiles(ctx, { create: false });
    assert.notEqual(db, null);
    assert.deepEqual([...db.stores], ['files']);
  });

  test('a read-only adapter always opens with create: false', async () => {
    const ctx = setupIdb({ readOnly: true });
    const t = track(ctx.idb.open(FILES_DB, { create: true }));
    await settle();
    assert.equal(t.value, null);
    assert.deepEqual(ctx.fake.names(), []);
  });

  test('an open error passes its own error on (VersionError for a database at version 2: v2 never upgrades)', async () => {
    const ctx = setupIdb();
    ctx.fake.seed(FILES_DB, 2, LAYOUT, []);
    const t = track(ctx.idb.open(FILES_DB));
    await settle();
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'VersionError');
    ctx.fake.onOpen = () => ({ kind: 'error', name: 'SecurityError' });
    const s = track(createIdbAdapter({ factory: ctx.factory }).open(FILES_DB));
    await settle();
    assert.equal(s.error.name, 'SecurityError');
  });

  test('a synchronous throw of factory.open rejects with that same error', async () => {
    const boom = new DOMException('blocked', 'SecurityError');
    const idb = createIdbAdapter({ factory: { open() { throw boom; } } });
    await assert.rejects(idb.open(FILES_DB), (e) => e === boom);
  });

  test('no factory (a browser without IndexedDB) rejects with a NotSupportedError DOMException', async () => {
    assert.equal(typeof globalThis.indexedDB, 'undefined', 'this test needs a host with no indexedDB');
    const idb = createIdbAdapter();
    await assert.rejects(idb.open(FILES_DB), (e) => e instanceof DOMException && e.name === 'NotSupportedError');
  });

  test('the factory is looked up at each open (the page\'s indexedDB global)', async () => {
    const fake = createFakeIndexedDB();
    const idb = createIdbAdapter();
    try {
      globalThis.indexedDB = fake.factory();
      const t = track(idb.open(FILES_DB));
      await settle();
      assert.equal(t.state, 'resolved');
    } finally {
      delete globalThis.indexedDB;
    }
  });

  test('an existing database that lacks a store of its layout opens, and the store is not added', async () => {
    const ctx = setupIdb();
    ctx.fake.seed(FILES_DB, 1, [], []);
    const db = await openFiles(ctx);
    assert.deepEqual([...db.stores], []);
    const t = track(db.get('files', 'f_a'));
    await settle();
    assert.equal(t.error.name, 'NotFoundError');
    assert.equal(txOf(ctx.fake, 'versionchange').length, 0);
  });

  test('another tab\'s versionchange closes the handle at once, and later calls reject with InvalidStateError', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    const conn = ctx.fake.connections(FILES_DB)[0];
    assert.equal(conn.closed, false);
    ctx.fake.versionChange(FILES_DB);
    assert.equal(conn.closed, true);
    for (const call of [() => db.get('files', 'f_a'), () => db.keys('files'), () => db.put('files', rec('f_a')), () => db.delete('files', 'f_a')]) {
      const t = track(call());
      await settle();
      assert.equal(t.state, 'rejected');
      assert.equal(t.error.name, 'InvalidStateError');
    }
    db.close(); // closing twice is harmless
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the IndexedDB adapter: put', () => {
  test('a failing request passes its error name (QuotaExceededError) and stores nothing', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const t = track(db.put('files', rec('f_a')));
    await settle();
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'QuotaExceededError');
    ctx.fake.onRequest = null;
    assert.deepEqual(ctx.fake.records(FILES_DB, 'files'), []);
  });

  test('it resolves on the transaction\'s complete, not on the request\'s success (commitLate)', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'commitLate', afterMs: 300 } : undefined);
    const t = track(db.put('files', rec('f_a'), { deadlineMs: 10000 }));
    await settle(); // the request has succeeded (microtask), the transaction has not completed
    ctx.fake.mark('after the success');
    assert.equal(t.state, 'pending', 'resolved on the request\'s success');
    const entry = ctx.fake.log.filter((e) => e.mode === 'readwrite' && e.db === FILES_DB).at(-1);
    assert.equal(entry.outcome, 'pending');
    await settle(299);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.state, 'resolved');
    assert.equal(t.value, undefined);
    assert.equal(entry.outcome, 'complete');
    assert.deepEqual(ctx.fake.records(FILES_DB, 'files').map(([k]) => k), ['f_a']);
  });

  test('a fresh put that never completes: TimeoutError at the deadline, its transaction aborted, the clean-up delete completes, cleanup is true', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(db.put('files', rec('f_a'), { deadlineMs: 1000, fresh: true }));
    await settle(999);
    assert.equal(t.state, 'pending');
    ctx.fake.onRequest = null;
    await settle(1);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.ok(t.error instanceof DOMException);
    assert.ok(t.error.cleanup instanceof Promise);
    const cleanup = track(t.error.cleanup);
    await settle();
    assert.equal(cleanup.state, 'resolved');
    assert.equal(cleanup.value, true);
    const writes = txOf(ctx.fake, 'readwrite').filter((e) => e.db === FILES_DB);
    assert.deepEqual(writes.map((e) => [e.ops, e.outcome]), [[['put'], 'abort'], [['delete'], 'complete']]);
    assert.deepEqual(ctx.fake.log.filter((e) => e.keys && e.ops?.[0] === 'delete').map((e) => e.keys), [['f_a']]);
    assert.deepEqual(ctx.fake.records(FILES_DB, 'files'), []);
  });

  test('the cleanup promise is false when the clean-up delete fails (its request errors, so its transaction aborts)', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : op === 'delete' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const t = track(db.put('files', rec('f_a'), { deadlineMs: 1000, fresh: true }));
    await settle(1000); // the deadline: the put is aborted, the delete is started (its fault is read now) and fails
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    const cleanup = track(t.error.cleanup);
    await settle();
    ctx.fake.onRequest = null;
    assert.equal(cleanup.state, 'resolved', 'the cleanup promise must never reject');
    assert.equal(cleanup.value, false);
    const writes = txOf(ctx.fake, 'readwrite').filter((e) => e.db === FILES_DB);
    assert.deepEqual(writes.map((e) => [e.ops[0], e.outcome]), [['put', 'abort'], ['delete', 'abort']]);
  });

  test('a handle closed by another tab\'s versionchange before the deadline: the clean-up delete cannot start, and cleanup resolves false (it never rejects)', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(db.put('files', rec('f_a'), { deadlineMs: 1000, fresh: true }));
    ctx.fake.onRequest = null;
    await settle(500);
    ctx.fake.versionChange(FILES_DB); // the adapter closes the handle at once
    assert.equal(ctx.fake.connections(FILES_DB)[0].closed, true);
    await settle(500); // the deadline: db.transaction for the clean-up throws InvalidStateError
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.ok(t.error.cleanup instanceof Promise);
    const cleanup = track(t.error.cleanup);
    await settle();
    assert.equal(cleanup.state, 'resolved', 'the cleanup promise must never reject');
    assert.equal(cleanup.value, false);
    assert.equal(txOf(ctx.fake, 'readwrite').filter((e) => e.db === FILES_DB && e.ops?.[0] === 'delete').length, 0, 'no delete transaction exists');
  });

  test('the clean-up delete\'s transaction exists in the same synchronous step as the deadline (before the catch\'s mark)', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const p = db.put('files', rec('f_a'), { deadlineMs: 1000, fresh: true });
    ctx.fake.onRequest = null;
    let err = null;
    const caught = p.catch((e) => {
      ctx.fake.mark('catch ran');
      err = e;
    });
    await flush();
    mock.timers.tick(1000);
    await caught;
    assert.equal(err.name, 'TimeoutError');
    const iDelete = ctx.fake.log.findIndex((e) => e.mode === 'readwrite' && e.ops?.[0] === 'delete');
    const iMark = ctx.fake.log.findIndex((e) => e.note === 'catch ran');
    assert.ok(iDelete >= 0 && iMark >= 0 && iDelete < iMark, `the clean-up delete (${iDelete}) was made after the catch (${iMark})`);
  });

  test('a put that is not fresh never gets a clean-up: TimeoutError, no cleanup property, no second transaction, the old record stays', async () => {
    const ctx = setupIdb();
    ctx.fake.seed(FILES_DB, 1, LAYOUT, [['files', rec('f_a', { name: 'old' })]]);
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(db.put('files', rec('f_a', { name: 'new' }), { deadlineMs: 1000 }));
    ctx.fake.onRequest = null;
    const before = txOf(ctx.fake, 'readwrite').length;
    await settle(1000);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.equal('cleanup' in t.error, false);
    await settle();
    assert.equal(txOf(ctx.fake, 'readwrite').length, before, 'a second readwrite transaction was created');
    assert.equal(ctx.fake.records(FILES_DB, 'files')[0][1].name, 'old');
    const explicit = track(db.put('files', rec('f_a'), { deadlineMs: 1000, fresh: false }));
    assert.equal(explicit.state, 'pending');
  });

  test('a fresh put whose transaction is committing at the deadline: no throw out of the timer, the value lands later and the clean-up delete then removes it', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'committing', afterMs: 2000 } : undefined);
    const t = track(db.put('files', rec('f_a'), { deadlineMs: 1000, fresh: true }));
    await settle(); // the request ran; the transaction is committing
    ctx.fake.onRequest = null;
    await settle(1000); // the deadline: abort() throws InvalidStateError inside the adapter, swallowed
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.deepEqual(ctx.fake.records(FILES_DB, 'files'), [], 'not stored yet');
    await settle(1000); // the commit lands, then the delete runs
    assert.equal(await t.error.cleanup, true);
    assert.deepEqual(ctx.fake.records(FILES_DB, 'files'), [], 'the clean-up delete did not remove what landed late');
    const writes = txOf(ctx.fake, 'readwrite').filter((e) => e.db === FILES_DB);
    assert.deepEqual(writes.map((e) => [e.ops[0], e.outcome]), [['put', 'complete'], ['delete', 'complete']]);
  });

  test('a put that completes after its deadline changes nothing: the call settled once, with the TimeoutError', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'late', afterMs: 3000 } : undefined);
    let calls = 0;
    const p = db.put('files', rec('f_a'), { deadlineMs: 1000 });
    p.then(() => calls++, () => calls++);
    const t = track(p);
    ctx.fake.onRequest = null;
    await settle(1000);
    assert.equal(t.state, 'rejected');
    const settledAs = t.error;
    await settle(5000);
    assert.equal(t.error, settledAs);
    assert.equal(t.state, 'rejected');
    assert.equal(ctx.fake.records(FILES_DB, 'files').some(([k]) => k === 'f_a'), false, 'the aborted late put stored a value');
    assert.equal(calls, 1, 'the call settled more than once');
  });

  test('a put that succeeds clears its timer (nothing fires at the deadline)', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    const t = track(db.put('files', rec('f_a'), { deadlineMs: 1000 }));
    await settle();
    assert.equal(t.state, 'resolved');
    await settle(5000);
    assert.equal(t.state, 'resolved');
    assert.equal(t.value, undefined);
  });

  test('deadlineMs: Infinity sets no timer', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);
    const t = track(db.put('files', rec('f_a'), { deadlineMs: Infinity }));
    ctx.fake.onRequest = null;
    await settle(60 * 60 * 1000);
    assert.equal(t.state, 'pending');
  });
});

describe('the IndexedDB adapter: get, keys, delete', () => {
  test('get and keys at their deadlines abort their read transaction and reject TimeoutError; keys defaults to OP_DEADLINE_MS', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'get' || op === 'getAllKeys' ? { kind: 'never' } : undefined);
    const g = track(db.get('files', 'f_a', { deadlineMs: 500 }));
    const k = track(db.keys('files', { prefix: 'b_' }));
    ctx.fake.onRequest = null;
    await settle(500);
    assert.equal(g.state, 'rejected');
    assert.equal(g.error.name, 'TimeoutError');
    assert.equal(k.state, 'pending');
    await settle(OP_DEADLINE_MS - 500 - 1);
    assert.equal(k.state, 'pending');
    await settle(1);
    assert.equal(k.state, 'rejected');
    assert.equal(k.error.name, 'TimeoutError');
    const reads = txOf(ctx.fake, 'readonly');
    assert.deepEqual(reads.map((e) => [e.ops[0], e.outcome]), [['get', 'abort'], ['getAllKeys', 'abort']]);
  });

  test('keys filters by prefix and returns only string keys in key order; the prefix defaults to the empty string', async () => {
    const ctx = setupIdb();
    ctx.fake.seed(FILES_DB, 1, LAYOUT, ['b_2', 'f_x', 'b_10', 'b_1'].map((id) => ['files', rec(id)]));
    const db = await openFiles(ctx);
    const a = track(db.keys('files', { prefix: 'b_' }));
    const b = track(db.keys('files'));
    await settle();
    assert.deepEqual(a.value, ['b_1', 'b_10', 'b_2']);
    assert.deepEqual(b.value, ['b_1', 'b_10', 'b_2', 'f_x']);
  });

  test('a get that fails passes the request\'s error', async () => {
    const ctx = setupIdb();
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'get' ? { kind: 'error', name: 'UnknownError' } : undefined);
    const t = track(db.get('files', 'f_a'));
    ctx.fake.onRequest = null;
    await settle();
    assert.equal(t.error.name, 'UnknownError');
  });

  test('delete without abortOnDeadline rejects at its deadline and does not abort; with it, it aborts', async () => {
    const ctx = setupIdb();
    ctx.fake.seed(FILES_DB, 1, LAYOUT, [['files', rec('f_a')], ['files', rec('f_b')]]);
    const db = await openFiles(ctx);
    ctx.fake.onRequest = ({ op }) => (op === 'delete' ? { kind: 'never' } : undefined);
    const plain = track(db.delete('files', 'f_a', { deadlineMs: 500 }));
    ctx.fake.onRequest = null;
    await settle(500);
    assert.equal(plain.state, 'rejected');
    assert.equal(plain.error.name, 'TimeoutError');
    const first = txOf(ctx.fake, 'readwrite').find((e) => e.ops[0] === 'delete');
    assert.equal(first.outcome, 'pending', 'a clean-up delete is never aborted');
    ctx.fake.onRequest = ({ op, key }) => (op === 'delete' && key === 'f_b' ? { kind: 'never' } : undefined);
    const aborting = track(db.delete('files', 'f_b', { deadlineMs: 500, abortOnDeadline: true }));
    ctx.fake.onRequest = null;
    await settle(500);
    assert.equal(aborting.state, 'rejected');
    assert.equal(aborting.error.name, 'TimeoutError');
    const second = txOf(ctx.fake, 'readwrite').filter((e) => e.ops[0] === 'delete')[1];
    assert.equal(second.outcome, 'abort');
  });

  test('delete resolves on complete, and the record is gone', async () => {
    const ctx = setupIdb();
    ctx.fake.seed(FILES_DB, 1, LAYOUT, [['files', rec('f_a')]]);
    const db = await openFiles(ctx);
    const t = track(db.delete('files', 'f_a'));
    await settle();
    assert.equal(t.state, 'resolved');
    assert.deepEqual(ctx.fake.records(FILES_DB, 'files'), []);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the IndexedDB adapter: batch on mpPreview (v1.3.1, brief item 9)', () => {
  const PREVIEW_LAYOUT = [{ name: 'kv', keyPath: 'key' }, { name: 'files', keyPath: 'id' }];
  const kvRec = (key, value = 'v') => ({ key, value });

  async function previewCtx(options = {}) {
    const ctx = setupIdb({ names: [PREVIEW_DB], ...options });
    ctx.fake.seed(PREVIEW_DB, 1, PREVIEW_LAYOUT, [['kv', kvRec('hw.a', '1')], ['kv', kvRec('hw.b', '2')], ['files', rec('f_old')]]);
    const t = track(ctx.idb.open(PREVIEW_DB));
    await settle();
    assert.equal(t.state, 'resolved');
    return { ...ctx, db: t.value };
  }

  const keysOf = (ctx, store) => ctx.fake.records(PREVIEW_DB, store).map(([k]) => k);

  test('a clear, puts and deletes over kv and files land as ONE transaction (both stores, complete), in ops order', async () => {
    const ctx = await previewCtx();
    const before = ctx.fake.log.length;
    const t = track(ctx.db.batch(['kv', 'files'], [
      { op: 'clear', store: 'kv' },
      { op: 'clear', store: 'files' },
      { op: 'put', store: 'kv', record: kvRec('hw.x', 'X') },
      { op: 'put', store: 'kv', record: kvRec('hw.y', 'Y') },
      { op: 'put', store: 'files', record: rec('f_new') },
      { op: 'delete', store: 'kv', key: 'hw.y' },
    ]));
    await settle();
    assert.equal(t.state, 'resolved');
    assert.equal(t.value, undefined);
    assert.equal(ctx.fake.log.length, before + 1, 'exactly one transaction');
    const entry = ctx.fake.log.at(-1);
    assert.deepEqual(entry.store, ['kv', 'files']);
    assert.equal(entry.mode, 'readwrite');
    assert.equal(entry.outcome, 'complete');
    assert.deepEqual(entry.ops, ['clear', 'clear', 'put', 'put', 'put', 'delete']);
    assert.deepEqual(keysOf(ctx, 'kv'), ['hw.x']);
    assert.deepEqual(keysOf(ctx, 'files'), ['f_new']);
  });

  test('the transaction exists when batch() returns (its synchronous step), before any promise continuation', async () => {
    const ctx = await previewCtx();
    const before = ctx.fake.log.length;
    const p = ctx.db.batch(['kv'], [{ op: 'put', store: 'kv', record: kvRec('hw.s') }]);
    assert.equal(ctx.fake.log.length, before + 1, 'created in the call, not in a later task');
    assert.equal(ctx.fake.log.at(-1).outcome, 'pending');
    await settle();
    await p;
  });

  test('a request error (a fault on one put) aborts the whole batch: the clear is undone and the other records are unchanged', async () => {
    const ctx = await previewCtx();
    ctx.fake.onRequest = ({ op, key }) => (op === 'put' && key === 'hw.bad' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const t = track(ctx.db.batch(['kv', 'files'], [
      { op: 'clear', store: 'kv' },
      { op: 'put', store: 'kv', record: kvRec('hw.good') },
      { op: 'put', store: 'kv', record: kvRec('hw.bad') },
      { op: 'put', store: 'files', record: rec('f_new') },
    ]));
    ctx.fake.onRequest = null;
    await settle();
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'QuotaExceededError', "the transaction's error, unchanged");
    assert.equal(ctx.fake.log.at(-1).outcome, 'abort');
    assert.deepEqual(keysOf(ctx, 'kv'), ['hw.a', 'hw.b'], 'the clear is undone, the good put never landed');
    assert.deepEqual(keysOf(ctx, 'files'), ['f_old']);
  });

  test('the deadline aborts the transaction and rejects TimeoutError; nothing of the batch lands, and a request that was late is cancelled', async () => {
    const ctx = await previewCtx();
    ctx.fake.onRequest = ({ op, key }) => (op === 'put' && key === 'hw.late' ? { kind: 'late', afterMs: OP_DEADLINE_MS * 3 } : undefined);
    const t = track(ctx.db.batch(['kv'], [
      { op: 'clear', store: 'kv' },
      { op: 'put', store: 'kv', record: kvRec('hw.first') },
      { op: 'put', store: 'kv', record: kvRec('hw.late') },
    ]));
    ctx.fake.onRequest = null;
    await settle(OP_DEADLINE_MS - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.ok(t.error instanceof DOMException);
    await settle(OP_DEADLINE_MS * 4);
    assert.equal(ctx.fake.log.at(-1).outcome, 'abort');
    assert.deepEqual(keysOf(ctx, 'kv'), ['hw.a', 'hw.b']);
    assert.equal(ctx.fake.log.filter((e) => e.mode === 'readwrite').length, 1, 'no clean-up transaction: an aborted batch leaves nothing');
  });

  test('deadlineMs overrides the deadline, and Infinity sets no timer', async () => {
    const ctx = await previewCtx();
    ctx.fake.onRequest = () => ({ kind: 'never' });
    const short = track(ctx.db.batch(['kv'], [{ op: 'put', store: 'kv', record: kvRec('hw.s') }], { deadlineMs: 50 }));
    ctx.fake.onRequest = null;
    await settle(50);
    assert.equal(short.state, 'rejected');
    assert.equal(short.error.name, 'TimeoutError');
    ctx.fake.onRequest = () => ({ kind: 'never' });
    const forever = track(ctx.db.batch(['kv'], [{ op: 'put', store: 'kv', record: kvRec('hw.s') }], { deadlineMs: Infinity }));
    ctx.fake.onRequest = null;
    await settle(10 * OP_DEADLINE_MS);
    assert.equal(forever.state, 'pending');
  });

  test('a request that cannot be made (a DataCloneError on the third op) aborts: the first two ops never land', async () => {
    const ctx = await previewCtx();
    const before = ctx.fake.log.length;
    const t = track(ctx.db.batch(['kv'], [
      { op: 'clear', store: 'kv' },
      { op: 'put', store: 'kv', record: kvRec('hw.good') },
      { op: 'put', store: 'kv', record: { key: 'hw.bad', value() {} } },
    ]));
    await settle();
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'DataCloneError');
    assert.equal(ctx.fake.log.length, before + 1);
    assert.equal(ctx.fake.log.at(-1).outcome, 'abort');
    assert.deepEqual(keysOf(ctx, 'kv'), ['hw.a', 'hw.b']);
  });

  test('every other database refuses a batch with a TypeError before anything else, and the fake logs no transaction', async () => {
    const ctx = setupIdb();
    const real = await openFiles(ctx);
    const before = ctx.fake.log.length;
    const ops = [{ op: 'clear', store: 'files' }];
    // `settle` first: a batch that was wrongly accepted would wait for the mock clock, and must fail the test, not hang it
    const refused = async (promise, check, message) => {
      const t = track(promise);
      await settle();
      assert.equal(t.state, 'rejected', message);
      assert.ok(check(t.error), message);
    };
    await refused(real.batch(['files'], ops), (e) => e instanceof TypeError && /idb\.batch: only the preview database takes a batch/.test(e.message), 'refused with the TypeError');
    await refused(real.batch('nonsense', 'nonsense'), (e) => e instanceof TypeError && /only the preview database/.test(e.message), 'the name check comes first');
    assert.equal(ctx.fake.log.length, before, 'no transaction was made');
    // a read-only handle of masterProcrastinator: still the TypeError, not a ReadOnlyError
    const ro = setupIdb({ readOnly: true });
    ro.fake.seed(FILES_DB, 1, LAYOUT, [['files', rec('f_a')]]);
    const opened = track(ro.idb.open(FILES_DB));
    await settle();
    await refused(opened.value.batch(['files'], ops), (e) => e instanceof TypeError && !(e instanceof ReadOnlyError), 'a TypeError even when read-only');
    assert.deepEqual(ro.fake.records(FILES_DB, 'files').map(([k]) => k), ['f_a']);
    assert.deepEqual(ctx.fake.records(FILES_DB, 'files').length, 0);
  });

  test('a read-only mpPreview handle throws ReadOnlyError and makes no transaction', async () => {
    const ctx = await previewCtx({ readOnly: true });
    const before = ctx.fake.log.length;
    await assert.rejects(ctx.db.batch(['kv'], [{ op: 'clear', store: 'kv' }]), (e) => e instanceof ReadOnlyError && /batch/.test(e.message));
    assert.equal(ctx.fake.log.length, before);
    assert.deepEqual(keysOf(ctx, 'kv'), ['hw.a', 'hw.b']);
  });

  test('an empty ops resolves undefined with no transaction', async () => {
    const ctx = await previewCtx();
    const before = ctx.fake.log.length;
    assert.equal(await ctx.db.batch(['kv'], []), undefined);
    assert.equal(ctx.fake.log.length, before);
  });

  test('each argument check is a TypeError naming idb.batch and the field, never a value, and makes no transaction', async () => {
    const ctx = await previewCtx();
    const before = ctx.fake.log.length;
    const one = [{ op: 'clear', store: 'kv' }];
    const bad = [
      [[], one, {}, /stores/],
      ['kv', one, {}, /stores/],
      [[''], one, {}, /stores/],
      [[5], one, {}, /stores/],
      [['nope'], one, {}, /store/],
      [['nope'], [{ op: 'clear', store: 'nope' }], {}, /layout/], // only the layout check can reject it: the op's store is in `stores`
      [['kv', 'kv'], one, {}, /repeat/],
      [['kv'], 'x', {}, /ops/],
      [['kv'], [null], {}, /op/],
      [['kv'], [{ op: 'drop', store: 'kv' }], {}, /op\.op/],
      [['kv'], [{ op: 'clear' }], {}, /op\.store/],
      [['kv'], [{ op: 'clear', store: 'files' }], {}, /op\.store/],
      [['kv'], [{ op: 'put', store: 'kv' }], {}, /op\.record/],
      [['kv'], [{ op: 'put', store: 'kv', record: null }], {}, /op\.record/],
      [['kv'], [{ op: 'put', store: 'kv', record: { id: 'x', value: 'SECRET' } }], {}, /op\.record\.key/],
      [['kv'], [{ op: 'put', store: 'kv', record: { key: '', value: 'SECRET' } }], {}, /op\.record\.key/],
      [['files'], [{ op: 'put', store: 'files', record: { key: 'x' } }], {}, /op\.record\.id/],
      [['kv'], [{ op: 'delete', store: 'kv' }], {}, /key/],
      [['kv'], [{ op: 'delete', store: 'kv', key: '' }], {}, /key/],
      [['kv'], one, { deadlineMs: 0 }, /deadlineMs/],
      [['kv'], one, { deadlineMs: -5 }, /deadlineMs/],
      [['kv'], one, { deadlineMs: '10' }, /deadlineMs/],
    ];
    for (const [stores, ops, options, re] of bad) {
      await assert.rejects(
        ctx.db.batch(stores, ops, options),
        (e) => e instanceof TypeError && /idb\.batch/.test(e.message) && re.test(e.message) && !/SECRET/.test(e.message),
        JSON.stringify([stores, ops, options]),
      );
    }
    assert.equal(ctx.fake.log.length, before, 'no transaction for any bad argument');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('read-only adapters', () => {
  test('whatever is called, no readwrite transaction reaches the factory and nothing is written to the storage', async () => {
    const ctx = setupIdb({ readOnly: true });
    ctx.fake.seed(FILES_DB, 1, LAYOUT, [['files', rec('f_a')]]);
    const db = await openFiles(ctx);
    assert.equal(db.readOnly, true);
    const before = ctx.fake.log.length;
    const calls = [
      () => db.put('files', rec('f_new')),
      () => db.put('files', rec('f_new'), { fresh: true, deadlineMs: 5 }),
      () => db.put('files', { nothing: 1 }),
      () => db.delete('files', 'f_a'),
      () => db.delete('files', 'f_a', { abortOnDeadline: true }),
    ];
    for (const call of calls) {
      const t = track(call());
      await settle();
      assert.equal(t.state, 'rejected');
      assert.equal(t.error.name, 'ReadOnlyError');
      assert.ok(t.error instanceof ReadOnlyError && t.error instanceof Error);
    }
    assert.equal(ctx.fake.log.length, before, 'a read-only call made a transaction');
    assert.equal(txOf(ctx.fake, 'readwrite').length, 0);
    const read = track(db.get('files', 'f_a'));
    const list = track(db.keys('files'));
    await settle();
    assert.equal(read.value.id, 'f_a');
    assert.deepEqual(list.value, ['f_a']);
    assert.deepEqual(ctx.fake.records(FILES_DB, 'files').map(([k]) => k), ['f_a']);
  });

  test('the ReadOnlyError message is "read-only storage: <operation> <key or store>" and holds no value', async () => {
    const e = new ReadOnlyError('set', 'hw.tasks');
    assert.equal(e.name, 'ReadOnlyError');
    assert.equal(e.message, 'read-only storage: set hw.tasks');
    const ctx = setupIdb({ readOnly: true });
    ctx.fake.seed(FILES_DB, 1, LAYOUT, []);
    const db = await openFiles(ctx);
    const t = track(db.put('files', rec('f_a', { name: 'secret-name' })));
    await settle();
    assert.equal(t.error.message, 'read-only storage: put files');
    const origin = createFakeOrigin();
    const local = createLocalAdapter({ storage: origin.tab('A').storage, readOnly: true });
    assert.throws(() => local.set('hw.tasks', 'secret-value'), (err) => err instanceof ReadOnlyError && err.message === 'read-only storage: set hw.tasks');
    assert.throws(() => local.remove('hw.tasks'), (err) => err instanceof ReadOnlyError && err.message === 'read-only storage: remove hw.tasks');
  });

  test('the read-only local adapter reads, lists and listens, and never calls setItem or removeItem', () => {
    const origin = createFakeOrigin({ initial: { b: '2', a: '1' } });
    const tab = origin.tab('A');
    const local = createLocalAdapter({ storage: tab.storage, events: tab.events, readOnly: true });
    assert.equal(local.get('a'), '1');
    assert.deepEqual(local.keys(), ['a', 'b']);
    const off = local.onChange(() => {});
    off();
    for (const call of [() => local.set('a', 'x'), () => local.set('new', 'x'), () => local.remove('a'), () => local.remove('absent')]) {
      assert.throws(call, ReadOnlyError);
    }
    assert.equal(origin.log.length, 0);
    assert.equal(origin.map.get('a'), '1');
    // a bad argument is still a TypeError, not a ReadOnlyError
    assert.throws(() => local.set('a', 5), TypeError);
  });
});

describe('createAdapters', () => {
  function withLocalStorage(storage, fn) {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    try {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
      return fn();
    } finally {
      if (had) Object.defineProperty(globalThis, 'localStorage', had);
      else delete globalThis.localStorage;
    }
  }

  test('real and preview give the right readOnly flags over the same browser objects; any other mode throws', () => {
    const origin = createFakeOrigin();
    const tab = origin.tab('A');
    withLocalStorage(tab.storage, () => {
      const real = createAdapters({ mode: 'real' });
      const preview = createAdapters({ mode: 'preview' });
      assert.equal(real.mode, 'real');
      assert.equal(preview.mode, 'preview');
      assert.equal(real.local.readOnly, false);
      assert.equal(real.idb.readOnly, false);
      assert.equal(preview.local.readOnly, true);
      assert.equal(preview.idb.readOnly, true);
      assert.equal(Object.isFrozen(real) && Object.isFrozen(preview), true);
      assert.equal(real.locks, preview.locks);
      assert.ok(real.locks.kind === 'web' || real.locks.kind === 'local');
      real.local.set('k', 'v');
      assert.equal(origin.map.get('k'), 'v');
      assert.equal(preview.local.get('k'), 'v');
      assert.throws(() => preview.local.set('k', 'w'), ReadOnlyError);
    });
    for (const mode of [undefined, 'REAL', 'preview ', '', null, 'readonly', 5]) {
      assert.throws(() => createAdapters({ mode }), (e) => e instanceof TypeError && /createAdapters/.test(e.message), String(mode));
    }
    assert.throws(() => createAdapters(), TypeError);
  });

  // Changes on purpose in v1.2.2: v1.2.1 returned { mode, local, idb, locks }; `preview` is added (null in real mode, the writable adapter over
  // mpPreview in preview mode), brief item 2.
  test('the result is { mode, local, idb, preview, locks }, frozen; preview is null in real mode and a writable mpPreview adapter in preview mode', async () => {
    const fake = createFakeIndexedDB();
    const had = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    try {
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: fake.factory() });
      const real = createAdapters({ mode: 'real' });
      const preview = createAdapters({ mode: 'preview' });
      assert.deepEqual(Object.keys(real), ['mode', 'local', 'idb', 'preview', 'locks']);
      assert.deepEqual(Object.keys(preview), ['mode', 'local', 'idb', 'preview', 'locks']);
      assert.equal(real.preview, null);
      assert.equal(preview.preview.kind, 'idb');
      assert.equal(preview.preview.readOnly, false);
      assert.equal(preview.local.readOnly, true);
      assert.equal(preview.idb.readOnly, true);
      // no adapter of either mode opens a database it may not: the preview's `idb` and `preview` are each confined to their own name
      await assert.rejects(preview.preview.open(FILES_DB), (e) => e instanceof TypeError && /idb\.open/.test(e.message));
      await assert.rejects(preview.idb.open(PREVIEW_DB), TypeError);
      await assert.rejects(real.idb.open(PREVIEW_DB), TypeError);
      assert.deepEqual(fake.names(), [], 'a refused open created nothing');
      // the writable preview adapter opens mpPreview (the page's `indexedDB` is read at call time) and creates it with both stores
      const t = track(preview.preview.open(PREVIEW_DB));
      await settle();
      assert.deepEqual([...t.value.stores], ['files', 'kv']);
      assert.deepEqual(fake.names(), [PREVIEW_DB]);
      t.value.close();
    } finally {
      if (had) Object.defineProperty(globalThis, 'indexedDB', had);
      else delete globalThis.indexedDB;
    }
  });
});

describe('withTasksLock, isHeld and assertHeld (v1.2.2, brief item 3)', () => {
  const deferred = () => {
    const d = {};
    d.promise = new Promise((resolve, reject) => {
      d.resolve = resolve;
      d.reject = reject;
    });
    return d;
  };

  test('the callback gets a live frozen token; it is dead once the callback settled; the promise settles with the return value', async () => {
    let token = null;
    const result = await withTasksLock((held) => {
      token = held;
      assert.equal(isHeld(held), true);
      assert.equal(Object.isFrozen(held), true);
      assert.deepEqual({ ...held }, { mode: 'real' });
      assert.doesNotThrow(() => assertHeld(held, 'x'));
      return 'value';
    });
    assert.equal(result, 'value');
    assert.equal(isHeld(token), false);
    assert.throws(() => assertHeld(token, 'refs.do'), (e) => e instanceof TypeError && e.message === 'refs.do: the mp.tasks lock is not held');
  });

  test('a throwing callback rejects the promise with its error and kills the token; the lock is released', async () => {
    let token = null;
    const boom = new Error('boom');
    await assert.rejects(withTasksLock((held) => {
      token = held;
      throw boom;
    }), (e) => e === boom);
    assert.equal(isHeld(token), false);
    assert.equal(await withTasksLock(() => 'after'), 'after', 'the next request ran');
  });

  test('an async callback keeps the token live until its promise settles, and a rejection kills it too', async () => {
    const gate = deferred();
    let token = null;
    const run = withTasksLock(async (held) => {
      token = held;
      await gate.promise;
      assert.equal(isHeld(held), true, 'still live after an await');
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(isHeld(token), true);
    gate.resolve();
    await run;
    assert.equal(isHeld(token), false);
    let token2 = null;
    await assert.rejects(withTasksLock(async (held) => {
      token2 = held;
      throw new RangeError('late');
    }), RangeError);
    assert.equal(isHeld(token2), false);
  });

  test('assertHeld and isHeld refuse a dead token, {}, null, a frozen look-alike and a copy of a live token', async () => {
    await withTasksLock((held) => {
      const lookAlike = Object.freeze({ mode: 'real' });
      const copy = Object.freeze({ ...held });
      for (const bad of [{}, null, undefined, 'real', 5, lookAlike, copy, Object.create(held)]) {
        assert.equal(isHeld(bad), false, String(typeof bad));
        assert.throws(() => assertHeld(bad, 'refs.x'), (e) => e instanceof TypeError && e.message.startsWith('refs.x:'));
      }
    });
  });

  test('two calls run one after the other, in call order', async () => {
    const log = [];
    const gate = deferred();
    const a = withTasksLock(async () => {
      log.push('a start');
      await gate.promise;
      log.push('a end');
    });
    const b = withTasksLock(() => {
      log.push('b');
    });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(log, ['a start']);
    gate.resolve();
    await Promise.all([a, b]);
    assert.deepEqual(log, ['a start', 'a end', 'b']);
  });

  test('real mode requests the mp.tasks lock; a helper given as `locks` is the one used; a signal is passed through', async () => {
    const calls = [];
    const helper = {
      request(name, options, cb) {
        calls.push([name, options]);
        return cb({ name });
      },
    };
    const controller = new AbortController();
    assert.equal(await withTasksLock(() => 7, { locks: helper }), 7);
    assert.equal(await withTasksLock(() => 8, { locks: helper, signal: controller.signal }), 8);
    assert.deepEqual(calls[0], [LOCK_TASKS, {}]);
    assert.equal(calls[1][0], LOCK_TASKS);
    assert.equal(calls[1][1].signal, controller.signal);
  });

  test('argument mistakes reject TypeError: fn, mode, options, and a `locks` option in preview mode', async () => {
    for (const fn of [undefined, null, 'f', 5, {}]) await assert.rejects(withTasksLock(fn), (e) => e instanceof TypeError && /withTasksLock/.test(e.message));
    for (const mode of ['x', 'REAL', '', null, 5]) await assert.rejects(withTasksLock(() => 1, { mode }), TypeError, String(mode));
    await assert.rejects(withTasksLock(() => 1, null), TypeError);
    await assert.rejects(withTasksLock(() => 1, { mode: 'preview', locks: createLocks(null) }), (e) => e instanceof TypeError && /withTasksLock/.test(e.message));
    assert.equal(await withTasksLock(() => 1, { mode: 'preview', locks: undefined }), 1, 'an undefined locks option is not given');
  });

  test('preview mode: a token of mode preview, no call of navigator.locks.request, calls queue one after the other', async () => {
    const spy = mock.method(navigator.locks, 'request');
    try {
      const log = [];
      const gate = deferred();
      let token = null;
      const a = withTasksLock(async (held) => {
        token = held;
        log.push('a start');
        await gate.promise;
        log.push('a end');
      }, { mode: 'preview' });
      const b = withTasksLock(() => {
        log.push('b');
      }, { mode: 'preview' });
      await new Promise((r) => setImmediate(r));
      assert.deepEqual(log, ['a start']);
      assert.deepEqual({ ...token }, { mode: 'preview' });
      assert.equal(isHeld(token), true);
      gate.resolve();
      await Promise.all([a, b]);
      assert.deepEqual(log, ['a start', 'a end', 'b']);
      assert.equal(isHeld(token), false);
      assert.equal(spy.mock.callCount(), 0, 'preview mode never touched the browser lock');
    } finally {
      spy.mock.restore();
    }
  });

  test('a preview call holding its page-local queue does not make a real-mode call wait, and the reverse', async () => {
    const gate = deferred();
    const log = [];
    const preview = withTasksLock(async () => {
      log.push('preview start');
      await gate.promise;
      log.push('preview end');
    }, { mode: 'preview' });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(log, ['preview start']);
    const real = await withTasksLock(() => 'real ran', { mode: 'real' });
    assert.equal(real, 'real ran', 'the real-mode call ran while the preview call was still running');
    assert.deepEqual(log, ['preview start']);
    const gate2 = deferred();
    const realHeld = withTasksLock(async () => {
      log.push('real start');
      await gate2.promise;
    });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(log, ['preview start', 'real start']);
    gate.resolve(); // the preview call ends while the real one is still held: the two never shared a queue
    await preview;
    assert.equal(await withTasksLock(() => 'second preview ran', { mode: 'preview' }), 'second preview ran');
    gate2.resolve();
    await realHeld;
    assert.deepEqual(log, ['preview start', 'real start', 'preview end']);
  });
});

// v1.3.8 (brief item 1): the preview copy adapter, real mode's view of mpPreview (§4.10 "After the switch-over").
describe('createPreviewCopyAdapter (v1.3.8, item 1)', () => {
  const seedPreview = (fake) => fake.seed(PREVIEW_DB, 1, DB_LAYOUTS[PREVIEW_DB], [['kv', { key: 'hw.tasks', value: '[]' }]]);
  /** An adapter over a fake with (databases: true) or without the browsers' `databases()`; `calls` records every factory call. */
  function setup({ databases = true } = {}) {
    const fake = createFakeIndexedDB({ databases });
    const raw = fake.factory();
    const calls = [];
    const factory = {
      open: (name, version) => { calls.push(['open', name, version]); return raw.open(name, version); },
      deleteDatabase: (name) => { calls.push(['deleteDatabase', name]); return raw.deleteDatabase(name); },
    };
    if (databases) factory.databases = () => { calls.push(['databases']); return raw.databases(); };
    return { fake, raw, factory, calls, adapter: createPreviewCopyAdapter({ factory }) };
  }
  const settled = async (promise) => {
    const t = track(promise);
    await settle();
    return t;
  };

  test('it is a frozen { exists, open, remove }; a bad factory is a TypeError; createAdapters stays as it was', () => {
    const { adapter } = setup();
    assert.deepEqual(Object.keys(adapter), ['exists', 'open', 'remove']);
    assert.equal(Object.isFrozen(adapter), true);
    for (const bad of [null, 5, 'indexedDB']) assert.throws(() => createPreviewCopyAdapter({ factory: bad }), (e) => e instanceof TypeError && /createPreviewCopyAdapter/.test(e.message));
    assert.doesNotThrow(() => createPreviewCopyAdapter());
    assert.deepEqual(Object.keys(createAdapters({ mode: 'real' })), ['mode', 'local', 'idb', 'preview', 'locks']);
  });

  test('exists with databases(): false with no database, true once mpPreview exists; it lists, opens nothing and creates nothing', async () => {
    const { fake, adapter, calls } = setup();
    const none = await settled(adapter.exists());
    assert.deepEqual([none.state, none.value], ['resolved', false]);
    assert.deepEqual(fake.names(), []);
    seedPreview(fake);
    const some = await settled(adapter.exists());
    assert.deepEqual([some.state, some.value], ['resolved', true]);
    assert.deepEqual(calls, [['databases'], ['databases']], 'no open and no delete');
    assert.equal(fake.log.length, 0, 'no transaction at all');
    fake.seed(FILES_DB, 1, DB_LAYOUTS[FILES_DB], []);
    const other = await settled(setup().adapter.exists());
    assert.equal(other.value, false, 'only the name mpPreview counts');
  });

  test('exists without databases() (an older browser): the aborted-upgrade open says false and creates nothing; true when it exists, and the handle is closed', async () => {
    const { fake, adapter, calls } = setup({ databases: false });
    const none = await settled(adapter.exists());
    assert.deepEqual([none.state, none.value], ['resolved', false]);
    assert.deepEqual(fake.names(), [], 'the abort left no database (the fake lists none)');
    const again = await settled(adapter.exists());
    assert.equal(again.value, false, 'a second check sees the same: nothing was created');
    seedPreview(fake);
    const some = await settled(adapter.exists());
    assert.deepEqual([some.state, some.value], ['resolved', true]);
    assert.deepEqual(calls.map((c) => c[0]), ['open', 'open', 'open']);
    assert.ok(calls.every((c) => c[1] === PREVIEW_DB && c[2] === 1), 'always the literal 1');
    assert.deepEqual(fake.connections(PREVIEW_DB).map((c) => c.closed), [true, true, true], 'every connection it opened (the two aborted ones too) is closed');
    assert.deepEqual(fake.names(), [PREVIEW_DB]);
    assert.equal(fake.records(PREVIEW_DB, 'kv').length, 1, 'the records are untouched');
  });

  test('exists: a timeout rejects TimeoutError (both ways), a browser error is that error, and a bad timeoutMs is a TypeError', async () => {
    for (const databases of [true, false]) {
      const { fake, adapter } = setup({ databases });
      if (databases) fake.onDatabases = () => ({ kind: 'never' });
      else fake.onOpen = () => ({ kind: 'never' });
      const t = track(adapter.exists({ timeoutMs: 800 }));
      await settle(799);
      assert.equal(t.state, 'pending', `${databases}: not yet`);
      await settle(1);
      assert.equal(t.state, 'rejected');
      assert.equal(t.error.name, 'TimeoutError');
      const { fake: fake2, adapter: adapter2 } = setup({ databases });
      if (databases) fake2.onDatabases = () => ({ kind: 'error', name: 'SecurityError' });
      else fake2.onOpen = () => ({ kind: 'error', name: 'SecurityError' });
      const e = await settled(adapter2.exists());
      assert.equal(e.state, 'rejected');
      assert.equal(e.error.name, 'SecurityError');
    }
    for (const timeoutMs of [0, -1, '5', NaN]) await assert.rejects(setup().adapter.exists({ timeoutMs }), TypeError, String(timeoutMs));
  });

  test('exists with no indexedDB at all rejects NotSupportedError, and the factory is looked up at each call', async () => {
    const had = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    try {
      delete globalThis.indexedDB;
      const adapter = createPreviewCopyAdapter();
      await assert.rejects(adapter.exists(), (e) => e.name === 'NotSupportedError');
      const fake = createFakeIndexedDB({ databases: true });
      seedPreview(fake);
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: fake.factory() });
      const t = await settled(adapter.exists());
      assert.equal(t.value, true, 'the page\'s indexedDB, read at call time');
    } finally {
      if (had) Object.defineProperty(globalThis, 'indexedDB', had);
      else delete globalThis.indexedDB;
    }
  });

  test('open: null when there is no database (and none is created), else a writable mpPreview handle with batch', async () => {
    const { fake, adapter } = setup();
    const none = await settled(adapter.open());
    assert.deepEqual([none.state, none.value], ['resolved', null]);
    assert.deepEqual(fake.names(), []);
    seedPreview(fake);
    const some = await settled(adapter.open());
    assert.equal(some.state, 'resolved');
    assert.equal(some.value.name, PREVIEW_DB);
    assert.equal(some.value.readOnly, false);
    assert.equal(typeof some.value.batch, 'function');
    const put = await settled(some.value.batch(['kv'], [{ op: 'put', store: 'kv', record: { key: 'preview.deleteAfter', value: '1' } }]));
    assert.equal(put.state, 'resolved');
    some.value.close();
    const timeout = setup();
    timeout.fake.onOpen = () => ({ kind: 'never' });
    const t = track(timeout.adapter.open({ timeoutMs: 100 }));
    await settle(100);
    assert.equal(t.error.name, 'TimeoutError');
  });

  test('remove: the one deleteDatabase, only of mpPreview; it resolves, the database is gone, and deleting a missing one succeeds', async () => {
    const { fake, adapter, calls } = setup();
    seedPreview(fake);
    const done = await settled(adapter.remove());
    assert.equal(done.state, 'resolved');
    assert.deepEqual(fake.names(), []);
    assert.deepEqual(calls, [['deleteDatabase', PREVIEW_DB]]);
    const again = await settled(adapter.remove());
    assert.equal(again.state, 'resolved', 'a second delete of a missing database succeeds');
    fake.seed(FILES_DB, 1, DB_LAYOUTS[FILES_DB], [['files', rec('f_keep')]]);
    seedPreview(fake);
    await settled(adapter.remove());
    assert.deepEqual(fake.names(), [FILES_DB], 'masterProcrastinator is never deleted');
    await assert.rejects(adapter.remove({ timeoutMs: 0 }), TypeError);
  });

  test('remove: an open handle of this adapter closes on versionchange, so the delete is not blocked', async () => {
    const { fake, adapter } = setup();
    seedPreview(fake);
    const handle = (await settled(adapter.open())).value;
    const done = await settled(adapter.remove());
    assert.equal(done.state, 'resolved');
    assert.deepEqual(fake.connections(PREVIEW_DB).map((c) => c.closed), [true]);
    assert.equal(handle.name, PREVIEW_DB);
  });

  test('remove: a blocked delete keeps waiting (no outcome) until the other connection closes, then resolves', async () => {
    const { fake, raw, adapter } = setup();
    seedPreview(fake);
    const req = raw.open(PREVIEW_DB, 1);
    await settle();
    const other = req.result; // a connection that ignores versionchange, as a page that is not closing
    const t = track(adapter.remove());
    await settle(5000);
    assert.equal(t.state, 'pending', 'blocked is not an outcome');
    assert.deepEqual(fake.names(), [PREVIEW_DB]);
    other.close();
    await settle();
    assert.equal(t.state, 'resolved');
    assert.deepEqual(fake.names(), []);
  });

  test('remove: a connection that never closes leaves the request pending, and the deadline rejects TimeoutError (10 s by default)', async () => {
    const { fake, raw, adapter } = setup();
    seedPreview(fake);
    raw.open(PREVIEW_DB, 1);
    await settle();
    const t = track(adapter.remove());
    await settle(OP_DEADLINE_MS - 1);
    assert.equal(t.state, 'pending');
    await settle(1);
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'TimeoutError');
    assert.deepEqual(fake.names(), [PREVIEW_DB], 'the database is still there');
    const custom = setup();
    seedPreview(custom.fake);
    custom.raw.open(PREVIEW_DB, 1);
    await settle();
    const c = track(custom.adapter.remove({ timeoutMs: 250 }));
    await settle(250);
    assert.equal(c.error.name, 'TimeoutError');
  });

  test('remove: a browser error of the request is that error', async () => {
    const { fake, adapter } = setup();
    seedPreview(fake);
    fake.onDelete = () => ({ kind: 'error', name: 'SecurityError' });
    const t = await settled(adapter.remove());
    assert.equal(t.state, 'rejected');
    assert.equal(t.error.name, 'SecurityError');
    assert.deepEqual(fake.names(), [PREVIEW_DB]);
  });
});
