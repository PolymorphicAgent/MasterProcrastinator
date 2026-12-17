// tests/unit/fake-indexeddb.test.js (v1.2.1, item 8): the fake IndexedDB subset keeps the rules that the adapter's
// deadlines and clean-up delete depend on: the upgrade and the aborted first upgrade, VersionError, the order rule
// between transactions, every fault kind, the two steps (success in a microtask, complete in a later macrotask),
// names(), versionChange(), structured clones, the log and mark. Timers are driven by node:test's mock.timers.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';

const DB = 'masterProcrastinator';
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

function openRequest(factory, name, version, onupgrade) {
  const req = factory.open(name, version);
  const settled = new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  req.onupgradeneeded = (e) => onupgrade?.(req, e);
  return { req, settled };
}

async function openFiles(fake, tab = fake.factory()) {
  const { settled } = openRequest(tab, DB, 1, (req) => req.result.createObjectStore('files', { keyPath: 'id' }));
  const db = await settled;
  return db;
}

// A transaction's end as a promise: 'complete', or the abort error (null for an explicit abort).
function ended(tx) {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve({ outcome: 'complete' });
    tx.onabort = () => resolve({ outcome: 'abort', error: tx.error });
  });
}

function asPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

describe('opening, upgrades and versions', () => {
  test('a missing database is created with an upgrade (oldVersion 0, a versionchange transaction); a second open has none', async () => {
    const fake = createFakeIndexedDB();
    const events = [];
    const { settled } = openRequest(fake.factory(), DB, 1, (req, e) => {
      events.push(['upgrade', e.oldVersion, e.newVersion, req.transaction.mode]);
      const store = req.result.createObjectStore('files', { keyPath: 'id' });
      assert.equal(store.keyPath, 'id');
      assert.deepEqual([...req.result.objectStoreNames], ['files']);
      assert.equal(req.result.objectStoreNames.contains('files'), true);
      assert.equal(req.result.objectStoreNames.length, 1);
      assert.equal(req.result.objectStoreNames[0], 'files');
    });
    assert.deepEqual(fake.names(), [], 'nothing exists before the upgrade has finished');
    const db = await (async () => {
      await settle();
      return settled;
    })();
    assert.deepEqual(events, [['upgrade', 0, 1, 'versionchange']]);
    assert.equal(db.name, DB);
    assert.equal(db.version, 1);
    assert.deepEqual(fake.names(), [DB]);

    const second = openRequest(fake.factory(), DB, 1, () => events.push('second upgrade'));
    await settle();
    const db2 = await second.settled;
    assert.deepEqual(events, [['upgrade', 0, 1, 'versionchange']], 'no second upgrade');
    assert.equal(db2.objectStoreNames.contains('files'), true);
  });

  test('an upgrade aborted by request.transaction.abort() fails the open with AbortError and leaves no database', async () => {
    const fake = createFakeIndexedDB();
    const seen = [];
    const { req, settled } = openRequest(fake.factory(), DB, 1, (r) => {
      r.result.createObjectStore('files', { keyPath: 'id' });
      r.transaction.onabort = () => seen.push('onabort');
      r.transaction.abort();
    });
    const outcome = settled.then(
      () => 'success',
      (error) => error,
    );
    await settle();
    const error = await outcome;
    assert.equal(error.name, 'AbortError');
    assert.equal(req.error.name, 'AbortError');
    assert.deepEqual(seen, ['onabort']);
    assert.deepEqual(fake.names(), []);
    assert.throws(() => fake.records(DB, 'files'), /no such database/);
    const entry = fake.log.find((l) => l.mode === 'versionchange');
    assert.equal(entry.outcome, 'abort');
    assert.equal(fake.connections(DB)[0].closed, true);

    // a later normal open creates the database from scratch
    const again = openRequest(fake.factory(), DB, 1, (r) => r.result.createObjectStore('files', { keyPath: 'id' }));
    await settle();
    await again.settled;
    assert.deepEqual(fake.names(), [DB]);
  });

  test('an existing database at a higher version fails with VersionError; the version must be an integer of 1 or more', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(DB, 2, LAYOUT, []);
    const { settled } = openRequest(fake.factory(), DB, 1);
    const result = settled.catch((e) => e);
    await settle();
    assert.equal((await result).name, 'VersionError');
    for (const bad of [0, -1, 1.5, '1', undefined, NaN]) {
      assert.throws(() => fake.factory().open(DB, bad), TypeError, String(bad));
    }
  });

  test('createObjectStore outside an upgrade is InvalidStateError; a store that exists is ConstraintError', async () => {
    const fake = createFakeIndexedDB();
    const db = await (async () => {
      const p = openFiles(fake);
      await settle();
      return p;
    })();
    assert.throws(() => db.createObjectStore('x'), { name: 'InvalidStateError' });
    const { settled } = openRequest(fake.factory(), 'other', 1, (r) => {
      r.result.createObjectStore('s', { keyPath: 'id' });
      assert.throws(() => r.result.createObjectStore('s', { keyPath: 'id' }), { name: 'ConstraintError' });
      assert.throws(() => r.result.transaction('s'), { name: 'InvalidStateError' }, 'a connection in its upgrade has no other transaction');
    });
    await settle();
    await settled;
  });

  test('an upgrade to a higher version fires versionchange on the open connections, then blocked while one stays open', async () => {
    const fake = createFakeIndexedDB();
    const first = openFiles(fake);
    await settle();
    const db = await first;
    const seen = [];
    db.onversionchange = (e) => seen.push(['versionchange', e.oldVersion, e.newVersion]);
    const up = openRequest(fake.factory(), DB, 2, (req, e) => seen.push(['upgrade', e.oldVersion, e.newVersion, req.result.version]));
    up.req.onblocked = () => seen.push('blocked');
    await settle();
    assert.deepEqual(seen, [['versionchange', 1, 2], 'blocked']);
    assert.equal(up.req.readyState, 'pending');
    db.close();
    await settle();
    const db2 = await up.settled;
    assert.deepEqual(seen.at(-1), ['upgrade', 1, 2, 2]);
    assert.equal(db2.version, 2);
    assert.equal(fake.names()[0], DB);
  });

  test('a request\'s result and error are not readable before it finishes', () => {
    const fake = createFakeIndexedDB();
    const req = fake.factory().open(DB, 1);
    assert.equal(req.readyState, 'pending');
    assert.throws(() => req.result, { name: 'InvalidStateError' });
    assert.throws(() => req.error, { name: 'InvalidStateError' });
  });
});

