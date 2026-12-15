// The module script of tests/harness/core.html (v1.2.1, brief item 16; v1.2.2 adds `env.preview`). It imports the core modules and the adapter contract by relative
// paths (the dev server serves src/ and tests/harness/ in --dev only) and puts them on window.__core:
//
//   { adapters, schema, ids, semver, bus, runCase(name, locksKind), raw, ready: true }
//
// `runCase(name, locksKind)` runs one case of adapter-contract.js on the REAL adapters and the page's real storage: it first resets
// the page's storage (the localStorage of this origin and every IndexedDB database), builds a fresh `env`, runs the case, and
// returns 'ok' ('ok-no-blob' where the engine cannot store a Blob: the case then stores text); a failure is the case's own Error. `raw` holds the browser-only helpers the contract's environment needs, written with
// the browser's own indexedDB and localStorage: this file is test code, outside the storage grep of src/.
// A failed import is a module error in the console, which the spec's guard turns into a failure; the status then stays "loading".

import * as adapters from '../../src/core/adapters.js';
import * as schema from '../../src/core/schema.js';
import * as ids from '../../src/core/ids.js';
import * as semver from '../../src/core/semver.js';
import * as bus from '../../src/core/bus.js';
import { CASES } from './adapter-contract.js';

const HOLD_KEY = '__hold__';
const QUOTA_PROBE_CHARS = 6 * 1000 * 1000; // larger than the quota of every engine tested here


function requestPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openRaw(name, version, stores) {
  return new Promise((resolve, reject) => {
    const request = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      for (const s of stores ?? []) request.result.createObjectStore(s.name, { keyPath: s.keyPath });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let blobProbe = null;

const raw = {
  async databaseNames() {
    return (await indexedDB.databases()).map((d) => d.name).sort();
  },
  async createDb(name, version, stores) {
    const db = await openRaw(name, version, stores);
    db.close();
  },
  async inspectDb(name) {
    const db = await openRaw(name);
    try {
      const names = Array.from(db.objectStoreNames);
      const tx = names.length > 0 ? db.transaction(names, 'readonly') : null;
      return { version: db.version, stores: names.map((n) => ({ name: n, keyPath: tx.objectStore(n).keyPath })) };
    } finally {
      db.close();
    }
  },
  // A readwrite transaction on the store, kept alive by chained get requests until release() is called.
  async holdStore(dbName, store) {
    const db = await openRaw(dbName);
    const tx = db.transaction(store, 'readwrite');
    let alive = true;
    const loop = () => {
      if (!alive) return;
      const request = tx.objectStore(store).get(HOLD_KEY);
      request.onsuccess = loop;
    };
    tx.oncomplete = () => db.close();
    tx.onabort = () => db.close();
    loop();
    return () => {
      alive = false;
    };
  },
  rawGet(key) {
    return localStorage.getItem(key);
  },
  // Can this engine store a Blob in IndexedDB? (Playwright's WebKit cannot: "UnknownError: Error preparing Blob/File data to be stored
  // in object store"; classic's smoke spec probes the same way.) Probed once, in a scratch database that is deleted again.
  async canStoreBlob() {
    if (blobProbe === null) {
      blobProbe = (async () => {
        const name = 'mpContractBlobProbe';
        try {
          const db = await openRaw(name, 1, [{ name: 's', keyPath: 'id' }]);
          try {
            await new Promise((resolve, reject) => {
              const tx = db.transaction('s', 'readwrite');
              tx.objectStore('s').put({ id: 'p', blob: new Blob(['x'], { type: 'text/plain' }) });
              tx.oncomplete = () => resolve();
              tx.onabort = () => reject(tx.error);
            });
            return true;
          } finally {
            db.close();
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
};

function makeEnv(locksKind, blobs) {
  const locks = locksKind === 'web' ? adapters.createLocks(navigator.locks) : adapters.createLocks(null);
  if (locks.kind !== locksKind) throw new Error(`the page cannot make a "${locksKind}" lock helper`);
  return {
    kind: 'browser',
    local: adapters.createLocalAdapter(),
    localRO: adapters.createLocalAdapter({ readOnly: true }),
    localB: null,
    idb: adapters.createIdbAdapter(),
    idbRO: adapters.createIdbAdapter({ readOnly: true }),
    preview: adapters.createIdbAdapter({ names: [adapters.PREVIEW_DB] }),
    locks,
    quotaProbeChars: QUOTA_PROBE_CHARS,
    rawGet: raw.rawGet,
    createDb: raw.createDb,
    databaseNames: raw.databaseNames,
    inspectDb: raw.inspectDb,
    holdStore: raw.holdStore,
    transactionCount: () => null,
    body: (text) => (blobs ? { blob: new Blob([text], { type: 'text/plain' }) } : { text }),
    bodyText: async (record) => (blobs ? record.blob.text() : record.text),
  };
}

async function runCase(name, locksKind = 'web') {
  const found = CASES.find((c) => c.name === name);
  if (!found) throw new Error(`no contract case "${name}"`);
  if (!found.envs.includes('browser')) throw new Error(`contract case "${name}" does not run in a browser`);
  const blobs = await raw.canStoreBlob();
  await raw.reset();
  await found.run(makeEnv(locksKind, blobs));
  return blobs ? 'ok' : 'ok-no-blob'; // 'ok-no-blob': the case ran with a text field where it would store a Blob (an engine limit)
}

window.__core = { adapters, schema, ids, semver, bus, runCase, raw, ready: true };
document.getElementById('status').textContent = 'ready';
