// The module script of tests/harness/files.html (v1.2.2, brief item 18). It imports the file layer by relative paths (the dev server serves
// src/ and tests/harness/ in --dev only) and puts it on window.__files:
//
//   { adapters, ids, db, blobs, refs, backups, raster, raw, ready: true }
//
// `raw` holds the browser-only test helpers, written with the page's own indexedDB and localStorage: this file is test code, outside the
// storage grep of src/. It duplicates the few helpers it shares with core.js rather than editing that page's module.
//
//   reset()                       clear localStorage and delete every database (mpPreview included)
//   holdStore(dbName, store)      a readwrite transaction on the store, kept alive until the returned function is called; throws when the
//                                 database does not exist (it never creates an empty version-1 database that has no `store`)
//   records(dbName, store)        every record (getAll) with each Blob as { size, type, text }, or null for a database that does not exist
//   dbVersion(name)               the version of the database, or null for one that does not exist (neither opens or creates anything)
//   canStoreBlob()                can this engine store a Blob in IndexedDB (Playwright's WebKit cannot)
//   neverFactory()                an IDBFactory stand-in whose open() request never fires anything: the open that times out
//   memoryStorage()               a small Map-backed Storage (the preview's copy of localStorage; the page's own is never the preview's)
//   realEnv({ factory, timeoutMs })     { adapters, files, env, error? } of the real mode; `files` is null when the open fails (`error` then)
//   previewEnv({ factory, timeoutMs })  the same for preview mode, with `env.local` over memoryStorage()
//
// A failed import is a module error in the console, which the spec's guard turns into a failure; the status then stays "loading".

import * as adapters from '../../src/core/adapters.js';
import * as ids from '../../src/core/ids.js';
import * as db from '../../src/core/db.js';
import * as blobs from '../../src/core/blobs.js';
import * as refs from '../../src/core/refs.js';
import * as backups from '../../src/core/backups.js';
import * as raster from '../../src/ui/raster.js';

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

  // A readwrite transaction on the store, kept alive by chained get requests until the returned function is called.
  async holdStore(dbName, store) {
    if ((await databaseInfo(dbName)) === null) throw new Error(`holdStore: no database ${dbName}`);
    const handle = await openRaw(dbName);
    if (!handle.objectStoreNames.contains(store)) {
      handle.close();
      throw new Error(`holdStore: no store ${store} in ${dbName}`);
    }
    const tx = handle.transaction(store, 'readwrite');
    let alive = true;
    const loop = () => {
      if (!alive) return;
      const request = tx.objectStore(store).get(HOLD_KEY);
      request.onsuccess = loop;
    };
    tx.oncomplete = () => handle.close();
    tx.onabort = () => handle.close();
    loop();
    return () => {
      alive = false;
    };
  },

  async records(dbName, store) {
    if ((await databaseInfo(dbName)) === null) return null;
    const handle = await openRaw(dbName);
    try {
      const all = await new Promise((resolve, reject) => {
        const request = handle.transaction(store, 'readonly').objectStore(store).getAll();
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

  async dbVersion(name) {
    const info = await databaseInfo(name);
    return info === null ? null : info.version;
  },

  // Can this engine store a Blob in IndexedDB? (Playwright's WebKit cannot: "UnknownError: Error preparing Blob/File data to be stored in
  // object store".) Probed once, in a scratch database that is deleted again.
  async canStoreBlob() {
    if (blobProbe === null) {
      blobProbe = (async () => {
        const name = 'mpFilesBlobProbe';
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

  async realEnv({ factory = indexedDB, timeoutMs = adapters.OPEN_TIMEOUT_MS } = {}) {
    const built = { mode: 'real', idb: adapters.createIdbAdapter({ factory }), preview: null };
    return withFiles(built, adapters.createLocalAdapter({ storage: localStorage }), timeoutMs);
  },

  async previewEnv({ factory = indexedDB, timeoutMs = adapters.OPEN_TIMEOUT_MS } = {}) {
    const built = {
      mode: 'preview',
      idb: adapters.createIdbAdapter({ factory, readOnly: true }),
      preview: adapters.createIdbAdapter({ factory, names: [adapters.PREVIEW_DB] }),
    };
    return withFiles(built, adapters.createLocalAdapter({ storage: raw.memoryStorage() }), timeoutMs);
  },
};

// { adapters, files, env } with the file store opened; a rejected open gives `files: null` and the error beside it.
async function withFiles(built, local, timeoutMs) {
  let files = null;
  let error;
  try {
    files = await db.openFileStore(built, { timeoutMs });
  } catch (err) {
    error = err;
  }
  const out = { adapters: built, files, env: { local, files } };
  if (error !== undefined) out.error = error;
  return out;
}

window.__files = { adapters, ids, db, blobs, refs, backups, raster, raw, ready: true };
document.getElementById('status').textContent = 'ready';
