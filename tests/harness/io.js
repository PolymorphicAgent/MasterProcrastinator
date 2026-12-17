// The module script of tests/harness/io.html (v1.2.5, brief item 25). It imports the store, the first-load steps, the import/export/restore
// module, the storage readout and the theme validators by relative paths (the dev server serves src/ and tests/harness/ in --dev only) and
// puts them on window.__io:
//
//   { adapters, schema, store, migrate, io, storage, themeschema, raw, ready: true }
//
// `io` is the module src/core/io.js (not an instance: `raw.make()` makes the instance, kept as window.__io2). `raw` holds the browser-only test
// helpers, written with the page's own indexedDB and localStorage: this file is test code, outside the storage grep of src/. It duplicates the
// few helpers it shares with migrate.js rather than importing that harness (importing it would set window.__migrate).
//
//   reset()                       clear localStorage and delete every database `indexedDB.databases()` lists, one by one. It never opens a
//                                 database, so it never creates a `masterProcrastinator` without its `files` store, which the adapters would
//                                 never upgrade
//   records()                     the sorted keys of the `files` store of `masterProcrastinator`, or null when `indexedDB.databases()` does not
//                                 list that database (never an open that would create it)
//   fileIds()                     the `f_` keys of records(), sorted ([] for no database)
//   recordBytes(id)               a base64 text of the bytes of the blob of that record (null for no such record or no database)
//   canStoreBlob()                can this engine store a Blob in IndexedDB (Playwright's WebKit cannot)
//   make({ app, build })          a real-mode store over the page's own storage, `createFirstLoad({ app, build })` and `createIO({ store, local,
//                                 app, build })` over the adapters' `local`; kept as window.__s, window.__fl and window.__io2; it does not load.
//                                 A test that makes a second store first awaits `window.__s.close()`: the first store's debounced shadow
//                                 (5 s after a load or write) would otherwise write a `b_shadow` record and `mp.protectedFiles` into the next profile
//   text(blob)                    the text of a Blob
//
// A failed import is a module error in the console, which the spec's guard turns into a failure; the status then stays "loading".

import * as adapters from '../../src/core/adapters.js';
import * as schema from '../../src/core/schema.js';
import * as store from '../../src/core/store.js';
import * as migrate from '../../src/core/migrate.js';
import * as io from '../../src/core/io.js';
import * as storage from '../../src/core/storage.js';
import * as themeschema from '../../src/core/themeschema.js';

const REAL_DB = 'masterProcrastinator';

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

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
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

  async records() {
    if ((await databaseInfo(REAL_DB)) === null) return null;
    const handle = await openRaw(REAL_DB);
    try {
      if (!handle.objectStoreNames.contains('files')) return [];
      return await new Promise((resolve, reject) => {
        const request = handle.transaction('files', 'readonly').objectStore('files').getAllKeys();
        request.onsuccess = () => resolve(request.result.map(String).sort());
        request.onerror = () => reject(request.error);
      });
    } finally {
      handle.close();
    }
  },

  async fileIds() {
    return ((await raw.records()) ?? []).filter((id) => id.startsWith('f_'));
  },

  async recordBytes(id) {
    if ((await databaseInfo(REAL_DB)) === null) return null;
    const handle = await openRaw(REAL_DB);
    try {
      if (!handle.objectStoreNames.contains('files')) return null;
      const rec = await new Promise((resolve, reject) => {
        const request = handle.transaction('files', 'readonly').objectStore('files').get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (rec === undefined || !(rec.blob instanceof Blob)) return null;
      return toBase64(new Uint8Array(await rec.blob.arrayBuffer()));
    } finally {
      handle.close();
    }
  },

  // Can this engine store a Blob in IndexedDB? (Playwright's WebKit cannot: "UnknownError: Error preparing Blob/File data to be stored in
  // object store".) Probed once, in a scratch database that is deleted again.
  async canStoreBlob() {
    if (blobProbe === null) {
      blobProbe = (async () => {
        const name = 'mpIoBlobProbe';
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

  make({ app = '1.3.0', build = 'harness' } = {}) {
    const local = adapters.createLocalAdapter();
    const built = { mode: 'real', idb: adapters.createIdbAdapter({ factory: indexedDB }), preview: null, local };
    const s = store.createStore({ adapters: built, local, app, build });
    window.__s = s;
    window.__fl = migrate.createFirstLoad({ app, build });
    window.__io2 = io.createIO({ store: s, local, app, build });
    return s;
  },

  text(blob) {
    return blob.text();
  },
};

window.__io = { adapters, schema, store, migrate, io, storage, themeschema, raw, ready: true };
document.getElementById('status').textContent = 'ready';
