// tests/helpers/fake-indexeddb.js (v1.2.1, item 8): a fake of the subset of IndexedDB that src/core/adapters.js uses,
// with faults. It is a fake of the BROWSER API: the unit tests hand its `factory()` to the real adapter, so the
// adapter's own code runs in Node. It never touches a real indexedDB and uses only globals looked up at call time
// (queueMicrotask, setTimeout, structuredClone, DOMException), so `mock.timers` drives its delays.
//
//   const fake = createFakeIndexedDB();
//   const idb = createIdbAdapter({ factory: fake.factory() });     // one factory() per tab; all share the databases
//   fake.seed('masterProcrastinator', 1, [{ name: 'files', keyPath: 'id' }], [['files', { id: 'f_a', name: 'a' }]]);
//   fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'never' } : undefined);   // a fault (below)
//
// What it follows (IndexedDB):
//   - open(name, version): the version must be an integer >= 1 (else a TypeError at once). A missing database is
//     created with an upgrade (oldVersion 0, request.transaction a 'versionchange' transaction in which
//     createObjectStore works); an upgrade aborted by request.transaction.abort() ends the open with an AbortError and
//     leaves NO database; an existing database at a higher version gives VersionError; at the same version a success
//     with no upgrade; at a lower version an upgrade (the other connections get 'versionchange', then 'blocked' while
//     any stays open). Opens of one name run one after another.
//   - Transactions are created at once and their requests queued, and run in this order: a 'readwrite' transaction
//     starts only after every earlier transaction on a store it uses has finished, a 'readonly' one only after every
//     earlier 'readwrite' one on a store it uses has finished. A write is buffered and lands when the transaction
//     completes; an abort drops it.
//   - Two steps: a request's success (or error) is delivered in its own microtask, in order, and a request is run only
//     after the previous one's handler returned. A transaction completes (auto-commit) only in a later macrotask
//     (setTimeout 0), once none of its requests is pending and the handlers queued no new one, so a promise
//     continuation of the last success can still add a request.
//   - A request error that no handler prevents aborts its transaction with that error (tx.error); an abort() fires
//     an AbortError error event at every unfinished request, and then onabort. abort() on a finished transaction, or on
//     one that is committing, throws InvalidStateError.
//   - Records are stored and returned as structuredClone copies. Keys are strings only (anything else is a DataError).
//   - objectStore(name).clear() (v1.3.1) is a request with op 'clear' (key undefined): when it runs it tombstones, in the
//     transaction's own overlay, every key the store holds at that moment (the committed records and the overlay's own puts),
//     so a later put of the same transaction lands, and an abort drops the clear with everything else.
//   - As in the browsers, tx.error is still null while a failing request's error event runs (request.onerror and
//     tx.onerror); it is set when the abort happens, so a caller that wants the error of a failed put reads it from
//     request.error there, or from tx.error in tx.onabort.
//
// Rules of this fake that the brief leaves open:
//   - A fault rule is read when the request (or open) is CREATED, so a test sets and clears fake.onRequest around the
//     call it wants to fail. `fake.onOpen(name)` gets the open's name; `fake.onRequest` gets
//     { db, store, op, key, value, mode } with op 'put' | 'get' | 'delete' | 'getAllKeys' | 'clear' (key is the record's key
//     for a put, undefined for getAllKeys and clear).
//   - An open under `late` enters the per-name open queue only after its delay, and one under `never` is not queued at
//     all, so neither blocks another open of the same database.
//   - fake.log: one entry per transaction at its creation (the upgrade's 'versionchange' transaction too, with
//     store null), { seq, db, store (a name, or an array for a scope of several), mode, ops, keys, outcome } where ops
//     lists the request kinds in creation order and keys the key of each (null for getAllKeys); outcome is changed in
//     place from 'pending' to 'complete' or 'abort'. fake.mark(note) adds { seq, note }.
//   - fake.seed(name, version, layout, records): layout is an array of { name, keyPath } (a bare string is a store with
//     keyPath 'id'); records is an array of [store, value] pairs, or of { store, value } objects, or of bare values when
//     the layout has one store, or an object { store: [values] }. It replaces a database that has no open connection.
//   - createFakeIndexedDB({ databases: true }) (v1.3.8) gives the factory the browsers' `databases()` (the existing databases as
//     `{ name, version }`; `fake.onDatabases` is a fault rule: error or never); without it the factory has none, as an older browser.
//     `factory().deleteDatabase(name)` follows the browsers' rules: the open connections get 'versionchange' (newVersion null), then
//     'blocked' while any stays open, and the delete waits for them to close (one that never closes leaves it pending); a missing
//     database succeeds. `fake.onDelete(name)` is its fault rule (error, never or late, as `onOpen`). Deletes and opens of a name queue.
//   - fake.connections(name): { name, version, closed, connection } for every connection ever opened, in order (a
//     late success that the adapter closed shows closed: true). fake.records(name, store) throws a plain Error for a
//     database or store that does not exist.

