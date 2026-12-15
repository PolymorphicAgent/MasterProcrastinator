// src/core/adapters.js (v1.2.1; v1.2.2 adds mpPreview and the lock token; roadmap §3, §4.1, §4.4, §4.10): the ONLY module of v2
// that touches browser storage.
//
// What it holds:
//   - createLocalAdapter: the `localStorage` adapter (get, set, remove, keys, onChange) and its `storage` event filter.
//   - createIdbAdapter: the IndexedDB adapter over classic's `masterProcrastinator` database (open, then get, keys, put,
//     delete, close; every call has a deadline, a write that timed out never lingers).
//   - ReadOnlyError and the `readOnly` form of both adapters (preview mode refuses every write before the browser).
//   - createAdapters({ mode }): the real adapters, or the read-only ones over the same browser objects plus the preview's own
//     writable adapter over `mpPreview` (v1.2.2, §4.10).
//   - createLocks and `locks`: the Web Lock helper, with a first-in first-out fallback for this page when the browser
//     has no `navigator.locks`.
//   - withTasksLock, isHeld and assertHeld (v1.2.2): the `mp.tasks` lock as a token an in-lock function can prove it holds; in
//     preview mode the lock is a queue of this page only, never the browser's (§4.10).
//   - fnv1a32 and sealOf: the seal of `hw.tasks` (§4.1, frozen: tests/fixtures/seal-vectors.json).
//
// The adapters take the browser objects they wrap as arguments and look the page's globals up at each call, so a unit
// test hands in a fake of the browser API (tests/helpers/fake-storage.js, fake-indexeddb.js) and this very code runs in
// Node. It never reads a field of an item or a setting: the schema (schema.js) and later modules do that.
//
// It must never: open the database with any version but the literal 1 (v2 never upgrades classic's database, §4.1), call
// the browser's deleteDatabase, add a field to a record, check an id's shape, or list by itself (those rules are db.js's,
// v1.2.2); store anything but a string in localStorage; write at all when it is read-only; abort a clean-up delete; touch
// the DOM (it only listens for `storage` events on the object it was given); log; or put a stored value into an error.
// Timers and the clock are the globals setTimeout, clearTimeout and Date.now(), looked up at call time.

export const FILES_DB = 'masterProcrastinator';
export const FILES_STORE = 'files';
export const OPEN_TIMEOUT_MS = 5000;
export const OP_DEADLINE_MS = 10000;
export const LOCK_TASKS = 'mp.tasks';
export const LOCK_PREVIEW = 'mp.preview';
export const PREVIEW_DB = 'mpPreview';
export const KV_STORE = 'kv';

/**
 * The stores of each database v2 may open. `masterProcrastinator` is exactly what classic creates (`js/utils.js` openDB: keyPath 'id',
 * no index). `mpPreview` is the preview's own (§4.10): `kv` holds `{ key, value }` (the copy of a localStorage key, a string), `files`
 * has classic's layout so a record moves between the two databases unchanged.
 */
export const DB_LAYOUTS = Object.freeze({
  [FILES_DB]: Object.freeze([Object.freeze({ name: FILES_STORE, keyPath: 'id' })]),
  [PREVIEW_DB]: Object.freeze([Object.freeze({ name: KV_STORE, keyPath: 'key' }), Object.freeze({ name: FILES_STORE, keyPath: 'id' })]),
});

export class ReadOnlyError extends Error {
  constructor(operation, target) {
    super(`read-only storage: ${operation} ${target}`);
    this.name = 'ReadOnlyError';
  }
}

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

function checkKey(fnName, key) {
  if (typeof key !== 'string' || key === '') throw fail(fnName, 'key must be a non-empty string');
}

// An error thrown by a listener is reported from a timer, so it is still a page error and the other listeners run.
function throwLater(err) {
  setTimeout(() => {
    throw err;
  }, 0);
}

// ---------------------------------------------------------------------------------------------------------------------
// The seal (§4.1, frozen)
// ---------------------------------------------------------------------------------------------------------------------

