// src/core/adapters.js (v1.2.1; v1.2.2 adds mpPreview and the lock token; v1.2.3 the fresh-read guard; v1.3.1 the preview's batch; roadmap §3, §4.1, §4.4, §4.10): the ONLY module of v2
// that touches browser storage.
//
// What it holds:
//   - createLocalAdapter: the `localStorage` adapter (get, set, remove, keys, onChange) and its `storage` event filter.
//   - createIdbAdapter: the IndexedDB adapter over classic's `masterProcrastinator` database (open, then get, keys, put,
//     delete, close; every call has a deadline, a write that timed out never lingers), and on a handle of `mpPreview` only (v1.3.1) `batch`:
//     several puts, deletes and clears over its stores in ONE transaction (the copy of the real profile, and Reset, are written whole or not
//     at all, §4.10). Any other database refuses it with a TypeError, a read-only handle with a ReadOnlyError, so no code path can clear, or
//     write several records of, classic's `masterProcrastinator`.
//   - createPreviewCopyAdapter (v1.3.8): `{ exists, open, remove }` over `mpPreview` for REAL mode's preview-copy lifecycle (§4.10): the
//     one `deleteDatabase` and the one `databases` call of `src/`; `exists` and `open` never create the database.
//   - ReadOnlyError and the `readOnly` form of both adapters (preview mode refuses every write before the browser).
//   - createAdapters({ mode }): the real adapters, or the read-only ones over the same browser objects plus the preview's own
//     writable adapter over `mpPreview` (v1.2.2, §4.10).
//   - createLocks and `locks`: the Web Lock helper, with a first-in first-out fallback for this page when the browser
//     has no `navigator.locks`.
//   - withTasksLock, isHeld and assertHeld (v1.2.2): the `mp.tasks` lock as a token an in-lock function can prove it holds; in
//     preview mode the lock is a queue of this page only, never the browser's (§4.10).
//   - The fresh-read guard (v1.2.3, §4.4 "Fresh reads inside the lock"): `withTasksLock(fn, { local })` proves, after the grant and before `fn`
//     runs, that this page's `localStorage` has reached the previous holder's writes (the counter `mp.lockGen` against the receipt locks
//     `mp.tasks.gen:<n>` that `navigator.locks.query()` lists), and a hold that wrote publishes its own receipt and counter before the release.
//   - fnv1a32 and sealOf: the seal of `hw.tasks` (§4.1, frozen: tests/fixtures/seal-vectors.json).
//
// The adapters take the browser objects they wrap as arguments and look the page's globals up at each call, so a unit
// test hands in a fake of the browser API (tests/helpers/fake-storage.js, fake-indexeddb.js) and this very code runs in
// Node. It never reads a field of an item or a setting: the schema (schema.js) and later modules do that.
//
// It must never: open the database with any version but the literal 1 (v2 never upgrades classic's database, §4.1), call
// the browser's deleteDatabase (only `createPreviewCopyAdapter`'s `remove` does, and only for `mpPreview`), add a field to a record, check an id's shape, or list by itself (those rules are db.js's,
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
export const LOCK_GEN_KEY = 'mp.lockGen';
export const LOCK_RECEIPT_PREFIX = 'mp.tasks.gen:';
export const FRESH_READ_MS = 10000;
const GEN_DIGITS = 16;
const GEN_RE = /^[0-9]{16}$/;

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