describe('open faults', () => {
  test('onOpen error: the open fails with that name and creates nothing', async () => {
    const fake = createFakeIndexedDB();
    fake.onOpen = (name) => (name === DB ? { kind: 'error', name: 'SecurityError' } : undefined);
    const { settled } = openRequest(fake.factory(), DB, 1);
    const result = settled.catch((e) => e);
    await settle();
    assert.equal((await result).name, 'SecurityError');
    assert.deepEqual(fake.names(), []);
  });

  test('onOpen never: the open never settles, and does not block another open of the same name', async () => {
    const fake = createFakeIndexedDB();
    let first = true;
    fake.onOpen = () => {
      if (first) {
        first = false;
        return { kind: 'never' };
      }
      return undefined;
    };
    const stuck = openRequest(fake.factory(), DB, 1);
    let stuckDone = false;
    stuck.settled.then(() => (stuckDone = true), () => (stuckDone = true));
    const second = openRequest(fake.factory(), DB, 1, (r) => r.result.createObjectStore('files', { keyPath: 'id' }));
    await settle(100000);
    await second.settled;
    assert.equal(stuckDone, false);
    assert.equal(stuck.req.readyState, 'pending');
  });

  test('onOpen late: the open completes after afterMs, not before; the connection is listed and can be closed', async () => {
    const fake = createFakeIndexedDB();
    fake.onOpen = () => ({ kind: 'late', afterMs: 5000 });
    const { req, settled } = openRequest(fake.factory(), DB, 1, (r) => r.result.createObjectStore('files', { keyPath: 'id' }));
    await settle(4999);
    assert.equal(req.readyState, 'pending');
    assert.deepEqual(fake.connections(DB), []);
    await settle(1);
    const db = await settled;
    const [info] = fake.connections(DB);
    assert.equal(info.closed, false);
    db.close();
    assert.equal(info.closed, true);
  });

  test('fault rules are checked: an unknown kind is a TypeError at the call', () => {
    const fake = createFakeIndexedDB();
    fake.onOpen = () => ({ kind: 'committing', afterMs: 1 }); // not for an open
    assert.throws(() => fake.factory().open(DB, 1), TypeError);
    fake.onOpen = () => ({ kind: 'melt' });
    assert.throws(() => fake.factory().open(DB, 1), TypeError);
  });
});

