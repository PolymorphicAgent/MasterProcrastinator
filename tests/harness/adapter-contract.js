// tests/harness/adapter-contract.js (v1.2.1, brief item 16): the contract of src/core/adapters.js, as data.
//
// One list of cases, run twice: in Node over the fakes (tests/unit/core-contract.test.js) and in Chromium, Firefox and WebKit over
// the real adapters on the real storage (tests/harness/core.js, driven by tests/e2e/core/core-contract.spec.js). It is test code and
// pure: it imports nothing (no node:assert, no DOM), and gets everything from `env`. A case throws an Error with a clear message when
// the adapter breaks the contract. It never uses mock.timers: deadlines are 300 ms on real timers in both hosts.
//
//   { name, group: 'local' | 'idb' | 'locks', envs: ['node', 'browser'] (or one), run(env) }
//
// `env` (a fresh one for every case; the host resets the storage first):
//   kind                 'node' or 'browser'
//   local, localRO       the writable and the read-only local adapter over this page's / tab A's storage
//   localB               tab B's writable local adapter over the same storage (Node only; one page has one storage)
//   idb, idbRO           the writable and the read-only IndexedDB adapter
//   preview              the preview's writable IndexedDB adapter, createIdbAdapter({ names: ['mpPreview'] }) (v1.2.2)
//   locks                the lock helper under test (the host builds it as 'web' or 'local'; the locks cases only compare the order
//                        of grants and settlements: Node grants a free lock synchronously, browsers in a later task)
//   quotaProbeChars      the size of a string no storage here can hold
//   rawGet(key)          what the storage holds for a key, read without the adapter
//   createDb(name, version, stores)  a database as another app left it (stores: [{ name, keyPath }])
//   databaseNames()      the names of the databases that exist (a promise)
//   inspectDb(name)      { version, stores: [{ name, keyPath }] } of an existing database (a promise)
//   holdStore(dbName, store)  a promise of `release()`: a readwrite transaction on the store is kept alive until `release()`
//   transactionCount()   the number of transactions made so far, or null where the host can't tell
//   body(text), bodyText(record)  the data part of a record: { blob } where the engine can store a Blob in IndexedDB, else { text } (Playwright's
//                        WebKit cannot: "Error preparing Blob/File data"), and its text back. The Node host always stores a Blob.
//
// To add a case: append one object to CASES with its `envs`; the Node test and the browser spec pick it up by name.

const FILES = 'masterProcrastinator';
const PREVIEW = 'mpPreview';
const LAYOUT = [{ name: 'files', keyPath: 'id' }];
const DEADLINE = 300;



function check(cond, message) {
  if (!cond) throw new Error(message);
}