const TOMB = Symbol('deleted');

function dom(name, message) {
  return new DOMException(message, name);
}

function makeEvent(type, target, extra = {}) {
  return {
    type,
    target,
    defaultPrevented: false,
    ...extra,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {},
  };
}

// A handler that throws does not stop the fake: its error is thrown again from a timer, as a page would report it.
function callHandler(handler, event) {
  if (typeof handler !== 'function') return false;
  try {
    handler.call(event.target, event);
  } catch (err) {
    setTimeout(() => {
      throw err;
    }, 0);
    return true;
  }
  return false;
}

function stringList(names) {
  const list = {
    length: names.length,
    contains: (n) => names.includes(n),
    item: (i) => (i >= 0 && i < names.length ? names[i] : null),
    [Symbol.iterator]: () => names[Symbol.iterator](),
  };
  names.forEach((n, i) => {
    list[i] = n;
  });
  return list;
}

function checkRule(rule, where) {
  if (rule === undefined || rule === null) return undefined;
  const kinds = where === 'open' ? ['error', 'never', 'late'] : ['error', 'never', 'late', 'committing', 'commitLate'];
  if (typeof rule !== 'object' || !kinds.includes(rule.kind)) {
    throw new TypeError(`fake-indexeddb: unknown fault rule for ${where}`);
  }
  if (rule.kind === 'error' && typeof rule.name !== 'string') throw new TypeError('fake-indexeddb: an error rule needs a name');
  if (['late', 'committing', 'commitLate'].includes(rule.kind) && !(rule.afterMs >= 0)) {
    throw new TypeError(`fake-indexeddb: a ${rule.kind} rule needs afterMs`);
  }
  return rule;
}

class FakeRequest {
  constructor(source, transaction) {
    this.source = source;
    this.transaction = transaction;
    this.readyState = 'pending';
    this._result = undefined;
    this._error = null;
    this.onsuccess = null;
    this.onerror = null;
    this.onupgradeneeded = null;
    this.onblocked = null;
    this._cancelled = false;
    this._timer = null;
  }

  get result() {
    if (this.readyState === 'pending') throw dom('InvalidStateError', 'The request has not finished.');
    return this._result;
  }

  get error() {
    if (this.readyState === 'pending') throw dom('InvalidStateError', 'The request has not finished.');
    return this._error;
  }
}

class DbState {
  constructor(name, version) {
    this.name = name;
    this.version = version;
    this.stores = new Map(); // name -> { name, keyPath, records: Map }
    this.connections = new Set(); // open (not closed) connections
    this.txs = []; // unfinished transactions, in creation order
    this.waiter = null; // an upgrade waiting for the other connections to close
  }

  canStart(index) {
    const tx = this.txs[index];
    for (let j = 0; j < index; j++) {
      const earlier = this.txs[j];
      if (!tx.shares(earlier)) continue;
      if (tx.mode !== 'readonly' || earlier.mode !== 'readonly') return false;
    }
    return true;
  }

  kick() {
    for (let i = 0; i < this.txs.length; i++) {
      const tx = this.txs[i];
      if (tx._state === 'waiting' && this.canStart(i)) tx._start();
    }
  }

  tryProceed() {
    if (!this.waiter) return;
    if (this.connections.size > 0 || this.txs.length > 0) return;
    const go = this.waiter;
    this.waiter = null;
    go();
  }
}

class FakeStore {
  constructor(tx, state) {
    this._tx = tx;
    this._state = state;
    this.name = state.name;
    this.transaction = tx;
  }

  get keyPath() {
    return this._state.keyPath;
  }

