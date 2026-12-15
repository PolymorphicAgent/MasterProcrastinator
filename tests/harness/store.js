// The module script of tests/harness/store.html (v1.2.3, brief item 23). It imports the store and the modules under it by relative paths (the dev
// server serves src/ and tests/harness/ in --dev only) and puts them on window.__store:
//
//   { adapters, schema, db, refs, backups, store, raw, ready: true }
//
// `store` is the module namespace of src/core/store.js (`createStore` and the constants). `raw` holds the browser-only test helpers, written with the
// page's own indexedDB and localStorage: this file is test code, outside the storage grep of src/. It duplicates the few helpers it shares with
// files.js rather than importing that module (importing it would set window.__files).
//
//   reset()                       clear localStorage and delete every database
//   records(dbName, store)        every record (getAll) with each Blob as { size, type, text }, or null for a database that does not exist
//   canStoreBlob()                can this engine store a Blob in IndexedDB (Playwright's WebKit cannot)
//   neverFactory()                an IDBFactory stand-in whose open() request never fires anything: the open that times out
//   make({ factory, timeoutMs, app, build })
//                                 a real-mode store over { mode: 'real', idb: createIdbAdapter({ factory }), preview: null, local:
//                                 createLocalAdapter() } (the page's own localStorage and the factory's databases), kept as window.__s and
//                                 returned; it is not loaded: the spec calls load()
//
// A failed import is a module error in the console, which the spec's guard turns into a failure; the status then stays "loading".

import * as adapters from '../../src/core/adapters.js';
import * as schema from '../../src/core/schema.js';
import * as db from '../../src/core/db.js';
import * as refs from '../../src/core/refs.js';
import * as backups from '../../src/core/backups.js';
import * as store from '../../src/core/store.js';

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

const raw = {
  async reset() {
    localStorage.clear();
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
        const name = 'mpStoreBlobProbe';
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
              tx.objectStore('s').put({ id: 'p', blob: new Blob(['x'], { type: 'text/plain' }) });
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

  // The "open that times out" of the brief's list, which a real browser can't produce on demand: open() returns a request that never fires.
  neverFactory() {
    return { open: () => ({}) };
  },

  make({ factory = indexedDB, timeoutMs = adapters.OPEN_TIMEOUT_MS, app = '1.3.0', build = 'harness' } = {}) {
    const local = adapters.createLocalAdapter();
    const s = store.createStore({
      adapters: { mode: 'real', idb: adapters.createIdbAdapter({ factory }), preview: null, local },
      local,
      app,
      build,
      openTimeoutMs: timeoutMs,
    });
    window.__s = s;
    return s;
  },
};

window.__store = { adapters, schema, db, refs, backups, store, raw, ready: true };
document.getElementById('status').textContent = 'ready';