export function fnv1a32(text) {
  if (typeof text !== 'string') throw fail('fnv1a32', 'text must be a string');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** "<length>:<8 lowercase hex>" of the exact string. A non-string is a TypeError: the seal of "null" is never written. */
export function sealOf(text) {
  if (typeof text !== 'string') throw fail('sealOf', 'text must be a string');
  return text.length + ':' + fnv1a32(text).toString(16).padStart(8, '0');
}

// ---------------------------------------------------------------------------------------------------------------------
// localStorage
// ---------------------------------------------------------------------------------------------------------------------

export function createLocalAdapter({ storage, events, readOnly = false } = {}) {
  const store = () => storage ?? globalThis.localStorage;

  function get(key) {
    checkKey('local.get', key);
    return store().getItem(key);
  }

  function set(key, value) {
    checkKey('local.set', key);
    if (typeof value !== 'string') throw fail('local.set', 'value must be a string');
    if (readOnly) throw new ReadOnlyError('set', key);
    store().setItem(key, value);
  }

  function remove(key) {
    checkKey('local.remove', key);
    if (readOnly) throw new ReadOnlyError('remove', key);
    store().removeItem(key);
  }

  function keys() {
    const area = store();
    const out = [];
    const n = area.length;
    for (let i = 0; i < n; i++) {
      const k = area.key(i);
      if (typeof k === 'string') out.push(k);
    }
    return out.sort(); // the default sort compares UTF-16 code units
  }

  function onChange(listener) {
    if (typeof listener !== 'function') throw fail('local.onChange', 'listener must be a function');
    const area = store();
    const target = events ?? globalThis;
    if (typeof target.addEventListener !== 'function') throw fail('local.onChange', 'there is no event target');
    const handler = (e) => {
      if (e.storageArea !== area) return;
      try {
        listener({ key: e.key, oldValue: e.oldValue, newValue: e.newValue });
      } catch (err) {
        throwLater(err);
      }
    };
    target.addEventListener('storage', handler);
    let on = true;
    return () => {
      if (!on) return;
      on = false;
      target.removeEventListener('storage', handler);
    };
  }

  return Object.freeze({ kind: 'local', readOnly: Boolean(readOnly), get, set, remove, keys, onChange });
}

// ---------------------------------------------------------------------------------------------------------------------
// IndexedDB
// ---------------------------------------------------------------------------------------------------------------------

function checkDeadline(fnName, ms) {
  if (ms === Infinity) return;
  if (typeof ms !== 'number' || !(ms > 0)) throw fail(fnName, 'deadlineMs must be a positive number or Infinity');
}

function timeoutError(what) {
  return new DOMException(`${what} timed out`, 'TimeoutError');
}

function abortError() {
  return new DOMException('The transaction was aborted.', 'AbortError');
}

function checkStore(fnName, store) {
  if (typeof store !== 'string' || store === '') throw fail(fnName, 'store must be a non-empty string');
}

function keyPathOf(dbName, store) {
  if (!Object.hasOwn(DB_LAYOUTS, dbName)) return undefined;
  return DB_LAYOUTS[dbName].find((s) => s.name === store)?.keyPath;
}

// The clean-up delete of a timed-out fresh put: a new readwrite transaction, started now, never aborted, no deadline.
// IndexedDB runs it only after the aborted (or committing) put has finished. The promise never rejects.
function startCleanup(db, store, id) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.oncomplete = () => resolve(true);
      tx.onabort = () => resolve(false);
      tx.objectStore(store).delete(id);
    } catch {
      resolve(false);
    }
  });
}