describe('records, clones and key rules', () => {
  test('put, get, delete and getAllKeys; getAllKeys is in key order; records() lists sorted [key, value]', async () => {
    const fake = createFakeIndexedDB();
    const p = openFiles(fake);
    await settle();
    const db = await p;
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    const done = ended(tx);
    const results = [];
    for (const id of ['f_b', 'f_a', 'b_1', 'f_c']) store.put({ id, n: id });
    store.delete('f_c');
    asPromise(store.getAllKeys()).then((r) => results.push(r));
    asPromise(store.get('f_a')).then((r) => results.push(r));
    asPromise(store.get('f_c')).then((r) => results.push(r));
    await settle();
    assert.equal((await done).outcome, 'complete');
    assert.deepEqual(results, [['b_1', 'f_a', 'f_b'], { id: 'f_a', n: 'f_a' }, undefined], 'a transaction sees its own writes');
    assert.deepEqual(
      fake.records(DB, 'files').map(([k]) => k),
      ['b_1', 'f_a', 'f_b'],
    );
    assert.deepEqual(fake.records(DB, 'files')[1], ['f_a', { id: 'f_a', n: 'f_a' }]);
  });

  test('values are structured clones on the way in and on the way out (a Blob is kept)', async () => {
    const fake = createFakeIndexedDB();
    const p = openFiles(fake);
    await settle();
    const db = await p;
    const blob = new Blob(['hello'], { type: 'text/plain' });
    const value = { id: 'f_x', blob, nested: { a: [1, 2] } };
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(value);
    value.nested.a.push(3); // after the put: not stored
    await settle();
    const got = await (async () => {
      const t2 = db.transaction('files');
      const r = asPromise(t2.objectStore('files').get('f_x'));
      await settle();
      return r;
    })();
    assert.deepEqual(got.nested, { a: [1, 2] });
    assert.ok(got.blob instanceof Blob);
    assert.equal(await got.blob.text(), 'hello');
    got.nested.a.push(9);
    const stored = fake.records(DB, 'files')[0][1];
    assert.deepEqual(stored.nested, { a: [1, 2] }, 'a result is a copy');
    stored.nested.a.push(7);
    assert.deepEqual(fake.records(DB, 'files')[0][1].nested, { a: [1, 2] }, 'records() returns copies too');
    assert.throws(() => db.transaction('files', 'readwrite').objectStore('files').put({ id: 'f_y', f() {} }), { name: 'DataCloneError' });
  });

  test('a missing or non-string key is DataError at once; a write in a readonly transaction is ReadOnlyError', async () => {
    const fake = createFakeIndexedDB();
    const p = openFiles(fake);
    await settle();
    const db = await p;
    const rw = db.transaction('files', 'readwrite').objectStore('files');
    for (const bad of [{}, { id: 5 }, { id: null }, null, 'str']) {
      assert.throws(() => rw.put(bad), { name: 'DataError' });
    }
    assert.throws(() => rw.get(5), { name: 'DataError' });
    assert.throws(() => rw.delete(undefined), { name: 'DataError' });
    const ro = db.transaction('files').objectStore('files');
    assert.throws(() => ro.put({ id: 'f_a' }), { name: 'ReadOnlyError' });
    assert.throws(() => ro.delete('f_a'), { name: 'ReadOnlyError' });
    await settle();
  });

  test('transaction(): an unknown store is NotFoundError, a closed connection InvalidStateError; objectStore outside the scope is NotFoundError', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(DB, 1, [{ name: 'files', keyPath: 'id' }, { name: 'kv', keyPath: 'k' }], []);
    const q = openRequest(fake.factory(), DB, 1);
    await settle();
    const db = await q.settled;
    assert.throws(() => db.transaction('nope'), { name: 'NotFoundError' });
    const tx = db.transaction('files');
    assert.throws(() => tx.objectStore('kv'), { name: 'NotFoundError' });
    await settle();
    assert.throws(() => tx.objectStore('files'), { name: 'InvalidStateError' }, 'a finished transaction');
    db.close();
    assert.throws(() => db.transaction('files'), { name: 'InvalidStateError' });
  });

  test('seed accepts pairs, { store, value } entries, bare values for a one-store layout, and an object by store', async () => {
    const fake = createFakeIndexedDB();
    fake.seed('a', 1, LAYOUT, [['files', { id: 'f_1' }], { store: 'files', value: { id: 'f_2' } }, { id: 'f_3' }]);
    assert.deepEqual(fake.records('a', 'files').map(([k]) => k), ['f_1', 'f_2', 'f_3']);
    fake.seed('b', 1, [{ name: 's', keyPath: 'k' }, 'files'], { s: [{ k: 'x' }], files: [{ id: 'f_9' }] });
    assert.deepEqual(fake.records('b', 's'), [['x', { k: 'x' }]]);
    assert.deepEqual(fake.records('b', 'files').map(([k]) => k), ['f_9']);
    assert.deepEqual(fake.names(), ['a', 'b']);
    assert.throws(() => fake.records('a', 'nope'), /no such store/);
    assert.throws(() => fake.seed('c', 1, LAYOUT, [['other', { id: 'z' }]]), /not in the layout/);
  });
});