  _key(key) {
    if (typeof key !== 'string') throw dom('DataError', 'The key is not a string.');
    return key;
  }

  put(value) {
    this._tx._assertOpen(true);
    const path = this._state.keyPath;
    if (typeof path !== 'string') throw dom('DataError', 'The store has no in-line key.');
    const key = this._key(value !== null && typeof value === 'object' ? value[path] : undefined);
    return this._tx._addRequest(this, 'put', key, value, structuredClone(value));
  }

  get(key) {
    this._tx._assertOpen(false);
    return this._tx._addRequest(this, 'get', this._key(key), undefined, undefined);
  }

  delete(key) {
    this._tx._assertOpen(true);
    return this._tx._addRequest(this, 'delete', this._key(key), undefined, undefined);
  }

  getAllKeys() {
    this._tx._assertOpen(false);
    return this._tx._addRequest(this, 'getAllKeys', undefined, undefined, undefined);
  }

  clear() {
    this._tx._assertOpen(true);
    return this._tx._addRequest(this, 'clear', undefined, undefined, undefined);
  }
}

class FakeTransaction {
  constructor(ctx, db, connection, scope, mode) {
    this._ctx = ctx;
    this._db = db;
    this._conn = connection;
    this._scope = scope; // an array of store names, or null for a versionchange transaction (every store)
    this.mode = mode;
    this.error = null;
    this.onabort = null;
    this.oncomplete = null;
    this.onerror = null;
    this._state = 'waiting'; // waiting, active, finished
    this._committing = false;
    this._queue = [];
    this._inflight = null;
    this._requests = new Set();
    this._overlay = new Map(); // store name -> Map(key -> value | TOMB)
    this._timer = null;
    this._commitDelay = 0;
    this._pumpScheduled = false;
    this._stores = new Map();
    this._created = [];
    this._onSettled = null;
    this._entry = {
      seq: ctx.nextSeq(),
      db: db.name,
      store: scope ? (scope.length === 1 ? scope[0] : [...scope]) : null,
      mode,
      ops: [],
      keys: [],
      outcome: 'pending',
    };
    ctx.log.push(this._entry);
    db.txs.push(this);
  }

  get db() {
    return this._conn;
  }

  shares(other) {
    if (!this._scope || !other._scope) return true;
    return this._scope.some((n) => other._scope.includes(n));
  }

  _storeNames() {
    return this._scope ?? [...this._db.stores.keys()];
  }

  objectStore(name) {
    if (this._state === 'finished') throw dom('InvalidStateError', 'The transaction has finished.');
    const n = String(name);
    if (!this._storeNames().includes(n)) throw dom('NotFoundError', 'The store is not in the transaction scope.');
    let store = this._stores.get(n);
    if (!store) {
      store = new FakeStore(this, this._db.stores.get(n));
      this._stores.set(n, store);
    }
    return store;
  }

  _assertOpen(write) {
    if (this._state === 'finished' || this._committing) {
      throw dom('TransactionInactiveError', 'The transaction is not active.');
    }
    if (write && this.mode === 'readonly') throw dom('ReadOnlyError', 'The transaction is read-only.');
  }

