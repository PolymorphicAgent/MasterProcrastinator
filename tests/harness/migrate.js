// The module script of tests/harness/migrate.html (v1.2.4, brief item 23). It imports the store, the first-load steps, the move and undo by
// relative paths (the dev server serves src/ and tests/harness/ in --dev only) and puts them on window.__migrate:
//
//   { adapters, schema, store, migrate, inline, undo, raw, ready: true }
//
// `raw` holds the browser-only test helpers, written with the page's own indexedDB and localStorage: this file is test code, outside the storage
// grep of src/. It duplicates the few helpers it shares with store.js and files.js rather than importing those modules (importing them would
// set window.__store and window.__files). `db` and `backups` are imported so that a module that fails to load is a console error in every
// engine, and are not exposed.
//
//   reset()                       clear localStorage, delete every database, forget the preview's copy (window.__copy) and the put counts
//   records(dbName, store)        every record (getAll) with each Blob as { size, type, text }, or null for a database that does not exist
//   canStoreBlob()                can this engine store a Blob in IndexedDB (Playwright's WebKit cannot)
//   holdStore(dbName, store)      a readwrite transaction on the store, kept alive until the returned function is called; throws when the
//                                 database does not exist
//   memoryStorage()               a small Map-backed Storage (the preview's copy of localStorage)
//   failPutsNamed(name)           from now on `IDBObjectStore.prototype.put` throws a `QuotaExceededError` DOMException synchronously for a record
//                                 whose `name` equals `name`; `null` turns it off (the wrapper is installed once, by the first call)
//   putAttempts(prefix)           how many puts were called for a record whose `id` starts with `prefix` since the page loaded or the last
//                                 reset(), whether or not the put landed (the same wrapper counts)
//   fileIds(dbName)               the sorted `f_` keys of the database's `files` store
//   make({ mode, app, build })    a store and `createFirstLoad({ app, build })` over the page's own storage (mode 'real') or, for mode
//                                 'preview', over `createAdapters({ mode: 'preview' })` with `local` an adapter over a page-lifetime copy (the
//                                 real `hw.*` keys, `noFirstVisit` and `lastLoadedVersion`, copied at the first preview make into
//                                 `window.__copy` and reused by later ones, so a close and a new make stand for a reload of the preview); kept
//                                 as window.__s and window.__fl, returned as the store; it does not load
//
// A failed import is a module error in the console, which the spec's guard turns into a failure; the status then stays "loading".

import * as adapters from '../../src/core/adapters.js';
import * as schema from '../../src/core/schema.js';
import * as db from '../../src/core/db.js';
import * as backups from '../../src/core/backups.js';
import * as store from '../../src/core/store.js';
import * as migrate from '../../src/core/migrate.js';
import * as inline from '../../src/core/inline.js';
import * as undo from '../../src/core/undo.js';

const HOLD_KEY = '__hold__';