describe('the order rule', () => {
  // Each case records the order of events in `trail`.
  async function setup() {
    const fake = createFakeIndexedDB();
    fake.seed(DB, 1, [{ name: 'files', keyPath: 'id' }, { name: 'other', keyPath: 'id' }], [['files', { id: 'f_old' }]]);
    const q = openRequest(fake.factory(), DB, 1);
    await settle();
    const db = await q.settled;
    return { fake, db, trail: [] };
  }

  test('a readwrite transaction waits for an earlier readwrite one on the same store', async () => {
    const { fake, db, trail } = await setup();
    fake.onRequest = ({ op, key }) => (op === 'get' && key === 'slow' ? { kind: 'late', afterMs: 100 } : undefined);
    const tx1 = db.transaction('files', 'readwrite');
    tx1.oncomplete = () => trail.push('tx1 complete');
    tx1.objectStore('files').get('slow').onsuccess = () => trail.push('tx1 success');
    const tx2 = db.transaction('files', 'readwrite');
    tx2.oncomplete = () => trail.push('tx2 complete');
    tx2.objectStore('files').get('f_old').onsuccess = () => trail.push('tx2 success');
    await settle(99);
    assert.deepEqual(trail, [], 'nothing has run: tx1 is late, tx2 waits');
    await settle(1);
    await settle();
    assert.deepEqual(trail, ['tx1 success', 'tx1 complete', 'tx2 success', 'tx2 complete']);
  });

  test('a readonly transaction waits for an earlier readwrite one; a readwrite one waits for an earlier readonly one', async () => {
    const { fake, db, trail } = await setup();
    fake.onRequest = ({ key }) => (key === 'slow' ? { kind: 'late', afterMs: 100 } : undefined);
    const rw = db.transaction('files', 'readwrite');
    rw.oncomplete = () => trail.push('rw complete');
    rw.objectStore('files').get('slow');
    const ro = db.transaction('files');
    ro.oncomplete = () => trail.push('ro complete');
    ro.objectStore('files').get('f_old').onsuccess = () => trail.push('ro success');
    await settle(50);
    assert.deepEqual(trail, []);
    await settle(50);
    await settle();
    assert.deepEqual(trail, ['rw complete', 'ro success', 'ro complete']);

    trail.length = 0;
    const slowRead = db.transaction('files');
    slowRead.oncomplete = () => trail.push('read complete');
    slowRead.objectStore('files').get('slow');
    const write = db.transaction('files', 'readwrite');
    write.oncomplete = () => trail.push('write complete');
    write.objectStore('files').put({ id: 'f_new' }).onsuccess = () => trail.push('write success');
    await settle(100);
    await settle();
    assert.deepEqual(trail, ['read complete', 'write success', 'write complete']);
  });

  test('two readonly transactions run side by side; transactions on different stores do not wait for each other', async () => {
    const { fake, db, trail } = await setup();
    fake.onRequest = ({ store, key }) => (key === 'slow' ? { kind: 'late', afterMs: 100 } : store === 'other' ? undefined : undefined);
    const slow = db.transaction('files', 'readonly');
    slow.objectStore('files').get('slow').onsuccess = () => trail.push('slow');
    const fast = db.transaction('files', 'readonly');
    fast.objectStore('files').get('f_old').onsuccess = () => trail.push('fast');
    await settle();
    assert.deepEqual(trail, ['fast']);

    trail.length = 0;
    const slowWrite = db.transaction('files', 'readwrite');
    slowWrite.objectStore('files').get('slow').onsuccess = () => trail.push('slow write');
    const otherWrite = db.transaction('other', 'readwrite');
    otherWrite.objectStore('other').put({ id: 'o1' }).onsuccess = () => trail.push('other write');
    await settle(100);
    assert.deepEqual(trail.slice(0, 1), ['other write'], 'the other store is not held up by files');
  });

  test('requests of one transaction run one at a time, in order, each after the previous handler', async () => {
    const { db, trail } = await setup();
    const tx = db.transaction('files', 'readwrite');
    const s = tx.objectStore('files');
    s.put({ id: 'a' }).onsuccess = () => trail.push('put a');
    s.get('a').onsuccess = () => trail.push('get a');
    s.delete('a').onsuccess = () => trail.push('delete a');
    s.get('a').onsuccess = (e) => trail.push(`get a again ${e.target.result}`);
    await settle();
    assert.deepEqual(trail, ['put a', 'get a', 'delete a', 'get a again undefined']);
  });
});