  _addRequest(store, op, key, value, clone) {
    const rule = checkRule(
      this._ctx.fake.onRequest ? this._ctx.fake.onRequest({ db: this._db.name, store: store.name, op, key, value, mode: this.mode }) : undefined,
      'request',
    );
    const req = new FakeRequest(store, this);
    req._op = op;
    req._store = store.name;
    req._key = key;
    req._value = clone;
    req._rule = rule;
    this._entry.ops.push(op);
    this._entry.keys.push(key === undefined ? null : key);
    this._queue.push(req);
    this._requests.add(req);
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._state === 'active') this._schedulePump();
    return req;
  }

  _start() {
    this._state = 'active';
    this._schedulePump();
  }

  _schedulePump() {
    if (this._pumpScheduled) return;
    this._pumpScheduled = true;
    queueMicrotask(() => {
      this._pumpScheduled = false;
      this._pump();
    });
  }

  _pump() {
    if (this._state !== 'active' || this._inflight) return;
    const req = this._queue.shift();
    if (!req) {
      this._idle();
      return;
    }
    this._inflight = req;
    this._execute(req);
  }

  _overlayOf(storeName) {
    let ov = this._overlay.get(storeName);
    if (!ov) {
      ov = new Map();
      this._overlay.set(storeName, ov);
    }
    return ov;
  }

  _perform(req) {
    const state = this._db.stores.get(req._store);
    const ov = this._overlayOf(req._store);
    switch (req._op) {
      case 'put':
        ov.set(req._key, structuredClone(req._value));
        return req._key;
      case 'delete':
        ov.set(req._key, TOMB);
        return undefined;
      case 'get': {
        if (ov.has(req._key)) {
          const v = ov.get(req._key);
          return v === TOMB ? undefined : structuredClone(v);
        }
        return state.records.has(req._key) ? structuredClone(state.records.get(req._key)) : undefined;
      }
      case 'clear': {
        // Every key the store holds now (committed, or put earlier in this transaction) is deleted; a later put lands again.
        for (const k of state.records.keys()) ov.set(k, TOMB);
        for (const [k, v] of ov) if (v !== TOMB) ov.set(k, TOMB);
        return undefined;
      }
      case 'getAllKeys': {
        const keys = new Set(state.records.keys());
        for (const [k, v] of ov) {
          if (v === TOMB) keys.delete(k);
          else keys.add(k);
        }
        return [...keys].sort();
      }
      default:
        throw new Error('fake-indexeddb: unknown op');
    }
  }

  _execute(req) {
    const rule = req._rule;
    const kind = rule ? rule.kind : undefined;
    if (kind === 'never') return; // stays in flight: the transaction never completes, abort() still works
    if (kind === 'error') {
      queueMicrotask(() => this._failRequest(req, dom(rule.name, 'The request failed.')));
      return;
    }
    if (kind === 'late') {
      req._timer = setTimeout(() => {
        req._timer = null;
        if (req._cancelled) return;
        this._deliver(req, this._perform(req));
      }, rule.afterMs);
      return;
    }
    const result = this._perform(req);
    if (kind === 'committing') {
      this._committing = true;
      this._timer = setTimeout(() => {
        this._timer = null;
        this._commit();
      }, rule.afterMs);
    } else if (kind === 'commitLate') {
      this._commitDelay = rule.afterMs;
    }
    queueMicrotask(() => this._deliver(req, result));
  }

  _fire(handler, event) {
    const threw = callHandler(handler, event);
    if (threw && this._state === 'active' && !this._committing) this._abort(null);
    return threw;
  }

  _deliver(req, result) {
    if (req._cancelled) return;
    req.readyState = 'done';
    req._result = result;
    this._requests.delete(req);
    this._fire(req.onsuccess, makeEvent('success', req));
    this._afterHandler(req);
  }

  _failRequest(req, error) {
    if (req._cancelled) return;
    req.readyState = 'done';
    req._error = error;
    this._requests.delete(req);
    const event = makeEvent('error', req);
    this._fire(req.onerror, event);
    if (this._state === 'finished') return;
    if (!event.defaultPrevented) this._fire(this.onerror, event);
    if (this._state === 'finished') return;
    if (!event.defaultPrevented) {
      this._abort(error);
      return;
    }
    this._afterHandler(req);
  }

  _afterHandler(req) {
    if (this._inflight === req) this._inflight = null;
    if (this._state !== 'active') return;
    if (this._queue.length > 0) this._schedulePump();
    else this._idle();
  }

  _idle() {
    if (this._state !== 'active' || this._committing || this._timer) return;
    if (this._inflight || this._queue.length > 0 || this._pumpScheduled) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      if (this._state !== 'active' || this._committing) return;
      if (this._inflight || this._queue.length > 0 || this._pumpScheduled) return;
      this._commit();
    }, this._commitDelay);
  }

  _leave(outcome) {
    this._state = 'finished';
    this._committing = false;
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
    this._entry.outcome = outcome;
    const i = this._db.txs.indexOf(this);
    if (i >= 0) this._db.txs.splice(i, 1);
  }

  _commit() {
    if (this._state === 'finished') return;
    for (const [storeName, ov] of this._overlay) {
      const state = this._db.stores.get(storeName);
      for (const [k, v] of ov) {
        if (v === TOMB) state.records.delete(k);
        else state.records.set(k, v);
      }
    }
    this._overlay.clear();
    this._leave('complete');
    callHandler(this.oncomplete, makeEvent('complete', this));
    if (this._onSettled) this._onSettled('complete', null);
    this._db.kick();
    this._db.tryProceed();
  }

  _abort(error) {
    if (this._state === 'finished') return;
    const pending = [...this._requests];
    this._requests.clear();
    this._queue = [];
    this._inflight = null;
    this._overlay.clear();
    this.error = error;
    this._leave('abort');
    for (const req of pending) {
      req._cancelled = true;
      if (req._timer) clearTimeout(req._timer);
      req._timer = null;
    }
    // The requests get their AbortError first, then the transaction its abort event (as the spec queues them).
    for (const req of pending) {
      queueMicrotask(() => {
        req.readyState = 'done';
        req._error = dom('AbortError', 'The transaction was aborted.');
        const event = makeEvent('error', req);
        callHandler(req.onerror, event);
        callHandler(this.onerror, event);
      });
    }
    queueMicrotask(() => {
      callHandler(this.onabort, makeEvent('abort', this));
      if (this._onSettled) this._onSettled('abort', error);
    });
    this._db.kick();
    this._db.tryProceed();
  }

  abort() {
    if (this._state === 'finished' || this._committing) {
      throw dom('InvalidStateError', 'The transaction cannot be aborted: it has finished or is committing.');
    }
    this._abort(null);
  }
}