function openRaw(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function databaseInfo(name) {
  return (await indexedDB.databases()).find((d) => d.name === name) ?? null;
}

let blobProbe = null;

// The put wrapper, installed once when the module loads, so that every put of the page is counted and failPutsNamed needs no install step.
let failName = null;
let attempts = [];
const nativePut = IDBObjectStore.prototype.put;
IDBObjectStore.prototype.put = function put(value, ...rest) {
  if (value !== null && typeof value === 'object' && typeof value.id === 'string') attempts.push(value.id);
  if (failName !== null && value !== null && typeof value === 'object' && value.name === failName) {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  }
  return nativePut.call(this, value, ...rest);
};

const raw = {
  async reset() {
    localStorage.clear();
    delete window.__copy;
    attempts = [];
    failName = null;
    for (const { name } of await indexedDB.databases()) {
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    }
  },

  async records(dbName, storeName) {
    if ((await databaseInfo(dbName)) === null) return null;
    const handle = await openRaw(dbName);
    try {
      const all = await new Promise((resolve, reject) => {
        const request = handle.transaction(storeName, 'readonly').objectStore(storeName).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const out = [];
      for (const rec of all) {
        const copy = {};
        for (const [k, v] of Object.entries(rec)) {
          copy[k] = v instanceof Blob ? { size: v.size, type: v.type, text: await v.text() } : v;
        }
        out.push(copy);
      }
      return out;
    } finally {
      handle.close();
    }
  },

  // Can this engine store a Blob in IndexedDB? (Playwright's WebKit cannot: "UnknownError: Error preparing Blob/File data to be stored in
  // object store".) Probed once, in a scratch database that is deleted again.
  async canStoreBlob() {
    if (blobProbe === null) {
      blobProbe = (async () => {
        const name = 'mpMigrateBlobProbe';
        try {
          const handle = await new Promise((resolve, reject) => {
            const request = indexedDB.open(name, 1);
            request.onupgradeneeded = () => request.result.createObjectStore('s', { keyPath: 'id' });
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          try {
            await new Promise((resolve, reject) => {
              const tx = handle.transaction('s', 'readwrite');
              nativePut.call(tx.objectStore('s'), { id: 'p', blob: new Blob(['x'], { type: 'text/plain' }) });
              tx.oncomplete = () => resolve();
              tx.onabort = () => reject(tx.error);
            });
            return true;
          } finally {
            handle.close();
          }
        } catch {
          return false;
        } finally {
          await new Promise((resolve) => {
            const request = indexedDB.deleteDatabase(name);
            request.onsuccess = () => resolve();
            request.onerror = () => resolve();
          });
        }
      })();
    }
    return blobProbe;
  },

  // A readwrite transaction on the store, kept alive by chained get requests until the returned function is called.
  async holdStore(dbName, storeName) {
    if ((await databaseInfo(dbName)) === null) throw new Error(`holdStore: no database ${dbName}`);
    const handle = await openRaw(dbName);
    if (!handle.objectStoreNames.contains(storeName)) {
      handle.close();
      throw new Error(`holdStore: no store ${storeName} in ${dbName}`);
    }
    const tx = handle.transaction(storeName, 'readwrite');
    let alive = true;
    const loop = () => {
      if (!alive) return;
      const request = tx.objectStore(storeName).get(HOLD_KEY);
      request.onsuccess = loop;
    };
    tx.oncomplete = () => handle.close();
    tx.onabort = () => handle.close();
    loop();
    return () => {
      alive = false;
    };
  },

  // A small Map-backed Storage (tests/helpers/fake-storage.js is not served).
  memoryStorage() {
    const map = new Map();
    return {
      getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
      setItem: (k, v) => {
        map.set(String(k), String(v));
      },
      removeItem: (k) => {
        map.delete(String(k));
      },
      key: (i) => Array.from(map.keys())[i] ?? null,
      get length() {
        return map.size;
      },
    };
  },

  failPutsNamed(name) {
    if (name !== null && typeof name !== 'string') throw new TypeError('failPutsNamed: name must be a string or null');
    failName = name;
  },

  putAttempts(prefix) {
    return attempts.filter((id) => id.startsWith(prefix)).length;
  },

  async fileIds(dbName) {
    const all = await raw.records(dbName, 'files');
    return (all ?? []).map((r) => r.id).filter((id) => id.startsWith('f_')).sort();
  },

  make({ mode = 'real', app = '1.3.0', build = 'harness' } = {}) {
    let built;
    let local;
    if (mode === 'preview') {
      if (window.__copy === undefined) {
        const copy = raw.memoryStorage();
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key.startsWith('hw.') || key === 'noFirstVisit' || key === 'lastLoadedVersion') copy.setItem(key, localStorage.getItem(key));
        }
        window.__copy = copy;
      }
      local = adapters.createLocalAdapter({ storage: window.__copy });
      built = { ...adapters.createAdapters({ mode: 'preview' }), local };
    } else {
      local = adapters.createLocalAdapter();
      built = { mode: 'real', idb: adapters.createIdbAdapter({ factory: indexedDB }), preview: null, local };
    }
    const s = store.createStore({ adapters: built, local, app, build });
    window.__s = s;
    window.__fl = migrate.createFirstLoad({ app, build });
    return s;
  },
};

window.__migrate = { adapters, schema, store, migrate, inline, undo, raw, ready: true };
document.getElementById('status').textContent = 'ready';