describe('the two steps: success, then complete', () => {
  test('a request succeeds in a microtask; its transaction completes only in a later macrotask', async () => {
    const fake = createFakeIndexedDB();
    const p = openFiles(fake);
    await settle();
    const db = await p;
    const trail = [];
    const tx = db.transaction('files', 'readwrite');
    tx.oncomplete = () => trail.push('complete');
    const req = tx.objectStore('files').put({ id: 'f_1' });
    req.onsuccess = () => {
      trail.push('success');
      Promise.resolve().then(() => trail.push('continuation'));
    };
    assert.equal(req.readyState, 'pending');
    await Promise.resolve(); // the pump
    await Promise.resolve();
    await flush();
    assert.deepEqual(trail, ['success', 'continuation'], 'success and its promise continuation before complete');
    assert.deepEqual(fake.records(DB, 'files'), [], 'the write has not landed: the transaction has not completed');
    mock.timers.tick(0);
    assert.deepEqual(trail, ['success', 'continuation', 'complete']);
    assert.equal(fake.records(DB, 'files').length, 1);
  });

  test('a request added from a promise continuation of the last success is still in the same transaction', async () => {
    const fake = createFakeIndexedDB();
    const p = openFiles(fake);
    await settle();
    const db = await p;
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    const done = ended(tx);
    store.put({ id: 'f_1' }).onsuccess = () => {
      Promise.resolve().then(() => store.put({ id: 'f_2' }));
    };
    await settle();
    assert.equal((await done).outcome, 'complete');
    assert.equal(fake.log.filter((l) => l.mode === 'readwrite').length, 1);
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_1', 'f_2']);
    assert.throws(() => store.put({ id: 'f_3' }), { name: 'TransactionInactiveError' });
  });

  test('a transaction with no request at all still completes', async () => {
    const fake = createFakeIndexedDB();
    const p = openFiles(fake);
    await settle();
    const db = await p;
    const tx = db.transaction('files', 'readwrite');
    const done = ended(tx);
    await settle();
    assert.equal((await done).outcome, 'complete');
  });
});