function makeHandle(db, name, readOnly) {
  // Another tab's deletion of the database, or an upgrade, must never wait for this page: close at once.
  db.onversionchange = () => {
    try {
      db.close();
    } catch {
      // already closed
    }
  };
  const stores = Object.freeze(Array.from(db.objectStoreNames));

  // One transaction with one request, inside the caller's promise executor; the call settles exactly once. `onDeadline`
  // runs at the deadline (the call is already marked settled, so the events its abort causes change nothing).
  function run({ mode, store, deadlineMs, onDeadline, resolve, reject, start }) {
    const tx = db.transaction(store, mode); // a throw (NotFoundError, InvalidStateError) rejects the caller's promise
    let settled = false;
    let timer = null;
    const end = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      fn(value);
    };
    tx.onabort = () => end(reject, tx.error ?? abortError());
    start(tx, end);
    if (deadlineMs !== Infinity) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        timer = null;
        onDeadline(tx, reject);
      }, deadlineMs);
    }
  }

  function get(store, key, { deadlineMs = OP_DEADLINE_MS } = {}) {
    return new Promise((resolve, reject) => {
      checkStore('idb.get', store);
      checkKey('idb.get', key);
      checkDeadline('idb.get', deadlineMs);
      run({
        mode: 'readonly', store, deadlineMs, resolve, reject, onDeadline: abortThenTimeout('idb.get'),
        start(tx, end) {
          const req = tx.objectStore(store).get(key);
          req.onsuccess = () => end(resolve, req.result);
          req.onerror = () => end(reject, req.error);
        },
      });
    });
  }

  function keys(store, { prefix = '', deadlineMs = OP_DEADLINE_MS } = {}) {
    return new Promise((resolve, reject) => {
      checkStore('idb.keys', store);
      if (typeof prefix !== 'string') throw fail('idb.keys', 'prefix must be a string');
      checkDeadline('idb.keys', deadlineMs);
      run({
        mode: 'readonly', store, deadlineMs, resolve, reject, onDeadline: abortThenTimeout('idb.keys'),
        start(tx, end) {
          const req = tx.objectStore(store).getAllKeys();
          req.onsuccess = () => end(resolve, Array.from(req.result).filter((k) => typeof k === 'string' && k.startsWith(prefix)));
          req.onerror = () => end(reject, req.error);
        },
      });
    });
  }

  function put(store, record, { deadlineMs = OP_DEADLINE_MS, fresh = false } = {}) {
    return new Promise((resolve, reject) => {
      checkStore('idb.put', store);
      if (readOnly) throw new ReadOnlyError('put', store);
      const keyPath = keyPathOf(name, store);
      if (keyPath === undefined) throw fail('idb.put', 'store is not in the database layout');
      if (record === null || typeof record !== 'object') throw fail('idb.put', 'record must be an object');
      const id = record[keyPath];
      if (typeof id !== 'string' || id === '') throw fail('idb.put', `record.${keyPath} must be a non-empty string`);
      checkDeadline('idb.put', deadlineMs);
      run({
        mode: 'readwrite', store, deadlineMs, resolve, reject,
        // The put's deadline, in one synchronous step: abort, then (a fresh put only) the clean-up delete, then reject.
        onDeadline(tx, rejectNow) {
          try {
            tx.abort();
          } catch {
            // InvalidStateError: the transaction is already committing, or finished
          }
          const err = timeoutError('idb.put');
          if (fresh === true) err.cleanup = startCleanup(db, store, id);
          rejectNow(err);
        },
        start(tx, end) {
          tx.oncomplete = () => end(resolve, undefined); // not the request's success: the write is durable at `complete`
          tx.objectStore(store).put(record);
        },
      });
    });
  }

  function del(store, key, { deadlineMs = OP_DEADLINE_MS, abortOnDeadline = false } = {}) {
    return new Promise((resolve, reject) => {
      checkStore('idb.delete', store);
      checkKey('idb.delete', key);
      if (readOnly) throw new ReadOnlyError('delete', store);
      checkDeadline('idb.delete', deadlineMs);
      run({
        mode: 'readwrite', store, deadlineMs, resolve, reject,
        onDeadline(tx, rejectNow) {
          if (abortOnDeadline === true) {
            try {
              tx.abort();
            } catch {
              // already committing or finished
            }
          }
          rejectNow(timeoutError('idb.delete'));
        },
        start(tx, end) {
          tx.oncomplete = () => end(resolve, undefined);
          tx.objectStore(store).delete(key);
        },
      });
    });
  }

  function close() {
    try {
      db.close();
    } catch {
      // already closed
    }
  }

  return Object.freeze({ name, readOnly, stores, get, keys, put, delete: del, close });
}