class FakeConnection {
  constructor(ctx, db, version) {
    this._ctx = ctx;
    this._db = db;
    this.name = db.name;
    this.version = version;
    this.closed = false;
    this.onversionchange = null;
    this.onclose = null;
    this.onabort = null;
    this.onerror = null;
    this._upgradeTx = null;
    db.connections.add(this);
  }

  get objectStoreNames() {
    return stringList([...this._db.stores.keys()].sort());
  }

  createObjectStore(name, options) {
    const tx = this._upgradeTx;
    if (!tx || tx._state !== 'active') {
      throw dom('InvalidStateError', 'createObjectStore is only allowed during an upgrade.');
    }
    const n = String(name);
    if (this._db.stores.has(n)) throw dom('ConstraintError', 'The store already exists.');
    const keyPath = options && options.keyPath !== undefined ? options.keyPath : null;
    if (keyPath !== null && typeof keyPath !== 'string') throw new TypeError('fake-indexeddb: keyPath must be a string or null');
    this._db.stores.set(n, { name: n, keyPath, records: new Map() });
    tx._created.push(n);
    return tx.objectStore(n);
  }

  transaction(storeNames, mode = 'readonly') {
    if (this.closed) throw dom('InvalidStateError', 'The connection is closed.');
    if (this._upgradeTx && this._upgradeTx._state !== 'finished') {
      throw dom('InvalidStateError', 'A version change transaction is running.');
    }
    if (mode !== 'readonly' && mode !== 'readwrite') throw new TypeError('fake-indexeddb: the mode must be readonly or readwrite');
    const names = (Array.isArray(storeNames) ? storeNames : [storeNames]).map(String);
    if (names.length === 0) throw dom('InvalidAccessError', 'The scope is empty.');
    for (const n of names) {
      if (!this._db.stores.has(n)) throw dom('NotFoundError', 'The store does not exist.');
    }
    const tx = new FakeTransaction(this._ctx, this._db, this, [...new Set(names)], mode);
    this._db.kick();
    return tx;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this._db.connections.delete(this);
    this._db.tryProceed();
  }
}

function layoutOf(layout) {
  if (!Array.isArray(layout)) throw new TypeError('fake-indexeddb: a layout is an array of stores');
  return layout.map((s) => (typeof s === 'string' ? { name: s, keyPath: 'id' } : { name: String(s.name), keyPath: s.keyPath ?? null }));
}

function recordPairs(records, layout) {
  if (records === undefined || records === null) return [];
  if (Array.isArray(records)) {
    return records.map((r) => {
      if (Array.isArray(r)) return [String(r[0]), r[1]];
      if (r && typeof r.store === 'string' && Object.hasOwn(r, 'value')) return [r.store, r.value];
      if (layout.length === 1) return [layout[0].name, r];
      throw new TypeError('fake-indexeddb: a record needs its store');
    });
  }
  const out = [];
  for (const [store, values] of Object.entries(records)) for (const v of values) out.push([store, v]);
  return out;
}