describe('fault kinds', () => {
  async function ready() {
    const fake = createFakeIndexedDB();
    fake.seed(DB, 1, LAYOUT, [['files', { id: 'f_old', v: 1 }]]);
    const q = openRequest(fake.factory(), DB, 1);
    await settle();
    return { fake, db: await q.settled };
  }

  test('error: the request fails, its transaction aborts with that DOMException, nothing is stored', async () => {
    const { fake, db } = await ready();
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    const tx = db.transaction('files', 'readwrite');
    const trail = [];
    const req = tx.objectStore('files').put({ id: 'f_new' });
    req.onerror = () => trail.push(['request error', req.error.name, tx.error]);
    tx.onerror = () => trail.push('tx error');
    tx.onabort = () => trail.push(['abort', tx.error.name]);
    tx.oncomplete = () => trail.push('complete');
    await settle();
    assert.deepEqual(trail, [['request error', 'QuotaExceededError', null], 'tx error', ['abort', 'QuotaExceededError']]);
    assert.ok(tx.error instanceof DOMException);
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old']);
    assert.equal(fake.log.at(-1).outcome, 'abort');
  });

  test('error with preventDefault keeps the transaction going', async () => {
    const { fake, db } = await ready();
    fake.onRequest = ({ op, key }) => (op === 'put' && key === 'bad' ? { kind: 'error', name: 'ConstraintError' } : undefined);
    const tx = db.transaction('files', 'readwrite');
    const done = ended(tx);
    const s = tx.objectStore('files');
    s.put({ id: 'bad' }).onerror = (e) => e.preventDefault();
    s.put({ id: 'good' });
    await settle();
    assert.equal((await done).outcome, 'complete');
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old', 'good']);
  });

  test('never: no event ever, the transaction holds its store, abort() works, stores nothing and fires onabort', async () => {
    const { fake, db } = await ready();
    fake.onRequest = ({ key }) => (key === 'hold' ? { kind: 'never' } : undefined);
    const tx = db.transaction('files', 'readwrite');
    const trail = [];
    tx.onabort = () => trail.push('abort');
    tx.oncomplete = () => trail.push('complete');
    const stuck = tx.objectStore('files').put({ id: 'hold' });
    stuck.onsuccess = () => trail.push('success');
    stuck.onerror = () => trail.push(`request ${stuck.error.name}`);
    const later = db.transaction('files', 'readonly');
    later.objectStore('files').get('f_old').onsuccess = () => trail.push('later read');
    await settle(1000000);
    assert.deepEqual(trail, [], 'nothing happens, and the later transaction waits behind it');
    assert.equal(stuck.readyState, 'pending');
    tx.abort();
    await settle();
    assert.deepEqual(trail, ['request AbortError', 'abort', 'later read']);
    assert.equal(tx.error, null, 'an explicit abort has no error');
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old'], 'nothing stored');
    assert.throws(() => tx.abort(), { name: 'InvalidStateError' }, 'abort() on a finished transaction');
  });

  test('late: the request completes after afterMs; an abort() before that cancels it and stores nothing', async () => {
    const { fake, db } = await ready();
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'late', afterMs: 100 } : undefined);
    const tx1 = db.transaction('files', 'readwrite');
    const trail = [];
    tx1.objectStore('files').put({ id: 'f_one' }).onsuccess = () => trail.push('one success');
    tx1.oncomplete = () => trail.push('one complete');
    await settle(99);
    assert.deepEqual(trail, []);
    await settle(1);
    await settle();
    assert.deepEqual(trail, ['one success', 'one complete']);

    trail.length = 0;
    const tx2 = db.transaction('files', 'readwrite');
    const req = tx2.objectStore('files').put({ id: 'f_two' });
    req.onsuccess = () => trail.push('two success');
    req.onerror = () => trail.push('two aborted');
    tx2.onabort = () => trail.push('two abort');
    await settle(10);
    tx2.abort();
    await settle(1000);
    assert.deepEqual(trail, ['two aborted', 'two abort'], 'the cancelled request never succeeds');
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old', 'f_one']);
  });

  test('committing: abort() throws InvalidStateError and the value is stored after afterMs', async () => {
    const { fake, db } = await ready();
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'committing', afterMs: 500 } : undefined);
    const tx = db.transaction('files', 'readwrite');
    const trail = [];
    tx.oncomplete = () => trail.push('complete');
    tx.objectStore('files').put({ id: 'f_late' }).onsuccess = () => trail.push('success');
    await settle(100);
    assert.deepEqual(trail, ['success'], 'the request succeeded at once');
    assert.throws(() => tx.abort(), { name: 'InvalidStateError' });
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old'], 'not stored yet');
    await settle(399);
    assert.deepEqual(trail, ['success']);
    await settle(1);
    assert.deepEqual(trail, ['success', 'complete']);
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_late', 'f_old'].sort());
    assert.throws(() => tx.objectStore('files').put({ id: 'x' }), { name: 'InvalidStateError' });
  });

  test('a delete queued after a committing put runs after it (and removes what the put stored)', async () => {
    const { fake, db } = await ready();
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'committing', afterMs: 500 } : undefined);
    const put = db.transaction('files', 'readwrite');
    put.objectStore('files').put({ id: 'f_fresh' });
    await flush(); // the put has run and succeeded: the transaction is committing
    assert.throws(() => put.abort(), { name: 'InvalidStateError' });
    const del = db.transaction('files', 'readwrite');
    const trail = [];
    del.objectStore('files').delete('f_fresh').onsuccess = () => trail.push('delete success');
    await settle(100);
    assert.deepEqual(trail, [], 'the delete waits for the committing put');
    await settle(400);
    await settle();
    assert.deepEqual(trail, ['delete success']);
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old'], 'the put landed, then the delete removed it');
  });

  test('commitLate: the request succeeds at once, abort() works until the commit and then stores nothing; else complete comes after afterMs', async () => {
    const { fake, db } = await ready();
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'commitLate', afterMs: 300 } : undefined);
    const tx = db.transaction('files', 'readwrite');
    const trail = [];
    tx.oncomplete = () => trail.push('complete');
    tx.onabort = () => trail.push('abort');
    tx.objectStore('files').put({ id: 'f_cl' }).onsuccess = () => trail.push('success');
    await settle(10);
    assert.deepEqual(trail, ['success']);
    tx.abort(); // still allowed
    await settle(1000);
    assert.deepEqual(trail, ['success', 'abort']);
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old']);

    trail.length = 0;
    const tx2 = db.transaction('files', 'readwrite');
    tx2.oncomplete = () => trail.push('complete');
    tx2.objectStore('files').put({ id: 'f_cl2' }).onsuccess = () => trail.push('success');
    await settle(299);
    assert.deepEqual(trail, ['success']);
    assert.equal(fake.records(DB, 'files').length, 1);
    await settle(1);
    assert.deepEqual(trail, ['success', 'complete']);
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_cl2', 'f_old']);
  });

  test('the rule is read when the request is created, and receives { db, store, op, key, value, mode }', async () => {
    const { fake, db } = await ready();
    const calls = [];
    fake.onRequest = (info) => {
      calls.push(info);
      return undefined;
    };
    const tx = db.transaction('files', 'readwrite');
    const s = tx.objectStore('files');
    s.put({ id: 'f_1', x: 1 });
    s.get('f_1');
    s.delete('f_1');
    s.getAllKeys();
    fake.onRequest = null;
    await settle();
    assert.deepEqual(
      calls.map((c) => [c.db, c.store, c.op, c.key, c.mode]),
      [
        [DB, 'files', 'put', 'f_1', 'readwrite'],
        [DB, 'files', 'get', 'f_1', 'readwrite'],
        [DB, 'files', 'delete', 'f_1', 'readwrite'],
        [DB, 'files', 'getAllKeys', undefined, 'readwrite'],
      ],
    );
    assert.deepEqual(calls[0].value, { id: 'f_1', x: 1 });
  });

  test('a handler that throws aborts its transaction and the error is thrown again from a timer', async () => {
    const { db } = await ready();
    const tx = db.transaction('files', 'readwrite');
    const done = ended(tx);
    tx.objectStore('files').put({ id: 'f_1' }).onsuccess = () => {
      throw new Error('boom');
    };
    await flush();
    assert.throws(() => mock.timers.tick(0), /boom/);
    assert.equal((await done).outcome, 'abort');
  });
});