// A read's deadline: abort its transaction (inside try/catch), then reject.
function abortThenTimeout(fnName) {
  return (tx, rejectNow) => {
    try {
      tx.abort();
    } catch {
      // already finished
    }
    rejectNow(timeoutError(fnName));
  };
}

export function createIdbAdapter({ factory, readOnly = false, names = [FILES_DB] } = {}) {
  if (!Array.isArray(names) || names.some((n) => typeof n !== 'string')) throw fail('createIdbAdapter', 'names must be an array of strings');
  const allowed = Object.freeze([...names]);

  function open(name, { timeoutMs = OPEN_TIMEOUT_MS, create = true } = {}) {
    return new Promise((resolve, reject) => {
      if (typeof name !== 'string' || !allowed.includes(name) || !Object.hasOwn(DB_LAYOUTS, name)) {
        throw fail('idb.open', 'name is not an allowed database');
      }
      checkDeadline('idb.open', timeoutMs);
      const f = factory ?? globalThis.indexedDB;
      if (!f) throw new DOMException('IndexedDB is not available', 'NotSupportedError');
      const mayCreate = create === true && !readOnly;
      let settled = false;
      let timer = null;
      let abortedOnPurpose = false;
      const end = (fn, value) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        fn(value);
      };
      // The only call that opens a database, always with the literal 1 (§4.1: v2 never upgrades classic's database).
      const request = f.open(name, 1);
      request.onupgradeneeded = (event) => {
        if (!mayCreate && event.oldVersion === 0) {
          // A read-only open on a fresh profile: the browser creates no database whose first upgrade was aborted.
          abortedOnPurpose = true;
          try {
            request.transaction.abort();
          } catch {
            // already finished
          }
          return;
        }
        const db = request.result;
        for (const s of DB_LAYOUTS[name]) {
          if (!db.objectStoreNames.contains(s.name)) db.createObjectStore(s.name, { keyPath: s.keyPath });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          // Too late: the caller has been told. Close the connection, as classic does (§4.4).
          try {
            db.close();
          } catch {
            // already closed
          }
          return;
        }
        end(resolve, makeHandle(db, name, readOnly));
      };
      request.onerror = (event) => {
        if (typeof event?.preventDefault === 'function') event.preventDefault();
        if (abortedOnPurpose) end(resolve, null);
        else end(reject, request.error);
      };
      if (timeoutMs !== Infinity) {
        timer = setTimeout(() => {
          timer = null;
          end(reject, timeoutError('idb.open'));
        }, timeoutMs);
      }
    });
  }

  return Object.freeze({ kind: 'idb', readOnly: Boolean(readOnly), open });
}

// ---------------------------------------------------------------------------------------------------------------------
// Web Locks
// ---------------------------------------------------------------------------------------------------------------------