function same(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message}: expected ${e}, got ${a}`);
}

function throwsNamed(fn, name, message) {
  try {
    fn();
  } catch (err) {
    if (err?.name !== name) throw new Error(`${message}: expected a ${name}, got ${err?.name}`);
    return err;
  }
  throw new Error(`${message}: expected a ${name}, nothing was thrown`);
}

async function rejectsNamed(promise, name, message) {
  try {
    await promise;
  } catch (err) {
    if (err?.name !== name) throw new Error(`${message}: expected a ${name}, got ${err?.name}`);
    return err;
  }
  throw new Error(`${message}: expected a ${name} rejection, it resolved`);
}

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

let lockCounter = 0;
function lockName(label) {
  lockCounter += 1;
  return `mp.contract.${label}.${lockCounter}.${Math.floor(Math.random() * 1e9)}`; // test code: the name only has to be unique
}

// ---------------------------------------------------------------------------------------------------------------------------------
// local
// ---------------------------------------------------------------------------------------------------------------------------------

const localCases = [
  {
    name: 'L1 an absent key reads null',
    envs: ['node', 'browser'],
    run(env) {
      check(env.local.get('mp.contract.absent') === null, 'get of an absent key is not null');
      check(env.local.kind === 'local' && env.local.readOnly === false, 'kind and readOnly of the writable adapter');
    },
  },
  {
    name: 'L2 set then get returns the exact string',
    envs: ['node', 'browser'],
    run(env) {
      const values = ['', 'plain', 'héllo à la carte', 'pair 😀 here', 'lone \ud800 surrogate', 'x'.repeat(100 * 1024)];
      for (const v of values) {
        env.local.set('mp.contract.k', v);
        check(env.local.get('mp.contract.k') === v, `round trip of a string of length ${v.length}`);
        check(env.rawGet('mp.contract.k') === v, `raw read of a string of length ${v.length}`);
      }
    },
  },
  {
    name: 'L3 set of a non-string throws TypeError and stores nothing',
    envs: ['node', 'browser'],
    run(env) {
      for (const bad of [null, undefined, 1, true, {}, [], ['a']]) {
        throwsNamed(() => env.local.set('mp.contract.k', bad), 'TypeError', 'set of a non-string');
      }
      check(env.rawGet('mp.contract.k') === null, 'a refused set stored something');
      throwsNamed(() => env.local.set('', 'v'), 'TypeError', 'set with an empty key');
      throwsNamed(() => env.local.get(''), 'TypeError', 'get with an empty key');
      throwsNamed(() => env.local.remove(5), 'TypeError', 'remove with a non-string key');
    },
  },
  {
    name: 'L4 remove of an absent key is quiet, remove then get is null',
    envs: ['node', 'browser'],
    run(env) {
      env.local.remove('mp.contract.nothing');
      env.local.set('mp.contract.k', 'v');
      env.local.remove('mp.contract.k');
      check(env.local.get('mp.contract.k') === null, 'get after remove');
      check(env.rawGet('mp.contract.k') === null, 'raw read after remove');
    },
  },
  {
    name: 'L5 keys lists every key, sorted by code unit',
    envs: ['node', 'browser'],
    run(env) {
      for (const k of ['b', 'a', 'é', 'Z', 'a.b', '_']) env.local.set(k, '1');
      same(env.local.keys(), ['Z', '_', 'a', 'a.b', 'b', 'é'], 'keys()');
    },
  },
  {
    name: 'L6 read-only: set and remove throw ReadOnlyError, storage is unchanged, get works',
    envs: ['node', 'browser'],
    run(env) {
      env.local.set('mp.contract.k', 'v');
      check(env.localRO.readOnly === true && env.localRO.kind === 'local', 'flags of the read-only adapter');
      const err = throwsNamed(() => env.localRO.set('mp.contract.k', 'x'), 'ReadOnlyError', 'read-only set');
      check(String(err.message).includes('mp.contract.k'), 'the message does not name the key');
      throwsNamed(() => env.localRO.set('mp.contract.new', 'x'), 'ReadOnlyError', 'read-only set of a new key');
      throwsNamed(() => env.localRO.remove('mp.contract.k'), 'ReadOnlyError', 'read-only remove');
      check(env.rawGet('mp.contract.k') === 'v', 'a read-only call changed a key');
      check(env.rawGet('mp.contract.new') === null, 'a read-only call created a key');
      check(env.localRO.get('mp.contract.k') === 'v', 'get through the read-only adapter');
      same(env.localRO.keys(), ['mp.contract.k'], 'keys() through the read-only adapter');
    },
  },
  {
    name: 'L7 two tabs: the other tab gets set and remove with old and new values, the writer gets nothing, unsubscribe stops it',
    envs: ['node'],
    async run(env) {
      const gotA = [];
      const gotB = [];
      const gotSentinel = [];
      let wake = null;
      const next = () => new Promise((resolve) => { wake = resolve; });
      const offA = env.local.onChange((e) => gotA.push(e));
      const offB = env.localB.onChange((e) => gotB.push(e));
      const offSentinel = env.localB.onChange((e) => {
        gotSentinel.push(e);
        if (wake) wake();
      });
      try {
        let arrived = next();
        env.local.set('mp.contract.k', 'one');
        await arrived;
        arrived = next();
        env.local.set('mp.contract.k', 'two');
        await arrived;
        arrived = next();
        env.local.remove('mp.contract.k');
        await arrived;
        same(gotB, [
          { key: 'mp.contract.k', oldValue: null, newValue: 'one' },
          { key: 'mp.contract.k', oldValue: 'one', newValue: 'two' },
          { key: 'mp.contract.k', oldValue: 'two', newValue: null },
        ], 'events of tab B');
        check(gotA.length === 0, "the writer's own listener got an event");
        offB();
        arrived = next();
        env.local.set('mp.contract.k', 'three');
        await arrived; // the sentinel, subscribed to the same target, has it: so the unsubscribed listener has had its turn
        check(gotSentinel.length === 4, 'the sentinel missed an event');
        check(gotB.length === 3, 'an unsubscribed listener got an event');
        check(gotA.length === 0, "the writer's own listener got an event (after)");
      } finally {
        offA();
        offB();
        offSentinel();
      }
    },
  },
  {
    name: 'L8 a set that does not fit throws QuotaExceededError and the old value stays',
    envs: ['node', 'browser'],
    run(env) {
      env.local.set('mp.contract.k', 'old');
      throwsNamed(() => env.local.set('mp.contract.big', 'x'.repeat(env.quotaProbeChars)), 'QuotaExceededError', 'set over the quota');
      throwsNamed(() => env.local.set('mp.contract.k', 'x'.repeat(env.quotaProbeChars)), 'QuotaExceededError', 'overwrite over the quota');
      check(env.local.get('mp.contract.k') === 'old', 'the old value did not stay');
      check(env.rawGet('mp.contract.big') === null, 'the refused key exists');
    },
  },
];

// ---------------------------------------------------------------------------------------------------------------------------------
// IndexedDB
// ---------------------------------------------------------------------------------------------------------------------------------

const idbCases = [
  {
    name: 'I1 open on a fresh profile creates masterProcrastinator at version 1 with a files store (keyPath id)',
    envs: ['node', 'browser'],
    async run(env) {
      same(await env.databaseNames(), [], 'databases before the open');
      const db = await env.idb.open(FILES);
      try {
        check(db.name === FILES && db.readOnly === false, 'name and readOnly of the handle');
        same(Array.from(db.stores), ['files'], 'stores of the handle');
      } finally {
        db.close();
      }
      same(await env.databaseNames(), [FILES], 'databases after the open');
      same(await env.inspectDb(FILES), { version: 1, stores: [{ name: 'files', keyPath: 'id' }] }, 'the database classic would create');
    },
  },
  {
    name: 'I2 put and get of { id, blob, name, type }; get of a missing id is undefined',
    envs: ['node', 'browser'],
    async run(env) {
      const db = await env.idb.open(FILES);
      try {
        check((await db.put('files', { id: 'f_i2', ...env.body('hello blob'), name: 'a.txt', type: 'text/plain' })) === undefined, 'put resolves with undefined');
        const rec = await db.get('files', 'f_i2');
        check(rec && rec.id === 'f_i2' && rec.name === 'a.txt' && rec.type === 'text/plain', 'the record fields');
        check((await env.bodyText(rec)) === 'hello blob', 'the blob text');
        check((await db.get('files', 'f_missing')) === undefined, 'get of a missing id');
        await db.put('files', { id: 'f_i2', ...env.body('second'), name: 'b.txt', type: 'text/plain' });
        check((await env.bodyText(await db.get('files', 'f_i2'))) === 'second', 'a second put of the id replaces the record');
      } finally {
        db.close();
      }
    },
  },
  {
    name: 'I3 keys with a prefix returns only those keys, in key order',
    envs: ['node', 'browser'],
    async run(env) {
      const db = await env.idb.open(FILES);
      try {
        for (const id of ['b_2', 'f_a', 'b_10', 'b_1', 'f_b']) await db.put('files', { id, name: id });
        same(await db.keys('files', { prefix: 'b_' }), ['b_1', 'b_10', 'b_2'], 'keys with prefix b_');
        same(await db.keys('files', { prefix: 'f_' }), ['f_a', 'f_b'], 'keys with prefix f_');
        same(await db.keys('files'), ['b_1', 'b_10', 'b_2', 'f_a', 'f_b'], 'keys with no prefix');
        same(await db.keys('files', { prefix: 'zz' }), [], 'keys with a prefix nothing has');
      } finally {
        db.close();
      }
    },
  },
  {
    name: 'I4 delete removes a record, and delete of a missing id resolves',
    envs: ['node', 'browser'],
    async run(env) {
      const db = await env.idb.open(FILES);
      try {
        await db.put('files', { id: 'f_i4', name: 'x' });
        check((await db.delete('files', 'f_i4')) === undefined, 'delete resolves with undefined');
        check((await db.get('files', 'f_i4')) === undefined, 'the record is still there');
        await db.delete('files', 'f_i4');
        await db.delete('files', 'f_never');
      } finally {
        db.close();
      }
    },
  },
  {
    name: 'I5 an unknown database name and a record with no string id reject with TypeError and open no transaction',
    envs: ['node', 'browser'],
    async run(env) {
      await rejectsNamed(env.idb.open('someOtherDatabase'), 'TypeError', 'open of an unknown database');
      await rejectsNamed(env.idb.open('constructor'), 'TypeError', 'open of a name on Object.prototype');
      same(await env.databaseNames(), [], 'an unknown name made a database');
      const db = await env.idb.open(FILES);
      try {
        const before = env.transactionCount();
        for (const record of [{ name: 'no id' }, { id: '' }, { id: 7 }, { id: null }, null, 'f_x', 5]) {
          await rejectsNamed(db.put('files', record), 'TypeError', 'put of a record with no string id');
        }
        await rejectsNamed(db.put('files', { id: 'f_x' }, { deadlineMs: 0 }), 'TypeError', 'put with a deadline of 0');
        await rejectsNamed(db.get('files', ''), 'TypeError', 'get with an empty key');
        if (before !== null) check(env.transactionCount() === before, 'a refused call made a transaction');
        same(await db.keys('files'), [], 'a refused put stored something');
      } finally {
        db.close();
      }
    },
  },
  {
    name: 'I6 read-only: a fresh profile opens null and creates nothing; with a database present, get works and put and delete reject',
    envs: ['node', 'browser'],
    async run(env) {
      check(env.idbRO.readOnly === true && env.idbRO.kind === 'idb', 'flags of the read-only adapter');
      check((await env.idbRO.open(FILES)) === null, 'a read-only open on a fresh profile is not null');
      same(await env.databaseNames(), [], 'a read-only open created the database');
      check((await env.idbRO.open(FILES, { create: true })) === null, 'a read-only open ignores create: true');
      same(await env.databaseNames(), [], 'a read-only open with create: true created the database');

      const db = await env.idb.open(FILES);
      try {
        await db.put('files', { id: 'f_i6', ...env.body('keep'), name: 'k', type: 'text/plain' });
      } finally {
        db.close();
      }
      const ro = await env.idbRO.open(FILES);
      check(ro !== null && ro.readOnly === true, 'a read-only open of an existing database');
      try {
        check((await env.bodyText(await ro.get('files', 'f_i6'))) === 'keep', 'get through the read-only handle');
        same(await ro.keys('files'), ['f_i6'], 'keys through the read-only handle');
        const err = await rejectsNamed(ro.put('files', { id: 'f_new', name: 'n' }), 'ReadOnlyError', 'read-only put');
        check(!String(err.message).includes('f_new'), 'the message holds the record id');
        await rejectsNamed(ro.delete('files', 'f_i6'), 'ReadOnlyError', 'read-only delete');
        same(await ro.keys('files'), ['f_i6'], 'the record set changed');
        check((await ro.get('files', 'f_i6')).name === 'k', 'the record changed');
      } finally {
        ro.close();
      }
    },
  },
  {
    name: 'I7 a fresh put behind a held transaction passes its deadline: TimeoutError, then cleanup resolves true and the id has no record',
    envs: ['node', 'browser'],
    async run(env) {
      const db = await env.idb.open(FILES);
      let release = null;
      try {
        release = await env.holdStore(FILES, 'files');
        const err = await rejectsNamed(
          db.put('files', { id: 'f_i7', ...env.body('late'), name: 'l', type: 'text/plain' }, { deadlineMs: DEADLINE, fresh: true }),
          'TimeoutError',
          'a held put',
        );
        check(err.cleanup instanceof Promise, 'a fresh put that timed out has no cleanup promise');
        release();
        release = null;
        check((await err.cleanup) === true, 'the clean-up delete did not complete');
        check((await db.get('files', 'f_i7')) === undefined, 'the record landed');
      } finally {
        if (release) release();
        db.close();
      }
    },
  },
  {
    name: 'I8 a database at version 2 makes open reject with VersionError',
    envs: ['node', 'browser'],
    async run(env) {
      await env.createDb(FILES, 2, LAYOUT);
      await rejectsNamed(env.idb.open(FILES), 'VersionError', 'open of a version 2 database');
      same((await env.inspectDb(FILES)).version, 2, 'the database was upgraded or changed');
    },
  },
  {
    name: 'I9 a version 1 database with no files store opens, and get on files rejects NotFoundError',
    envs: ['node', 'browser'],
    async run(env) {
      await env.createDb(FILES, 1, []);
      const db = await env.idb.open(FILES);
      try {
        same(Array.from(db.stores), [], 'stores of the handle');
        await rejectsNamed(db.get('files', 'f_x'), 'NotFoundError', 'get on a missing store');
        await rejectsNamed(db.keys('files'), 'NotFoundError', 'keys on a missing store');
      } finally {
        db.close();
      }
      same((await env.inspectDb(FILES)).stores, [], 'a store was added');
    },
  },
  {
    name: 'I10 a put that is not fresh of an existing id passes its deadline: TimeoutError, no cleanup, the old record stays',
    envs: ['node', 'browser'],
    async run(env) {
      const db = await env.idb.open(FILES);
      let release = null;
      try {
        await db.put('files', { id: 'f_i10', ...env.body('old'), name: 'old', type: 'text/plain' });
        release = await env.holdStore(FILES, 'files');
        const err = await rejectsNamed(
          db.put('files', { id: 'f_i10', ...env.body('new'), name: 'new', type: 'text/plain' }, { deadlineMs: DEADLINE }),
          'TimeoutError',
          'a held put',
        );
        check(!('cleanup' in err), 'a put that is not fresh has a cleanup property');
        release();
        release = null;
        const rec = await db.get('files', 'f_i10'); // queued behind everything the timed-out put started
        check(rec !== undefined && rec.name === 'old' && (await env.bodyText(rec)) === 'old', 'the old record did not stay unchanged');
      } finally {
        if (release) release();
        db.close();
      }
    },
  },
  {
    name: 'I11 the preview adapter opens mpPreview at version 1 with kv (keyPath key) and files (keyPath id) on a fresh profile, and the read-only real adapter beside it creates no masterProcrastinator',
    envs: ['node', 'browser'],
    async run(env) {
      check(env.preview.kind === 'idb' && env.preview.readOnly === false, 'flags of the preview adapter');
      same(await env.databaseNames(), [], 'databases before the open');
      check((await env.idbRO.open(FILES)) === null, 'the read-only real open on a fresh profile is not null');
      const db = await env.preview.open(PREVIEW);
      try {
        check(db.name === PREVIEW && db.readOnly === false, 'name and readOnly of the handle');
        same(Array.from(db.stores).sort(), ['files', 'kv'], 'stores of the handle');
        check((await env.idbRO.open(FILES)) === null, 'the read-only real open, with mpPreview present, is not null');
        await db.put('kv', { key: 'hw.sort', value: 'manual' });
        same(await db.get('kv', 'hw.sort'), { key: 'hw.sort', value: 'manual' }, 'a kv record round trip');
        await db.put('files', { id: 'f_i11', ...env.body('p'), name: 'p', type: 'text/plain' });
        same(await db.keys('files'), ['f_i11'], 'a files record in mpPreview');
      } finally {
        db.close();
      }
      same(await env.databaseNames(), [PREVIEW], 'only mpPreview exists');
      const layout = await env.inspectDb(PREVIEW);
      check(layout.version === 1, `mpPreview is at version ${layout.version}`);
      same([...layout.stores].sort((a, b) => (a.name < b.name ? -1 : 1)), [{ name: 'files', keyPath: 'id' }, { name: 'kv', keyPath: 'key' }], 'the stores of mpPreview');
      await rejectsNamed(env.preview.open(FILES), 'TypeError', 'the preview adapter opening masterProcrastinator');
      await rejectsNamed(env.idb.open(PREVIEW), 'TypeError', 'the real adapter opening mpPreview');
      same(await env.databaseNames(), [PREVIEW], 'a refused open made a database');
    },
  },
  {
    name: 'I12 a kv put that is not fresh, held past its deadline, rejects TimeoutError with no cleanup, and the previous value stays',
    envs: ['node', 'browser'],
    async run(env) {
      const db = await env.preview.open(PREVIEW);
      let release = null;
      try {
        await db.put('kv', { key: 'hw.sort', value: 'old' });
        release = await env.holdStore(PREVIEW, 'kv');
        const err = await rejectsNamed(db.put('kv', { key: 'hw.sort', value: 'new' }, { deadlineMs: DEADLINE }), 'TimeoutError', 'a held kv put');
        check(!('cleanup' in err), 'a put that is not fresh has a cleanup property');
        release();
        release = null;
        const rec = await db.get('kv', 'hw.sort'); // queued behind everything the timed-out put started
        check(rec !== undefined && rec.value === 'old', 'the previous value did not stay');
      } finally {
        if (release) release();
        db.close();
      }
    },
  },
];

// ---------------------------------------------------------------------------------------------------------------------------------
// locks
// ---------------------------------------------------------------------------------------------------------------------------------

const locksCases = [
  {
    name: 'K1 three requests on one name run one at a time, in request order',
    envs: ['node', 'browser'],
    async run(env) {
      const name = lockName('k1');
      const log = [];
      let active = 0;
      let most = 0;
      const gate = deferred();
      const task = (label, wait) => async () => {
        active += 1;
        most = Math.max(most, active);
        log.push(`start ${label}`);
        if (wait) await wait;
        log.push(`end ${label}`);
        active -= 1;
        return label;
      };
      const p1 = env.locks.request(name, task('1', gate.promise));
      const p2 = env.locks.request(name, task('2', null));
      const p3 = env.locks.request(name, task('3', null));
      gate.resolve();
      same(await Promise.all([p1, p2, p3]), ['1', '2', '3'], 'results');
      same(log, ['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3'], 'order of the callbacks');
      check(most === 1, 'two callbacks held the lock at once');
    },
  },
  {
    name: 'K2 ifAvailable gets null while the lock is held or has waiters, and the lock when it is free',
    envs: ['node', 'browser'],
    async run(env) {
      const name = lockName('k2');
      const held = deferred();
      const started = deferred();
      const holder = env.locks.request(name, async () => {
        started.resolve();
        await held.promise;
      });
      await started.promise;
      check((await env.locks.request(name, { ifAvailable: true }, (lock) => lock)) === null, 'ifAvailable while the lock is held');
      const ran = [];
      const waiter = env.locks.request(name, () => {
        ran.push('waiter');
      });
      check((await env.locks.request(name, { ifAvailable: true }, (lock) => lock)) === null, 'ifAvailable while there is a waiter');
      same(ran, [], 'the waiter ran before the holder released');
      held.resolve();
      await holder;
      await waiter;
      same(ran, ['waiter'], 'the waiter did not run');
      const lock = await env.locks.request(name, { ifAvailable: true }, (l) => l);
      check(lock !== null && lock.name === name, 'ifAvailable when the lock is free');
    },
  },
  {
    name: 'K3 a waiting request whose signal aborts rejects with the signal reason and never runs, and the next waiter still runs',
    envs: ['node', 'browser'],
    async run(env) {
      const name = lockName('k3');
      const held = deferred();
      const started = deferred();
      const holder = env.locks.request(name, async () => {
        started.resolve();
        await held.promise;
      });
      await started.promise;
      const ran = [];
      const controller = new AbortController();
      const aborted = env.locks.request(name, { signal: controller.signal }, () => {
        ran.push('aborted');
      });
      const next = env.locks.request(name, () => {
        ran.push('next');
        return 'next result';
      });
      controller.abort();
      let reason = null;
      try {
        await aborted;
      } catch (err) {
        reason = err;
      }
      check(reason !== null && reason === controller.signal.reason, 'the request did not reject with the signal reason');
      held.resolve();
      await holder;
      check((await next) === 'next result', 'the next waiter did not get its result');
      same(ran, ['next'], 'what ran');
    },
  },
  {
    name: 'K4 a callback that throws releases the lock and its request rejects with that error',
    envs: ['node', 'browser'],
    async run(env) {
      const name = lockName('k4');
      const boom = new Error('boom');
      let got = null;
      try {
        await env.locks.request(name, () => {
          throw boom;
        });
      } catch (err) {
        got = err;
      }
      check(got === boom, 'a synchronous throw did not reject with that error');
      got = null;
      try {
        await env.locks.request(name, async () => {
          throw boom;
        });
      } catch (err) {
        got = err;
      }
      check(got === boom, 'an asynchronous throw did not reject with that error');
      check((await env.locks.request(name, { ifAvailable: true }, (l) => l)) !== null, 'the lock was not released after a throw');
      check((await env.locks.request(name, () => 'after')) === 'after', 'the next request did not run after a throw');
    },
  },
  {
    name: "K5 the callback's result is the request's result",
    envs: ['node', 'browser'],
    async run(env) {
      const name = lockName('k5');
      check((await env.locks.request(name, async () => 42)) === 42, 'an async result');
      check((await env.locks.request(name, () => 'sync')) === 'sync', 'a synchronous result');
      check((await env.locks.request(name, {}, () => undefined)) === undefined, 'an undefined result');
      const obj = { a: 1 };
      check((await env.locks.request(name, { ifAvailable: false }, () => obj)) === obj, 'an object result');
      check(env.locks.kind === 'web' || env.locks.kind === 'local', 'kind');
    },
  },
  {
    name: 'K6 a bad name or a bad option rejects (with a live signal only)',
    envs: ['node', 'browser'],
    async run(env) {
      const fn = () => 'never';
      await rejectsNamed(env.locks.request('', fn), 'TypeError', 'an empty name');
      await rejectsNamed(env.locks.request(7, fn), 'TypeError', 'a numeric name');
      await rejectsNamed(env.locks.request('-reserved', fn), 'NotSupportedError', 'a name that starts with a hyphen');
      await rejectsNamed(env.locks.request(lockName('k6'), { mode: 'shared' }, fn), 'TypeError', 'mode shared');
      await rejectsNamed(env.locks.request(lockName('k6'), { steal: true }, fn), 'TypeError', 'steal');
      await rejectsNamed(env.locks.request(lockName('k6'), { ifAvailable: 'yes' }, fn), 'TypeError', 'ifAvailable of a string');
      const live = new AbortController();
      await rejectsNamed(env.locks.request(lockName('k6'), { ifAvailable: true, signal: live.signal }, fn), 'NotSupportedError', 'ifAvailable with a signal');
      await rejectsNamed(env.locks.request(lockName('k6'), {}, 'not a function'), 'TypeError', 'a callback that is not a function');
    },
  },
].map((c) => ({ ...c, group: 'locks' }));

const tagged = (group, cases) => cases.map((c) => ({ ...c, group }));

export const CASES = Object.freeze(
  [...tagged('local', localCases), ...tagged('idb', idbCases), ...locksCases].map((c) => Object.freeze({ ...c, envs: Object.freeze([...c.envs]) })),
);