describe('inspection: names, versionChange, connections, the log', () => {
  test('names() lists exactly the databases that exist, sorted', async () => {
    const fake = createFakeIndexedDB();
    assert.deepEqual(fake.names(), []);
    fake.seed('zeta', 1, LAYOUT, []);
    fake.seed('alpha', 1, LAYOUT, []);
    assert.deepEqual(fake.names(), ['alpha', 'zeta']);
  });

  test('versionChange(name) calls onversionchange on every open connection and on no closed one', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(DB, 1, LAYOUT, []);
    const dbs = [];
    for (let i = 0; i < 3; i++) {
      const q = openRequest(fake.factory(), DB, 1);
      await settle();
      dbs.push(await q.settled);
    }
    const seen = [];
    dbs.forEach((d, i) => {
      d.onversionchange = (e) => seen.push([i, e.oldVersion, e.newVersion]);
    });
    dbs[1].close();
    fake.versionChange(DB);
    assert.deepEqual(seen, [[0, 1, null], [2, 1, null]]);
    assert.deepEqual(fake.connections(DB).map((c) => c.closed), [false, true, false]);
    fake.versionChange('missing'); // nothing happens
    dbs[0].onversionchange = () => dbs[0].close();
    fake.versionChange(DB);
    assert.equal(fake.connections(DB)[0].closed, true);
    assert.throws(() => dbs[0].transaction('files'), { name: 'InvalidStateError' });
  });

  test('log: one entry per transaction in creation order with its outcome, plus mark lines with a shared seq', async () => {
    const fake = createFakeIndexedDB();
    const p = openFiles(fake);
    await settle();
    const db = await p;
    const upgrade = fake.log[0];
    assert.deepEqual([upgrade.db, upgrade.store, upgrade.mode, upgrade.outcome], [DB, null, 'versionchange', 'complete']);
    const t1 = db.transaction('files', 'readwrite');
    t1.objectStore('files').put({ id: 'f_1' });
    t1.objectStore('files').get('f_1');
    fake.mark('after t1 created');
    const t2 = db.transaction('files');
    t2.objectStore('files').getAllKeys();
    const entries = fake.log.slice(1);
    assert.equal(entries[0].outcome, 'pending');
    assert.deepEqual(
      entries.map((e) => e.note ?? [e.store, e.mode, e.ops.join(',')]),
      [['files', 'readwrite', 'put,get'], 'after t1 created', ['files', 'readonly', 'getAllKeys']],
    );
    assert.deepEqual(entries[0].keys, ['f_1', 'f_1']);
    const seqs = fake.log.map((e) => e.seq);
    assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
    assert.equal(new Set(seqs).size, seqs.length);
    await settle();
    assert.deepEqual(entries.filter((e) => e.mode).map((e) => e.outcome), ['complete', 'complete']);
    const t3 = db.transaction('files', 'readwrite');
    t3.abort();
    assert.equal(fake.log.at(-1).outcome, 'abort');
  });

  test('a transaction scope of several stores is logged as an array', async () => {
    const fake = createFakeIndexedDB();
    fake.seed(DB, 1, ['a', 'b'], []);
    const q = openRequest(fake.factory(), DB, 1);
    await settle();
    const db = await q.settled;
    db.transaction(['a', 'b'], 'readonly');
    assert.deepEqual(fake.log.at(-1).store, ['a', 'b']);
    await settle();
  });

  test('the factories of two tabs share databases and transaction order', async () => {
    const fake = createFakeIndexedDB();
    const a = fake.factory();
    const b = fake.factory();
    assert.notEqual(a, b);
    const q1 = openRequest(a, DB, 1, (r) => r.result.createObjectStore('files', { keyPath: 'id' }));
    await settle();
    const dbA = await q1.settled;
    const q2 = openRequest(b, DB, 1);
    await settle();
    const dbB = await q2.settled;
    fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'late', afterMs: 50 } : undefined);
    const trail = [];
    const txA = dbA.transaction('files', 'readwrite');
    txA.objectStore('files').put({ id: 'slow' }).onsuccess = () => trail.push('A put');
    const txB = dbB.transaction('files', 'readwrite');
    txB.objectStore('files').get('slow').onsuccess = (e) => trail.push(`B get ${e.target.result?.id}`);
    await settle(50);
    await settle();
    assert.deepEqual(trail, ['A put', 'B get slow'], "B's later transaction waited for A's and saw its record");
  });
});