// What `request` refuses, in Node's order: an aborted signal first (its reason), then the name, then the options.
// Returns null, or { error } to reject with.
function lockProblem(name, options, fn) {
  if (options === null || typeof options !== 'object') return { error: fail('locks.request', 'options must be an object') };
  const signal = options.signal;
  if (signal !== undefined && signal !== null && typeof signal === 'object' && signal.aborted === true) return { error: signal.reason };
  if (typeof name !== 'string' || name === '') return { error: fail('locks.request', 'name must be a non-empty string') };
  if (name.startsWith('-')) return { error: new DOMException('names starting with a hyphen are reserved', 'NotSupportedError') };
  for (const k of Object.keys(options)) {
    if (k !== 'ifAvailable' && k !== 'signal') return { error: fail('locks.request', `option ${k} is not supported (exclusive locks only)`) };
  }
  if (options.ifAvailable !== undefined && typeof options.ifAvailable !== 'boolean') {
    return { error: fail('locks.request', 'ifAvailable must be a boolean') };
  }
  if (signal !== undefined && (signal === null || typeof signal !== 'object' || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function')) {
    return { error: fail('locks.request', 'signal must be an AbortSignal') };
  }
  if (options.ifAvailable === true && signal !== undefined) {
    return { error: new DOMException('ifAvailable and signal cannot be combined', 'NotSupportedError') };
  }
  if (typeof fn !== 'function') return { error: fail('locks.request', 'the callback must be a function') };
  return null;
}

export function createLocks(native = globalThis.navigator?.locks ?? null) {
  const web = native !== null && native !== undefined && typeof native.request === 'function';

  // request(name, fn) is request(name, {}, fn), as navigator.locks.request.
  function normalize(name, options, fn) {
    if (fn === undefined && typeof options === 'function') return [name, {}, options];
    return [name, options === undefined ? {} : options, fn];
  }

  if (web) {
    return Object.freeze({
      kind: 'web',
      request(...args) {
        const [name, options, fn] = normalize(...args);
        const problem = lockProblem(name, options, fn);
        if (problem !== null) return Promise.reject(problem.error);
        // The callback's outcome is handed to the native manager as a value, and unwrapped here: the request still settles with what the
        // callback returned or threw, and the lock is released when the callback's promise settles. Two engine quirks need it. Node 24.22.3's
        // LockManager keeps the lock held after a synchronous throw (contract case K4), and Firefox reports a rejected callback promise as an
        // unhandled rejection (a page error) although the request's own promise rejects with it. Both are outside this code.
        const guarded = (lock) => {
          let p;
          try {
            p = Promise.resolve(fn(lock));
          } catch (err) {
            p = Promise.reject(err);
          }
          return p.then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));
        };
        return native.request(name, { mode: 'exclusive', ...options }, guarded).then((outcome) => {
          if (outcome.ok) return outcome.value;
          throw outcome.error;
        });
      },
    });
  }

  // The fallback: a first-in, first-out queue per name, in this page only. A browser without Web Locks has no cross-tab
  // lock; there v2 is as safe as classic (the seal and the read-modify-write, §4.4). `fn` is never called inside request.
  const queues = new Map();

  function invoke(lock, fn, resolve, reject) {
    let p;
    try {
      p = Promise.resolve(fn(lock));
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then(resolve, reject);
  }

  function release(name, q) {
    q.held = false;
    const next = q.waiters.shift();
    if (next) grant(name, q, next);
    else if (queues.get(name) === q) queues.delete(name);
  }

  function grant(name, q, waiter) {
    q.held = true;
    if (waiter.detach) waiter.detach();
    Promise.resolve().then(() => {
      invoke(
        { name, mode: 'exclusive' },
        waiter.fn,
        (v) => {
          release(name, q);
          waiter.resolve(v);
        },
        (e) => {
          release(name, q);
          waiter.reject(e);
        },
      );
    });
  }

  return Object.freeze({
    kind: 'local',
    request(...args) {
      const [name, options, fn] = normalize(...args);
      const problem = lockProblem(name, options, fn);
      if (problem !== null) return Promise.reject(problem.error);
      return new Promise((resolve, reject) => {
        let q = queues.get(name);
        if (!q) {
          q = { held: false, waiters: [] };
          queues.set(name, q);
        }
        if (options.ifAvailable === true && (q.held || q.waiters.length > 0)) {
          Promise.resolve().then(() => invoke(null, fn, resolve, reject));
          return;
        }
        const waiter = { fn, resolve, reject, detach: null };
        if (!q.held && q.waiters.length === 0) {
          grant(name, q, waiter);
          return;
        }
        const signal = options.signal;
        if (signal) {
          const onAbort = () => {
            const i = q.waiters.indexOf(waiter);
            if (i === -1) return;
            q.waiters.splice(i, 1);
            reject(signal.reason);
          };
          waiter.detach = () => signal.removeEventListener('abort', onAbort);
          signal.addEventListener('abort', onAbort, { once: true });
        }
        q.waiters.push(waiter);
      });
    },
  });
}