// The writes per storage area (every set or remove that didn't throw): how withTasksLock knows a hold wrote localStorage, whichever
// adapter over that area wrote.
const areaWrites = new WeakMap();
const adapterAreas = new WeakMap();
const writesOf = (area) => areaWrites.get(area) ?? 0;
const bump = (area) => areaWrites.set(area, writesOf(area) + 1);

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
    const area = store();
    area.setItem(key, value);
    bump(area);
  }

  function remove(key) {
    checkKey('local.remove', key);
    if (readOnly) throw new ReadOnlyError('remove', key);
    const area = store();
    area.removeItem(key);
    bump(area);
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

  const adapter = Object.freeze({ kind: 'local', readOnly: Boolean(readOnly), get, set, remove, keys, onChange });
  adapterAreas.set(adapter, store);
  return adapter;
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

  // v1.3.1 (§4.10): several writes of the preview's own database in ONE transaction. `stores` names the stores of the transaction, `ops` is
  // an array of { op: 'put', store, record } | { op: 'delete', store, key } | { op: 'clear', store }, requested in order. The transaction is
  // created in this call's synchronous step (a `pagehide` flush relies on it existing when the handler returns). It resolves at `complete`,
  // rejects with the transaction's error at `abort` (nothing of the batch lands) and at the deadline aborts it and rejects TimeoutError.
  function batch(stores, ops, { deadlineMs = OP_DEADLINE_MS } = {}) {
    return new Promise((resolve, reject) => {
      if (name !== PREVIEW_DB) throw fail('idb.batch', 'only the preview database takes a batch');
      if (readOnly) throw new ReadOnlyError('batch', name);
      if (!Array.isArray(stores) || stores.length === 0) throw fail('idb.batch', 'stores must be a non-empty array');
      for (let i = 0; i < stores.length; i++) {
        const s = stores[i];
        if (typeof s !== 'string' || s === '') throw fail('idb.batch', 'stores must hold non-empty strings');
        if (keyPathOf(name, s) === undefined) throw fail('idb.batch', 'a store is not in the database layout');
        if (stores.indexOf(s) !== i) throw fail('idb.batch', 'stores must not repeat a name');
      }
      checkDeadline('idb.batch', deadlineMs);
      if (!Array.isArray(ops)) throw fail('idb.batch', 'ops must be an array');
      for (const o of ops) {
        if (o === null || typeof o !== 'object') throw fail('idb.batch', 'an op must be an object');
        if (o.op !== 'put' && o.op !== 'delete' && o.op !== 'clear') throw fail('idb.batch', "op.op must be 'put', 'delete' or 'clear'");
        if (typeof o.store !== 'string' || !stores.includes(o.store)) throw fail('idb.batch', 'op.store must be one of stores');
        if (o.op === 'put') {
          if (o.record === null || typeof o.record !== 'object') throw fail('idb.batch', 'op.record must be an object');
          const keyPath = keyPathOf(name, o.store);
          const id = o.record[keyPath];
          if (typeof id !== 'string' || id === '') throw fail('idb.batch', `op.record.${keyPath} must be a non-empty string`);
        } else if (o.op === 'delete') {
          checkKey('idb.batch', o.key);
        }
      }
      if (ops.length === 0) {
        resolve(undefined);
        return;
      }
      run({
        mode: 'readwrite', store: [...stores], deadlineMs, resolve, reject,
        // No clean-up: an aborted transaction leaves nothing of the batch.
        onDeadline(tx, rejectNow) {
          try {
            tx.abort();
          } catch {
            // InvalidStateError: the transaction is already committing, or finished
          }
          rejectNow(timeoutError('idb.batch'));
        },
        start(tx, end) {
          tx.oncomplete = () => end(resolve, undefined); // durable at `complete`, not at a request's success
          const handles = new Map();
          const storeOf = (n) => {
            if (!handles.has(n)) handles.set(n, tx.objectStore(n));
            return handles.get(n);
          };
          try {
            for (const o of ops) {
              if (o.op === 'put') storeOf(o.store).put(o.record);
              else if (o.op === 'delete') storeOf(o.store).delete(o.key);
              else storeOf(o.store).clear();
            }
          } catch (err) {
            // A request that cannot even be made (a DataCloneError): abort, so the requests made so far don't commit as a partial batch.
            try {
              tx.abort();
            } catch {
              // already finished
            }
            throw err;
          }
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

  return Object.freeze({ name, readOnly, stores, get, keys, put, delete: del, batch, close });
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

/**
 * v1.3.8 (§4.10, "After the switch-over"): the preview copy's lifecycle, seen from REAL mode. `createAdapters` is unchanged (its
 * `preview` stays `null` in real mode); only real-mode code builds this one. A frozen `{ exists, open, remove }` over `factory`
 * (default: the page's `indexedDB`, looked up at each call):
 *   - `exists({ timeoutMs })` -> `true | false`, and NEVER creates the database: the browser's list of databases when it has one,
 *     else an open that creates nothing (an aborted first upgrade leaves no database). A timeout rejects `TimeoutError`.
 *   - `open({ timeoutMs })` -> a writable handle of `mpPreview` (with `batch`), or `null` when there is none (nothing is created).
 *   - `remove({ timeoutMs })` -> the one `deleteDatabase` of `src/`, only ever for `mpPreview`: resolves on success, keeps waiting when
 *     it is blocked (an open preview page closes its handle on `versionchange`), rejects `TimeoutError` at the deadline (the request
 *     can't be cancelled and may still finish later, which is harmless: deleting a missing database succeeds).
 */
export function createPreviewCopyAdapter({ factory } = {}) {
  if (factory !== undefined && (factory === null || typeof factory !== 'object')) throw fail('createPreviewCopyAdapter', 'factory must be an IndexedDB factory');
  const idb = createIdbAdapter({ factory, names: [PREVIEW_DB] });
  const factoryNow = () => {
    const f = factory ?? globalThis.indexedDB;
    if (!f) throw new DOMException('IndexedDB is not available', 'NotSupportedError');
    return f;
  };

  async function exists({ timeoutMs = OPEN_TIMEOUT_MS } = {}) {
    checkDeadline('previewCopy.exists', timeoutMs);
    const f = factoryNow();
    if (typeof f.databases !== 'function') {
      const handle = await idb.open(PREVIEW_DB, { timeoutMs, create: false });
      if (handle === null) return false;
      handle.close();
      return true;
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const end = (fn, value) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        fn(value);
      };
      if (timeoutMs !== Infinity) {
        timer = setTimeout(() => {
          timer = null;
          end(reject, timeoutError('previewCopy.exists'));
        }, timeoutMs);
      }
      let listing;
      try {
        listing = Promise.resolve(f.databases());
      } catch (err) {
        end(reject, err);
        return;
      }
      listing.then(
        (list) => end(resolve, Array.isArray(list) && list.some((d) => d !== null && typeof d === 'object' && d.name === PREVIEW_DB)),
        (err) => end(reject, err),
      );
    });
  }

  function open({ timeoutMs = OPEN_TIMEOUT_MS } = {}) {
    return idb.open(PREVIEW_DB, { timeoutMs, create: false });
  }

  function remove({ timeoutMs = OP_DEADLINE_MS } = {}) {
    return new Promise((resolve, reject) => {
      checkDeadline('previewCopy.remove', timeoutMs);
      const f = factoryNow();
      let settled = false;
      let timer = null;
      const end = (fn, value) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        fn(value);
      };
      const request = f.deleteDatabase(PREVIEW_DB);
      request.onsuccess = () => end(resolve, undefined);
      request.onerror = (event) => {
        if (typeof event?.preventDefault === 'function') event.preventDefault();
        end(reject, request.error);
      };
      // `blocked` is not an outcome: the request goes on waiting for the other connections to close.
      request.onblocked = () => {};
      if (timeoutMs !== Infinity) {
        timer = setTimeout(() => {
          timer = null;
          end(reject, timeoutError('previewCopy.remove'));
        }, timeoutMs);
      }
    });
  }

  return Object.freeze({ exists, open, remove });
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
      // The native `query()`, its promise as it is (v1.2.3: the fresh-read guard lists the receipt locks with it). A native object without
      // one gives a helper without it, and no guard: there is nothing to prove a read fresh with.
      ...(typeof native.query === 'function' ? { query: () => native.query() } : {}),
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

export class StaleReadError extends Error {
  constructor() {
    super('mp.tasks: the reads in the lock could not be shown fresh before the deadline');
    this.name = 'StaleReadError';
  }
}

const genText = (n) => String(n).padStart(GEN_DIGITS, '0');
// A number above MAX_SAFE_INTEGER - 4 reads as 0 (a counter or a receipt's name). `publish` never makes a counter or a receipt at or above
// GEN_MAX (one above it would read as 0 on every page, which switches the guard off for a page with a lagging view; GEN_MAX itself is
// left out too, so a page's own receipt always has room for the restart's next number): it restarts from the listed receipts instead.
const GEN_MAX = Number.MAX_SAFE_INTEGER - 4;
function genOf(raw) {
  if (typeof raw !== 'string' || !GEN_RE.test(raw)) return 0;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n <= GEN_MAX ? n : 0;
}
function receiptGen(name) {
  if (typeof name !== 'string' || !name.startsWith(LOCK_RECEIPT_PREFIX)) return 0;
  return genOf(name.slice(LOCK_RECEIPT_PREFIX.length));
}

// This page's receipt: { gen, release } of the newest receipt lock it holds, or null.
let ownReceipt = null;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The fresh-read check: the newest receipt the lock manager lists is the generation of the last hold that changed localStorage. The
// stored counter must have reached it (then every write of that hold, and of every earlier one, is visible here: the counter is written
// last), or the receipt must be this page's own. Re-read in later tasks until then, up to FRESH_READ_MS.
// The deadline starts before `query()` and the query is raced against it and against the signal (listener and timer ended on every path),
// so the callback always settles and `mp.tasks` is released, whatever `query()` does.
function raceQuery(promise, ms, signal) {
  return new Promise((resolve, reject) => {
    let timer = null;
    let onAbort = null;
    const done = () => {
      clearTimeout(timer);
      if (onAbort !== null) signal.removeEventListener('abort', onAbort);
    };
    timer = setTimeout(() => {
      done();
      reject(new StaleReadError());
    }, ms);
    if (signal) {
      onAbort = () => {
        done();
        reject(signal.reason);
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
    Promise.resolve(promise).then(
      (value) => {
        done();
        resolve(value);
      },
      (error) => {
        done();
        reject(error);
      },
    );
  });
}

async function freshness(helper, local, signal) {
  const deadline = Date.now() + FRESH_READ_MS;
  if (signal?.aborted) throw signal.reason;
  const snapshot = await raceQuery(helper.query(), FRESH_READ_MS, signal);
  let target = 0;
  for (const lock of snapshot?.held ?? []) target = Math.max(target, receiptGen(lock?.name));
  let delay = 0;
  for (;;) {
    if (signal?.aborted) throw signal.reason;
    const gen = genOf(local.get(LOCK_GEN_KEY));
    if (gen >= target || (ownReceipt !== null && ownReceipt.gen === target)) return { gen: Math.max(gen, target) };
    const left = deadline - Date.now();
    if (left <= 0) throw new StaleReadError();
    await pause(Math.min(delay, left)); // never past the deadline: the failure comes at FRESH_READ_MS, not a pause later
    delay = delay === 0 ? 1 : Math.min(16, delay * 2);
  }
}

function takeReceipt(helper, gen) {
  return new Promise((resolveTaken) => {
    let release;
    const kept = new Promise((resolve) => {
      release = resolve;
    });
    try {
      helper.request(LOCK_RECEIPT_PREFIX + genText(gen), { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resolveTaken(null);
          return undefined;
        }
        resolveTaken({ gen, release });
        return kept;
      }).catch(() => resolveTaken(null));
    } catch {
      resolveTaken(null);
    }
  });
}

// Whether the stored counter is one every page reads: absent, or 16 digits and at most GEN_MAX. A present value that is not (a hand-edited
// or hostile one) is "unreadable": it reads as 0 on every page, and `publish` takes its number from the receipts instead.
function counterUnreadable(local) {
  try {
    const raw = local.get(LOCK_GEN_KEY);
    return raw !== null && !(typeof raw === 'string' && GEN_RE.test(raw) && Number(raw) <= GEN_MAX);
  } catch {
    return true;
  }
}

// The number a hold takes when the counter can't be built on: one past the larger of this page's own receipt and the largest listed
// `mp.tasks.gen:` receipt that is at most GEN_MAX (1 when there is none), so a hostile counter lasts at most one hold and goes back to a
// number every page reads. When this page's own receipt is what puts that at GEN_MAX or more (a hand-edited counter two or three below it
// made the page climb there), the other receipts alone give the number: the own receipt is released right after the counter is written.
// A `query()` that fails or runs past FRESH_READ_MS counts as no listed receipt.
async function restartNumber(helper) {
  const own = ownReceipt?.gen ?? 0;
  let others = 0;
  try {
    const snapshot = await raceQuery(helper.query(), FRESH_READ_MS);
    for (const lock of snapshot?.held ?? []) {
      const n = receiptGen(lock?.name);
      if (n !== own) others = Math.max(others, n);
    }
  } catch {
    // no listed receipt
  }
  return Math.max(own, others) + 1 < GEN_MAX ? Math.max(own, others) + 1 : others + 1;
}

// After a hold that changed localStorage: the receipt first (granted, so the lock manager lists it before mp.tasks is released), then
// the counter, written last, then the page's previous receipt is released. Never throws.
// No counter and no receipt is ever made at or above GEN_MAX (every page reads such a number as 0, which would let a page with a lagging view
// pass the check without proof of this hold's writes). `next` is max(N, own receipt) + 1; when that, a retry's next + 1, or an unreadable
// stored counter says it can't be used (`next >= GEN_MAX`), `next` restarts once from the listed receipts (`restartNumber`) and the retries
// go on from there, so a hostile counter lasts one hold and goes back to a number every page reads. Only if even that is at or above GEN_MAX
// (a listed receipt of GEN_MAX - 1 or more, which a page that climbed from a hand-edited counter near GEN_MAX can hold) does the hold
// publish nothing. Accepted residue (v1.2.3, the parent's ruling after fix loop 2): only a hand-edited mp.lockGen within a few of GEN_MAX
// gets here or lowers the counter, and either can let a page with a lagging view pass until the pages reload.
async function publish(helper, local, gen) {
  let next = Math.max(gen, ownReceipt?.gen ?? 0) + 1;
  let restarted = false;
  const restart = async () => {
    if (restarted) return false;
    restarted = true;
    next = await restartNumber(helper);
    return next < GEN_MAX;
  };
  if (counterUnreadable(local) && !(await restart())) return;
  let receipt = null;
  for (let tries = 0; tries < 3; tries++) {
    if (next >= GEN_MAX && !(await restart())) return;
    receipt = await takeReceipt(helper, next);
    if (receipt !== null) break;
    next++;
  }
  if (receipt === null && next >= GEN_MAX && !(await restart())) return;
  try {
    local.set(LOCK_GEN_KEY, genText(next));
  } catch {
    // full or unavailable: this page's receipt still names `next`, so other pages wait (and fail at their deadline) until this page
    // writes the counter or closes; this page itself goes on (its own receipt).
  }
  if (receipt !== null) {
    const old = ownReceipt;
    ownReceipt = receipt;
    if (old !== null) old.release();
  }
}

/**
 * Run `fn(held)` while this page holds the `mp.tasks` lock (real mode; the browser's lock through `locks`, or the helper given) or its
 * page-local stand-in (preview mode). `held` is a fresh frozen `{ mode }`; in-lock functions (refs.js, backups.js) take it first, check it
 * with `assertHeld` and with `isHeld` after every await. The returned promise settles with what `fn` returns or throws.
 * With `local` (a createLocalAdapter result) in real mode over Web Locks, the reads are proven fresh before `fn` runs, and a hold that
 * changed localStorage publishes its generation before the release (v1.2.3). `onGranted` (a function, optional) is called synchronously at
 * the start of the lock callback, before the guard: the caller's wait for the grant is over (the guard's own wait ends through `signal`).
 * TypeError (a rejection): `fn` not a function, `mode` not 'real' or 'preview', or a `locks` option with mode 'preview'.
 */
export async function withTasksLock(fn, options = {}) {
  if (typeof fn !== 'function') throw fail('withTasksLock', 'fn must be a function');
  if (options === null || typeof options !== 'object') throw fail('withTasksLock', 'options must be an object');
  const { mode = 'real', locks: given, signal, local, onGranted } = options;
  if (onGranted !== undefined && typeof onGranted !== 'function') throw fail('withTasksLock', 'onGranted must be a function');
  if (mode !== 'real' && mode !== 'preview') throw fail('withTasksLock', "mode must be 'real' or 'preview'");
  if (mode === 'preview' && given !== undefined) throw fail('withTasksLock', "a locks option is not allowed in 'preview' mode");
  if (mode === 'real' && local !== undefined && !adapterAreas.has(local)) throw fail('withTasksLock', 'local must be a local adapter');
  const helper = mode === 'preview' ? previewLocks : (given ?? locks);
  const guarded = mode === 'real' && local !== undefined && helper.kind === 'web' && typeof helper.query === 'function';
  const callback = async () => {
    if (onGranted !== undefined) onGranted(); // before the guard's wait: the caller learns of the grant at once
    let check = null;
    let area = null;
    let before = 0;
    if (guarded) {
      check = await freshness(helper, local, signal);
      area = adapterAreas.get(local)();
      before = writesOf(area);
    }
    const held = Object.freeze({ mode });
    liveTokens.add(held);
    try {
      return await fn(held);
    } finally {
      liveTokens.delete(held);
      if (guarded && writesOf(area) !== before) await publish(helper, local, check.gen);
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