describe('clear (v1.3.1)', () => {
  async function ready() {
    const fake = createFakeIndexedDB();
    fake.seed(DB, 1, LAYOUT, [['files', { id: 'f_old', v: 1 }], ['files', { id: 'f_old2', v: 2 }]]);
    const q = openRequest(fake.factory(), DB, 1);
    await settle();
    return { fake, db: await q.settled };
  }

  test('a clear then a put in one transaction leaves only the put', async () => {
    const { fake, db } = await ready();
    const tx = db.transaction('files', 'readwrite');
    const done = ended(tx);
    const s = tx.objectStore('files');
    s.put({ id: 'f_before' }); // an earlier put of the same transaction is cleared too
    s.clear();
    s.put({ id: 'f_new' });
    const seen = asPromise(s.getAllKeys());
    await settle();
    assert.equal((await done).outcome, 'complete');
    assert.deepEqual(await seen, ['f_new'], 'the transaction sees the clear and its own later put');
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_new']);
    assert.deepEqual(fake.log.at(-1).ops, ['put', 'clear', 'put', 'getAllKeys']);
    assert.deepEqual(fake.log.at(-1).keys, ['f_before', null, 'f_new', null], 'a clear has key null in the log');
  });

  test('a clear in an aborted transaction leaves every record', async () => {
    const { fake, db } = await ready();
    const tx = db.transaction('files', 'readwrite');
    const done = ended(tx);
    const cleared = [];
    const req = tx.objectStore('files').clear();
    req.onsuccess = () => {
      cleared.push('cleared'); // the clear has run: the overlay holds its tombstones
      tx.abort();
    };
    await settle();
    assert.deepEqual(cleared, ['cleared']);
    assert.equal((await done).outcome, 'abort');
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old', 'f_old2']);
  });

  test('an error fault on the clear aborts the transaction and sees { op: clear, key: undefined }', async () => {
    const { fake, db } = await ready();
    const seen = [];
    fake.onRequest = ({ op, key, store }) => {
      seen.push([op, key, store]);
      return op === 'clear' ? { kind: 'error', name: 'UnknownError' } : undefined;
    };
    const tx = db.transaction('files', 'readwrite');
    const done = ended(tx);
    const s = tx.objectStore('files');
    s.put({ id: 'f_new' });
    s.clear();
    fake.onRequest = null;
    await settle();
    const r = await done;
    assert.equal(r.outcome, 'abort');
    assert.equal(r.error.name, 'UnknownError');
    assert.deepEqual(seen, [['put', 'f_new', 'files'], ['clear', undefined, 'files']]);
    assert.deepEqual(fake.records(DB, 'files').map(([k]) => k), ['f_old', 'f_old2']);
  });

  test('clear is a write: a readonly transaction refuses it', async () => {
    const { db } = await ready();
    assert.throws(() => db.transaction('files').objectStore('files').clear(), { name: 'ReadOnlyError' });
  });
});