export const locks = createLocks();

// ---------------------------------------------------------------------------------------------------------------------
// The mp.tasks lock as a token (v1.2.2)
// ---------------------------------------------------------------------------------------------------------------------

// Preview mode never takes a browser lock (§4.10): a preview tab must not make a /real.html tab's mutation wait, and it can't take
// `mp.preview` either (the page holds it for its life as the one-tab guard; Web Locks are not reentrant). Only one preview tab runs at
// a time, so a first-in first-out queue of this page serializes its own in-lock work.
const previewLocks = createLocks(null);

// The tokens whose callback is still running. A token is live while `fn(held)` runs and dead once its promise has settled.
const liveTokens = new WeakSet();

/**
 * Run `fn(held)` while this page holds the `mp.tasks` lock (real mode; the browser's lock through `locks`, or the helper given) or its
 * page-local stand-in (preview mode). `held` is a fresh frozen `{ mode }`; in-lock functions (refs.js, backups.js) take it first, check it
 * with `assertHeld` and with `isHeld` after every await. The returned promise settles with what `fn` returns or throws.
 * TypeError (a rejection): `fn` not a function, `mode` not 'real' or 'preview', or a `locks` option with mode 'preview'.
 */
export async function withTasksLock(fn, options = {}) {
  if (typeof fn !== 'function') throw fail('withTasksLock', 'fn must be a function');
  if (options === null || typeof options !== 'object') throw fail('withTasksLock', 'options must be an object');
  const { mode = 'real', locks: given, signal } = options;
  if (mode !== 'real' && mode !== 'preview') throw fail('withTasksLock', "mode must be 'real' or 'preview'");
  if (mode === 'preview' && given !== undefined) throw fail('withTasksLock', "a locks option is not allowed in 'preview' mode");
  const helper = mode === 'preview' ? previewLocks : (given ?? locks);
  const callback = async () => {
    const held = Object.freeze({ mode });
    liveTokens.add(held);
    try {
      return await fn(held);
    } finally {
      liveTokens.delete(held);
    }
  };
  return helper.request(LOCK_TASKS, signal ? { signal } : {}, callback);
}

/** Whether `held` is a token that `withTasksLock` made and whose callback is still running. */
export function isHeld(held) {
  return held !== null && typeof held === 'object' && liveTokens.has(held);
}

/** TypeError naming `fnName` for anything but a live token (a dead one, `{}`, `null`, a frozen look-alike). */
export function assertHeld(held, fnName) {
  if (!isHeld(held)) throw new TypeError(`${fnName}: the mp.tasks lock is not held`);
}

// ---------------------------------------------------------------------------------------------------------------------
// The two sets of adapters
// ---------------------------------------------------------------------------------------------------------------------

/**
 * 'real': the adapters over the page's storage, `preview` null. 'preview': `local` and `idb` stay the read-only real adapters over the same
 * objects (idb's `names` stay [FILES_DB]), and `preview` is the writable adapter over `mpPreview`, the only database a preview writes
 * (§4.10). No adapter of either mode can write `masterProcrastinator` in preview mode or open `mpPreview` in real mode.
 */
export function createAdapters({ mode } = {}) {
  if (mode !== 'real' && mode !== 'preview') throw fail('createAdapters', "mode must be 'real' or 'preview'");
  const readOnly = mode === 'preview';
  return Object.freeze({
    mode,
    local: createLocalAdapter({ readOnly }),
    idb: createIdbAdapter({ readOnly }),
    preview: readOnly ? createIdbAdapter({ names: [PREVIEW_DB] }) : null,
    locks,
  });
}