export function createFakeIndexedDB({ databases: hasDatabases = false } = {}) {
  const dbs = new Map(); // name -> DbState (only the databases that exist)
  const queues = new Map(); // name -> { busy, items }
  const connectionLog = new Map(); // name -> FakeConnection[] (every connection ever made)
  const log = [];
  let seq = 0;

  const fake = {
    onOpen: null,
    onRequest: null,
    onDelete: null,
    onDatabases: null,
    log,
  };
  const ctx = { fake, log, nextSeq: () => ++seq };

  function trackConnection(db, version) {
    const conn = new FakeConnection(ctx, db, version);
    if (!connectionLog.has(db.name)) connectionLog.set(db.name, []);
    connectionLog.get(db.name).push(conn);
    return conn;
  }

  function succeedOpen(req, conn) {
    queueMicrotask(() => {
      req.readyState = 'done';
      req._result = conn;
      req._error = null;
      req.transaction = null;
      callHandler(req.onsuccess, makeEvent('success', req));
    });
  }

  function failOpen(req, error) {
    queueMicrotask(() => {
      req.readyState = 'done';
      req._result = undefined;
      req._error = error;
      req.transaction = null;
      callHandler(req.onerror, makeEvent('error', req));
    });
  }

  function runOpen(name, version, req, done) {
    const existing = dbs.get(name);
    if (existing && existing.version > version) {
      failOpen(req, dom('VersionError', 'The requested version is lower than the existing one.'));
      done();
      return;
    }
    if (existing && existing.version === version) {
      succeedOpen(req, trackConnection(existing, version));
      done();
      return;
    }
    const oldVersion = existing ? existing.version : 0;
    const db = existing ?? new DbState(name, version);
    const proceed = () => {
      const conn = trackConnection(db, version);
      const tx = new FakeTransaction(ctx, db, conn, null, 'versionchange');
      conn._upgradeTx = tx;
      tx._onSettled = (outcome) => {
        req.transaction = null;
        if (outcome === 'complete') {
          db.version = version;
          dbs.set(name, db);
          succeedOpen(req, conn);
        } else {
          for (const n of tx._created) db.stores.delete(n);
          conn.close();
          failOpen(req, dom('AbortError', 'The upgrade transaction was aborted.'));
        }
        done();
      };
      tx._state = 'active';
      req.readyState = 'done';
      req._result = conn;
      req.transaction = tx;
      const threw = callHandler(req.onupgradeneeded, makeEvent('upgradeneeded', req, { oldVersion, newVersion: version }));
      if (threw) tx._abort(null);
      else tx._schedulePump();
    };
    if (existing && existing.connections.size > 0) {
      for (const other of [...existing.connections]) {
        callHandler(other.onversionchange, makeEvent('versionchange', other, { oldVersion, newVersion: version }));
      }
      if (existing.connections.size > 0) {
        callHandler(req.onblocked, makeEvent('blocked', req, { oldVersion, newVersion: version }));
      }
      existing.waiter = proceed;
      existing.tryProceed();
      return;
    }
    proceed();
  }

  // deleteDatabase (v1.3.8): runs in the name's queue like an open. The other connections get 'versionchange' (newVersion null), then
  // 'blocked' while any stays open; the delete waits for them to close, and a connection that never closes leaves it pending (as in the
  // browsers). Deleting a database that does not exist succeeds.
  function runDelete(name, req, done) {
    const existing = dbs.get(name);
    const succeed = () => {
      queueMicrotask(() => {
        req.readyState = 'done';
        req._result = undefined;
        req._error = null;
        callHandler(req.onsuccess, makeEvent('success', req));
      });
    };
    if (!existing) {
      succeed();
      done();
      return;
    }
    const proceed = () => {
      dbs.delete(name);
      succeed();
      done();
    };
    if (existing.connections.size > 0) {
      for (const other of [...existing.connections]) {
        callHandler(other.onversionchange, makeEvent('versionchange', other, { oldVersion: existing.version, newVersion: null }));
      }
      if (existing.connections.size > 0) {
        callHandler(req.onblocked, makeEvent('blocked', req, { oldVersion: existing.version, newVersion: null }));
      }
    }
    existing.waiter = proceed;
    existing.tryProceed();
  }

  function enqueueOpen(name, version, req, run = runOpen) {
    if (!queues.has(name)) queues.set(name, { busy: false, items: [] });
    const q = queues.get(name);
    q.items.push({ version, req, run });
    const drain = () => {
      if (q.busy || q.items.length === 0) return;
      const { version: v, req: r, run: runner } = q.items.shift();
      q.busy = true;
      runner(name, v, r, () => {
        q.busy = false;
        drain();
      });
    };
    drain();
  }

  fake.factory = function factory() {
    return {
      open(name, version) {
        const n = String(name);
        if (!Number.isInteger(version) || version < 1) {
          throw new TypeError('fake-indexeddb: the version must be an integer of 1 or more');
        }
        const req = new FakeRequest(null, null);
        const rule = checkRule(fake.onOpen ? fake.onOpen(n) : undefined, 'open');
        const kind = rule ? rule.kind : undefined;
        if (kind === 'never') return req;
        if (kind === 'error') {
          failOpen(req, dom(rule.name, 'The open failed.'));
          return req;
        }
        if (kind === 'late') {
          setTimeout(() => enqueueOpen(n, version, req), rule.afterMs);
          return req;
        }
        queueMicrotask(() => enqueueOpen(n, version, req));
        return req;
      },
      deleteDatabase(name) {
        const n = String(name);
        const req = new FakeRequest(null, null);
        const rule = checkRule(fake.onDelete ? fake.onDelete(n) : undefined, 'open');
        const kind = rule ? rule.kind : undefined;
        if (kind === 'never') return req;
        if (kind === 'error') {
          failOpen(req, dom(rule.name, 'The delete failed.'));
          return req;
        }
        const enqueue = () => enqueueOpen(n, 0, req, (nm, _v, r, done) => runDelete(nm, r, done));
        if (kind === 'late') setTimeout(enqueue, rule.afterMs);
        else queueMicrotask(enqueue);
        return req;
      },
      ...(hasDatabases
        ? {
          // The browsers' `databases()`: the databases that exist, as `{ name, version }`. A fault rule (`fake.onDatabases`) rejects or never settles.
          databases() {
            const rule = checkRule(fake.onDatabases ? fake.onDatabases() : undefined, 'open');
            if (rule && rule.kind === 'never') return new Promise(() => {});
            if (rule && rule.kind === 'error') return Promise.reject(dom(rule.name, 'databases() failed.'));
            return Promise.resolve([...dbs.values()].map((d) => ({ name: d.name, version: d.version })));
          },
        }
        : {}),
    };
  };

  fake.seed = function seed(name, version, layout, records) {
    const n = String(name);
    if (!Number.isInteger(version) || version < 1) throw new TypeError('fake-indexeddb: seed needs a version of 1 or more');
    const existing = dbs.get(n);
    if (existing && existing.connections.size > 0) throw new Error('fake-indexeddb: seed over a database with open connections');
    const stores = layoutOf(layout);
    const db = new DbState(n, version);
    for (const s of stores) db.stores.set(s.name, { name: s.name, keyPath: s.keyPath, records: new Map() });
    for (const [store, value] of recordPairs(records, stores)) {
      const state = db.stores.get(store);
      if (!state) throw new Error('fake-indexeddb: seed record for a store not in the layout');
      state.records.set(value[state.keyPath], structuredClone(value));
    }
    dbs.set(n, db);
  };

  fake.records = function records(name, store) {
    const db = dbs.get(String(name));
    if (!db) throw new Error('fake-indexeddb: no such database');
    const state = db.stores.get(String(store));
    if (!state) throw new Error('fake-indexeddb: no such store');
    return [...state.records.keys()].sort().map((k) => [k, structuredClone(state.records.get(k))]);
  };

  fake.names = function names() {
    return [...dbs.keys()].sort();
  };

  fake.versionChange = function versionChange(name) {
    const db = dbs.get(String(name));
    if (!db) return;
    for (const conn of [...db.connections]) {
      callHandler(conn.onversionchange, makeEvent('versionchange', conn, { oldVersion: db.version, newVersion: null }));
    }
  };

  fake.connections = function connections(name) {
    return (connectionLog.get(String(name)) ?? []).map((conn) => ({
      name: conn.name,
      version: conn.version,
      get closed() {
        return conn.closed;
      },
      connection: conn,
    }));
  };

  fake.mark = function mark(note) {
    log.push({ seq: ++seq, note: String(note) });
  };

  return fake;
}
